import { defineEntry } from '@earendil-works/pi-durable'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { createEffect, createSignal, untrack } from 'solid-js'
import { foreignConversation, parseEntryId } from '../../lib/ids.shared.ts'
import { renderEntry, usePageVisible } from '@/sdk/solid'
import { retryAfter } from '../../lib/timers.shared.ts'
import { answersIn } from './messages.shared.ts'

export const NewEntry = defineEntry<Record<string, never>>('cockpit-lane.new')

export const NewLine = renderEntry(NewEntry, () => (
  <p class="flex items-center gap-2.5 text-[0.6875rem] font-semibold after:flex-1 after:border-t after:border-border after:content-['']">
    New
  </p>
))

const saidAt = ({ model }: EntryRecord) =>
  model?.[0]?.role === 'assistant' ? model[0].timestamp : undefined

export const saidIn = (entries: EntryRecord[]) => entries.map((entry) => saidAt(entry) ?? 0)

const retryMs = 5000

export function newLine(
  entries: EntryRecord[],
  { after, isWhole }: { after: number | undefined; isWhole: boolean },
): EntryRecord[] {
  if (after === undefined) return entries
  const first = entries.findIndex((entry) => answersIn([entry]).some((at) => at > after))
  const isStart =
    isWhole || entries.slice(0, first).some((entry) => (saidAt(entry) ?? Infinity) <= after)
  if (first < 0 || !isStart) return entries
  const line: EntryRecord = {
    id: parseEntryId(entries[first].id - 0.5),
    conversationId: foreignConversation,
    kind: NewEntry.kind,
    data: {},
  }
  return entries.toSpliced(first, 0, line)
}

export function useSeen(chat: {
  entries: () => EntryRecord[]
  said: (entries: EntryRecord[]) => number[]
  seenAt: () => number | undefined
  refetch: () => Promise<unknown>
  mark: (at: number) => Promise<boolean>
}) {
  const visible = usePageVisible()
  const [caughtUp, setCaughtUp] = createSignal(false)
  const [atEnd, setAtEnd] = createSignal(false)
  const [newAfter, setNewAfter] = createSignal<number>()
  const [end, setEnd] = createSignal<HTMLElement>()
  const [marked, setMarked] = createSignal(0)
  const seenUpTo = () => {
    const at = chat.seenAt()
    return at === undefined ? undefined : Math.max(at, marked())
  }
  createEffect(end, (element) => {
    if (!element) return undefined
    const observer = new IntersectionObserver((seen) => setAtEnd(seen.at(-1)!.isIntersecting))
    observer.observe(element)
    return () => observer.disconnect()
  })
  createEffect(visible, (isVisible) => {
    setCaughtUp(false)
    if (!isVisible) return undefined
    let isOver = false
    void untrack(chat.refetch).then(() => !isOver && setCaughtUp(true))
    return () => {
      isOver = true
    }
  })
  createEffect(
    () => ({
      entries: chat.entries(),
      seenAt: seenUpTo(),
      isKnown: caughtUp(),
      isWatched: caughtUp() && atEnd(),
    }),
    ({ entries, seenAt, isKnown, isWatched }, before) => {
      if (seenAt === undefined || !isKnown) return
      if (!before?.isWatched && answersIn(entries).some((at) => at > seenAt))
        setNewAfter((after) => after ?? seenAt)
      const latest = Math.max(0, ...untrack(() => chat.said(entries)))
      if (!isWatched || latest <= seenAt) return
      setMarked(latest)
      void untrack(() => chat.mark(latest)).then((noted) => {
        if (!noted) retryAfter(retryMs, () => setMarked((last) => (last === latest ? 0 : last)))
      })
    },
  )
  return { end: (element: HTMLElement) => setEnd(element), newAfter }
}
