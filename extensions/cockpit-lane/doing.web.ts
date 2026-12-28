import type { Freshness } from '../cockpit/refs.ts'
import { isOld } from '../cockpit/ui.solid.tsx'
import type { LaneState } from '../cockpit/ui.solid.tsx'
import { conversationState, conversationWait, stateWord, waitLabel } from '../messages/ui.solid.tsx'
import type { ConversationState } from '../messages/ui.solid.tsx'
import { settledState, workingLabels } from '../sidebar/ui.solid.tsx'
import type { appearance } from '../sidebar/ui.solid.tsx'
import type { Doing, Flight, Helper, Work, WorkAction } from './refs.ts'
import { lastKnown } from './status.solid.tsx'
import type { Shown, Tone } from './status.solid.tsx'

export type WorkRead = (typeof WorkAction)['result']
type Told = { word: string; state?: ConversationState }

export const openWork = (work: WorkRead) => (work?.state === 'open' ? work : undefined)
export const oldOf = (freshness: Freshness | undefined) =>
  freshness?.state === 'stale' && isOld(freshness) ? freshness : undefined

const logOf = (work: Work, only?: number) => ({
  messages: work.asks
    .filter((from) => only === undefined || from === only)
    .map((from, id) => ({
      id,
      from: from as never,
      to: 'user' as const,
      text: '',
      at: 0,
      reply: true,
      state: 'delivered' as const,
    })),
})
const factsOf = (doing: Doing, kind: 'primary' | 'subagent' | 'other') => ({
  id: doing.id,
  kind,
  runState: doing.runState ?? undefined,
  busy: doing.underway !== null,
  parked: doing.parked,
})
export const submissionOf = (work: Work | undefined, from: number | undefined) =>
  work?.submissions.find((item) => item.from === from)
const timersOf = ({ timers }: Work) => (Array.isArray(timers) ? timers : [])
const restingWord = (state: ConversationState, { timers }: Work) =>
  (state === 'idle' || state === 'done') && !Array.isArray(timers)
    ? (timers ?? 'unknown')
    : undefined
function stateOf(
  doing: Doing,
  kind: 'primary' | 'other',
  work: Work,
  only?: number,
): ConversationState {
  const state = conversationState(factsOf(doing, kind), logOf(work, only), timersOf(work))
  const runsOrAsks = state === 'working' || state === 'waits'
  const isHeld = kind === 'primary' ? !runsOrAsks : state === 'awaiting'
  return work.paused && isHeld ? 'paused' : state
}
const waitOf = (doing: Doing, work: Work) =>
  waitLabel(conversationWait(factsOf(doing, 'other'), logOf(work, doing.id), timersOf(work)))

export function branchState(
  flight: Doing & Partial<Pick<Flight, 'queue' | 'reviewing'>>,
  work: Work,
): { label: string; tone: keyof typeof appearance } {
  if (flight.queue === 'landing') return { label: 'landing', tone: 'success' }
  if (flight.queue) return { label: 'submitted', tone: 'success' }
  const state = stateOf(flight, 'other', work, flight.id)
  if (state === 'paused') return { label: 'paused', tone: 'paused' }
  if (state === 'working')
    return {
      label: flight.reviewing
        ? 'reviewing'
        : flight.underway === 'below' || flight.underway === 'background'
          ? workingLabels[flight.underway]
          : 'working',
      tone: 'brand',
    }
  if (state === 'waits') return { label: 'waits on you', tone: 'waiting' }
  if (state === 'awaiting') return { label: waitOf(flight, work) ?? 'waiting', tone: 'awaiting' }
  if (state === 'failed') return { label: 'failed', tone: 'failed' }
  const resting = restingWord(state, work)
  if (resting) return { label: resting, tone: 'quiet' }
  return flight.runState === null
    ? { label: 'unknown', tone: 'quiet' }
    : { label: 'idle', tone: 'quiet' }
}

export const helperState = (helper: Helper) =>
  conversationState(factsOf(helper, 'subagent'), { messages: [] })

export function ultimateDoes(read: WorkRead): Told {
  const work = openWork(read)
  if (!work) return { word: read ? 'unknown' : 'reading' }
  if (oldOf(work.freshness)) return { word: 'last known' }
  const { ultimate, asks } = work
  const state = stateOf(ultimate, 'primary', work)
  return {
    word: restingWord(state, work) ?? stateWord(state, asks.length, waitOf(ultimate, work)),
    state,
  }
}

export function landerDoes(work: Work): Told {
  const { lander } = work
  if (!lander) return { word: 'unknown' }
  if (oldOf(work.freshness)) return { word: 'last known' }
  if (lander.landing) return { word: 'landing', state: 'working' }
  const state = stateOf(lander, 'other', work, lander.id)
  return { word: restingWord(state, work) ?? stateWord(state), state }
}

const laneStates: Partial<Record<ConversationState, LaneState>> = {
  working: 'working',
  waits: 'asks',
}

export function ultimateLaneState(read: WorkRead): LaneState {
  const { word, state } = ultimateDoes(read)
  if (word === 'last known') return 'last known'
  return state ? (laneStates[state] ?? 'idle') : 'unknown'
}

export const helperWord = (helper: Helper) => {
  const state = helperState(helper)
  if (state === 'working') return 'working'
  return settledState(state)?.word.toLowerCase() ?? (helper.runState === null ? 'unknown' : 'idle')
}

const tones: Record<ConversationState, Tone> = {
  working: 'working',
  waits: 'waiting',
  done: 'done',
  failed: 'bad',
  awaiting: 'quiet',
  paused: 'quiet',
  idle: 'quiet',
}
const branchTones: Record<keyof typeof appearance, Tone> = {
  brand: 'working',
  waiting: 'waiting',
  success: 'done',
  failed: 'bad',
  awaiting: 'quiet',
  paused: 'quiet',
  quiet: 'quiet',
  unseen: 'quiet',
}
const shown = (word: string, tone: Tone): Shown => ({
  word: word.charAt(0).toUpperCase() + word.slice(1),
  tone,
})
const told = ({ word, state }: Told) => shown(word, state ? tones[state] : 'gone')

export function chatDoes(read: WorkRead, id: number | undefined): Shown | undefined {
  if (id === undefined) return told(ultimateDoes(read))
  const work = openWork(read)
  if (!work) return read && shown('unknown', 'gone')
  if (work.lander?.id === id) return told(landerDoes(work))
  const flight = [...work.flights, ...work.threads].find((each) => each.id === id)
  const helper = work.flights.flatMap(({ helpers }) => helpers).find((each) => each.id === id)
  if (!flight && !helper) return undefined
  if (oldOf(work.freshness)) return lastKnown
  if (helper) return told({ word: helperWord(helper), state: helperState(helper) })
  const { label, tone } = branchState(flight!, work)
  return shown(label, branchTones[tone])
}
