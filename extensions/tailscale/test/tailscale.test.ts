import { chmod, cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { Agent, createServer as createHttpServer, get } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import tailscale, { actions } from '../server.ts'
import type { JsonObject } from '@earendil-works/pi-durable'
import type { Status } from '../api.ts'
import { admit, createAccess, deviceOf } from '../../../server/request-security.ts'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { createServer } from '../../../server/main.ts'
import type { AccessRule } from '../../../server/request-security.ts'
import { projectHome } from '../../../lib/project-paths.ts'
import {
  copyApis,
  linkDependencies,
  post,
  temp,
  until,
  createTestExtensionHost,
} from '../../../test/helpers.ts'

// The host's own macOS app is the default CLI's fallback: hide it, so "not installed" holds on a Mac with Tailscale too.
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...fs,
    access: (path: string, mode?: number) =>
      hasMacApp && path.startsWith('/Applications/Tailscale.app/')
        ? Promise.resolve()
        : path.startsWith('/Applications/Tailscale.app/')
          ? Promise.reject(Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' }))
          : fs.access(path, mode),
    readFile: (path: string, options: BufferEncoding) =>
      path === '/proc/net/tcp'
        ? connectionsAnd(fs.readFile(path, options))
        : fs.readFile(path, options),
  }
})

const end = (port: number) => `0100007F:${port.toString(16).toUpperCase().padStart(4, '0')}`
const connection = (from: number, to: number, uid: number, state = '01', inode = 77) =>
  `   0: ${end(from)} ${end(to)} ${state} 00000000:00000000 00:00000000 00000000  ${uid}        0 ${inode} 1\n`
const caller = { address: '127.0.0.1', port: 50000 }
const socket = { remoteAddress: caller.address, remotePort: caller.port }
let connections = connection(caller.port, 4747, 0)
const connectionsAnd = async (real: Promise<string>) => connections + (await real.catch(() => ''))

let hasMacApp = false
afterEach(() => void (hasMacApp = false))
const service = '/system.slice/tailscaled.service'
let cgroup = service
afterEach(() => void (cgroup = service))
vi.mock('../../../lib/exec.ts', async (importOriginal) => {
  const { exec } = await importOriginal<typeof import('../../../lib/exec.ts')>()
  return {
    exec: ((file, args, options) =>
      file === '/usr/bin/ss'
        ? Promise.resolve({
            stdout: `0 0 127.0.0.1:1 127.0.0.1:2 cgroup:${cgroup}  \n`,
            stderr: '',
          })
        : exec(
            file.startsWith('/Applications/') ? 'tailscale' : file,
            args,
            options,
          )) as typeof exec,
  }
})
vi.mock('../../../lib/root-program.ts', () => ({
  rootProgram: async (path: string) =>
    path === '/usr/bin/tailscale' ? join(process.env.PATH!.split(':')[0], 'tailscale') : path,
}))

const closes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closes.splice(0)) await close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
const node = {
  BackendState: 'Running',
  Self: { DNSName: 'den.example.ts.net.', UserID: 7 },
  User: { '7': { LoginName: 'owner@example.com' } },
  CertDomains: ['den.example.ts.net'],
}
async function fixture(scenario: Record<string, unknown> = {}) {
  const home = await temp()
  await mkdir(join(home, '.ultimate'))
  const config = join(home, 'config.json')
  const log = join(home, 'argv.jsonl')
  await writeFile(config, JSON.stringify({ node, serve: {}, ...scenario }))
  const script = join(home, 'tailscale')
  await writeFile(
    script,
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
const config = JSON.parse(fs.readFileSync(${JSON.stringify(config)}, 'utf8'));
if (config.macApp && process.env.TAILSCALE_BE_CLI !== '1' && !process.env.TERM) { console.log('The Tailscale GUI failed to start: Cannot run Tailscale GUI. Another instance is already running.'); process.exit(0); }
if (config.error && (!config.errorOn || args.join(' ') === config.errorOn)) { console.error(config.error); process.exit(1); }
if (args[0] === 'status') console.log(config.statusJson ?? JSON.stringify(config.node));
else if (args.join(' ') === 'debug prefs') console.log(config.prefs ?? '{}');
else if (args.join(' ') === 'serve status --json') console.log(JSON.stringify(config.serve));
else if (args[0] === 'serve') {
  const port = args.find(arg => arg.startsWith('--https=')).split('=')[1];
  const authority = 'den.example.ts.net:' + port;
  config.serve.Web ??= {}; config.serve.TCP ??= {};
  if (args.includes('off')) { delete config.serve.Web[authority]; delete config.serve.TCP[port]; }
  else { config.serve.Web[authority] = { Handlers: { '/': { Proxy: args.at(-1) } } }; config.serve.TCP[port] = { HTTPS: true }; }
  fs.writeFileSync(${JSON.stringify(config)}, JSON.stringify(config));
}
`,
  )
  await chmod(script, 0o755)
  // This file runs its own stub CLI from PATH, not the missing one test/setup.ts names for every other server.
  // macOS identifies the core with ps, so /bin stays on PATH; it holds no tailscale.
  vi.stubEnv('TAILSCALE_COMMAND', undefined)
  vi.stubEnv('PATH', process.platform === 'darwin' ? `${home}:/bin` : home)
  const invocations = async () => {
    try {
      return (await readFile(log, 'utf8'))
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[])
    } catch {
      return []
    }
  }
  const live = new Set<string>()
  // Without `serverHome` it is the project's own server, on the project's default home.
  async function instance(
    projectRoot = '/project/a',
    localPort = 4747,
    serverHome = projectHome(projectRoot, home),
    settings: JsonObject = {},
  ) {
    const url = `http://127.0.0.1:${localPort}`
    live.add(url)
    const openers: (() => Promise<void>)[] = []
    const cleanups: (() => Promise<void>)[] = []
    const notices: string[] = []
    const access = createAccess()
    const host = createTestExtensionHost({
      userHome: home,
      home: serverHome,
      projectRoot,
      projectSettings: async () => settings,
      projects: async () => [...live].map((liveUrl) => ({ running: { url: liveUrl } })),
      access,
      notice: (message: string) => notices.push(message),
      system: () => ({ process: { url: `http://127.0.0.1:${localPort}` } }),
      onOpen: (fn: () => Promise<void>) => openers.push(fn),
      onClose: (fn: () => Promise<void>) => cleanups.push(fn),
      implement: () => {},
      want: () => undefined,
    })
    tailscale(host)
    let closed = false
    const close = async () => {
      if (closed) return
      closed = true
      for (const fn of cleanups) await fn()
      live.delete(url)
    }
    closes.push(close)
    await Promise.all(openers.map((fn) => fn()))
    return {
      host,
      notices,
      access,
      close,
      status: async () =>
        (await actions.status(null, { host } as Parameters<typeof actions.status>[1])) as Status,
    }
  }
  return { home, config, invocations, instance }
}

async function repo(home: string) {
  const root = join(home, 'repo')
  await mkdir(join(root, 'web'), { recursive: true })
  await mkdir(join(root, '.ultimate'), { recursive: true })
  await cp(resolve('extensions/tailscale'), join(root, 'extensions/tailscale'), { recursive: true })
  await cp(resolve('lib'), join(root, 'lib'), { recursive: true })
  await copyApis(root)
  await linkDependencies(root)
  await writeFile(
    join(root, 'vite.config.ts'),
    "export default { root: 'web', optimizeDeps: { noDiscovery: true } }",
  )
  await writeFile(join(root, 'web/index.html'), '<html>Preview</html>')
  await writeFile(
    join(root, '.ultimate/settings.json'),
    '{"extensions":{"enable":["tailscale"]},"tailscale":{"allow":["project-attacker"]}}',
  )
  new ProjectTrustStore(join(home, '.ultimate')).set(root, true)
  return root
}

it('starts on a project enable, takes the allowlist only from user settings, keeps serving through settings writes and tears down when disabled', async () => {
  const f = await fixture()
  const root = await repo(f.home)
  const server = await createServer({
    ultimateRoot: root,
    projectRoot: root,
    userHome: f.home,
    home: join(f.home, 'state'),
    port: 0,
  })
  closes.push(async () => {
    await server.vite.watcher.close()
    await server.close()
  })
  const status = async () =>
    (await post(server, '/api/extensions/tailscale/actions/status', { args: null })).data
      .result as Status
  expect(await status()).toMatchObject({ state: 'ready', allow: ['owner@example.com'] })
  expect(server.system.current().access.origins).toHaveLength(1)
  await writeFile(
    join(f.home, '.ultimate/settings.json'),
    '{"tailscale":{"allow":["changed@example.com"]}}',
  )
  await until(async () => (await status()).allow.includes('changed@example.com'))
  // Toggling an extension in Settings writes settings.json and reloads; that used to reinstall tailscale and cut the
  // tailnet response of the toggle itself ("Failed to fetch").
  await writeFile(
    join(f.home, '.ultimate/settings.json'),
    '{"tailscale":{"allow":["changed@example.com"]},"extensions":{"disable":["unrelated"]}}',
  )
  await until(async () =>
    (await server.extensions.info.diagnostics()).includes('Unknown extension: unrelated'),
  )
  expect((await f.invocations()).filter((args) => args.includes('off'))).toHaveLength(0)
  expect(server.system.current().access.origins).toHaveLength(1)
  await writeFile(join(root, '.ultimate/settings.json'), '{}')
  await until(
    () => server.extensions.info().find((entry) => entry.name === 'tailscale')?.enabled === false,
  )
  await until(
    async () => (await f.invocations()).filter((args) => args.includes('off')).length === 1,
  )
  await until(() => server.system.current().access.origins.length === 0)
})

it('serves, verifies the owner login by default, and tears down only its port', async () => {
  const f = await fixture()
  const app = await f.instance()
  expect(await app.status()).toEqual({
    state: 'ready',
    url: 'https://den.example.ts.net:4747',
    allow: ['owner@example.com'],
    owner: 'owner@example.com',
  })
  const rule = [...app.access.rules][0] as AccessRule
  expect(
    await rule.verify({
      headers: { 'tailscale-user-login': 'owner@example.com' },
      caller: async () => caller,
    }),
  ).toEqual({
    login: 'owner@example.com',
  })
  expect(
    await rule.verify({
      headers: { 'tailscale-user-login': 'shared@example.com' },
      caller: async () => caller,
    }),
  ).toBeUndefined()
  expect(await rule.verify({ headers: {}, caller: async () => caller })).toBeUndefined()
  expect(await f.invocations()).toContainEqual([
    'serve',
    '--bg',
    '--yes',
    '--https=4747',
    'http://127.0.0.1:4747',
  ])
  await app.close()
  expect(app.access.origins()).toEqual([])
  expect(await f.invocations()).toContainEqual(['serve', '--https=4747', 'off'])
  expect(
    JSON.parse(await readFile(join(f.home, '.ultimate/tailscale.json'), 'utf8')).ports,
  ).toEqual({ '/project/a': { port: 4747, owner: expect.stringMatching(/^\d+:/) } })
})
it.each([
  { name: 'absent', users: {} },
  { name: 'present', users: { '9007199254740992': { LoginName: 'decoy@example.com' } } },
])(
  'preserves a raw 64-bit owner ID and rejects other logins (rounded-key decoy: $name)',
  async ({ users: decoy }) => {
    const users = {
      '9007199254740993': { LoginName: 'owner@example.com' },
      ...decoy,
    }
    const f = await fixture({
      // Keep the numeric token raw: parsing/stringifying it in the fixture would round it first.
      statusJson: `{
        "BackendState": "Running",
        "Self": { "DNSName": "den.example.ts.net.", "UserID": 9007199254740993 },
        "User": ${JSON.stringify(users)},
        "CertDomains": ["den.example.ts.net"]
      }`,
    })
    const app = await f.instance()
    expect(await app.status()).toEqual({
      state: 'ready',
      url: 'https://den.example.ts.net:4747',
      allow: ['owner@example.com'],
      owner: 'owner@example.com',
    })
    const rule = [...app.access.rules][0] as AccessRule
    expect(
      await rule.verify({
        headers: { 'tailscale-user-login': 'owner@example.com' },
        caller: async () => caller,
      }),
    ).toEqual({
      login: 'owner@example.com',
    })
    for (const login of ['decoy@example.com', 'shared@example.com'])
      expect(
        await rule.verify({
          headers: { 'tailscale-user-login': login },
          caller: async () => caller,
        }),
      ).toBeUndefined()
    expect(await rule.verify({ headers: {}, caller: async () => caller })).toBeUndefined()
  },
)
// Seen in a security review: a local script that sent Serve's headers itself was taken for the owner.
it('admits a login only on an open connection that root holds, whatever headers a local program sends', async () => {
  const f = await fixture()
  const app = await f.instance()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const admitted = await admit(request, '4747', app.access.rules)
    response.end(JSON.stringify({ admitted, login: deviceOf(request.headers).login ?? null }))
  }
  const http = createHttpServer((request, response) => {
    answer(request, response).catch((error: Error) => response.destroy(error))
  })
  await new Promise<void>((listening) => http.listen(0, '127.0.0.1', listening))
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  closes.push(async () => {
    agent.destroy()
    await new Promise((closed) => http.close(closed))
  })
  const ports: number[] = []
  const send = (table: (from: number) => string, upgrade?: string) =>
    new Promise((answered, reject) => {
      const forged = get(
        {
          port: (http.address() as AddressInfo).port,
          host: '127.0.0.1',
          agent,
          headers: {
            host: 'den.example.ts.net:4747',
            'x-forwarded-for': '100.64.0.2',
            'tailscale-user-login': 'owner@example.com',
            ...(upgrade ? { connection: 'Upgrade', upgrade } : {}),
          },
        },
        (response) => {
          let body = ''
          response.setEncoding('utf8')
          response.on('data', (chunk: string) => (body += chunk))
          response.on('end', () => answered(JSON.parse(body)))
        },
      )
      forged.on('error', reject)
      forged.on('socket', (used) => {
        const place = () => {
          ports.push(used.localPort!)
          connections = table(used.localPort!)
        }
        if (used.connecting) used.once('connect', place)
        else place()
      })
    })
  const refused = { admitted: false, login: null }
  expect(await send((from) => connection(from, 4747, 0))).toEqual({
    admitted: true,
    login: 'owner@example.com',
  })
  expect(await send((from) => connection(from, 4747, 1000))).toEqual(refused)
  expect(new Set(ports).size).toBe(1)
  expect(await send((from) => connection(from, 4747, 1000), 'websocket')).toEqual(refused)
  expect(await send(() => '')).toEqual(refused)
  // The kernel lists a socket its program already closed as root's.
  expect(await send((from) => connection(from, 4747, 0, '05', 0))).toEqual(refused)
  // Root in a container on the host's network is not tailscaled; a cgroup's name may contain the real one.
  for (cgroup of [
    '/system.slice/docker-1f.scope',
    `${service}/child`,
    `/user.slice/x cgroup:${service}`,
    'unreachable:2f',
  ])
    expect(await send((from) => connection(from, 4747, 0))).toEqual(refused)
  cgroup = service
  // Another loopback address may use the same port number as tailscaled's own connection.
  connections = connection(caller.port, 4747, 0)
  const elsewhere = {
    socket: { ...socket, remoteAddress: '127.0.0.2' },
    headers: {
      host: 'den.example.ts.net:4747',
      'x-forwarded-for': '100.64.0.2',
      'tailscale-user-login': 'owner@example.com',
    },
  }
  expect(await admit(elsewhere, '4747', app.access.rules)).toBe(false)
  expect(app.notices.at(-1)).toContain('Refused a Tailscale login')
})
it('assigns distinct stable ports to two projects even when local ports change', async () => {
  const f = await fixture()
  const first = await f.instance('/project/a', 4747)
  const second = await f.instance('/project/b', 4747)
  expect((await first.status()).url).toBe('https://den.example.ts.net:4747')
  expect((await second.status()).url).toBe('https://den.example.ts.net:4748')
  await first.close()
  await second.close()
  const restarted = await f.instance('/project/a', 4750)
  const restartedB = await f.instance('/project/b', 4751)
  expect((await restarted.status()).url).toBe('https://den.example.ts.net:4747')
  expect((await restartedB.status()).url).toBe('https://den.example.ts.net:4748')
  expect(await f.invocations()).toContainEqual([
    'serve',
    '--bg',
    '--yes',
    '--https=4747',
    'http://127.0.0.1:4750',
  ])
})
it('replaces a stale own loopback mapping and leaves foreign mappings untouched', async () => {
  const serve = {
    TCP: { '443': { HTTPS: true }, '4747': { HTTPS: true } },
    Web: {
      'den.example.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:38886' } } },
      'den.example.ts.net:4747': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4790' } } },
    },
  }
  const f = await fixture({ serve })
  await writeFile(
    join(f.home, '.ultimate/tailscale.json'),
    JSON.stringify({ ports: { '/project/a': { port: 4747, owner: `${process.pid}:previous` } } }),
  )
  const app = await f.instance('/project/a', 4750)
  expect((await app.status()).state).toBe('ready')
  await app.close()
  expect((await f.invocations()).filter((args) => args.some((arg) => arg.includes('443')))).toEqual(
    [],
  )
})
it('skips foreign ports for new projects and refuses foreign targets on existing assignments', async () => {
  const serve = {
    TCP: { '4747': { HTTPS: true } },
    Web: {
      'den.example.ts.net:4747': { Handlers: { '/': { Proxy: 'http://foreign.example:9000' } } },
    },
  }
  const f = await fixture({ serve })
  const newApp = await f.instance('/project/new')
  expect((await newApp.status()).url).toBe('https://den.example.ts.net:4748')
  await newApp.close()
  await writeFile(
    join(f.home, '.ultimate/tailscale.json'),
    JSON.stringify({ ports: { '/project/a': { port: 4747, owner: `${process.pid}:previous` } } }),
  )
  const app = await f.instance()
  expect(await app.status()).toMatchObject({
    state: 'port-conflict',
    hint: expect.stringContaining('foreign mapping'),
  })
  await app.close()
  expect((await f.invocations()).filter((args) => args.includes('--https=4747'))).toEqual([])
})
it('reports a missing DNS name on a running daemon as a metadata error', async () => {
  const f = await fixture({ node: { ...node, Self: { UserID: 7 } } })
  const app = await f.instance()
  expect(await app.status()).toMatchObject({
    state: 'error',
    hint: expect.stringContaining('MagicDNS'),
  })
  expect(app.access.origins()).toEqual([])
  expect(await f.invocations()).toEqual([['status', '--json']])
})
// Seen on a Mac where Ultimate starts at login: without a terminal, the app's bundled binary tried to open its GUI
// and printed that instead of status JSON.
it('serves at login on a Mac by asking the app binary for its CLI', async () => {
  const f = await fixture({ macApp: true })
  vi.stubEnv('TERM', undefined)
  vi.stubEnv('TAILSCALE_BE_CLI', undefined)
  const app = await f.instance()
  expect(await app.status()).toMatchObject({
    state: 'ready',
    url: 'https://den.example.ts.net:4747',
  })
  expect(process.env.TAILSCALE_BE_CLI).toBeUndefined()
})
// Seen after a reboot: tailscaled reported Running before its status listed the owner's login.
it('admits the owner once status reports the login it lacked at start', async () => {
  const f = await fixture({ node: { ...node, User: {} } })
  const app = await f.instance()
  const request = {
    method: 'GET',
    url: '/',
    socket,
    headers: {
      host: 'den.example.ts.net:4747',
      'x-forwarded-for': '100.64.0.1',
      'tailscale-user-login': 'owner@example.com',
    },
  }
  expect(await app.status()).toMatchObject({ state: 'ready', allow: [], hint: /owner login/ })
  expect(await admit(request, '4747', app.access.rules)).toBe(false)
  const config = JSON.parse(await readFile(f.config, 'utf8'))
  await writeFile(f.config, JSON.stringify({ ...config, node }))
  expect(await admit(request, '4747', app.access.rules)).toBe(true)
  expect(await app.status()).toEqual({
    state: 'ready',
    url: 'https://den.example.ts.net:4747',
    allow: ['owner@example.com'],
    owner: 'owner@example.com',
  })
})
it('admits a listed login while the owner is unknown, then names the owner once status lists it', async () => {
  const f = await fixture({ node: { ...node, User: {} } })
  await writeFile(
    join(f.home, '.ultimate', 'settings.json'),
    JSON.stringify({ tailscale: { allow: ['owner@example.com', 'guest@example.com'] } }),
  )
  const app = await f.instance()
  const request = (login: string) => ({
    method: 'GET',
    url: '/',
    socket,
    headers: {
      host: 'den.example.ts.net:4747',
      'x-forwarded-for': '100.64.0.1',
      'tailscale-user-login': login,
    },
  })
  const config = JSON.parse(await readFile(f.config, 'utf8'))
  await writeFile(f.config, JSON.stringify({ ...config, error: 'status failed' }))
  expect(await admit(request('guest@example.com'), '4747', app.access.rules)).toBe(true)
  expect((await app.status()).owner).toBeUndefined()
  await writeFile(f.config, JSON.stringify({ ...config, node }))
  expect(await admit(request('owner@example.com'), '4747', app.access.rules)).toBe(true)
  expect(await app.status()).toMatchObject({
    allow: ['owner@example.com', 'guest@example.com'],
    owner: 'owner@example.com',
  })
})
it.each([
  [{ node: { ...node, CertDomains: [] } }, 'https-disabled', 'admin console'],
  [
    {
      error: 'Access denied: not operator',
      errorOn: 'serve --bg --yes --https=4747 http://127.0.0.1:4747',
    },
    'not-operator',
    'sudo tailscale set --operator=$USER',
  ],
])('reports actionable failure states (%s)', async (scenario, state, hint) => {
  const f = await fixture(scenario)
  const app = await f.instance()
  expect(await app.status()).toMatchObject({ state, hint: expect.stringContaining(hint) })
  expect(app.access.origins()).toEqual([])
  await app.close()
  expect((await f.invocations()).filter((args) => args.includes('off'))).toEqual([])
})
it('retries a failed start on request, one start at a time, and does nothing once ready', async () => {
  const f = await fixture({ node: { ...node, CertDomains: [] } })
  const app = await f.instance()
  expect((await app.status()).state).toBe('https-disabled')
  const config = JSON.parse(await readFile(f.config, 'utf8'))
  await writeFile(f.config, JSON.stringify({ ...config, node }))
  const retry = async () =>
    (await actions.retry(null, { host: app.host } as Parameters<typeof actions.retry>[1])) as Status
  const [first, second] = await Promise.all([retry(), retry()])
  expect(first).toEqual({
    state: 'ready',
    url: 'https://den.example.ts.net:4747',
    allow: ['owner@example.com'],
    owner: 'owner@example.com',
  })
  expect(second).toEqual(first)
  expect((await f.invocations()).filter((args) => args.includes('--bg'))).toHaveLength(1)
  expect(await retry()).toEqual(first)
  expect((await f.invocations()).filter((args) => args.includes('--bg'))).toHaveLength(1)
})
it('publishes by itself once Tailscale comes up, telling a problem once, and leaves a person’s decision alone', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => void vi.useRealTimers())
  const f = await fixture({ node: { BackendState: 'NoState' } })
  const a = await f.instance()
  const looks = async () => (await f.invocations()).filter(([verb]) => verb === 'status').length
  const lookAfter = async (ms: number, state: string) => {
    const before = await looks()
    await vi.advanceTimersByTimeAsync(ms - 1)
    expect(await looks()).toBe(before)
    await vi.advanceTimersByTimeAsync(1)
    await until(async () => (await looks()) > before && (await a.status()).state === state, 5000)
  }
  for (let failure = 1; failure <= 10; failure++) await lookAfter(30_000, 'not-running')
  await lookAfter(300_000, 'not-running')
  expect(a.notices).toHaveLength(1)
  await writeFile(f.config, JSON.stringify({ node, serve: {} }))
  await lookAfter(300_000, 'ready')
  const checkAgain = () =>
    actions.retry(null, { host: a.host } as Parameters<typeof actions.retry>[1])
  await checkAgain()
  expect(vi.getTimerCount()).toBe(0)
  await writeFile(f.config, JSON.stringify({ node, serve: {}, error: 'failed to connect' }))
  await checkAgain()
  expect((await a.status()).state).toBe('not-running')
  expect(vi.getTimerCount()).toBe(0)
  await writeFile(f.config, JSON.stringify({ node, serve: {}, error: 'access denied' }))
  const b = await f.instance('/project/b', 4748)
  expect((await b.status()).state).toBe('not-operator')
  expect(vi.getTimerCount()).toBe(0)
})

it('treats a missing TAILSCALE_COMMAND as not installed, never falling back to another CLI', async () => {
  const f = await fixture()
  // The stub on PATH would publish; a named but missing CLI must win over it and over the macOS app.
  vi.stubEnv('TAILSCALE_COMMAND', join(f.home, 'missing-tailscale'))
  const app = await f.instance()
  expect(await app.status()).toMatchObject({ state: 'not-installed' })
  expect(app.notices).toEqual([])
  expect(await f.invocations()).toEqual([])
})
it('reports not installed quietly without attempting Serve', async () => {
  const f = await fixture()
  vi.stubEnv('PATH', join(f.home, 'missing'))
  const app = await f.instance()
  expect(await app.status()).toMatchObject({
    state: 'not-installed',
    hint: expect.stringContaining('Install Tailscale'),
  })
  expect(app.notices).toEqual([])
  expect(await f.invocations()).toEqual([])
})
it('hands ownership to an overlapping successor and does not remove foreign replacements', async () => {
  const f = await fixture()
  const old = await f.instance('/project/a', 4747)
  const next = await f.instance('/project/a', 4750)
  await old.close()
  expect((await f.invocations()).filter((args) => args.includes('off'))).toHaveLength(0)
  const config = JSON.parse(await readFile(f.config, 'utf8'))
  expect(config.serve.Web['den.example.ts.net:4747'].Handlers['/'].Proxy).toBe(
    'http://127.0.0.1:4750',
  )
  config.serve.Web['den.example.ts.net:4747'].Handlers['/'].Proxy = 'http://foreign.example:9000'
  await writeFile(f.config, JSON.stringify(config))
  await next.close()
  expect((await f.invocations()).filter((args) => args.includes('off'))).toHaveLength(0)
})
it('recovers dead registry owners and leaves unowned mappings intact', async () => {
  const f = await fixture({
    serve: {
      Web: {
        'den.example.ts.net:4748': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4998' } } },
        'den.example.ts.net:4749': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4999' } } },
      },
    },
  })
  await writeFile(
    join(f.home, '.ultimate/tailscale.json'),
    JSON.stringify({ ports: { '/dead': { port: 4748, owner: '2147483647:dead' } } }),
  )
  await writeFile(
    join(f.home, '.ultimate/tailscale.json.lock'),
    JSON.stringify({ pid: 2147483647 }),
  )
  const app = await f.instance()
  expect((await app.status()).state).toBe('ready')
  expect(await f.invocations()).toContainEqual(['serve', '--https=4748', 'off'])
  expect((await f.invocations()).filter((args) => args.includes('--https=4749'))).toEqual([])
})
it('keeps a live preview owner absent from the project supervisor list', async () => {
  const f = await fixture({
    serve: {
      Web: { 'den.example.ts.net:4748': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4998' } } } },
    },
  })
  await writeFile(
    join(f.home, '.ultimate/tailscale.json'),
    JSON.stringify({ ports: { '/preview': { port: 4748, owner: `${process.pid}:preview` } } }),
  )
  const app = await f.instance()
  expect((await app.status()).state).toBe('ready')
  expect((await f.invocations()).filter((args) => args.includes('--https=4748'))).toEqual([])
})
// The den outage: a scratch server of the live project, started on its own home without ULTIMATE_INSTANCE_OWNER,
// took the project's registration and removed the live mapping when it stopped, while the live server said ready.
it('keeps the live mapping through a scratch server of the same project, and Check again restores a lost one', async () => {
  const f = await fixture()
  const registry = async () =>
    JSON.parse(await readFile(join(f.home, '.ultimate/tailscale.json'), 'utf8')).ports
  const proxy = async () =>
    JSON.parse(await readFile(f.config, 'utf8')).serve.Web['den.example.ts.net:4747']?.Handlers['/']
      .Proxy
  const live = await f.instance('/project/a', 4747)
  // What a scratch started from an agent's shell inherits; only its home is its own.
  vi.stubEnv('ULTIMATE_SUPERVISED', '1')
  vi.stubEnv('ULTIMATE_PROJECT', '/project/a')
  vi.stubEnv('ULTIMATE_PUBLIC_URL', 'http://127.0.0.1:4747')
  const scratch = await f.instance('/project/a', 4799, '/tmp/scratch-home')
  expect((await scratch.status()).url).toBe('https://den.example.ts.net:4799')
  expect(await registry()).toMatchObject({
    '/project/a': { port: 4747 },
    '/tmp/scratch-home': { port: 4799, temporary: true },
  })
  await scratch.close()
  expect(Object.keys(await registry())).toEqual(['/project/a'])
  expect(await proxy()).toBe('http://127.0.0.1:4747')
  expect((await f.invocations()).filter((args) => args.includes('--https=4747'))).toHaveLength(1)

  // The state an earlier scratch left behind: the mapping gone, the registration owned by a dead process.
  const config = JSON.parse(await readFile(f.config, 'utf8'))
  delete config.serve.Web['den.example.ts.net:4747']
  delete config.serve.TCP['4747']
  await writeFile(f.config, JSON.stringify(config))
  await writeFile(
    join(f.home, '.ultimate/tailscale.json'),
    JSON.stringify({ ports: { '/project/a': { port: 4747, owner: '2147483647:scratch' } } }),
  )
  expect((await live.status()).state).toBe('ready')
  const checked = (await actions.retry(null, { host: live.host } as Parameters<
    typeof actions.retry
  >[1])) as Status
  expect(checked).toMatchObject({ state: 'ready', url: 'https://den.example.ts.net:4747' })
  expect(await proxy()).toBe('http://127.0.0.1:4747')
  expect((await registry())['/project/a'].owner).toMatch(new RegExp(`^${process.pid}:`))
  expect(live.access.origins()).toEqual(['https://den.example.ts.net:4747'])

  // A check that fails once shows the failure; the next one finds the mapping standing and shows it ready again.
  const retry = async () =>
    (await actions.retry(null, { host: live.host } as Parameters<
      typeof actions.retry
    >[1])) as Status
  const healthy = await readFile(f.config, 'utf8')
  await writeFile(
    f.config,
    JSON.stringify({ ...JSON.parse(healthy), error: 'boom', errorOn: 'serve status --json' }),
  )
  expect((await retry()).state).toBe('error')
  await writeFile(f.config, healthy)
  expect(await retry()).toEqual(checked)
})
it('publishes a preview and frees its port when it ends', async () => {
  const f = await fixture()
  const preview = await f.instance('/project/a', 4800, '/tmp/preview')
  expect(await preview.status()).toMatchObject({
    state: 'ready',
    url: 'https://den.example.ts.net:4800',
    allow: ['owner@example.com'],
  })
  expect(
    (await f.invocations()).some(
      (args) => args.includes('--https=4800') && args.includes('http://127.0.0.1:4800'),
    ),
  ).toBe(true)
  await preview.close()
  expect(await f.invocations()).toContainEqual(['serve', '--https=4800', 'off'])
  expect(
    JSON.parse(await readFile(join(f.home, '.ultimate/tailscale.json'), 'utf8')).ports,
  ).toEqual({})
})
it('drops the entry of a preview that died without closing', async () => {
  const f = await fixture({
    serve: {
      Web: { 'den.example.ts.net:4800': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4998' } } } },
    },
  })
  await writeFile(
    join(f.home, '.ultimate/tailscale.json'),
    JSON.stringify({
      ports: { '/tmp/gone': { port: 4800, owner: '2147483647:gone', temporary: true } },
    }),
  )
  const app = await f.instance()
  expect((await app.status()).state).toBe('ready')
  expect(await f.invocations()).toContainEqual(['serve', '--https=4800', 'off'])
  expect(
    Object.keys(JSON.parse(await readFile(join(f.home, '.ultimate/tailscale.json'), 'utf8')).ports),
  ).toEqual(['/project/a'])
})
it('reports failed teardown without throwing and classifies filesystem failures as errors', async () => {
  const f = await fixture()
  const app = await f.instance()
  const config = JSON.parse(await readFile(f.config, 'utf8'))
  config.error = 'off failed'
  config.errorOn = 'serve --https=4747 off'
  await writeFile(f.config, JSON.stringify(config))
  await expect(app.close()).resolves.toBeUndefined()
  expect(await app.status()).toMatchObject({
    state: 'error',
    hint: expect.stringContaining('Could not remove'),
  })
  await writeFile(join(f.home, '.ultimate/tailscale.json'), '{permission denied')
  const invalid = await f.instance('/new', 4751)
  expect((await invalid.status()).state).toBe('error')
})

const authority = 'den.example.ts.net:8450'
const published = (
  handlers: Record<string, { Proxy: string }> = { '/': { Proxy: 'http://127.0.0.1:4747' } },
  more = {},
) => ({
  serve: {
    TCP: { '8450': { HTTPS: true } },
    Web: { [authority]: { Handlers: handlers } },
    ...more,
  },
})
const administrators = (f: Awaited<ReturnType<typeof fixture>>) =>
  f.instance('/project/a', 4747, undefined, { tailscale: { port: 8450 } })
const readOnly = ['status --json', 'serve status --json', 'debug prefs']
const publish = 'sudo tailscale serve --bg --https=8450 http://127.0.0.1:4747'

it.each([
  ['missing', { serve: {} }, 'not-published', publish],
  ['another target', published({ '/': { Proxy: 'http://127.0.0.1:9' } }), 'not-published', publish],
  [
    'an extra path',
    published({ '/': { Proxy: 'http://127.0.0.1:4747' }, '/v1': { Proxy: 'http://127.0.0.1:9' } }),
    'port-conflict',
    '/v1',
  ],
  [
    'Funnel',
    published(undefined, { AllowFunnel: { [authority]: true } }),
    'not-published',
    publish,
  ],
  [
    'an operator',
    { ...published(), prefs: JSON.stringify({ OperatorUser: userInfo().username }) },
    'is-operator',
    'sudo tailscale set --operator=',
  ],
])(
  'refuses an administrator’s port with %s, and changes nothing',
  async (_name, scenario, state, hint) => {
    const f = await fixture(scenario)
    const app = await administrators(f)
    expect(await app.status()).toMatchObject({ state, hint: expect.stringContaining(hint) })
    expect(app.access.origins()).toEqual([])
    await app.close()
    for (const args of await f.invocations()) expect(readOnly).toContain(args.join(' '))
  },
)

it('uses an administrator’s port only while it leads here, and neither it nor another Ultimate changes it', async () => {
  const f = await fixture(published())
  vi.stubEnv('TAILSCALE_COMMAND', '/a/planted/tailscale')
  const app = await administrators(f)
  vi.stubEnv('TAILSCALE_COMMAND', undefined)
  const url = `https://${authority}`
  expect(await app.status()).toMatchObject({ state: 'ready', url })
  const request = () => ({
    socket,
    headers: { host: authority, 'tailscale-user-login': 'owner@example.com' },
  })
  const write = (scenario: object) =>
    writeFile(f.config, JSON.stringify({ node, ...published(), ...scenario }))
  const reads = async () =>
    (await f.invocations()).filter((args) => args.join(' ') === 'serve status --json').length
  const before = await reads()
  const both = [1, 2].map(() => admit(request(), '4747', app.access.rules))
  expect(await Promise.all(both)).toEqual([true, true])
  expect(await reads()).toBe(before + 2)
  await write(published({ '/': { Proxy: 'http://127.0.0.1:9' } }))
  expect(await admit(request(), '4747', app.access.rules)).toBe(false)
  expect(await app.status()).toMatchObject({ state: 'not-published' })
  await write({ prefs: JSON.stringify({ OperatorUser: userInfo().username }) })
  expect(await admit(request(), '4747', app.access.rules)).toBe(false)
  await write({ prefs: 'not JSON' })
  expect(await admit(request(), '4747', app.access.rules)).toBe(false)
  await write({})
  expect(await admit(request(), '4747', app.access.rules)).toBe(true)
  expect(await app.status()).toMatchObject({ state: 'ready', url })
  await app.close()
  for (const args of await f.invocations()) expect(readOnly).toContain(args.join(' '))

  const registry = join(f.home, '.ultimate/tailscale.json')
  const { ports } = JSON.parse(await readFile(registry, 'utf8'))
  ports['/project/a'].owner = '999999999:gone'
  await writeFile(registry, JSON.stringify({ ports }))
  const other = await f.instance('/project/b', 4751)
  expect((await other.status()).state).toBe('ready')
  await other.close()
  expect(JSON.parse(await readFile(f.config, 'utf8')).serve.Web).toHaveProperty([authority])
})

const asking = (app: Awaited<ReturnType<typeof administrators>>) => (login: string) =>
  admit(
    { socket, headers: { host: authority, 'tailscale-user-login': login } },
    '4747',
    app.access.rules,
  )

it('opens to its owner once an administrator publishes the port while it runs, and looks for no one else', async () => {
  const f = await fixture()
  const app = await administrators(f)
  const from = asking(app)
  const owner = () => from('owner@example.com')
  const calls = async () => (await f.invocations()).length
  const before = await calls()
  const started = performance.now()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(started + 10_000)
  expect(await from('stranger@example.com')).toBe(false)
  cgroup = '/user.slice/other.service'
  expect(await owner()).toBe(false)
  cgroup = service
  const headers = { host: 'den.example.ts.net', 'tailscale-user-login': 'owner@example.com' }
  expect(await admit({ socket, headers }, '4747', app.access.rules)).toBe(false)
  expect(await calls()).toBe(before)
  expect(await Promise.all([owner(), owner()])).toEqual([false, false])
  expect(await calls()).toBe(before + 3)
  await writeFile(f.config, JSON.stringify({ node, ...published() }))
  expect(await owner()).toBe(false)
  expect(await calls()).toBe(before + 3)
  expect(app.access.origins()).toEqual([])
  clock.mockReturnValue(started + 14_000)
  expect(await owner()).toBe(true)
  expect(app.access.origins()).toEqual([`https://${authority}`])
  await writeFile(f.config, JSON.stringify({ node, serve: {} }))
  expect(await owner()).toBe(false)
})

it.each([
  ['is down', { node: { BackendState: 'Stopped' } }],
  ['does not answer', { error: 'failed to connect to local tailscaled' }],
  ['has no certificates yet', { node: { ...node, CertDomains: [] } }],
])('opens without a restart when Tailscale %s at the start', async (_name, scenario) => {
  const f = await fixture({ ...published(), ...scenario })
  const app = await administrators(f)
  const from = asking(app)
  const started = performance.now()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(started + 4000)
  expect(await from('owner@example.com')).toBe(false)
  expect(app.notices).toHaveLength(1)
  await writeFile(f.config, JSON.stringify({ node, ...published() }))
  clock.mockReturnValue(started + 8000)
  expect(await from('stranger@example.com')).toBe(false)
  clock.mockReturnValue(started + 12_000)
  expect(await from('owner@example.com')).toBe(true)
  expect(await from('stranger@example.com')).toBe(false)
  expect(app.access.origins()).toEqual([`https://${authority}`])
})

it('uses the app of a Mac for an administrator’s port, and only behind paired devices', async () => {
  const f = await fixture(published())
  vi.stubEnv('PATH', `${f.home}:/bin:/usr/bin`)
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  const failed = async (gate: string | undefined) => {
    vi.stubEnv('ULTIMATE_REQUIRE_GATE', gate)
    const app = await administrators(f)
    expect(app.access.origins()).toEqual([])
    return await app.status()
  }
  expect(await failed('1')).toMatchObject({
    state: 'error',
    hint: expect.stringMatching(/Install the Tailscale app/),
  })
  hasMacApp = true
  expect(await failed(undefined)).toMatchObject({
    state: 'error',
    hint: expect.stringMatching(/needs paired devices/),
  })
  expect(await f.invocations()).toEqual([])
  vi.stubEnv('ULTIMATE_REQUIRE_GATE', '1')
  const app = await administrators(f)
  expect(await app.status()).toMatchObject({ state: 'ready', url: `https://${authority}` })
  for (const args of await f.invocations()) expect(readOnly).toContain(args.join(' '))
})
