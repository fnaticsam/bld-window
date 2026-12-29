import { homedir } from 'node:os'
import type { JsonValue } from '@earendil-works/chord/json'
import { isAborted, settled } from '../../lib/errors.shared.ts'
import { spawn } from '../../lib/spawn.ts'
import { sshReadOptions } from '../../lib/ssh.ts'

const PATHS = {
  machines: '/fleet/machines',
  policy: '/usage/policy',
  dashboard: '/fleet/dashboard',
} as const

export type Source = keyof typeof PATHS | 'summary'
export type Target = { host: string; path: string } | { home: string; path: string }
export type Answer = { value: unknown } | { failure: string; reached: boolean }
export type Reading = { value?: unknown; failure?: string }

const LIMIT = 1024 * 1024
const SUMMARY_LIMIT = 256 * 1024
const TIMEOUT = 12_000
const KEEP = 55_000
const LOCAL_SUMMARY = /(^|\/)telemetry\/summary\.json$/
const FLAGS = 'os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK'
const EXIT = { oversized: 65, noSummary: 66, noDaemon: 69 }

export const isLocal = (setting: JsonValue | undefined): setting is Record<string, JsonValue> =>
  typeof setting === 'object' && setting !== null && !Array.isArray(setting) && !('host' in setting)

const insideHome = (path: unknown): path is string =>
  typeof path === 'string' &&
  /^[\w.-][\w. /-]{0,200}$/.test(path) &&
  !path.split('/').includes('..')

export const COUNTER_FAILURE =
  'The telemetry summary could not be read. This is normal in the first five minutes after switching Telemetry on. After that, run bld check.'

export function localTarget(setting: JsonValue | undefined, home = homedir()) {
  const path = isLocal(setting) ? setting.summary : undefined
  return insideHome(path) && LOCAL_SUMMARY.test(path)
    ? { home, path }
    : { failure: COUNTER_FAILURE }
}

export function targetOf(
  setting: JsonValue | undefined,
  key: 'socket' | 'summary',
): Target | { failure: string } {
  if (setting === undefined) return { failure: 'Not connected. Set cockpit.telemetry.' }
  const { host, [key]: path } =
    typeof setting === 'object' && setting && !Array.isArray(setting) ? setting : {}
  if (typeof host !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(host))
    return { failure: 'Not connected. Set cockpit.telemetry.host to a plain host name.' }
  if (!insideHome(path))
    return {
      failure: `Not connected. Set cockpit.telemetry.${key} to a path inside the home folder there.`,
    }
  return { host, path }
}

export function programFor(socket: string, path: string) {
  if (!Object.values<string>(PATHS).includes(path))
    throw new Error(`The cockpit may not read ${path}. Use a path listed in read.ts.`)
  return `import os, socket, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(8)
try:
    s.connect(os.path.join(os.path.expanduser('~'), ${JSON.stringify(socket)}))
except OSError:
    sys.exit(${EXIT.noDaemon})
s.sendall(b'GET ${path} HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n')
wire = b''
while True:
    chunk = s.recv(65536)
    if not chunk:
        break
    wire += chunk
    if len(wire) > ${LIMIT}:
        sys.exit(${EXIT.oversized})
sys.stdout.buffer.write(wire)
`
}

const openThere = (path: string) =>
  `fd = os.open(os.path.join(os.path.expanduser('~'), ${JSON.stringify(path)}), ${FLAGS})`

const openHere = (
  home: string,
  path: string,
) => `*folders, name = ${JSON.stringify(path)}.split('/')
    folder = os.open(${JSON.stringify(home)}, os.O_RDONLY | os.O_DIRECTORY)
    for step in folders:
        folder = os.open(step, ${FLAGS} | os.O_DIRECTORY, dir_fd=folder)
    if not stat.S_ISREG(os.stat(name, dir_fd=folder, follow_symlinks=False).st_mode):
        sys.exit(${EXIT.noSummary})
    fd = os.open(name, ${FLAGS}, dir_fd=folder)`

const summaryProgram = (opened: string) => `import os, stat, sys
try:
    ${opened}
except OSError:
    sys.exit(${EXIT.noSummary})
seen = os.fstat(fd)
if not stat.S_ISREG(seen.st_mode):
    sys.exit(${EXIT.noSummary})
if seen.st_size > ${SUMMARY_LIMIT}:
    sys.exit(${EXIT.oversized})
with open(fd, 'rb') as file:
    wire = file.read(${SUMMARY_LIMIT} + 1)
if len(wire) > ${SUMMARY_LIMIT}:
    sys.exit(${EXIT.oversized})
sys.stdout.buffer.write(wire)
`

function parseJson(host: string, text: string): Answer {
  try {
    return { value: JSON.parse(text) }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return {
      failure: `The fleet app on ${host} sent an answer this page cannot read. Update the fleet app there.`,
      reached: true,
    }
  }
}

export function parseAnswer(host: string, wire: string): Answer {
  const end = wire.indexOf('\r\n\r\n')
  const status = /^HTTP\/1\.[01] (\d{3})\b/.exec(wire)?.[1]
  if (status && status !== '200')
    return {
      failure: `The fleet app on ${host} answered ${status}. Open it there and check this page.`,
      reached: true,
    }
  return parseJson(host, status && end > 0 ? wire.slice(end + 4) : '')
}

async function run(command: string, args: string[], program: string) {
  const child = spawn(command, args, {
    stdio: ['pipe', 'pipe', 'ignore'],
    signal: AbortSignal.timeout(TIMEOUT),
  })
  const chunks: Buffer[] = []
  let size = 0
  return await new Promise<{ code: number | null; wire: string }>((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > LIMIT) child.kill()
      else chunks.push(chunk)
    })
    child.on('error', reject)
    child.stdin.on('error', () => child.kill())
    child.on('close', (code) =>
      resolve({
        code: size > LIMIT ? EXIT.oversized : code,
        wire: Buffer.concat(chunks).toString('utf8'),
      }),
    )
    child.stdin.end(program)
  })
}

export async function ask(target: Target, source: Source): Promise<Answer> {
  if ('home' in target) {
    const program = summaryProgram(openHere(target.home, target.path))
    const { code, wire } = await run('python3', ['-IS', '-'], program).catch(() => ({
      code: null,
      wire: '',
    }))
    const answer = code === 0 ? parseJson('', wire) : undefined
    return answer && 'value' in answer ? answer : { failure: COUNTER_FAILURE, reached: true }
  }
  const { host, path } = target
  const program =
    source === 'summary' ? summaryProgram(openThere(path)) : programFor(path, PATHS[source])
  let result
  try {
    result = await run('ssh', [...sshReadOptions(host), '--', host, 'python3 -'], program)
  } catch (error) {
    if (!isAborted(error))
      return { failure: `ssh did not start here. Install it to read ${host}.`, reached: false }
    result = { code: null, wire: '' }
  }
  if (result.code === 0)
    return source === 'summary' ? parseJson(host, result.wire) : parseAnswer(host, result.wire)
  if (result.code === EXIT.noSummary)
    return {
      failure: `The fleet app's summary is not on ${host}. Check cockpit.telemetry.summary.`,
      reached: true,
    }
  if (result.code === EXIT.noDaemon)
    return { failure: `The fleet app is not running on ${host}. Start it there.`, reached: false }
  if (result.code === EXIT.oversized)
    return { failure: `The fleet app on ${host} sent more than this page reads.`, reached: true }
  if (result.code === null)
    return { failure: `${host} did not answer in time. Check that it is awake.`, reached: false }
  if (result.code === 255)
    return { failure: `Could not reach ${host} over ssh. Check that it is awake.`, reached: false }
  return { failure: `The read on ${host} failed. Check python3 and the fleet app.`, reached: true }
}

export function fleetReader(read: typeof ask, now = Date.now) {
  const kept = new Map<string, { at: number; reading: Reading }>()
  const down = new Map<string, { at: number; failure: string }>()
  let last: Promise<unknown> = Promise.resolve()
  const recent = <T extends { at: number }>(item: T | undefined) =>
    item && now() - item.at < KEEP ? item : undefined

  async function one(target: Target, source: Source): Promise<Reading> {
    const place = JSON.stringify('home' in target ? target : [target.host, target.path])
    const key = `${place}${source}`
    const fresh = recent(kept.get(key))
    if (fresh) return fresh.reading
    const unreachable = recent(down.get(place))
    const answer: Answer = unreachable
      ? { failure: unreachable.failure, reached: false }
      : await read(target, source)
    const reading: Reading =
      'value' in answer ? answer : { value: kept.get(key)?.reading.value, failure: answer.failure }
    if (!unreachable && 'failure' in answer && !answer.reached)
      down.set(place, { at: now(), failure: answer.failure })
    kept.set(key, { at: now(), reading })
    return reading
  }

  return (target: Target, source: Source): Promise<Reading> => {
    const next = last.then(() => one(target, source))
    last = settled(next)
    return next
  }
}
