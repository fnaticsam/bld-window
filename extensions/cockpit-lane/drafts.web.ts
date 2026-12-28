import { defineEntry } from '@earendil-works/pi-durable'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import { createSignal, untrack } from 'solid-js'
import { splitAttachments, splitTrailingAttachments, withAttachments } from '@/sdk/solid'
import { parseEntryId } from '../../lib/ids.shared.ts'
import type { Forwarded, Receipt } from './refs.ts'

export type Outgoing = {
  key: string
  session: string
  text: string
  after: number
  at?: number
  state: Receipt['state']
  reason?: string
  followed?: true
  approved?: true
  thread?: true
  started?: number
  id?: string
  shown?: true
  forwarded?: Forwarded & { name: string }
}
export type Kept = {
  text: string
  session?: string
  thread?: true
  outgoing: Outgoing[]
  lost?: string[]
}

const storageKey = 'cockpit-lane.drafts'
const nothing: Kept = { text: '', outgoing: [] }

function stored(): Record<string, Kept> {
  const saved = localStorage.getItem(storageKey)
  return saved ? (JSON.parse(saved) as Record<string, Kept>) : {}
}

const cutOff = new Set(
  Object.values(stored()).flatMap(({ outgoing }) =>
    outgoing.filter((item) => item.state === 'sending' && !item.followed).map(({ key }) => key),
  ),
)
const interrupted = (item: Outgoing): Outgoing =>
  item.state === 'sending' && cutOff.has(item.key)
    ? {
        ...item,
        state: 'unknown',
        reason: `The page closed before it was confirmed. Look for it ${item.thread ? 'under @ultimate' : 'in the chat'}.`,
      }
    : item

const [pressed, setPressed] = createSignal<ReadonlySet<string>>(new Set())
export { pressed }
export const press = (key: string, isDown: boolean) =>
  setPressed(
    (keys) => new Set(isDown ? [...keys, key] : [...keys].filter((other) => other !== key)),
  )

const saved = () =>
  Object.fromEntries(
    Object.entries(stored()).map(([chat, kept]): [string, Kept] => [
      chat,
      { ...kept, outgoing: kept.outgoing.map(interrupted) },
    ]),
  )
const [drafts, setDrafts] = createSignal<Record<string, Kept>>(saved())

addEventListener('storage', ({ key }) => {
  if (key === storageKey) setDrafts(saved())
})

const asSent = (written: string) => {
  const { text, files } = splitTrailingAttachments(written)
  return withAttachments(text.trim(), files)
}

const joined = (first: string, second: string) => {
  const parts = [first, second].map(splitTrailingAttachments)
  return withAttachments(
    parts
      .map(({ text }) => text)
      .filter(Boolean)
      .join('\n\n'),
    parts.flatMap(({ files }) => files),
  )
}

function withWords(draft: string, words: string) {
  const { text, files } = splitTrailingAttachments(draft)
  return withAttachments(`${text}${text && !/\s$/.test(text) ? ' ' : ''}${words}`, files)
}

const isEmpty = (kept: Kept) => !kept.text && !kept.thread && !kept.outgoing.length && !kept.lost

export function useDraft(chat: () => string) {
  const kept = () => drafts()[chat()] ?? nothing
  const change = (next: (kept: Kept) => Kept, id = chat()) => {
    setDrafts((all) => {
      const { [id]: inStorage = nothing, ...others } = saved()
      const { text, session, thread } = all[id] ?? inStorage
      const changed = next({ ...inStorage, text, session, thread })
      const typed =
        changed.text !== text || changed.session !== session || changed.thread !== thread
      const toStore = typed
        ? changed
        : {
            ...changed,
            text: inStorage.text,
            session: inStorage.session,
            thread: inStorage.thread,
          }
      const withOthers = (mine: Kept) => (isEmpty(mine) ? others : { ...others, [id]: mine })
      localStorage.setItem(storageKey, JSON.stringify(withOthers(toStore)))
      return withOthers(changed)
    })
  }
  const fits = (item: Outgoing) => !kept().text || !kept().thread === !item.thread
  return {
    kept,
    fits,
    write: (text: string, session: string) =>
      change((known) => ({
        ...known,
        text,
        lost: undefined,
        session: text ? (known.text ? known.session : session) : undefined,
      })),
    lateWords: (session: string) => {
      const id = chat()
      const add = (words: string) =>
        change(
          (known) => ({
            ...known,
            text: withWords(known.text, words),
            session: known.text ? known.session : session,
          }),
          id,
        )
      return { place: `cockpit-lane:${id}`, add }
    },
    sendTo: (session: string) => change((known) => ({ ...known, session })),
    asThread: (on: boolean) =>
      change((known) => ({ ...known, thread: on ? (true as const) : undefined })),
    lose: (name: string) => change((known) => ({ ...known, lost: [...(known.lost ?? []), name] })),
    start: (item: Outgoing, replaces = item.key) =>
      change((known) => {
        const isDraft = asSent(known.text) === asSent(item.text)
        return {
          text: isDraft ? '' : known.text,
          session: isDraft ? undefined : known.session,
          thread: isDraft ? undefined : known.thread,
          lost: isDraft ? undefined : known.lost,
          outgoing: [
            ...known.outgoing.filter(({ key }) => key !== item.key && key !== replaces),
            item,
          ],
        }
      }),
    settle: (key: string, receipt: Receipt) =>
      change((known) => ({
        ...known,
        outgoing: known.outgoing.map((item) =>
          item.key === key
            ? {
                ...item,
                id: receipt.id ?? item.id,
                started: receipt.thread ?? item.started,
                state: receipt.state,
                reason: 'reason' in receipt ? receipt.reason : undefined,
              }
            : item,
        ),
      })),
    show: (key: string) =>
      change((known) => ({
        ...known,
        outgoing: known.outgoing.map((item) =>
          item.key === key ? { ...item, shown: true } : item,
        ),
      })),
    remove: (key: string) =>
      change((known) => ({
        ...known,
        outgoing: known.outgoing.filter((item) => item.key !== key),
      })),
    putBack: (item: Outgoing) => {
      if (!untrack(() => fits(item))) return false
      change((known) => ({
        ...known,
        text: joined(item.text, known.text),
        session: known.text ? known.session : item.session,
        thread: known.text ? known.thread : item.thread,
        outgoing: known.outgoing.filter((other) => other.key !== item.key),
      }))
      return true
    },
  }
}

export const saidBy = (entry: EntryRecord) => {
  const [message] = entry.model ?? []
  if (entry.kind !== 'pi.user' || message?.role !== 'user') return undefined
  return typeof message.content === 'string'
    ? message.content
    : message.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n')
}

const shapeOf = (said: string) => {
  const { text, files } = splitAttachments(said)
  return JSON.stringify([text.trim(), files.length])
}

export const messageOf = ({ data }: EntryRecord) =>
  (data as { message?: string } | undefined)?.message

const mayHaveArrived = new Set<Outgoing['state']>(['sent', 'queued', 'read', 'unknown'])

export function arrived(
  outgoing: readonly Outgoing[],
  { session, entries }: { session: string; entries: readonly EntryRecord[] },
) {
  const taken = new Set<number>()
  return outgoing.filter((item) => {
    if (item.shown || item.thread) return false
    if (item.followed) return !!item.id && entries.some((entry) => messageOf(entry) === item.id)
    if (item.session !== session || !mayHaveArrived.has(item.state)) return false
    const shown = shapeOf(hideSecrets(item.text))
    const match = entries.find(
      (entry) =>
        entry.id > item.after && !taken.has(entry.id) && shapeOf(saidBy(entry) ?? '') === shown,
    )
    if (match) taken.add(match.id)
    return !!match
  })
}

export const finished = (
  outgoing: readonly Outgoing[],
  { session, before }: { session: string; before?: string },
  isResting: boolean,
) =>
  outgoing.filter((item) => {
    const { state } = item
    if (item.shown) return state === 'read' && item !== outgoing.at(-1)
    const isRead = state === 'read' || (state === 'sent' && !item.followed && isResting)
    const isAbove = item.session === session ? Number(before) > item.after : state === 'read'
    return isRead && isAbove && !item.thread
  })

export const ReceiptEntry = defineEntry<{ words: string }>('cockpit-lane.receipt')

const shownAs: Partial<Record<Outgoing['state'], string>> = {
  queued: 'Sent',
  sent: 'Sent',
  read: 'Read',
}

export function withReceipts(entries: readonly EntryRecord[], outgoing: readonly Outgoing[]) {
  const sent = new Map(outgoing.flatMap((item) => (item.id ? [[item.id, item] as const] : [])))
  return entries.flatMap((entry) => {
    const item = sent.get(messageOf(entry) ?? '')
    const receiptWords = item && shownAs[item.state]
    if (!receiptWords) return [entry]
    const words = item.approved ? `${receiptWords} · Approved` : receiptWords
    const receipt: EntryRecord = {
      id: parseEntryId(entry.id + 1),
      conversationId: entry.conversationId,
      kind: ReceiptEntry.kind,
      data: { words },
    }
    return [entry, receipt]
  })
}
