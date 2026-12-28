/**
 * What other cockpit screens share with Telemetry: one judgement of how full a disk, memory or processor is, so a
 * machine never gets two verdicts, and one wording for when a quota resets.
 */

/** `when(at, now)` names a moment by its day: `today 14:00`, `tomorrow 14:00`, or `Fri 2 Jan, 14:00`. */
export { when } from './figures.web.ts'

/** `high` from 75% used, `full` from 85%, by the rounded share a screen shows. Unknown is null. */
export function fullness(used: number | null): 'ok' | 'high' | 'full' | null {
  if (used === null) return null
  const shown = Math.round(used)
  return shown >= 85 ? 'full' : shown >= 75 ? 'high' : 'ok'
}

/** The share of a disk in use, 0 to 100, for `fullness`; null when a size is unknown. */
export const diskUsed = ({ free, total }: { free: number | null; total: number | null }) =>
  free === null || !total ? null : ((total - free) / total) * 100
