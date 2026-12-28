import { cell } from '../../lib/cell.web.ts'
import { keepLast, plural, ROOT, useAction } from '@/sdk/solid'
import type { Lane } from '../cockpit/refs.ts'
import type { LaneState } from '../cockpit/ui.solid.tsx'
import { ClosedOfferedAction } from './refs.ts'

export type ToClose = Pick<Lane, 'id' | 'host' | 'name' | 'lastActivity'> & {
  place: string
  project?: string
}

export const closing = cell<ToClose | undefined>(undefined)

export const canClose = (lane: Pick<Lane, 'closable'>, state: LaneState | undefined) =>
  !!lane.closable && (state === 'idle' || state === 'ended')

export function useCloses() {
  const read = useAction(ClosedOfferedAction, null, { conversation: ROOT, onError: keepLast })
  return () => read.data()?.offered !== false
}

const minute = 60_000
const sizes = [
  [24 * 60 * minute, 'day'],
  [60 * minute, 'hour'],
  [minute, 'minute'],
] as const

export function idleFor(since: number | null, now: number) {
  const quiet = since === null ? 0 : now - since
  const [size, unit] = sizes.find(([length]) => quiet >= length) ?? []
  return size && unit ? plural(Math.floor(quiet / size), unit) : undefined
}
