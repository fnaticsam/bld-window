import { readFile } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'
import type { JsonValue } from '@earendil-works/chord/json'
import { runDirectChild } from '../../lib/direct-child.ts'
import type { DirectRun } from '../../lib/direct-child.ts'
import { helpCommands } from '../../lib/help-commands.ts'
import { onlyOursToChange, UnsafeCommand } from '../../lib/own-command.ts'
import { spawn } from '../../lib/spawn.ts'
import { sshReadOptions } from '../../lib/ssh.ts'
import type { Range, Slice } from './files.ts'
import { isObject, parseLine } from './records.ts'
import { endedId, isUuid, missing, noSession, nothingSaid, unavailable } from './sessions.ts'
import type { Missing, Read, Target } from './sessions.ts'

export type Kept = { identity: string; slice: Slice }
export type Failed = { state: 'failed'; reason: string }
export type RemoteRead = (Read & { staleSince?: number; reason?: string }) | Missing | Failed
export type FileRead = { bytes: Buffer } | { why: string }
type Run = (host: string, argument: string) => Promise<string>

const program = new URL('./remote.py', import.meta.url)
const answerTimeoutMs = 15_000
const noAnswer = 255
const largestAnswer = 12 * 1024 * 1024
const longestKept = 16 * 1024 * 1024
const largestSlice = 8 * 1024 * 1024

export async function overSsh(host: string, argument: string) {
  const source = await readFile(program)
  return await new Promise<string>((resolve, reject) => {
    const child = spawn('ssh', [...sshReadOptions(host), '--', host, `python3 -I - ${argument}`], {
      stdio: ['pipe', 'pipe', 'ignore'],
      signal: AbortSignal.timeout(answerTimeoutMs),
      killSignal: 'SIGKILL',
    })
    const parts: Buffer[] = []
    let size = 0
    child.stdout.on('data', (part: Buffer) => {
      size += part.length
      if (size > largestAnswer) child.kill('SIGKILL')
      else parts.push(part)
    })
    child.stdin.on('error', reject)
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolve(Buffer.concat(parts).toString()) : reject(new Error('ssh failed')),
    )
    child.stdin.end(source)
  })
}

class NotRead extends Error {}

const throughProgram =
  (laneChat: JsonValue, check: string): Run =>
  async (host, argument) => {
    if (typeof laneChat !== 'string' || !laneChat.startsWith('/'))
      throw new NotRead(
        'Set cockpit.laneChat to an absolute path in the cockpit project .ultimate/settings.json.',
      )
    let done: DirectRun
    try {
      await onlyOursToChange(laneChat)
      const limits = { timeoutMs: answerTimeoutMs, maxBytes: largestAnswer }
      done = await runDirectChild(laneChat, [host, argument], limits)
    } catch (error) {
      throw new NotRead(
        error instanceof UnsafeCommand
          ? error.message
          : `${laneChat} did not start. Install it again, or correct cockpit.laneChat.`,
      )
    }
    if ('stopped' in done || done.code === noAnswer) throw new NotRead(`${host} does not answer.`)
    if (done.code !== 0)
      throw new NotRead(
        `${laneChat} failed, so ${host} was not read. Run ${check} on this machine to see why.`,
      )
    return done.stdout
  }

const isHostName = (host: string) => /^[a-z0-9][a-z0-9.-]{0,62}$/.test(host)

function argumentOf(ask: object) {
  const argument = Buffer.from(JSON.stringify(ask)).toString('base64url')
  return `${argument}${'='.repeat((4 - (argument.length % 4)) % 4)}`
}

export async function readRemoteFile(
  host: string,
  file: { path: string; most: number },
): Promise<FileRead> {
  if (!isHostName(host)) throw new Error(`${host} is not a host name.`)
  const answer = parseLine({ at: 0, text: await overSsh(host, argumentOf({ file })) })
  if (typeof answer?.data === 'string') return { bytes: Buffer.from(answer.data, 'base64') }
  if (typeof answer?.why === 'string') return { why: answer.why }
  throw new Error(`${host} answered in a shape the cockpit does not know.`)
}

export async function readRemote(
  target: Target,
  range: Range,
  kept: Kept | undefined,
  run: Run = overSsh,
): Promise<Read | Missing | Failed> {
  const { host } = target
  if (!isHostName(host)) return unavailable(`${host} is not a host name.`)
  if (target.lead === 'gemini') {
    if (run === overSsh) return unavailable('Join this computer with bld to read Gemini chats.')
    if (!isUuid(target.thread) || target.worker !== undefined || target.ended !== undefined)
      return unavailable(missing.transcript)
    kept = undefined
  }
  if (target.lead === 'codex' && target.worker === undefined && !isUuid(target.thread))
    return noSession(missing.thread)
  if (target.ended !== undefined && !isUuid(endedId(target.ended)))
    return unavailable(missing.transcript)
  const covers =
    kept && (kept.slice.start === 0 || kept.slice.bytes.length >= range.length) ? kept : undefined
  const ask = {
    ...target,
    ...range,
    after: undefined,
    ...(covers && range.before === undefined
      ? { identity: covers.identity, after: covers.slice.start + covers.slice.bytes.length }
      : {}),
  }
  let output: string
  try {
    output = await run(host, argumentOf(ask))
  } catch (error) {
    const reason = error instanceof NotRead ? error.message : `${host} did not answer.`
    return { state: 'failed', reason }
  }
  const answer = parseLine({ at: 0, text: output })
  if (answer?.state === 'none') return noSession(missing.none.replace(' here ', ` on ${host} `))
  if (answer?.state === 'several')
    return unavailable(missing.several.replace(' here ', ` on ${host} `))
  if (answer?.state === 'large' && target.lead === 'gemini')
    return unavailable('This chat is over 8 MiB. Read older messages in Gemini itself.')
  if (answer?.state === 'missing' && target.lead === 'gemini')
    return unavailable('Cannot confirm this chat. Open it in Gemini and try again.')
  if (answer?.state === 'missing')
    return unavailable(target.worker === undefined ? missing.transcript : missing.worker)
  if (answer?.state === 'empty' && typeof answer.identity === 'string')
    return {
      state: 'read',
      identity: answer.identity,
      busy: answer.busy === true,
      isIdle: answer.idle === true,
      slice: nothingSaid,
    }
  if (
    !isObject(answer) ||
    answer.state !== 'read' ||
    typeof answer.identity !== 'string' ||
    typeof answer.size !== 'number' ||
    typeof answer.start !== 'number' ||
    typeof answer.data !== 'string'
  )
    return { state: 'failed', reason: `${host} answered in a shape the cockpit does not know.` }
  const bytes = inflateSync(Buffer.from(answer.data, 'base64'), { maxOutputLength: largestSlice })
  const slice = { size: answer.size, start: answer.start, bytes }
  return {
    state: 'read',
    identity: answer.identity,
    busy: typeof answer.busy === 'boolean' ? answer.busy : undefined,
    isIdle: answer.idle === true,
    slice:
      kept && kept.identity === answer.identity && ask.after === answer.start
        ? joined(kept.slice, slice)
        : slice,
  }
}

function joined(old: Slice, added: Slice): Slice {
  const bytes = Buffer.concat([old.bytes, added.bytes])
  const extra = bytes.length > longestKept ? bytes.length - longestKept / 2 : 0
  return { size: added.size, start: old.start + extra, bytes: bytes.subarray(extra) }
}

type Answer = { at: number; read: Read }

export function remoteSessions(ownRun?: Run, now = () => Date.now()) {
  const answers = new Map<string, Answer>()
  const running = new Map<string, Promise<RemoteRead>>()
  const askAgainAfterMs = ({ isIdle }: Read) => (isIdle ? 5000 : 2000)
  const openChats = 8

  async function latest(
    key: string,
    target: Target,
    range: Range,
    live: boolean,
    run: Run | undefined,
  ): Promise<RemoteRead> {
    const last = answers.get(key)
    const enough =
      last && (last.read.slice.start === 0 || last.read.slice.bytes.length >= range.length)
    if (enough && !live && now() - last.at < askAgainAfterMs(last.read)) return last.read
    const got = await readRemote(target, range, last?.read, run)
    if (got.state === 'failed')
      return last ? { ...last.read, staleSince: last.at, reason: got.reason } : got
    answers.delete(key)
    if (got.state === 'read') answers.set(key, { at: now(), read: got })
    for (const oldest of answers.keys()) if (answers.size > openChats) answers.delete(oldest)
    return got
  }

  return async (
    target: Target,
    range: Range,
    live = false,
    laneChat?: JsonValue,
    check: string = helpCommands.check,
  ): Promise<RemoteRead> => {
    const run = laneChat === undefined ? ownRun : throughProgram(laneChat, check)
    if (range.before !== undefined) return await readRemote(target, range, undefined, run)
    const key = JSON.stringify([
      target.host,
      target.lane,
      target.lead,
      target.thread,
      target.worker,
      target.ended,
      target.session,
    ])
    const before = running.get(key)
    const next = (async () => {
      if (before) await before
      return await latest(key, target, range, live, run)
    })()
    running.set(key, next)
    try {
      return await next
    } finally {
      if (running.get(key) === next) running.delete(key)
    }
  }
}
