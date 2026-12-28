import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import { BlockList, isIP } from 'node:net'
import type { Socket } from 'node:net'
import type { Device, UiSource } from '../shared/events.ts'
import { SOURCE_HEADER, ZONE_HEADER } from '../shared/protocol.ts'
import { meansNone } from '../lib/errors.shared.ts'
import { accountOf } from '../lib/local-account.ts'
import { within } from '../lib/timers.shared.ts'

export type Caller = { address: string; port: number }
type Peer = Partial<Pick<Socket, 'remoteAddress' | 'remotePort' | 'destroyed'>> & {
  _handle?: { getpeername?(name: object): number } | null
}
type CallerOf = (peer: Peer) => Promise<Caller | undefined>

export function openCaller(peer: Peer): Caller | undefined {
  const { remoteAddress, remotePort, destroyed, _handle } = peer
  const pausedSocketMissedItsReset = _handle && _handle.getpeername?.({}) !== 0
  if (destroyed || pausedSocketMissedItsReset) return undefined
  return remoteAddress && remotePort ? { address: remoteAddress, port: remotePort } : undefined
}
export const directCaller: CallerOf = async (peer) => openCaller(peer)

type Vouched = { login: string; name?: string; signedIn?: true }

type Asked = {
  headers: IncomingHttpHeaders
  caller: () => Promise<Caller | undefined>
  round?: object
}

export interface AccessRule {
  origin: string
  verify(request: Asked): Vouched | undefined | Promise<Vouched | undefined>
}
export type LookBeforeRefusal = { look(request: Asked): Promise<void> }
type Rules = Set<AccessRule | LookBeforeRefusal>

export type Guard = (device: Device) => void | Promise<void>
export type Gate = (
  request: IncomingMessage,
  response: ServerResponse,
  device: Device,
) => Promise<boolean>

const longestGateMs = 20_000

export function createAccess(changed: () => void = () => {}, callerOf = directCaller) {
  const rules: Rules = new Set()
  const guards = new Map<string, Guard>()
  let gate: Gate | undefined
  let refusesWithoutGate = false
  return {
    rules,
    guards,
    callerOf,
    async refusal(headers: IncomingHttpHeaders) {
      if (!ruleVouchedLoginByRequestObject.has(headers)) return undefined
      try {
        for (const guard of guards.values()) await guard(deviceOf(headers))
        return undefined
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    },
    async answeredByGate(request: IncomingMessage, response: ServerResponse) {
      if (!gate && !refusesWithoutGate) return false
      try {
        if (!gate)
          throw new Error(
            'ULTIMATE_REQUIRE_GATE is set and no gate is installed. Turn the cockpit on, or correct why it did not load.',
          )
        const device = deviceOf(request.headers)
        const isAnswered = await within(
          longestGateMs,
          gate(request, response, device),
          () => new Error('checking the paired device took too long'),
        )
        if (!isAnswered && device.pairedAs !== undefined)
          pairedNameByRequestObject.set(request.headers, device.pairedAs)
        return isAnswered
      } catch (error) {
        console.error('Refused a request:', error)
        if (response.headersSent) response.destroy()
        else {
          response.writeHead(503, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          response.end(
            'Paired devices cannot be checked now. Reload in a moment. If this stays, run on the computer: bld check',
          )
        }
        return true
      }
    },
    requireGate: () => {
      refusesWithoutGate = true
    },
    refuseWithoutGuard(name: string) {
      guards.set(name, () => {
        throw new Error(
          `No device gets in now: the extension ${name}, which checks devices, is off, still loading or did not load. On the computer, put it back under extensions.enable in .ultimate/settings.json, and correct any error it shows.`,
        )
      })
    },
    setGate(next: Gate | undefined) {
      gate = next
      if (next) refusesWithoutGate = true
    },
    origins: () => [...new Set([...rules].flatMap((rule) => ('look' in rule ? [] : rule.origin)))],
    allow(rule: AccessRule | LookBeforeRefusal) {
      if ('look' in rule) {
        rules.add(rule)
        return () => void rules.delete(rule)
      }
      const url = new URL(rule.origin)
      if (!['https:', 'http:'].includes(url.protocol) || url.origin !== rule.origin)
        throw new Error('Access requires a full HTTP origin')
      rules.add(rule)
      changed()
      return () => {
        if (rules.delete(rule)) changed()
      }
    },
  }
}
export type Access = ReturnType<typeof createAccess>

const ruleVouchedLoginByRequestObject = new WeakMap<
  IncomingHttpHeaders,
  { rule: AccessRule; login: string; signedIn: boolean }
>()

export function askedAgain(request: IncomingMessage, round: object) {
  const signInWasGoodOnlyOnce = deviceOf(request.headers).signedInAt !== undefined
  if (signInWasGoodOnlyOnce) return request
  const { method, url, socket, headers } = request
  return { method, url, socket, headers: { ...headers }, round }
}

const pairedNameByRequestObject = new WeakMap<IncomingHttpHeaders, string>()

const connectionsOfOwnAccount = new WeakSet<Peer>()
const localRefusalByRequestObject = new WeakMap<IncomingHttpHeaders, string>()

export const refusalText = (headers: IncomingHttpHeaders) =>
  localRefusalByRequestObject.get(headers) ?? 'Forbidden'

export async function otherAccountRefusal(peer: Peer, port: string, callerOf = directCaller) {
  if (process.platform !== 'linux' || connectionsOfOwnAccount.has(peer)) return undefined
  try {
    const own = process.getuid?.()
    const uid = await accountOf(await callerOf(peer), Number(port))
    if (uid === undefined) throw new Error('its connection is already closed')
    if (uid !== '0' && uid !== String(own))
      return `Refused: account ${uid} opened this connection, and only account ${own}, which runs this Ultimate, or root may use its local address. Open it as that account, or at its Tailscale address.\n`
    const itsPortMayHaveANewOwner = !(await callerOf(peer))
    if (itsPortMayHaveANewOwner) throw new Error('its connection closed during the check')
    connectionsOfOwnAccount.add(peer)
    return undefined
  } catch (error) {
    return `Refused: which account opened this connection is unknown (${error instanceof Error ? error.message : String(error)}). Reload. If this stays, restart Ultimate with its service or pnpm start.\n`
  }
}

export async function admit(
  request: Pick<IncomingMessage, 'headers' | 'method' | 'url'> & { socket?: Peer; round?: object },
  port: string,
  rules: Rules,
  callerOf = directCaller,
) {
  const { host, origin } = request.headers
  const site = request.headers['sec-fetch-site']
  const anotherSitesNoCorsRequest =
    !origin &&
    (site === 'cross-site' || site === 'same-site') &&
    request.headers['sec-fetch-mode'] !== 'navigate'
  if (
    !proxied(request.headers) &&
    loopbackAuthority(host, port) &&
    (!origin || loopbackOrigin(origin, port)) &&
    !anotherSitesNoCorsRequest
  ) {
    const refusal = await otherAccountRefusal(request.socket ?? {}, port, callerOf)
    if (refusal === undefined) return true
    localRefusalByRequestObject.set(request.headers, refusal)
    return false
  }
  const destination = request.headers['sec-fetch-dest']
  const viewOnlyRootNavigation =
    (site === 'cross-site' || site === 'same-site') &&
    request.method === 'GET' &&
    (request.url === '/' || request.url?.startsWith('/?') === true) &&
    request.headers['sec-fetch-mode'] === 'navigate' &&
    (destination === 'document' || (site === 'same-site' && destination === 'iframe')) &&
    request.headers.upgrade === undefined
  if (site !== undefined && site !== 'same-origin' && site !== 'none' && !viewOnlyRootNavigation)
    return false
  const prior = ruleVouchedLoginByRequestObject.get(request.headers)
  if (prior && rules.has(prior.rule)) return true
  const caller = () => callerOf(request.socket ?? {})
  for (const rule of rules) {
    if ('look' in rule) {
      await rule.look({ headers: request.headers, caller }).catch(meansNone)
      continue
    }
    if (host !== new URL(rule.origin).host || (origin && origin !== rule.origin)) continue
    try {
      const { headers, round } = request
      const vouched = await rule.verify({ headers, caller, round })
      const login = vouched?.login
      if (typeof login === 'string' && login && rules.has(rule)) {
        ruleVouchedLoginByRequestObject.set(request.headers, {
          rule,
          login,
          signedIn: vouched?.signedIn === true,
        })
        return true
      }
    } catch (error) {
      meansNone(error)
    }
  }
  return false
}

const tailscaleCgnatAndUlaRanges = new BlockList()
tailscaleCgnatAndUlaRanges.addSubnet('100.64.0.0', 10, 'ipv4')
tailscaleCgnatAndUlaRanges.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6')

export function sourceOf(headers: IncomingHttpHeaders): UiSource {
  return {
    source:
      headers[SOURCE_HEADER] === 'agent'
        ? 'agent'
        : headers[SOURCE_HEADER] === 'app'
          ? 'app'
          : 'person',
  }
}

function zoneOf(header: string | string[] | undefined) {
  if (typeof header !== 'string' || header.length > 64 || !/^[\w+-]+(\/[\w+-]+)*$/.test(header))
    return undefined
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: header }).resolvedOptions().timeZone
  } catch (error) {
    return meansNone(error)
  }
}

export function deviceOf(headers: IncomingHttpHeaders): Device {
  const agent = headers['user-agent'] ?? ''
  const kind = /Mobi|iPhone|Android/.test(agent) ? 'phone' : 'desktop'
  const browser = /Edg\//.test(agent)
    ? 'edge'
    : /Firefox|FxiOS/.test(agent)
      ? 'firefox'
      : /Chrome|CriOS/.test(agent)
        ? 'chrome'
        : /Safari/.test(agent)
          ? 'safari'
          : 'other'
  const os = /Android/.test(agent)
    ? ' on android'
    : /iPhone|iPad|iPod/.test(agent)
      ? ' on ios'
      : /Mac OS X/.test(agent)
        ? ' on macos'
        : /Windows/.test(agent)
          ? ' on windows'
          : /CrOS/.test(agent)
            ? ' on chromeos'
            : /Linux/.test(agent)
              ? ' on linux'
              : ''
  const zone = zoneOf(headers[ZONE_HEADER])
  const pairedAs = pairedNameByRequestObject.get(headers)
  const device = {
    device: `${kind} ${browser}${os}`,
    ...(zone ? { zone } : {}),
    ...(pairedAs === undefined ? {} : { pairedAs }),
  }
  const tailnet = headers['tailscale-user-login']
  const vouched = ruleVouchedLoginByRequestObject.get(headers)
  const login = vouched?.login
  if (login && vouched.signedIn) return { ...device, login, signedInAt: vouched.rule.origin }
  if (!login || (tailnet && tailnet !== login)) return device
  const address = tailnet ? lastProxyVouchedTailnetAddress(headers['x-forwarded-for']) : undefined
  return { ...device, login, ...(address ? { address } : {}) }
}

export function writerDevice(headers: IncomingHttpHeaders): Device {
  const { login, ...device } = deviceOf(headers)
  return login && sourceOf(headers).source === 'person' ? { ...device, login } : device
}

function lastProxyVouchedTailnetAddress(header: string | string[] | undefined) {
  const address = [header ?? []].flat().join(',').split(',').at(-1)?.trim() ?? ''
  const family = isIP(address)
  if (!family) return undefined
  return tailscaleCgnatAndUlaRanges.check(address, family === 4 ? 'ipv4' : 'ipv6')
    ? address
    : undefined
}

export function proxied(headers: IncomingHttpHeaders) {
  return ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded'].some(
    (key) => headers[key] !== undefined,
  )
}

export function loopbackAuthority(authority: string | undefined, port: string) {
  if (!authority) return false
  const url = URL.parse(`http://${authority}`)
  return (
    url !== null &&
    (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.hostname.endsWith('.localhost')) &&
    (url.port || '80') === port &&
    !url.username &&
    !url.password &&
    url.pathname === '/'
  )
}
export function loopbackOrigin(origin: string, port: string) {
  const url = URL.parse(origin)
  return (
    url !== null && ['http:', 'https:'].includes(url.protocol) && loopbackAuthority(url.host, port)
  )
}
