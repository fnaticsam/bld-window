import { formatAgo, formatTime } from '@/sdk/solid'
import type { Freshness } from '../cockpit/refs.ts'
import { isOld } from '../cockpit/ui.solid.tsx'

const DAY = 86_400_000
export const clock = (at: number, now = Date.now()) =>
  now - at < DAY ? formatTime(at) : formatAgo(at, now, { ago: true })

export const hostNote = (host: string, freshness: Freshness) =>
  freshness.state === 'fresh' || !isOld(freshness)
    ? undefined
    : freshness.state === 'stale'
      ? `${host}: ${freshness.off ? 'no answer, last seen' : 'last known at'} ${clock(freshness.at)}`
      : freshness.reason
