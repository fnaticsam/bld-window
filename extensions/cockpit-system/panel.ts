import type { PlaceSetting } from '../cockpit/api.ts'
import type { CockpitUse } from './cockpits.ts'
import type { Reading } from './read.ts'
import { amount, clean, fields, percent, time, WINDOW } from './readings.ts'
import type { Fields } from './readings.ts'
import type {
  AccountQuota,
  ChangesChart,
  CodeChart,
  Coverage,
  Others,
  PanelAction,
  PanelChange,
  Section,
  TokenChart,
  Tokens,
} from './refs.ts'
import {
  changeOf,
  DATE,
  DAY,
  ID,
  machinesPart,
  matching,
  maybe,
  must,
  nameOf,
  part,
  rows,
} from './summary.ts'
import type { Calendar, Kinds } from './summary.ts'

const HOUR = DAY / 24
const NAMED = 7

type Places = Pick<PlaceSetting, 'id' | 'title' | 'lanes' | 'repo'>[]
type Counted = { step: number; id: string; values: number[] }

const oneOf = <T extends string>(value: unknown, known: readonly T[]) =>
  must(known.find((one) => one === value))
const array = (value: unknown): unknown[] => must(Array.isArray(value) && value)
const moment = (value: unknown) => {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isFinite(at) && at
}
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

function section<T>({ content, freshness }: { content?: T } & Pick<Section<T>, 'freshness'>) {
  return { content: content ?? null, freshness }
}

const laneId = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-')

export function placeFinder(places: Places) {
  const found = new Map(
    places.flatMap((place) => place.lanes.map((lane) => [laneId(lane), place] as const)),
  )
  return (id: string) => found.get(id)
}
type Finder = ReturnType<typeof placeFinder>

export function sharesOf(counted: Counted[], steps: number, width: number, find: Finder) {
  const some = counted.filter(({ values }) => values.some(Boolean))
  const sizes = new Map<string, number>()
  for (const { id, values } of some) {
    const place = find(id)?.id
    if (place) sizes.set(place, (sizes.get(place) ?? 0) + sum(values))
  }
  const ranked = [...sizes].toSorted(([a, x], [b, y]) => y - x || a.localeCompare(b))
  const named = ranked.slice(0, NAMED).map(([place]) => place)
  const rest: Counted[] = []
  const empty = () => Array.from({ length: width }, () => Array<number>(steps).fill(0))
  const totals = new Map<string | null, number[][]>(named.map((place) => [place, empty()]))
  for (const { step, id, values } of some) {
    const place = find(id)?.id
    const key = place && named.includes(place) ? place : null
    if (key === null) rest.push({ step, id: place ?? id, values })
    const into = totals.get(key) ?? empty()
    values.forEach((value, index) => (into[index][step] += value))
    totals.set(key, into)
  }
  const folded = new Set(rest.map(({ id }) => id))
  const more = folded.delete('other')
  folded.delete('nolane')
  const others: Others = { projects: folded.size, more }
  return { shares: [...totals].map(([place, values]) => ({ place, values })), others, rest }
}

type TokenRow = Counted & { reread: number }
type Window = {
  startsAt: number
  step: number
  steps: number
  rows: TokenRow[]
  uncounted: number
  counted: number
}

function tokenRow(value: unknown, steps: number): TokenRow {
  const [index, lane, input, output, cached, compactions] = array(value)
  const step = must(amount(index))
  const all = must(amount(input))
  const reread = must(amount(cached))
  must(Number.isInteger(step) && step < steps && reread <= all)
  return {
    step,
    id: matching(lane, ID),
    values: [all + must(amount(output)), maybe(compactions, amount) ?? 0],
    reread,
  }
}

function tokenWindow(value: unknown, hosts: Fields[], steps: number, step: number, now: number) {
  const window = fields(value)
  const startsAt = must(time(window.startsAt, now))
  must(window.stepSeconds === step / 1000)
  must(hosts.length > 0)
  const from = hosts.map((host) => maybe(host.coveredFrom, moment) ?? Number.POSITIVE_INFINITY)
  const until = hosts.map((host) => maybe(host.observedAt, moment) ?? 0)
  return {
    startsAt,
    step,
    steps,
    rows: array(window.rows).map((row) => tokenRow(row, steps)),
    uncounted: Math.min(steps, Math.max(0, Math.ceil((Math.max(...from) - startsAt) / step))),
    counted: Math.floor((Math.min(...until) - startsAt) / step),
  }
}

function providerWindows(value: unknown, now: number) {
  const provider = fields(value)
  if (provider.state === 'missing') return null
  const data = fields(provider.data)
  const hosts = rows(data.hosts)
  return {
    hours: tokenWindow(data.hour, hosts, 24, HOUR, now),
    days: tokenWindow(data.day, hosts, 7, DAY, now),
  }
}

function together(a: Window, b: Window): Window {
  must(a.startsAt === b.startsAt)
  return {
    ...a,
    rows: [...a.rows, ...b.rows],
    uncounted: Math.max(a.uncounted, b.uncounted),
    counted: Math.min(a.counted, b.counted),
  }
}

type Provider = 'claude' | 'codex'
function withCockpits(window: Window, provider: Provider, use: CockpitUse, places: Places): Window {
  const { startsAt, step, steps } = window
  const own = use.used.flatMap(({ root, name, sums }) => {
    const lane = places.find(({ repo }) => repo !== undefined && repo === root)?.lanes[0]
    return sums
      .filter((counted) => counted.provider === provider)
      .map(({ hour, all, reread }) => ({
        step: Math.floor((hour - startsAt) / step),
        id: laneId(lane ?? name),
        values: [all, 0],
        reread,
      }))
  })
  const uncounted = Math.ceil(((use.allWholeSince ?? Number.POSITIVE_INFINITY) - startsAt) / step)
  return {
    ...window,
    rows: [...window.rows, ...own.filter((row) => row.step >= 0 && row.step < steps)],
    uncounted: Math.min(steps, Math.max(window.uncounted, uncounted)),
  }
}

type Merged = { since: number; changes: PanelChange[] }
function mergedOf(reading: Reading, find: Finder, now: number): Merged | undefined {
  const { content, freshness } = part(reading, 'changes', 'change', now, (data) => {
    const changes = landed(data, find, now)
    const days = daysOf(fields(data).days, 'projects', 1)
    const isAll = changes.length >= sum(days.map(countOf))
    const isCounted = days.every(({ coverage }) => coverage === 'complete')
    const since = isAll && isCounted ? Date.parse(days[0].date) : changes.at(-1)?.at
    return { since: since ?? now, changes }
  })
  return freshness.state === 'fresh' ? content : undefined
}

function tokenChart(window: Window, find: Finder, merged: Merged | undefined): TokenChart {
  const { shares, others } = sharesOf(window.rows, window.steps, 2, find)
  const named = new Set(shares.map(({ place }) => place))
  const isKnown = merged !== undefined && merged.since <= window.startsAt
  const landedIn = merged?.changes.filter(({ at }) => at >= window.startsAt) ?? []
  const mergedIn = (key: string | null) =>
    landedIn.filter(({ place }) => (named.has(place) ? place : null) === key).length
  return {
    startsAt: window.startsAt,
    step: window.step,
    shares: shares.map(({ place, values: [amounts, shortened] }) => ({
      place,
      amounts,
      compactions: sum(shortened),
      merged: isKnown ? mergedIn(place) : null,
    })),
    others,
    reread: sum(window.rows.map(({ reread }) => reread)),
    uncounted: window.uncounted,
  }
}

function usualDay({ rows: all, steps, uncounted, counted }: Window): Tokens['usual'] {
  const end = Math.min(steps - 1, counted)
  const days = end - uncounted
  if (days < 1) return null
  const full = all.filter(({ step }) => step >= uncounted && step < end)
  return { tokens: Math.round(sum(full.map(({ values }) => values[0])) / days), days }
}

function tokensOf(
  windows: { hours: Window; days: Window } | null,
  find: Finder,
  merged: Merged | undefined,
): Tokens | null {
  if (!windows) return null
  return {
    hours: tokenChart(windows.hours, find, merged),
    days: tokenChart(windows.days, find, merged),
    usual: usualDay(windows.days),
  }
}

export function tokensSection(reading: Reading, places: Places, use: CockpitUse, now: number) {
  const find = placeFinder(places)
  const merged = mergedOf(reading, find, now)
  const counted = (provider: Provider, value: unknown) => {
    const windows = providerWindows(value, now)
    return (
      windows && {
        hours: withCockpits(windows.hours, provider, use, places),
        days: withCockpits(windows.days, provider, use, places),
      }
    )
  }
  return section(
    part(reading, 'usage', 'token', now, (data) => {
      const claude = counted('claude', fields(data).claude)
      const codex = counted('codex', fields(data).codex)
      const all = claude &&
        codex && {
          hours: together(claude.hours, codex.hours),
          days: together(claude.days, codex.days),
        }
      return {
        all: tokensOf(all, find, merged),
        claude: tokensOf(claude, find, merged),
        codex: tokensOf(codex, find, merged),
      }
    }),
  )
}

type Day = {
  date: string
  coverage: Coverage
  missing: string[]
  projects: { id: string; values: number[] }[]
}

function daysOf(value: unknown, name: 'projects' | 'output', width: number): Day[] {
  const days = rows(value).map((day): Day => {
    const coverage = oneOf(day.coverage, ['complete', 'current', 'partial', 'missing'])
    return {
      date: matching(day.date, DATE),
      coverage:
        day[name] === undefined ? 'missing' : coverage === 'current' ? 'complete' : coverage,
      missing: array(day.missing ?? []).map((id) => matching(id, ID)),
      projects: array(day[name] ?? []).map((project) => {
        const [id, ...values] = array(project)
        must(values.length >= width)
        return {
          id: matching(id, ID),
          values: values.slice(0, width).map((count) => must(amount(count))),
        }
      }),
    }
  })
  const [first] = days.map(({ date }) => must(moment(date)))
  must(days.every(({ date }, index) => Date.parse(date) === first + index * DAY))
  must(days.length > 0)
  return days
}

function monday(date: string) {
  const at = Date.parse(date)
  return new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10)
}

function inSteps(days: Day[], steps: number, startOf: (date: string) => string) {
  const dates = [...new Set(days.map(({ date }) => startOf(date)))].slice(-steps)
  const shown = days.filter(({ date }) => dates.includes(startOf(date)))
  const coverage = dates.map((start): Coverage => {
    const kinds = new Set(
      shown.filter(({ date }) => startOf(date) === start).map((day) => day.coverage),
    )
    const [only] = kinds
    return kinds.size === 1 ? only : 'partial'
  })
  const counted = shown.flatMap(({ date, projects }) =>
    projects.map((project) => ({ ...project, step: dates.indexOf(startOf(date)) })),
  )
  const missing = dates.map((start) => [
    ...new Set(shown.filter(({ date }) => startOf(date) === start).flatMap((day) => day.missing)),
  ])
  return { dates, coverage, missing, counted }
}

function codeChart(
  days: Day[],
  steps: number,
  startOf: (date: string) => string,
  find: Finder,
): CodeChart {
  const { dates, coverage, missing, counted } = inSteps(days, steps, startOf)
  const { shares, others, rest } = sharesOf(counted, dates.length, 2, find)
  const nets = new Map<string, number>()
  for (const { step, id, values } of rest) {
    const [added, removed] = values
    const isUnnamed = id === 'other' || id === 'nolane'
    if (step === dates.length - 1)
      nets.set(id, (nets.get(id) ?? 0) + (isUnnamed ? added + removed : added - removed))
  }
  return {
    dates,
    coverage,
    missing: missing.map((ids) => [...new Set(ids.map((id) => find(id)?.title ?? nameOf(id)))]),
    shares: shares.map(({ place, values: [added, removed] }) => ({ place, added, removed })),
    others,
    rival: Math.max(0, ...[...nets.values()].map(Math.abs)),
  }
}

export function codeSection(reading: Reading, find: Finder, now: number) {
  return section(
    part(reading, 'code', 'code', now, (data) => {
      const days = daysOf(fields(data).buckets, 'output', 2)
      return {
        days: codeChart(days, 14, (date) => date, find),
        weeks: codeChart(days, 12, monday, find),
        months: codeChart(days, 6, (date) => `${date.slice(0, 7)}-01`, find),
      }
    }),
  )
}

function landed(data: unknown, find: Finder, now: number): PanelChange[] {
  return rows(fields(data).rows)
    .map((row) => {
      const { id, project, text, pr, at } = changeOf(row, now)
      const place = find(project)
      return { id, place: place?.id ?? null, name: place?.title ?? nameOf(project), text, pr, at }
    })
    .toSorted((a, b) => b.at - a.at)
}

const countOf = ({ projects }: Day) => sum(projects.flatMap(({ values }) => values))

function todayCount(
  days: Day[],
  changes: PanelChange[],
  calendar: Calendar,
  at: number,
  now: number,
): ChangesChart['today'] {
  const today = days.at(-1)
  if (!today || today.coverage === 'missing') return null
  if (today.date !== calendar.date(now) || today.date !== calendar.date(at)) return null
  const yesterday = days.at(-2)
  const theirs = changes.filter((change) => calendar.date(change.at) === yesterday?.date)
  const known =
    yesterday && yesterday.coverage !== 'missing' && theirs.length === countOf(yesterday)
  const clock = calendar.clock(at)
  return {
    count: countOf(today),
    before: known ? theirs.filter((change) => calendar.clock(change.at) <= clock).length : null,
  }
}

export function changesSection(
  reading: Reading,
  find: Finder,
  calendar: Calendar,
  now: number,
): Section<ChangesChart> {
  return section(
    part(reading, 'changes', 'change', now, (data, at) => {
      const days = daysOf(fields(data).days, 'projects', 1)
      const changes = landed(data, find, now)
      const { dates, coverage, counted } = inSteps(days, 14, (date) => date)
      const { shares, others } = sharesOf(counted, dates.length, 1, find)
      return {
        dates,
        coverage,
        shares: shares.map(({ place, values: [amounts] }) => ({ place, amounts })),
        others,
        today: todayCount(days, changes, calendar, at, now),
        latest: changes
          .filter((change) => calendar.date(change.at) === calendar.date(now))
          .slice(0, 5),
      }
    }),
  )
}

export function dayOf(
  reading: Reading,
  places: Places,
  calendar: Calendar,
  date: string,
  now: number,
): Section<PanelChange[]> {
  return section(
    part(reading, 'changes', 'change', now, (data) =>
      landed(data, placeFinder(places), now).filter(({ at }) => calendar.date(at) === date),
    ),
  )
}

function weeksOf(value: unknown, now: number): AccountQuota['weeks'] {
  if (value === undefined) return null
  const trend = fields(value)
  return {
    startsAt: must(time(trend.startsAt, now)),
    step: DAY / 2,
    left: array(trend.remainingPct).map((left) => maybe(left, percent)),
  }
}

function accountOf(row: Fields, now: number): AccountQuota {
  const provider = oneOf(row.vendor, ['claude', 'codex'])
  const label = must(clean(row.profile, 32))
  const at = maybe(row.measuredAt, (seen) => time(seen, now))
  const resetsAt = maybe(row.resetsAt, moment)
  const over = at !== null && now - at > WINDOW.quota && resetsAt !== null && resetsAt <= now
  const weeks = weeksOf(row.trend, now)
  return {
    id: `${provider}:${label}`,
    provider,
    label,
    left: over ? null : maybe(row.remainingPct, percent),
    resetsAt: over ? null : resetsAt,
    pace: over ? null : maybe(row.ratePerDay ?? null, amount),
    runsOutAt: over ? null : maybe(row.runsOutAt ?? null, moment),
    at,
    weeks,
    resets: rows(row.resets ?? [])
      .map((reset) => ({
        at: must(time(reset.at, now)),
        used: must(percent(reset.usedPct)),
      }))
      .filter((reset) => weeks !== null && reset.at >= weeks.startsAt)
      .toSorted((a, b) => a.at - b.at),
  }
}

export function quotaSection(reading: Reading, now: number) {
  return section(
    part(reading, 'quota', 'quota', now, (data) =>
      rows(data)
        .map((row) => accountOf(row, now))
        .toSorted((a, b) => a.id.localeCompare(b.id)),
    ),
  )
}

export function panelOf(
  reading: Reading,
  places: Places,
  kinds: Kinds,
  calendar: Calendar,
  now: number,
  use: CockpitUse = { allWholeSince: 0, used: [] },
): NonNullable<(typeof PanelAction)['result']> {
  const find = placeFinder(places)
  return {
    at: time(fields(reading.value).generatedAt, now),
    today: { date: calendar.date(now), timeZone: calendar.timeZone },
    tokens: tokensSection(reading, places, use, now),
    code: codeSection(reading, find, now),
    changes: changesSection(reading, find, calendar, now),
    quota: quotaSection(reading, now),
    machines: machinesPart(reading, kinds, now),
  }
}
