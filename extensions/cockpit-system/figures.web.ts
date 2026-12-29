import type { Others } from './refs.ts'

export type PlaceKey = string | null
export type Parts = Map<PlaceKey, number>
export type Series = { keys: PlaceKey[]; steps: Parts[]; folded: Others }
export type Column = {
  name: string
  tick: string
  parts: Parts
  waiting?: Parts
  removed?: Parts
  says?: { all?: string; of: (key: PlaceKey) => string | undefined }
  notes: string[]
  cells?: string[]
  isNow?: boolean
  isShort?: boolean
  isPartial?: boolean
  isUnknown?: boolean
  knows?: (key: PlaceKey | undefined) => boolean
}

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const LOW = 15
const MINUS = '−'

export const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
export const total = (parts: Parts) => sum([...parts.values()])

export function seriesOf(
  shares: { place: PlaceKey; amounts: number[] }[],
  folded: Others,
  steps: number,
): Series {
  return {
    keys: shares.map(({ place }) => place),
    steps: Array.from(
      { length: steps },
      (_, step) =>
        new Map(
          shares.flatMap(({ place, amounts }) => (amounts[step] ? [[place, amounts[step]]] : [])),
        ),
    ),
    folded,
  }
}

export function together(steps: Parts[]): Parts {
  const all: Parts = new Map()
  for (const parts of steps)
    for (const [key, value] of parts) all.set(key, (all.get(key) ?? 0) + value)
  return all
}

export const todayIn = (columns: Column[]) =>
  columns.slice(-1).find(({ isNow, isUnknown }) => isNow && !isUnknown)

export const isFolded = ({ keys, folded }: Series, lit: PlaceKey | undefined) =>
  typeof lit === 'string' && !keys.includes(lit) && (folded.projects > 0 || folded.more)
export const litIn = (series: Series, lit: PlaceKey | undefined) =>
  isFolded(series, lit) ? undefined : lit
export const amountOf = (parts: Parts, lit: PlaceKey | undefined) =>
  lit === undefined ? total(parts) : (parts.get(lit) ?? 0)

export function percents(parts: Parts) {
  const all = total(parts)
  const rows = [...parts].map(([key, value]) => {
    const exact = (value / all) * 100
    return { key, value, exact, share: Math.floor(exact) }
  })
  const left = 100 - sum(rows.map(({ share }) => share))
  for (const row of rows.toSorted((a, b) => (b.exact % 1) - (a.exact % 1)).slice(0, left))
    row.share += 1
  return rows.toSorted((a, b) => b.value - a.value)
}

const grouped = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 })
const compact = new Intl.NumberFormat('en-US', { notation: 'compact' })
const withTenths = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const sign = (value: number) => (value > 0 ? '+' : value < 0 ? MINUS : '')
export const whole = (value: number) => grouped.format(Math.abs(value))
export const signed = (value: number) => sign(value) + whole(value)
export const both = (added: number, removed: number) => `+${whole(added)} ${MINUS}${whole(removed)}`
export const tokens = (value: number) => compact.format(value).replace('K', 'k')
export const short = (value: number) =>
  (value < 0 ? MINUS : '') + withTenths.format(Math.abs(value)).replace('K', 'k')
export const roughly = (value: number) =>
  Math.abs(value) < 10_000 ? signed(value) : sign(value) + tokens(Math.abs(value))
export const moreLines = (net: number) =>
  `${whole(net)} ${net < 0 ? 'fewer' : 'more'} lines of code`
export const several = (count: number, noun: string) =>
  `${whole(count)} ${noun}${count === 1 ? '' : 's'}`
export const othersText = ({ projects, more }: Others) =>
  projects
    ? `${projects}${more ? '+' : ''} ${projects === 1 && !more ? 'project' : 'projects'}`
    : ''

const zoned = (options: Intl.DateTimeFormatOptions, timeZone?: string) => {
  const format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone })
  return (at: number | string) =>
    format.format(typeof at === 'string' ? Date.parse(at) : at).replace(',', '')
}
const weekday = { weekday: 'short', day: 'numeric', month: 'short' } as const
export const dayText = zoned({ day: 'numeric', month: 'short' }, 'UTC')
export const weekdayText = zoned(weekday, 'UTC')
export const shortWeekday = zoned({ weekday: 'short', day: 'numeric' }, 'UTC')
export const monthText = zoned({ month: 'short' }, 'UTC')
export const monthYear = zoned({ month: 'short', year: 'numeric' }, 'UTC')
export const localDay = zoned({ day: 'numeric', month: 'short' })
export const localWeekday = zoned(weekday)
export const clock = zoned({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

const wall = (at: number, timeZone?: string) => new Date(at).toLocaleString('sv-SE', { timeZone })
export const isElsewhere = (timeZone: string, at: number) => wall(at, timeZone) !== wall(at)

export function since(at: number, now: number) {
  return localWeekday(at) === localWeekday(now) ? clock(at) : `${localDay(at)} ${clock(at)}`
}
export function when(at: number, now: number) {
  const days = [now, new Date(now).setHours(24)].map(localWeekday).indexOf(localWeekday(at))
  return `${['today', 'tomorrow'][days] ?? `${localWeekday(at)},`} ${clock(at)}`
}
export function lasting(ms: number) {
  if (ms < HOUR) return several(Math.max(1, Math.round(ms / MINUTE)), 'minute')
  return ms < 2 * DAY
    ? several(Math.round(ms / HOUR), 'hour')
    : several(Math.round(ms / DAY), 'day')
}
export const ago = (at: number, now: number) =>
  now - at < MINUTE
    ? 'just now'
    : now - at < HOUR
      ? `${Math.floor((now - at) / MINUTE)} min ago`
      : `${lasting(now - at)} ago`

export const isLate = (at: number, written: number | null) =>
  written !== null && written - at > 10 * MINUTE

export function runsOf(
  values: (number | null)[],
  x: (index: number) => number,
  y: (value: number) => number,
  floor: number,
) {
  const runs: string[][] = [[]]
  const ends: [number, number][] = []
  values.forEach((value, index) => {
    if (value === null) {
      runs.push([])
      return
    }
    const run = runs.at(-1)!
    if (!run.length) ends.push([index, index])
    ends.at(-1)![1] = index
    run.push(`${x(index).toFixed(2)} ${y(value).toFixed(2)}`)
  })
  return runs
    .filter((run) => run.length)
    .map((run, index) => {
      const [from, to] = ends[index].map((end) => x(end).toFixed(2))
      const line = `M${run.join('L')}`
      return { line, area: `${line}L${to} ${floor}L${from} ${floor}Z` }
    })
}
