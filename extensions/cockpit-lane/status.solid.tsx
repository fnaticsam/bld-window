import { cn } from '@/sdk/solid'
import type { Worker } from '../cockpit/refs.ts'
import type { LaneState } from '../cockpit/ui.solid.tsx'

export type Tone = 'working' | 'waiting' | 'done' | 'bad' | 'quiet' | 'gone'
export type Shown = { word: string; tone: Tone }

const dots: Record<Tone, string> = {
  working: 'bg-(--cockpit-working,var(--brand))',
  waiting: 'bg-note',
  done: 'bg-success',
  bad: 'bg-error',
  quiet: 'bg-(--cockpit-resting,var(--muted-foreground))',
  gone: 'border-[1.5px] border-muted-foreground',
}
export const lastKnown: Shown = { word: 'Last known', tone: 'gone' }
const lanes: Record<LaneState, Shown> = {
  asks: { word: 'Needs you', tone: 'waiting' },
  'needs a reply': { word: 'Needs a reply', tone: 'waiting' },
  working: { word: 'Working', tone: 'working' },
  idle: { word: 'Idle', tone: 'quiet' },
  'out of Claude': { word: 'Out of Claude', tone: 'waiting' },
  ended: { word: 'Ended', tone: 'gone' },
  unknown: { word: 'Unknown', tone: 'gone' },
  'last known': lastKnown,
}
const workers: Record<Worker['state'], Shown> = {
  working: { word: 'Working', tone: 'working' },
  finished: { word: 'Done', tone: 'done' },
  failed: { word: 'Failed', tone: 'bad' },
  stopped: { word: 'Stopped', tone: 'quiet' },
  lost: { word: 'Lost', tone: 'gone' },
  unknown: { word: 'Unknown', tone: 'gone' },
}
export const laneStatus = (state: LaneState) => lanes[state]
export const workerStatus = (state: Worker['state']) => workers[state]

export function Status(props: Shown & { class?: string }) {
  return (
    <span
      class={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-muted-foreground',
        props.tone === 'waiting' && 'font-medium text-warning',
        props.tone === 'bad' && 'font-medium text-error',
        props.class,
      )}
    >
      <span aria-hidden="true" class={cn('size-[7px] shrink-0 rounded-full', dots[props.tone])} />
      {props.word}
    </span>
  )
}
