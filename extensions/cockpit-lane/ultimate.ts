import type { EntryRecord } from '@earendil-works/pi-durable'
import { askUltimate, readJson, UltimateRefusal } from './stream.ts'
import { realpath } from 'node:fs/promises'
import { connect } from 'node:net'
import { foreignConversation } from '../../lib/ids.shared.ts'
import { errnoCode, ignoring, isMissing } from '../../lib/errors.shared.ts'
import { laneName } from '../../lib/lane-name.shared.ts'
import type { ProjectInfo } from '../../server/project.ts'
import { NoteEntry } from './refs.ts'
import { logEntryOf, reportOf } from './landings.ts'
import {
  cut,
  cutDeep,
  isObject,
  objectsOf,
  pictureBlock,
  picturesAmong,
  stringOf,
  textOf,
  wordsOf,
} from './records.ts'
import type { Json } from './records.ts'
import { automatic, wordsBroughtByBld } from './wrapped.ts'
import { LaneMessageEntry } from '../cockpit-messages/api.ts'
import type { Speaker } from '../cockpit-messages/refs.ts'

export type UltimateLead = {
  state: 'found'
  port: number
  root: string
  pid: number
  conversation: number
}
export type NameOf = (id: number) => { title: string | null; feature: string | null } | undefined
export type Missing = { state: 'unavailable'; reason: string; root?: string; stoppedAt?: number }

const readTimeoutMs = 5000
const submitTimeoutMs = 15_000
const shownKinds = new Set([
  'pi.user',
  'pi.assistant',
  'pi.tool-result',
  'pi.compaction',
  'pi.reset',
])
const noteLabels: Record<string, string> = {
  'automations.fired': 'An automation started this',
  'board.asked': 'Asked you a question',
  'coding-tools.background-ended': 'A background command ended',
  'goal.report': 'Goal report',
  'goal.started': 'Goal started',
  'subagents.instruction': 'Instruction',
  'subagents.report': 'A helper reported',
  'tester.result': 'Test result',
  'watchdog.failure': 'Something failed',
}
const ownNamespaces =
  /^(pi|automations|board|codemode|coding-tools|context|conversations|goal|lineage|models|pause|prompt|recall|self|setup|showme|subagents|tester|threads|todos|ultimate|watchdog|workspaces)\./

export const realPath = async (path: string) =>
  (await realpath(path).catch(ignoring(isMissing))) ?? path

export const refusesConnections = async (port: number) =>
  await new Promise<boolean>((resolve) => {
    const socket = connect({ port, host: '127.0.0.1', timeout: 1000 })
    const settle = (isRefused: boolean) => {
      socket.destroy()
      resolve(isRefused)
    }
    socket.once('connect', () => settle(false))
    socket.once('timeout', () => settle(false))
    socket.once('error', (error) => settle(errnoCode(error) === 'ECONNREFUSED'))
  })

export async function findUltimate(
  projects: ProjectInfo[],
  repo: string | undefined,
  port: number,
): Promise<UltimateLead | Missing> {
  if (!repo)
    return {
      state: 'unavailable',
      reason:
        'Set this place’s repo in cockpit.places, so the cockpit can tell its Ultimate apart.',
    }
  const url = `http://127.0.0.1:${port}`
  const root = await realPath(repo)
  const running = projects.filter((project) => project.running?.url === url)
  for (const project of running)
    if (project.root && (await realPath(project.root)) === root) {
      const named = project.conversations.filter(
        (item) => item.title === '@ultimate' && item.label === 'agent',
      )
      if (named.length !== 1)
        return {
          state: 'unavailable',
          root,
          reason: `This place’s Ultimate lists ${named.length || 'no'} @ultimate chats, so the cockpit cannot tell which to show. Open @ultimate in that Ultimate once, then try again.`,
        }
      return { state: 'found', port, root, pid: project.running!.pid, conversation: named[0].id }
    }
  const roots = await Promise.all(
    projects.flatMap((project) =>
      project.running && project.root ? [realPath(project.root)] : [],
    ),
  )
  return {
    state: 'unavailable',
    root,
    ...(running.length || !root || roots.includes(root) ? {} : { stoppedAt: port }),
    reason: running.length
      ? `Port ${port} now belongs to another project’s Ultimate. Correct the lead in cockpit.places.`
      : `This place’s Ultimate is not running on port ${port}.`,
  }
}

function shownBlocks(content: unknown, entry: number) {
  const pictures = picturesAmong(content)
  return objectsOf(content).map((block) => {
    const index = pictures.indexOf(block)
    return index < 0 ? cutDeep(shownOf(block)) : pictureBlock({ at: entry, index })
  })
}

const shownOf = ({ thinkingSignature: _signature, ...block }: Json) => block

function askText(args: unknown) {
  const { text, questions } = isObject(args) ? args : {}
  return [
    stringOf(text),
    ...objectsOf(questions).map((item) => stringOf(item.question) ?? stringOf(item.text)),
  ]
    .filter(Boolean)
    .join('\n\n')
}

const assistantContent = (content: unknown, entry: number) =>
  shownBlocks(content, entry).map((block) => {
    if (!isObject(block) || block.type !== 'toolCall' || block.name !== 'ask') return block
    const text = askText(block.arguments)
    return text ? { type: 'text', text } : block
  })

function mapEntry(record: Json, nameOf: NameOf, reader: number): EntryRecord | undefined {
  const { id, kind } = record
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || typeof kind !== 'string')
    return undefined
  const base = { id: id as EntryRecord['id'], conversationId: foreignConversation }
  const [message] = objectsOf(record.model)
  const data = isObject(record.data) ? record.data : {}
  if (kind === 'board.message') {
    const text = stringOf(data.text) ?? textOf(message?.content)
    if (typeof data.from === 'number') {
      const { title = null, feature = null } = nameOf(data.from) ?? {}
      return note(base, 'Message from', text, { id: data.from, title, feature })
    }
    if (data.from !== 'user') return note(base, 'Message from another project', text)
    const timestamp = typeof message?.timestamp === 'number' ? message.timestamp : 0
    const pictures = picturesAmong(message?.content)
    const words = cut(stringOf(data.text) ?? wordsOf(message?.content))
    const content = pictures.length
      ? [
          ...(words ? [{ type: 'text' as const, text: words }] : []),
          ...pictures.map((_, index) => pictureBlock({ at: id, index })),
        ]
      : words
    return { ...base, kind: 'pi.user', model: [{ role: 'user', content, timestamp }] }
  }
  if (kind === 'ultimate.lander' || kind === 'workspaces.lander-report') {
    const read = kind === 'ultimate.lander' ? logEntryOf(data) : reportOf(data, reader)
    return read
      ? { ...base, kind, data: read as unknown as EntryRecord['data'] }
      : note(base, 'Part of the landing log could not be read', '')
  }
  if (kind === 'bld.message') return laneMessage(base, data, message)
  if (!shownKinds.has(kind))
    return noteLabels[kind] ? note(base, noteLabels[kind], textOf(message?.content)) : undefined
  if (!message) return { ...base, kind }
  const told = kind === 'pi.user' && automatic(textOf(message.content))
  if (told) return note(base, told, '')
  const { content: _content, details: _details, diagnostics: _diagnostics, ...rest } = message
  const content =
    typeof message.content === 'string'
      ? cut(message.content)
      : message.role === 'assistant'
        ? assistantContent(message.content, id)
        : shownBlocks(message.content, id)
  return {
    ...base,
    kind,
    model: [{ ...(cutDeep(rest) as Json), content }] as unknown as EntryRecord['model'],
  }
}

const speakers: readonly Speaker[] = ['owner', 'owner_answer', 'forwarded', 'lane']
function laneMessage(
  base: Pick<EntryRecord, 'id' | 'conversationId'>,
  { id, from, sender }: Json,
  message: Json | undefined,
) {
  const speaker = speakers.find((known) => known === sender) ?? 'lane'
  const [first, second] = wordsBroughtByBld(textOf(message?.content))
  const text = speaker === 'owner_answer' ? (second ?? first) : first
  const added = speaker === 'forwarded' ? second : undefined
  return {
    ...base,
    kind: LaneMessageEntry.kind,
    data: {
      message: String(id),
      sender: speaker,
      from: stringOf(from) ? laneName(cut(stringOf(from)!, 200)) : null,
      to: null,
      text: cut(text),
      ...(added ? { note: cut(added) } : {}),
      ...(typeof message?.timestamp === 'number' ? { at: message.timestamp } : {}),
    },
  }
}

const note = (
  base: Pick<EntryRecord, 'id' | 'conversationId'>,
  label: string,
  text: string,
  from?: { id: number; title: string | null; feature: string | null },
) => ({
  ...base,
  kind: NoteEntry.kind,
  data: {
    label: cut(label, 400),
    ...(text ? { text: cut(text, 8000) } : {}),
    ...(from ? { from } : {}),
  },
})

function isBusy(newest: Json | undefined) {
  const [message] = objectsOf(newest?.model)
  if (message?.role === 'toolResult' || message?.role === 'user') return true
  return message?.role === 'assistant' && message.stopReason === 'toolUse'
}

export function mapUltimate(newestFirst: Json[], nameOf: NameOf, reader: number) {
  const entries: EntryRecord[] = []
  let skipped = 0
  for (const record of newestFirst.toReversed()) {
    const entry = mapEntry(record, nameOf, reader)
    if (entry) entries.push(entry)
    else if (!ownNamespaces.test(String(record.kind))) skipped++
  }
  const newest = newestFirst.find((record) => /^(pi|board|bld)\./.test(String(record.kind)))
  return { entries, skipped, busy: isBusy(newest) }
}

export async function readUltimate(
  { port, conversation }: Pick<UltimateLead, 'port' | 'conversation'>,
  before: number,
  nameOf: NameOf,
  signal: AbortSignal,
) {
  const response = await fetch(
    `http://127.0.0.1:${port}/api/conversations/${conversation}/history?before=${before}`,
    { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(readTimeoutMs)]) },
  )
  if (!response.ok) throw new Error(`Ultimate answered ${response.status}`)
  const answer = await readJson(response, { dropPictures: true })
  if (!isObject(answer) || !Array.isArray(answer.entries))
    throw new Error('Ultimate answered in a shape the cockpit does not know')
  const records = objectsOf(answer.entries)
  const own = records.filter((record) => record.conversationId === conversation)
  const reachedStart = own.length < records.length
  return {
    ...mapUltimate(own, nameOf, conversation),
    before: typeof answer.before === 'number' && !reachedStart ? answer.before : undefined,
  }
}

export async function modelsOfUltimate(port: number, signal: AbortSignal) {
  const response = await fetch(`http://127.0.0.1:${port}/api/models`, {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(readTimeoutMs)]),
  })
  if (!response.ok) throw new Error(`Ultimate answered ${response.status}`)
  return await readJson(response)
}

type Talk = Pick<UltimateLead, 'port' | 'conversation'>
type Failed = { state: 'refused' | 'unknown'; reason: string }

async function post(
  { port, conversation }: Talk,
  verb: 'submit' | 'abort',
  body: object,
  look: string,
): Promise<{ state: 'done' } | Failed> {
  let response: Response
  try {
    response = await fetch(`http://127.0.0.1:${port}/api/conversations/${conversation}/${verb}`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(submitTimeoutMs),
    })
  } catch {
    return { state: 'unknown', reason: `Ultimate did not confirm it. ${look}` }
  }
  if (response.ok) return { state: 'done' }
  return response.status < 500
    ? { state: 'refused', reason: `Ultimate refused it (${response.status}).` }
    : { state: 'unknown', reason: `Ultimate failed while taking it (${response.status}). ${look}` }
}

export async function submitToUltimate(
  lead: Talk,
  text: string,
): Promise<{ state: 'sent' } | Failed> {
  const look = 'Look for it in the chat before sending it again.'
  const posted = await post(lead, 'submit', { text, whenBusy: 'steer' }, look)
  return posted.state === 'done' ? { state: 'sent' } : posted
}

export async function stopInUltimate(lead: Talk): Promise<{ state: 'stopped' } | Failed> {
  const posted = await post(lead, 'abort', {}, 'Look at the chat before stopping it again.')
  return posted.state === 'done' ? { state: 'stopped' } : posted
}

const refusedBeforeSaving =
  /^(#\d+ has no finished turn to fork yet$|Only @ultimate and standing agents can start threads |Expected \{ source: |A thread starts with a message: |at must be an entry id$)/

export async function startThread(
  { port, conversation }: Talk,
  text: string,
): Promise<{ state: 'sent'; thread: number } | Failed> {
  try {
    const answer = await askUltimate(
      port,
      ['threads', 'start'],
      { source: conversation, text },
      AbortSignal.timeout(submitTimeoutMs),
    )
    const { id } = isObject(answer) ? answer : {}
    if (Number.isSafeInteger(id) && Number(id) > 0) return { state: 'sent', thread: Number(id) }
  } catch (error) {
    if (error instanceof UltimateRefusal && error.status === 404)
      return {
        state: 'refused',
        reason: 'This Ultimate cannot start threads. Update it, then try again.',
      }
    if (
      error instanceof UltimateRefusal &&
      (error.status < 500 || refusedBeforeSaving.test(error.said ?? ''))
    )
      return {
        state: 'refused',
        reason: `No thread was started: ${cut(error.said ?? error.message, 300)}`,
      }
  }
  return {
    state: 'unknown',
    reason:
      'Ultimate did not confirm the thread. Look for it under @ultimate before sending it again.',
  }
}
