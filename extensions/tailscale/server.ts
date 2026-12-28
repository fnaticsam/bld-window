import { randomUUID } from 'node:crypto'
import { acquireLock, alive } from '../../lib/lock.ts'
import { projectHome } from '../../lib/project-paths.ts'
import { access, mkdir } from 'node:fs/promises'
import { constants, existsSync } from 'node:fs'
import { join } from 'node:path'
import { userInfo } from 'node:os'
import { defineExtension } from '@earendil-works/pi-durable'
import { exec } from '../../lib/exec.ts'
import { inProcess, isMissing, meansNone } from '../../lib/errors.shared.ts'
import { readJson, writeJson, writeTarget } from '../../lib/json-file.ts'
import { userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { AccessRule } from '../../server/request-security.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import { TailscaleApi } from './api.ts'
import { requireTailscaledCaller } from './caller.ts'
import { gateIsRequired } from '../../lib/start-switches.ts'
import { rootProgram } from '../../lib/root-program.ts'
import { retryAfter } from '../../lib/timers.shared.ts'
import type { Status } from './api.ts'
import { implementAction } from '../../lib/actions.ts'
import { RetryAction, StatusAction } from './refs.ts'
interface Serve {
  TCP?: Record<string, unknown>
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>
  AllowFunnel?: Record<string, boolean>
}
function target(serve: Serve, dns: string, port: number) {
  const authority = `${dns}:${port}`
  const handlers = serve.Web?.[authority]?.Handlers
  const proxy = handlers?.['/']?.Proxy
  if (
    serve.AllowFunnel?.[authority] ||
    Object.keys(handlers ?? {}).length !== 1 ||
    Object.keys(serve.Web ?? {}).some(
      (key) => key !== authority && Number(key.split(':').at(-1)) === port,
    )
  )
    return undefined
  return proxy && /^http:\/\/127\.0\.0\.1:\d+$/.test(proxy) ? proxy : undefined
}
type RetainedProjectOrTemporaryPortClaim = {
  port: number
  owner: string
  temporary?: true
  administrators?: true
}
type Problem = Pick<Status, 'state'> & { hint: string }
const statuses = new WeakMap<ExtensionHost, () => Promise<Status>>()
const retries = new WeakMap<ExtensionHost, () => Promise<void>>()
export const traceSealed = true
const lookAgainAfterMs = 3000
const healsFromOutside: Status['state'][] = [
  'not-running',
  'not-installed',
  'https-disabled',
  'error',
]
const retryMs = 30_000
const retriesBeforeSlowing = 10
const slowRetryMs = 5 * 60_000
const macApp = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'

async function administratorsProgram() {
  if (process.platform !== 'darwin') return await rootProgram('/usr/bin/tailscale')
  if (!gateIsRequired())
    throw new Error(
      'On a Mac nothing can check that a login really came from Tailscale, so tailscale.port needs paired devices. Start this server with ULTIMATE_REQUIRE_GATE=1 and ULTIMATE_BLD, as bld setup does.',
    )
  await access(macApp, constants.X_OK).catch((error: unknown) => {
    throw new Error(`Install the Tailscale app: ${macApp} is not there or cannot run.`, {
      cause: error,
    })
  })
  return macApp
}

export const actions: Record<string, ExtensionAction> = {
  status: implementAction(
    StatusAction,
    async (_args, { host }): Promise<Status> =>
      (await statuses.get(host)?.()) ?? { state: 'disabled', allow: [] },
  ),
  retry: implementAction(RetryAction, async (_args, { host }): Promise<Status> => {
    await retries.get(host)?.()
    return (await statuses.get(host)?.()) ?? { state: 'disabled', allow: [] }
  }),
}

const asAdministrator = () => (process.platform === 'darwin' ? macApp : 'sudo tailscale')

export default function tailscale(host: ExtensionHost) {
  let status: Status = { state: 'disabled', allow: [] }
  const cliOverrideWithoutFallback = process.env.TAILSCALE_COMMAND
  let cli = cliOverrideWithoutFallback ?? 'tailscale'
  let ownedPort: number | undefined
  let localTarget: string | undefined
  let dnsName: string | undefined
  const ownerToken = `${process.pid}:${randomUUID()}`
  const registryPath = join(host.userHome, '.ultimate/tailscale.json')
  const temporaryHomeNeedsSeparatePort = host.home !== projectHome(host.projectRoot, host.userHome)
  const key = temporaryHomeNeedsSeparatePort ? host.home : host.projectRoot
  let remove: (() => void) | undefined
  let stopLooking: (() => void) | undefined
  let lookedPort: number | undefined
  let told: string | undefined
  let lookedAt = Number.NEGATIVE_INFINITY
  let administratorsMapping: (() => Promise<boolean>) | undefined
  let opening: Promise<void> | undefined
  let running: Promise<void> | undefined
  let cancelRetry: (() => void) | undefined
  let failures = 0
  let closed = false
  let ownerLogin: string | undefined
  const set = (next: Status) => {
    status = ownerLogin ? { ...next, owner: ownerLogin } : next
  }
  let ready: Status | undefined
  let sharedOwnerLoginRead: ReturnType<typeof command> | undefined
  async function configuredAllow() {
    const settings = await readJson<{ tailscale?: { allow?: unknown } }>(
      userSettingsPath(host.userHome),
      {},
    )
    const allow = settings.tailscale?.allow
    if (
      allow !== undefined &&
      (!Array.isArray(allow) || allow.some((login) => typeof login !== 'string' || !login))
    )
      throw new Error('tailscale.allow must be an array of login names')
    return allow as string[] | undefined
  }
  async function currentAllow(readOwner: boolean) {
    const configured = await configuredAllow()
    if (readOwner && !ownerLogin) {
      sharedOwnerLoginRead ??= command(['status', '--json']).finally(
        () => (sharedOwnerLoginRead = undefined),
      )
      const read = await sharedOwnerLoginRead.catch((error: unknown) => {
        if (!configured) throw error
        return meansNone(error)
      })
      ownerLogin ??= read ? ownerOf(parsePreserving64BitUserIds(read.stdout))?.[0] : undefined
    }
    const allow = configured ?? (ownerLogin ? [ownerLogin] : undefined)
    if (ready?.url) ready = readyAt(ready.url, allow)
    if (ready && status.state === 'ready') set(ready)
    return allow
  }
  const readyAt = (url: string, allow: string[] | undefined): Status =>
    allow
      ? { state: 'ready', url, allow }
      : {
          state: 'ready',
          url,
          allow: [],
          hint: 'No one can open it yet: tailscale status --json does not list the owner login (Self.UserID in User). It is read again on the next tailnet request.',
        }
  statuses.set(host, async () => {
    await administratorsMapping?.()
    if (status.state === 'ready') await currentAllow(false)
    return status
  })
  const command = (args: string[]) =>
    exec(cli, args, {
      timeout: 15000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, TAILSCALE_BE_CLI: '1' },
    })
  const parsePreserving64BitUserIds = (output: string) =>
    JSON.parse(output, (property: string, value: unknown, context?: { source?: string }) =>
      property === 'UserID' && typeof value === 'number' ? context?.source : value,
    ) as {
      BackendState?: string
      Self?: { DNSName?: string; UserID?: string }
      User?: Record<string, { LoginName?: string }>
      CertDomains?: string[]
    }
  const ownerOf = (node: ReturnType<typeof parsePreserving64BitUserIds>) => {
    const login = node.Self?.UserID ? node.User?.[node.Self.UserID]?.LoginName : undefined
    return login ? [login] : undefined
  }
  const fail = (state: Status['state'], hint: string) => {
    set({ state, allow: status.allow, hint })
    if (hint !== told) host.notice(`Tailscale: ${hint}`)
    told = hint
  }
  async function withRegistry<T>(
    use: (value: { ports: Record<string, RetainedProjectOrTemporaryPortClaim> }) => Promise<T>,
  ) {
    await mkdir(join(host.userHome, '.ultimate'), { recursive: true })
    const sharedRegistryTargetLock = (await writeTarget(registryPath)) + '.lock'
    const lock = await acquireLock(sharedRegistryTargetLock, { pid: process.pid }, 120000).catch(
      (error) => {
        if (
          error instanceof Error &&
          error.message.startsWith('Ultimate core already owns this storage')
        )
          throw new Error(
            `Tailscale port registry is busy (${registryPath}); wait for the current instance to finish and retry. Dead owners are recovered automatically.`,
            { cause: error },
          )
        throw error
      },
    )
    try {
      const value = await readJson<{ ports: Record<string, RetainedProjectOrTemporaryPortClaim> }>(
        registryPath,
        { ports: {} },
      )
      if (
        !value.ports ||
        Object.values(value.ports).some(
          (entry) =>
            !Number.isInteger(entry.port) ||
            entry.port < 1 ||
            entry.port > 65535 ||
            entry.port === 443 ||
            !/^\d+:.+/.test(entry.owner),
        )
      )
        throw new Error('Invalid ~/.ultimate/tailscale.json port registry')
      const result = await use(value)
      await writeJson(registryPath, value, { mode: 0o600 })
      return result
    } finally {
      await lock.close()
    }
  }
  const intact = () =>
    withRegistry(async (registry) => {
      const owner = registry.ports[key]?.owner
      if (owner !== ownerToken && owner && alive(Number(owner.split(':')[0]))) return 'successor'
      const serve = JSON.parse((await command(['serve', 'status', '--json'])).stdout) as Serve
      return owner === ownerToken && target(serve, dnsName!, ownedPort!) === localTarget
        ? 'own'
        : undefined
    })
  async function administratorsPort() {
    const { tailscale: settings } = await host.projectSettings()
    const port =
      settings && typeof settings === 'object' && !Array.isArray(settings)
        ? settings.port
        : undefined
    if (port === undefined) return undefined
    if (
      typeof port !== 'number' ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      port === 443
    )
      throw new Error(
        'Set tailscale.port in .ultimate/settings.json to the HTTPS port an administrator published, 1 to 65535 except 443.',
      )
    return port
  }
  async function serverUserIsOperator() {
    const { stdout } = await command(['debug', 'prefs']).catch((error: unknown) => {
      throw new Error(
        'Cannot tell whether this user is a Tailscale operator, who could forge logins. Make tailscale debug prefs work for it.',
        { cause: error },
      )
    })
    const prefs = JSON.parse(stdout) as { OperatorUser?: string }
    const { username, uid } = userInfo()
    return [username, String(uid)].includes(prefs.OperatorUser ?? '')
  }
  async function administratorsMappingProblem(
    dns: string,
    port: number,
    local: string,
  ): Promise<Problem | undefined> {
    const [operator, served] = await Promise.all([
      serverUserIsOperator(),
      command(['serve', 'status', '--json']),
    ])
    if (operator)
      return {
        state: 'is-operator',
        hint: `A program of this user could forge a login. Take its operator rights away (${asAdministrator()} set --operator=)`,
      }
    const serve = JSON.parse(served.stdout) as Serve
    const handlers = serve.Web?.[`${dns}:${port}`]?.Handlers ?? {}
    const otherPaths = Object.keys(handlers).filter((path) => path !== '/')
    if (otherPaths.length)
      return {
        state: 'port-conflict',
        hint: `HTTPS port ${port} also serves ${otherPaths.join(', ')}. Set tailscale.port to a port that serves nothing else.`,
      }
    const https = (serve.TCP?.[String(port)] as { HTTPS?: boolean } | undefined)?.HTTPS === true
    if (https && target(serve, dns, port) === local) return undefined
    const current = serve.AllowFunnel?.[`${dns}:${port}`]
      ? 'is open to the internet through Funnel'
      : handlers['/']
        ? `serves ${handlers['/'].Proxy ?? 'something else'}, not this server`
        : 'is not published'
    return {
      state: 'not-published',
      hint: `HTTPS port ${port} ${current}. An administrator publishes it once (${asAdministrator()} serve --bg --https=${port} ${local})`,
    }
  }
  function watchAdministratorsMapping(dns: string, port: number, local: string) {
    const answers = new WeakMap<object, Promise<boolean>>()
    const isMapped = async () => {
      const problem = await administratorsMappingProblem(dns, port, local).catch(
        (error: unknown): Problem => ({ state: 'error', hint: String(error).slice(0, 500) }),
      )
      if (closed) return false
      if (!problem) {
        if (ready) set(ready)
        told = undefined
        return true
      }
      if (status.hint !== problem.hint) fail(problem.state, problem.hint)
      return false
    }
    return (round?: object) => {
      const answer = (round && answers.get(round)) ?? isMapped()
      if (round) answers.set(round, answer)
      return answer
    }
  }
  async function claimAdministratorsPort(port: number) {
    await withRegistry(async ({ ports }) => {
      for (const [root, entry] of Object.entries(ports)) {
        if (root === key || entry.port !== port) continue
        if (alive(Number(entry.owner.split(':')[0])))
          throw new Error(
            `HTTPS port ${port} belongs to the Ultimate running for ${root}. Give this project its own tailscale.port.`,
          )
        delete ports[root]
      }
      ports[key] = {
        port,
        owner: ownerToken,
        administrators: true,
        ...(temporaryHomeNeedsSeparatePort && { temporary: true as const }),
      }
    })
  }
  async function loginFrom({ headers, caller }: Parameters<AccessRule['verify']>[0], port: number) {
    const login = headers['tailscale-user-login']
    if (typeof login !== 'string') return undefined
    if (process.platform === 'linux')
      try {
        await requireTailscaledCaller(await caller(), port)
      } catch (error) {
        host.notice(String(error))
        return undefined
      }
    return login
  }
  function lookAgainOnRequests(port: number) {
    lookedPort = port
    stopLooking ??= host.access.allow({
      look: async (request) => {
        const named = URL.parse(`https://${request.headers.host}`)
        if (named?.port !== String(lookedPort)) return
        const localPort = Number(new URL(host.system().process.url).port || '80')
        const login = await loginFrom(request, localPort)
        if (login === undefined) return
        const allow = await currentAllow(false)
        if (allow && !allow.includes(login)) return
        if (!running && performance.now() - lookedAt < lookAgainAfterMs) return
        await startOrJoinCurrentRepair()
      },
    })
  }
  function admitFrom(
    url: string,
    localPort: number,
    allow: string[] | undefined,
    mapped?: (round?: object) => Promise<boolean>,
  ) {
    told = undefined
    remove = host.access.allow({
      origin: url,
      verify: async (request) => {
        const login = await loginFrom(request, localPort)
        if (login === undefined) return undefined
        if (mapped && !(await mapped(request.round))) return undefined
        return (await currentAllow(true))?.includes(login) ? { login } : undefined
      },
    })
    ready = readyAt(url, allow)
    set(ready)
  }
  async function start() {
    if (closed) return
    let fixedPort: number | undefined
    try {
      if (administratorsMapping) {
        if (await administratorsMapping()) return
        administratorsMapping = undefined
        remove?.()
      }
      if (ownedPort === undefined) fixedPort = await administratorsPort()
      if (fixedPort !== undefined) {
        lookAgainOnRequests(fixedPort)
        cli = await administratorsProgram()
      }
      if (ownedPort !== undefined) {
        const mapping = await intact()
        if (mapping === 'own') set(ready!)
        if (mapping) return
        remove?.()
        ownedPort = undefined
      }
      const configured = await configuredAllow()
      set({ state: 'starting', allow: [] })
      let output: string
      try {
        output = (await command(['status', '--json'])).stdout
      } catch (error) {
        if (!isMissing(error)) throw error
        try {
          if (cliOverrideWithoutFallback || fixedPort !== undefined) throw error
          await access(macApp, constants.X_OK)
          cli = macApp
        } catch {
          set({
            state: 'not-installed',
            allow: [],
            hint: 'Install Tailscale and put its CLI on PATH.',
          })
          return
        }
        output = (await command(['status', '--json'])).stdout
      }
      const node = parsePreserving64BitUserIds(output)
      if (node.BackendState !== 'Running') {
        fail('not-running', 'Start Tailscale and log in (tailscale up).')
        return
      }
      const dns = node.Self?.DNSName?.replace(/\.$/, '')
      if (!dns) {
        fail(
          'error',
          'Tailscale is running but its DNS name is missing from status; check MagicDNS in the Tailscale admin console.',
        )
        return
      }
      ownerLogin = ownerOf(node)?.[0]
      const allow = configured ?? ownerOf(node)
      set({ state: 'starting', allow: allow ?? [] })
      if (!node.CertDomains?.includes(dns)) {
        fail('https-disabled', 'Enable HTTPS certificates in the Tailscale admin console.')
        return
      }
      const localPort = Number(new URL(host.system().process.url).port || '80')
      if (fixedPort !== undefined) {
        const local = `http://127.0.0.1:${localPort}`
        const problem = await administratorsMappingProblem(dns, fixedPort, local)
        if (problem) {
          fail(problem.state, problem.hint)
          return
        }
        await claimAdministratorsPort(fixedPort)
        administratorsMapping = watchAdministratorsMapping(dns, fixedPort, local)
        admitFrom(`https://${dns}:${fixedPort}`, localPort, allow, administratorsMapping)
        stopLooking?.()
        stopLooking = undefined
        return
      }
      await withRegistry(async (registry) => {
        const serve = JSON.parse((await command(['serve', 'status', '--json'])).stdout) as Serve
        const live = new Set(
          (await host.projects()).flatMap((project) =>
            project.running ? [project.running.url] : [],
          ),
        )
        live.add(host.system().process.url)
        for (const [name, entry] of Object.entries(registry.ports)) {
          const proxy = target(serve, dns, entry.port)
          const dead = !alive(Number(entry.owner.split(':')[0]))
          if (proxy && dead && !entry.administrators && !live.has(proxy)) {
            await command(['serve', `--https=${entry.port}`, 'off'])
            delete serve.Web?.[`${dns}:${entry.port}`]
            delete serve.TCP?.[String(entry.port)]
          }
          const deadTemporaryOrRemovedProject =
            dead && name !== key && (entry.temporary || !existsSync(name))
          const settingWasRemoved = name === key && entry.administrators
          if (deadTemporaryOrRemovedProject || settingWasRemoved) delete registry.ports[name]
        }
        const used = new Set([
          443,
          ...Object.values(registry.ports).map((entry) => entry.port),
          ...Object.keys(serve.TCP ?? {}).map(Number),
          ...Object.keys(serve.Web ?? {}).map((authority) => Number(authority.split(':').at(-1))),
        ])
        let port = registry.ports[key]?.port
        if (port !== undefined) {
          const mapping = serve.Web?.[`${dns}:${port}`]
          const ownTarget = target(serve, dns, port)
          if (
            Object.entries(registry.ports).some(
              ([root, assigned]) => root !== key && assigned.port === port,
            ) ||
            Object.keys(serve.Web ?? {}).some(
              (authority) =>
                authority !== `${dns}:${port}` && Number(authority.split(':').at(-1)) === port,
            ) ||
            serve.AllowFunnel?.[`${dns}:${port}`] ||
            (serve.TCP?.[String(port)] && !mapping) ||
            (mapping && !ownTarget)
          ) {
            fail(
              'port-conflict',
              `HTTPS port ${port} is used by a foreign mapping; resolve the conflict without changing other Serve mappings.`,
            )
            return
          }
        } else {
          port = used.has(localPort) ? 4747 : localPort
          while (used.has(port) && port <= 65535) port++
          if (port > 65535) {
            fail('port-conflict', 'No free HTTPS port; free an unused Serve port.')
            return
          }
        }
        await command([
          'serve',
          '--bg',
          '--yes',
          `--https=${port}`,
          `http://127.0.0.1:${localPort}`,
        ])
        registry.ports[key] = {
          port,
          owner: ownerToken,
          ...(temporaryHomeNeedsSeparatePort && { temporary: true as const }),
        }
        ownedPort = port
        localTarget = `http://127.0.0.1:${localPort}`
        dnsName = dns
        admitFrom(`https://${dns}:${port}`, localPort, allow)
      })
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr ?? ''
      const message = String(stderr || error)
      if (fixedPort !== undefined) fail('error', message.slice(0, 500))
      else if (/permission|access denied|not permitted|operator/i.test(stderr))
        fail('not-operator', 'Grant operator rights: sudo tailscale set --operator=$USER')
      else if (/not running|logged out|failed to connect|needslogin/i.test(stderr))
        fail('not-running', 'Start Tailscale and log in (tailscale up).')
      else fail('error', message.slice(0, 500))
    }
  }
  function retryWhatHealsFromOutside() {
    cancelRetry?.()
    const requestsLookAgain = lookedPort !== undefined
    const someoneMayHaveUnpublishedIt = ownedPort !== undefined
    if (closed || requestsLookAgain || someoneMayHaveUnpublishedIt) return
    if (!healsFromOutside.includes(status.state)) {
      failures = 0
      return
    }
    cancelRetry = retryAfter(
      ++failures > retriesBeforeSlowing ? slowRetryMs : retryMs,
      () => inProcess('the next start tries again', startOrJoinCurrentRepair()),
      { unref: true },
    )
  }
  function startOrJoinCurrentRepair() {
    running ??= start().finally(() => {
      running = undefined
      lookedAt = performance.now()
      retryWhatHealsFromOutside()
    })
    return (opening = running)
  }
  host.onOpen(startOrJoinCurrentRepair)
  retries.set(host, startOrJoinCurrentRepair)
  host.implement(TailscaleApi, { status: () => status })
  host.onClose(async () => {
    closed = true
    cancelRetry?.()
    await opening
    remove?.()
    stopLooking?.()
    if (administratorsMapping && temporaryHomeNeedsSeparatePort)
      await withRegistry(async ({ ports }) => {
        if (ports[key]?.owner === ownerToken) delete ports[key]
      }).catch((error: unknown) => host.notice(`Tailscale: ${String(error)}`))
    if (ownedPort !== undefined) {
      try {
        await withRegistry(async (value) => {
          if (value.ports[key]?.owner !== ownerToken) return
          const serve = JSON.parse((await command(['serve', 'status', '--json'])).stdout) as Serve
          if (target(serve, dnsName!, ownedPort!) === localTarget)
            await command(['serve', `--https=${ownedPort}`, 'off'])
          if (temporaryHomeNeedsSeparatePort) delete value.ports[key]
        })
      } catch (error) {
        fail('error', `Could not remove Serve mapping: ${String(error)}`)
        return
      }
      ownedPort = undefined
    }
    set({ state: 'disabled', allow: status.allow })
  })
  set(status)
  return defineExtension({ name: 'tailscale' })
}
