import { cell } from '../../lib/cell.web.ts'
import { api, ROOT } from '@/sdk/solid'
import { replyWasLost, whyFailed } from '../cockpit/ui.solid.tsx'
import { ReopenLaneAction } from './refs.ts'
import type { ClosedLane, Reopened } from './refs.ts'

export type ToReopen = Pick<ClosedLane, 'lane' | 'record' | 'host' | 'name' | 'at'> & {
  place: string
}
type OnOpened = (lane: string, place: string) => void
type Answer = Reopened | { state: 'unknown'; reason: string }
export type Reopening = Answer | { state: 'opening' | 'checking' }

export const reopenings = cell<Readonly<Record<string, Reopening>>>({})
export const isBusy = (now: Reopening | undefined) =>
  now?.state === 'opening' || now?.state === 'checking'

async function ask({ name: _name, ...lane }: ToReopen, check?: true): Promise<Answer> {
  try {
    return await api.action(
      ReopenLaneAction,
      { ...lane, ...(check && { check }) },
      { conversationId: ROOT },
    )
  } catch (error) {
    if (replyWasLost(error)) return { state: 'unknown' }
    return { state: check ? 'unknown' : 'refused', reason: whyFailed(error) }
  }
}

export function closedAgain(before: ReturnType<typeof reopenings.get>, listed: ClosedLane[]) {
  const isAgain = (record: string, now: Reopening) =>
    now.state === 'opened' &&
    now === before[record] &&
    listed.some((lane) => lane.record === record)
  const still = Object.entries(reopenings.get()).filter(([record, now]) => !isAgain(record, now))
  reopenings.set(Object.fromEntries(still))
}

export async function reopen(lane: ToReopen, onOpened: OnOpened, check?: true) {
  const now = (step: Reopening) => reopenings.set({ ...reopenings.get(), [lane.record]: step })
  if (isBusy(reopenings.get()[lane.record])) return
  const from = location.hash
  now({ state: check ? 'checking' : 'opening' })
  const first = await ask(lane, check)
  const known = first.state === 'unknown' && !check ? await ask(lane, true) : first
  now(known)
  if (known.state === 'opened' && location.hash === from) onOpened(known.lane, known.place)
}
