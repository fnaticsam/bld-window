import { applyImmutable } from '@earendil-works/chord/delta'
import type { Op } from '@earendil-works/chord/delta'
import type { JsonValue } from '@earendil-works/chord/json'
import { HEARTBEAT_MS, SOURCE_HEADER } from '../../shared/protocol.ts'
import { inProcess, meansNone } from '../../lib/errors.shared.ts'
import { debounce, within } from '../../lib/timers.shared.ts'
import { cut, isObject, stringOf } from './records.ts'
import type { Json } from './records.ts'

const root = 1
const readyWithinMs = 30_000
const actionTimeoutMs = 30_000
const mostOpeningBytes = 64 * 1024 * 1024
const mostBytes = 16 * 1024 * 1024
const watched = {
  overview: 'ultimate.conversation-overview',
  workspaces: 'ultimate.workspaces',
  standing: 'ultimate.standing-agents',
  messages: 'board',
  runs: 'subagents.runs',
  background: 'coding-tools.background',
  pending: 'coding-tools.pending',
  pause: 'pause.state',
  events: 'ultimate.event-feed',
  inbox: 'todos',
}
type Watched = keyof typeof watched
const longestReason = 300
const kinds = Object.values(watched)

export type Held = Record<Watched | 'ui' | 'tasks', Json> & { conversations: Json[] }

const pictureData = /"data":"[A-Za-z0-9+/=]{1024,}/g
const longestUnseen = 1024 + '"data":"'.length

function pictureDropper() {
  let isInside = false
  let tail = ''
  return {
    next(part: string) {
      const end = isInside ? part.search(/[^A-Za-z0-9+/=]/) : 0
      if (end < 0) return ''
      isInside = false
      const recent = tail + part.slice(end)
      const kept = recent.replaceAll(pictureData, (found, at: number) => {
        isInside = at + found.length === recent.length
        return '"data":"'
      })
      tail = isInside ? '' : kept.slice(-longestUnseen)
      return isInside ? kept : kept.slice(0, -longestUnseen)
    },
    rest: () => tail,
  }
}

export async function readJson(
  response: Response,
  { dropPictures = false, most = mostBytes } = {},
): Promise<unknown> {
  const decoder = new TextDecoder()
  const dropper = pictureDropper()
  let text = ''
  for await (const part of response.body ?? []) {
    const decoded = decoder.decode(part, { stream: true })
    text += dropPictures ? dropper.next(decoded) : decoded
    if (text.length > most) throw new Error('It sent too much at once')
  }
  return JSON.parse(text + dropper.rest() + decoder.decode())
}

const headersFor = (url: string) => ({
  'content-type': 'application/json',
  origin: url,
  [SOURCE_HEADER]: 'app',
})

export class UltimateRefusal extends Error {
  readonly status: number
  readonly said: string | undefined
  constructor(message: string, status: number, said?: string) {
    super(message)
    this.status = status
    this.said = said
  }
}

export async function askUltimate(
  port: number,
  [extension, action]: [string, string],
  args: JsonValue,
  signal: AbortSignal,
): Promise<unknown> {
  const url = `http://127.0.0.1:${port}`
  const response = await fetch(`${url}/api/extensions/${extension}/actions/${action}`, {
    method: 'POST',
    redirect: 'error',
    headers: headersFor(url),
    body: JSON.stringify({ args, conversationId: root }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(actionTimeoutMs)]),
  })
  if (!response.ok) {
    const refusal = await readJson(response).catch(meansNone)
    throw new UltimateRefusal(
      `${extension}/${action} answered ${response.status}`,
      response.status,
      isObject(refusal) ? stringOf(refusal.error) : undefined,
    )
  }
  const answer = await readJson(response)
  if (!isObject(answer)) throw new Error(`${extension}/${action} answered in an unknown shape`)
  return answer.result
}

const subscribeTo = async (url: string, stream: unknown, docs: string[], signal: AbortSignal) => {
  const response = await fetch(`${url}/api/events/${String(stream)}`, {
    method: 'POST',
    redirect: 'error',
    headers: headersFor(url),
    body: JSON.stringify({ subscribe: [{ sub: 1, conversation: root, docs, view: false }] }),
    signal,
  })
  const answer = await readJson(response)
  if (!response.ok || !isObject(answer) || !isObject(answer.refused) || answer.refused['1'])
    throw new Error('It does not share its work.')
}

async function confirmProject({ project }: Json, isProject: (root: string) => Promise<boolean>) {
  const at = isObject(project) ? project.root : undefined
  if (typeof at !== 'string' || !(await isProject(at)))
    throw new Error('Its port now belongs to another project.')
}

const unknownDocument = 'Unknown extension document: '

async function* framesOf(body: ReadableStream<Uint8Array>, isReady: () => boolean) {
  const decoder = new TextDecoder()
  let pending = ''
  let bytes = 0
  for await (const part of body) {
    bytes += part.byteLength
    if (bytes > (isReady() ? mostBytes : mostOpeningBytes))
      throw new Error('It sent too much at once.')
    const from = Math.max(0, pending.length - 1)
    pending += decoder.decode(part, { stream: true })
    let start = 0
    for (let end = pending.indexOf('\n\n', from); end >= 0; end = pending.indexOf('\n\n', start)) {
      const lines = pending.slice(start, end).split('\n')
      start = end + 2
      const name = lines.find((line) => line.startsWith('event: '))?.slice(7)
      const data = lines.findLast((line) => line.startsWith('data: '))?.slice(6)
      if (name && data) yield { name, data: JSON.parse(data) as unknown }
    }
    pending = pending.slice(start)
    if (start && isReady()) bytes = Buffer.byteLength(pending)
  }
}

export async function readDoc(
  port: number,
  isProject: (root: string) => Promise<boolean>,
  kind: string,
  signal: AbortSignal,
): Promise<unknown> {
  const url = `http://127.0.0.1:${port}`
  const over = new AbortController()
  const reading = AbortSignal.any([signal, over.signal, AbortSignal.timeout(readyWithinMs)])
  try {
    const response = await fetch(`${url}/api/events`, {
      redirect: 'error',
      headers: { origin: url },
      signal: reading,
    })
    if (!response.ok || !response.body) throw new Error(`It answered ${response.status}.`)
    let stream: unknown
    let isAsked = false
    for await (const { name, data } of framesOf(response.body, () => false)) {
      const value = isObject(data) ? data : {}
      if (name === 'stream') stream = value.id
      else if (name === 'system') {
        await confirmProject(value, isProject)
        if (!isAsked) await subscribeTo(url, stream, [kind], reading)
        isAsked = true
      } else if (name === 'doc' && value.kind === kind) return value.value
      else if (name === 'notice' && value.message === unknownDocument + kind)
        throw new UltimateRefusal(value.message, 404)
    }
    throw new Error('It closed the connection.')
  } finally {
    over.abort()
  }
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function follow(
  port: number,
  isProject: (root: string) => Promise<boolean>,
  now: () => number,
) {
  const url = `http://127.0.0.1:${port}`
  const closing = new AbortController()
  const held = new Map<string, unknown>()
  const ready = Promise.withResolvers<void>()
  let revision = 0
  const openedAt = now()
  let ended: { reason: string; at: number } | undefined
  let isReady = false
  const end = (why: string) => {
    ended ??= { reason: cut(why, longestReason), at: now() }
    closing.abort()
    ready.reject(new Error(ended.reason))
  }
  const silent = debounce(3 * HEARTBEAT_MS, () => end('It stopped answering.'))
  const needed = ['conversations', 'ui', 'tasks', ...kinds]
  const hold = (name: string, value: unknown) => {
    held.set(name, value)
    revision++
    if (isReady || !needed.every((each) => held.has(each))) return
    isReady = true
    ready.resolve()
  }
  const change = (name: string, ops: unknown) => {
    const known = held.get(name)
    if (known !== undefined) hold(name, applyImmutable(known as JsonValue, ops as Op[]))
  }
  const take = async (name: string, data: unknown) => {
    const value = isObject(data) ? data : {}
    if (name === 'system') await confirmProject(value, isProject)
    else if (name === 'stream') {
      inProcess(
        'the next page to ask connects again',
        subscribeTo(url, value.id, kinds, closing.signal).catch((error: unknown) =>
          end(String(error)),
        ),
      )
    } else if (name === 'conversations') hold(name, data)
    else if (name === 'tasks') hold(name, data)
    else if (name === 'ui') hold(name, value.value)
    else if (name === 'doc') hold(String(value.kind), value.value ?? {})
    else if (name === 'conversationsOps') change('conversations', data)
    else if (name === 'tasksOps') change('tasks', data)
    else if (name === 'uiOps') change('ui', value.ops)
    else if (name === 'docOps') change(String(value.kind), value.ops)
    else if (name === 'notice' && String(value.message).startsWith(unknownDocument))
      throw new Error('It is too old to share its work.')
  }
  const run = async () => {
    silent()
    const response = await fetch(`${url}/api/events`, {
      redirect: 'error',
      headers: { origin: url },
      signal: closing.signal,
    })
    if (!response.ok || !response.body) throw new Error(`It answered ${response.status}.`)
    for await (const { name, data } of framesOf(response.body, () => isReady)) {
      silent()
      await take(name, data)
    }
  }
  const over = run()
    .then(
      () => end('It closed the connection.'),
      (error: unknown) => end(reasonOf(error)),
    )
    .finally(silent.cancel)
  inProcess('the next page to ask connects again', over)
  const opened = within(
    readyWithinMs,
    ready.promise,
    () => new Error('It took too long to answer.'),
  )
  inProcess(
    'whoever waits for it is told',
    opened.catch((error: unknown) => end(reasonOf(error))),
  )
  return {
    signal: closing.signal,
    ready: () => opened,
    isReady: () => isReady,
    revision: () => revision,
    ended: () => ended?.reason,
    lasted: () => (ended ? ended.at - openedAt : undefined),
    endedAt: () => ended?.at,
    held: () => {
      const doc = (name: string) => (held.get(name) ?? {}) as Json
      return {
        conversations: held.get('conversations') as Json[],
        ui: doc('ui'),
        tasks: doc('tasks'),
        ...(Object.fromEntries(
          Object.entries(watched).map(([name, kind]) => [name, doc(kind)]),
        ) as Record<Watched, Json>),
      } satisfies Held
    },
    close: async () => {
      end('It is not read any more.')
      await over
    },
  }
}
export type Following = ReturnType<typeof follow>
