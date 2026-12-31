import type { EntryRecord } from '@earendil-works/pi-durable'
import { inProcess } from '../../lib/errors.shared.ts'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import { answersIn } from './messages.shared.ts'
import { NoteEntry } from './refs.ts'
import type { Freshness } from '../cockpit/refs.ts'

const longestRead = 60_000
const longestLine = 2000
const longestShown = 300
const mostClosingLines = 2
const mostClosingLetters = 300

const quoted =
  /"[^"\n]{0,2000}"|“[^”\n]{0,2000}”|«[^»\n]{0,2000}»|(?<![\p{L}\p{N}])['‘][^'’\n]{0,300}['’](?![\p{L}\p{N}])/gu
const code = /`[^`\n]{0,2000}`/g
const links = /\[[^\]\n]{0,500}\]\([^)\n]{0,2000}\)|https?:\/\/[^\s)>\]]{1,2000}/g
const marks = /[*_~]{1,3}/g
export const bullet = /^(?:[-*+•]|\(?(?:\d{1,3}|[A-Za-z])[.):])\s+/
const numbered = /^\(?\d{1,3}[.):]\s/

const seeksAnswer =
  /(?<![\p{L}\p{N}])(?:do you want|would you (?:like|prefer|rather)|(?:shall|should|may|can|could) (?:i|we)|want me to|(?:is it |are you )?ok(?:ay)? (?:to|if|with))(?![\p{L}\p{N}])/iu
const toThePerson = /(?<![\p{L}\p{N}])(?:you|your|yours)(?![\p{L}\p{N}])/iu
const choosing =
  /^(?:(?:which|should|shall)\s|(?:what|where|how|when) (?:should|shall|do we)\s|(?:approve|commit|continue|delete|deploy|go ahead|install|keep|land|merge|proceed|publish|push|release|remove|restart|run|send|ship|start|stop|use)(?![\p{L}\p{N}]))/iu
const eitherOr = /(?<![\p{L}\p{N}])or(?![\p{L}\p{N}])/iu
const answersItself =
  /^(?:yes|no|nope|not|because|it (?:was|does|did)|that (?:is|was)|probably|i (?:did|decided|chose|kept))(?![\p{L}\p{N}])/iu
const courtesy =
  /(?<![\p{L}\p{N}])(?:any(?:thing)? (?:else|more|other|further)|any (?:questions|thoughts|concerns)|make sense|(?:should|shall) (?:i|we) worry|what changed for you|what does (?:this|that|it) mean for you|(?:did|do) you know|(?:should|could|can|may) (?:i|we) have)(?![\p{L}\p{N}])/iu

export function linesOutsideCode(text: string) {
  let fence: string | undefined
  return text.split('\n').flatMap((raw) => {
    const line = raw.slice(0, longestLine).trim()
    const [mark] = /^(?:`{3,}|~{3,})/.exec(line) ?? []
    if (fence) {
      if (mark?.startsWith(fence)) fence = undefined
      return []
    }
    if (mark) {
      fence = mark
      return []
    }
    const isIndentedCode = /^(?: {4}|\t)/.test(raw) && !bullet.test(line)
    return line && !isIndentedCode ? [line] : []
  })
}

export const isAside = (line: string) => /^(?:>|#)/.test(line)
export const isTableOrRule = (line: string) => /^(?:\||-{3,}$)/.test(line)

const words = (line: string) =>
  line
    .replace(bullet, '')
    .replaceAll(code, ' … ')
    .replaceAll(links, ' … ')
    .replaceAll(marks, '')
    .replaceAll(quoted, ' … ')
    .trim()

const after = (text: string, ends: string[]) =>
  text.slice(Math.max(...ends.map((end) => text.lastIndexOf(end))) + 1).trim()
const lastSentence = (text: string) => after(text, ['. ', '! ', '? '])
const lastClause = (text: string) => after(text, ['. ', '! ', '? ', ': '])

function shown(line: string) {
  const plain = line.replace(bullet, '').replaceAll(marks, '')
  const text = hideSecrets(plain.slice(0, plain.lastIndexOf('?') + 1))
  return text.length > longestShown ? `…${text.slice(-longestShown).trimStart()}` : text
}

function asks(line: string) {
  const said = words(line)
  const at = said.lastIndexOf('?')
  if (at < 0) return false
  const sentence = lastSentence(said.slice(0, at))
  const question = lastClause(said.slice(0, at))
  if (courtesy.test(question)) return false
  const rest = said.slice(at + 1).replace(/^[\s).]+/, '')
  if (seeksAnswer.test(question)) return !answersItself.test(rest)
  if (/[\p{L}\p{N}]/u.test(rest) && !/^(?:reply|answer|say)\s/i.test(rest)) return false
  return (
    toThePerson.test(question) ||
    choosing.test(question) ||
    choosing.test(sentence) ||
    (numbered.test(line) && eitherOr.test(question))
  )
}

export function askedIn(text: string): string | undefined {
  if (text.length > longestRead) return undefined
  const lines = linesOutsideCode(text)
  let closing = 0
  let letters = 0
  for (const line of lines.toReversed()) {
    if (isAside(line)) return undefined
    if (isTableOrRule(line)) continue
    if (asks(line)) return shown(line)
    if (bullet.test(line)) continue
    closing++
    letters += line.length
    if (closing > mostClosingLines || letters > mostClosingLetters) return undefined
  }
  return undefined
}

export function askedLast(entries: readonly EntryRecord[]) {
  const last = entries.findLast(
    ({ kind, data }) =>
      kind !== NoteEntry.kind || (data as { open?: boolean } | undefined)?.open === true,
  )
  const message = last?.model?.[0]
  if (last?.kind !== 'pi.assistant' || message?.role !== 'assistant') return undefined
  if (message.stopReason !== 'stop') return undefined
  const text = askedIn(
    message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n'),
  )
  return text === undefined ? undefined : { text, at: message.timestamp }
}

type Chat =
  | { state: 'asked'; text: string; at: number; since: number }
  | { state: 'none' | 'unread' }
type Opened =
  | {
      state: 'chat'
      busy: boolean
      entries: readonly EntryRecord[]
      answers?: readonly number[]
      freshness: Freshness
      asking?: unknown
    }
  | { state: 'unavailable' }

export async function lastSaid(open: () => Promise<Opened>): Promise<Chat> {
  try {
    const chat = await open()
    if (chat.state === 'unavailable' || chat.freshness.state !== 'fresh') return { state: 'unread' }
    const { entries } = chat
    const found = chat.busy || chat.asking ? undefined : askedLast(entries)
    if (!found) return { state: 'none' }
    const first = entries.find(({ model }) => model?.length)?.model?.[0]?.timestamp
    const users = entries
      .filter(({ kind }) => kind === 'pi.user')
      .map(({ model }) => model?.[0]?.timestamp)
    const since = [first, ...users, ...(chat.answers ?? answersIn(entries))].reduce<number>(
      (latest, at) => (at !== undefined && at < found.at && at > latest ? at : latest),
      0,
    )
    return { state: 'asked', ...found, since }
  } catch (error) {
    console.warn(
      'Cockpit: the last message of an idle chat was not read:',
      error instanceof Error ? error.message : String(error),
    )
    return { state: 'unread' }
  }
}

type Read = { of?: string; at: number; chat?: Chat; isUnread: boolean }
export type Resting = { id: string; of?: string; isEnded?: true; read?: () => Promise<Chat> }

const againAfterMs = 5 * 60_000
const unreadAgainAfterMs = 30_000

export function askedReader(now: () => number) {
  const reads = new Map<string, Read>()
  const running = new Map<string, Promise<void>>()

  const isCurrent = (read: Read | undefined, of?: string) =>
    !!read &&
    read.of === of &&
    now() - read.at < (read.isUnread ? unreadAgainAfterMs : againAfterMs)

  async function readAll(resting: Resting[]) {
    for (const { id, of, isEnded, read } of resting)
      if (read && !isCurrent(reads.get(id), of)) {
        const got = await read()
        const last = reads.get(id)
        const isUnread = got.state === 'unread'
        const chat = isUnread ? (isEnded || last?.of === of ? last?.chat : undefined) : got
        reads.set(id, { of, at: now(), chat, isUnread })
      }
  }

  return (place: string, resting: Resting[]) => {
    for (const { id, read } of resting) {
      const known = reads.get(id)
      if (known && !read) known.isUnread = true
    }
    const isMissing = resting.some(({ id, of, read }) => read && !isCurrent(reads.get(id), of))
    if (isMissing && !running.has(place)) {
      const all = readAll(resting).finally(() => running.delete(place))
      running.set(place, all)
      inProcess('the next page to ask reads them again', all)
    }
    const named = new Set(resting.map(({ id }) => id))
    for (const id of reads.keys())
      if (id.startsWith(`${place} `) && !named.has(id)) reads.delete(id)
    return {
      saidIn: ({ id, of, isEnded }: Resting) => {
        const known = reads.get(id)
        return isEnded || of === undefined || known?.of === of ? known : undefined
      },
      checking: resting.some(({ id, of, read }) => read && reads.get(id)?.of !== of),
    }
  }
}
