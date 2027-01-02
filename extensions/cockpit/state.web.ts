import { takesMessages } from '../../lib/lane-name.shared.ts'
import { cell } from '../../lib/cell.web.ts'
import type { Freshness, Lane } from './refs.ts'

export type LaneState =
  | 'asks'
  | 'needs a reply'
  | 'working'
  | 'idle'
  | 'out of Claude'
  | 'ended'
  | 'unknown'
  | 'last known'
export type OpenChat = { lane: string; busy: boolean | null; old: boolean; asks?: true }

export const openChat = cell<OpenChat | undefined>(undefined)
export const waitsElsewhere = cell(0)

const checking = (freshness: Freshness) => freshness.state === 'stale' && !!freshness.checking
export const isOld = (freshness: Freshness) => freshness.state !== 'fresh' && !checking(freshness)

export const lanesEvery = (read: { hosts: { freshness: Freshness }[] } | undefined) =>
  read?.hosts.some(({ freshness }) => checking(freshness)) ? 1000 : 5000

export const isOut = ({ line }: Pick<Lane, 'line'>, now = Date.now()) =>
  !!line?.out && (line.out.until ?? Infinity) > now

export function laneState(
  lane: Pick<Lane, 'id' | 'lead' | 'state' | 'questions' | 'line'>,
  feedOld: boolean,
  chat?: OpenChat,
): LaneState {
  const live = chat?.lane === lane.id ? chat : undefined
  if (lane.questions) return 'asks'
  if (lane.state === 'offline') return 'ended'
  if (live?.old || (feedOld && (!live || !takesMessages(lane.lead)))) return 'last known'
  if (!takesMessages(lane.lead) && lane.state === 'unknown') return 'unknown'
  if (lane.lead === 'gemini' && lane.state === 'waiting') return 'asks'
  if (live?.asks) return 'asks'
  if (live?.busy) return 'working'
  if (lane.state === 'waiting') return 'asks'
  const state = live?.busy === false ? 'idle' : lane.state
  return state === 'idle' && isOut(lane) ? 'out of Claude' : state
}

export const soonerWhileChecking = (everyMs: number) => (read: { checking?: true } | undefined) =>
  read?.checking ? 400 : everyMs

export const readingAgain = 'Reading it again.'

export const asOf = (freshness: Freshness, oldSince: number | undefined): Freshness =>
  oldSince === undefined || freshness.state !== 'fresh'
    ? freshness
    : { state: 'stale', at: Math.min(freshness.at, oldSince), reason: readingAgain }
