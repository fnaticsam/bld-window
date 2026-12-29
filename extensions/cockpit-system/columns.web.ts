import {
  both,
  clock,
  dayText,
  HOUR,
  isElsewhere,
  localWeekday,
  monthText,
  monthYear,
  seriesOf,
  shortWeekday,
  since,
  sum,
  total,
  weekdayText,
  whole,
} from './figures.web.ts'
import type { Column, PlaceKey } from './figures.web.ts'
import type { ChangesChart, CodeChart, HourChart, Machine, Today, TokenChart } from './refs.ts'

type Range = 'days' | 'weeks' | 'months'
export type Gap = { host: string; from: number }

const uncountedAfterMs = HOUR
const namedMissing = 6
const DAY = 24 * HOUR
const atLeast = 'At least this much: not everything was counted'

export const gapsOf = (machines: Machine[], at: number): Gap[] =>
  machines.flatMap(({ host, state, counted }) =>
    counted !== null && state !== 'asleep' && at - counted > uncountedAfterMs
      ? [{ host, from: counted }]
      : [],
  )

export const gapText = ({ host, from }: Gap, now: number) =>
  `${host} not counted since ${since(from, now)}`

function hourly(from: number, isNow: boolean) {
  const hour = clock(from)
  return {
    isNow,
    tick: isNow ? 'Now' : new Date(from).getHours() % 6 ? '' : hour,
    name: isNow
      ? `Since ${hour}`
      : `${localWeekday(from).slice(0, 3)} ${hour} to ${clock(from + HOUR)}`,
  }
}

export function tokenColumns(chart: TokenChart, gaps: Gap[], now: number) {
  const steps = chart.shares[0]?.amounts.length ?? 0
  const series = seriesOf(chart.shares, chart.others, steps)
  const isHourly = chart.step === HOUR
  const columns = series.steps.map((parts, index): Column => {
    const from = chart.startsAt + index * chart.step
    const to = from + chart.step
    const isNow = index === steps - 1 && now < to
    const notes = [
      ...(index < chart.uncounted ? [atLeast] : []),
      ...gaps.filter((gap) => to > gap.from).map((gap) => gapText(gap, now)),
    ]
    const common = { parts, notes, isNow, isShort: notes.length > 0 }
    if (isHourly) return { ...common, ...hourly(from, isNow) }
    const zone = isElsewhere('UTC', from) ? ', UTC day' : ''
    return {
      ...common,
      tick: isNow ? (zone ? 'Now' : 'Today') : shortWeekday(from),
      name:
        isNow && !zone ? 'Today so far' : `${weekdayText(from)}${isNow ? ' so far' : ''}${zone}`,
    }
  })
  return { series, columns }
}

const isCurrent = (range: Range, start: string, today: string) =>
  range === 'days'
    ? start === today
    : range === 'months'
      ? start.slice(0, 7) === today.slice(0, 7)
      : Date.parse(today) - Date.parse(start) < 7 * DAY

export const todayWords = (timeZone: string, now: number) =>
  isElsewhere(timeZone, now)
    ? `today in ${timeZone.slice(timeZone.lastIndexOf('/') + 1).replaceAll('_', ' ')}`
    : 'today'

export function spanWords(range: Range, start: string, today: Today, now: number) {
  if (range === 'days')
    return start === today.date
      ? `${todayWords(today.timeZone, now)} so far`
      : `on ${weekdayText(start)}`
  if (!isCurrent(range, start, today.date))
    return range === 'weeks' ? `in the week from ${dayText(start)}` : `in ${monthYear(start)}`
  return `this ${range === 'weeks' ? 'week' : 'month'} so far`
}

function dated(range: Range, dates: string[], index: number, today: Today, now: number) {
  const start = dates[index]
  const isNow = isCurrent(range, start, today.date)
  const isTicked = (dates.length - 1 - index) % 2 === 0
  if (range === 'days') {
    const isPlainToday = isNow && !isElsewhere(today.timeZone, now)
    return {
      isNow,
      tick: isPlainToday ? 'Today' : isTicked ? dayText(start) : '',
      name: isPlainToday ? 'Today so far' : `${weekdayText(start)}${isNow ? ' so far' : ''}`,
    }
  }
  if (range === 'weeks')
    return {
      isNow,
      tick: isNow ? 'This week' : isTicked ? dayText(start) : '',
      name: isNow ? 'This week so far' : `Week from ${dayText(start)}`,
    }
  return {
    isNow,
    tick: monthText(start),
    name: isNow ? `${monthText(start)} so far` : monthYear(start),
  }
}

const listed = (names: string[]) =>
  names.length > namedMissing
    ? `${names.slice(0, namedMissing).join(', ')} and ${names.length - namedMissing} more`
    : names.join(', ')

function coverageNotes(coverage: CodeChart['coverage'][number], missing: string[] = []) {
  if (coverage === 'complete') return []
  if (coverage === 'missing') return ['Not counted']
  return [missing.length ? `Not counted: ${listed(missing)}` : 'Not every project counted']
}

export function codeColumns(chart: CodeChart, range: Range, today: Today, now: number) {
  const nets = chart.shares.map(({ place, added, removed }) => ({
    place,
    amounts: added.map((lines, index) => lines - removed[index]),
  }))
  const merged = seriesOf(nets, chart.others, chart.dates.length)
  const waiting =
    chart.waiting && seriesOf(chart.waiting, { projects: 0, more: false }, chart.dates.length)
  const unmerged = waiting?.keys.filter((key) => key !== null) ?? []
  const series = { ...merged, keys: [...new Set([...merged.keys, ...unmerged])] }
  const side = (key: 'added' | 'removed', index: number) =>
    sum(chart.shares.map((share) => share[key][index]))
  const columns = chart.dates.map((_, index): Column => {
    const [added, removed] = [side('added', index), side('removed', index)].map(whole)
    const knows = (key: PlaceKey | undefined) =>
      chart.coverage[index] === 'complete' ||
      chart.shares.some(
        (share) =>
          (key === undefined || share.place === key) && share.added[index] + share.removed[index],
      )
    const isUnknown = !knows(undefined)
    return {
      ...dated(range, chart.dates, index, today, now),
      parts: series.steps[index],
      waiting: waiting?.steps[index],
      cells: isUnknown ? ['—', '—'] : [added, removed],
      says: {
        all: isUnknown ? 'Not known' : undefined,
        of: (key) => (knows(key) ? undefined : '—'),
      },
      notes: [
        ...(isUnknown ? [] : [`${added} added, ${removed} removed`]),
        ...coverageNotes(chart.coverage[index], chart.missing[index]),
      ],
      isPartial: chart.coverage[index] !== 'complete',
      isUnknown,
      knows,
    }
  })
  return { series, columns, waiting }
}

export const partlyCounted = 'Lines may be missing or counted twice'

export function hourColumns({ isWhole, ...chart }: HourChart, now: number) {
  const of = (amounts: (share: HourChart['shares'][number]) => number[]) =>
    seriesOf(
      chart.shares.map((share) => ({ place: share.place, amounts: amounts(share) })),
      chart.others,
      24,
    )
  const series = of(({ added }) => added)
  const gone = of(({ removed }) => removed.map((lines) => -lines)).steps
  const columns = series.steps.map((parts, index): Column => {
    const from = chart.startsAt + index * chart.step
    const removed = gone[index]
    const isMoved = parts.size + removed.size > 0
    const isUnknown = from >= chart.countedAt || (!isMoved && !isWhole)
    return {
      ...hourly(from, index === 23 && now < from + chart.step),
      parts,
      removed,
      says: {
        all: isUnknown
          ? 'Not known'
          : `${whole(total(parts))} added, ${whole(total(removed))} removed`,
        of: (key) =>
          parts.has(key) || removed.has(key)
            ? both(parts.get(key) ?? 0, removed.get(key) ?? 0)
            : isWhole && !isUnknown
              ? '0'
              : '—',
      },
      notes: isWhole ? [] : [partlyCounted],
      isPartial: isUnknown,
      isUnknown,
    }
  })
  return { series, columns }
}

export function changeColumns(chart: ChangesChart, today: Today, now: number, stale?: string) {
  const series = seriesOf(chart.shares, chart.others, chart.dates.length)
  const columns = chart.dates.map((_, index): Column => {
    const isStale = stale !== undefined && index === chart.dates.length - 1
    return {
      ...dated('days', chart.dates, index, today, now),
      parts: series.steps[index],
      notes: [...coverageNotes(chart.coverage[index]), ...(isStale ? [stale] : [])],
      isPartial: chart.coverage[index] !== 'complete',
      isUnknown: chart.coverage[index] === 'missing',
      isShort: isStale,
    }
  })
  return { series, columns }
}
