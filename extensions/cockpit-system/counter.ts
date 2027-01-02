import type { JsonValue } from '@earendil-works/chord/json'
import type { PlaceSetting } from '../cockpit/api.ts'
import type { CockpitUse, HourSum } from './cockpits.ts'
import { panelOf } from './panel.ts'
import { COUNTER_FAILURE } from './read.ts'
import type { Reading } from './read.ts'
import { amount, fields, list, percent, time } from './readings.ts'
import type { Counter, PanelAction } from './refs.ts'
import { DAY, setCalendar } from './summary.ts'

const PARTS = {
  usage: ['tokens', 'token numbers'],
  code: ['code', 'lines of code'],
  changes: ['changes', 'finished changes'],
  machines: ['machines', 'numbers of this computer'],
} as const
const absent = (tool: ReturnType<typeof fields>) =>
  tool.state === 'missing' && tool.reason === 'absent'

function emptyTool(observedAt: unknown, windows: ReturnType<typeof fields>, start: number | null) {
  return {
    state: 'ok',
    data: {
      hosts: [{ observedAt, coveredFrom: start && new Date(start).toISOString() }],
      hour: { ...fields(windows.hour), rows: [] },
      day: { ...fields(windows.day), rows: [] },
    },
  }
}

export function counterOf(
  reading: Reading,
  places: PlaceSetting[],
  setting: JsonValue | undefined,
  use: CockpitUse,
  now: number,
): NonNullable<(typeof PanelAction)['result']> {
  const given = fields(reading.value)
  const listed = given.parts
  const valid =
    given.schemaVersion === 1 &&
    given.source === 'bld' &&
    Array.isArray(listed) &&
    Object.keys(PARTS).some((part) => listed.includes(part))
  const local = places
    .filter(({ id }) => id !== 'other')
    .map((place, index) => ({ ...place, lanes: [`place${index}`] }))
  const keys = new Map(local.map(({ id, lanes }) => [id, lanes[0]]))
  const keyed = (row: unknown, at?: number) =>
    Array.isArray(row)
      ? row.map((item: unknown, index) =>
          typeof item === 'string' && index === (at ?? index) ? (keys.get(item) ?? 'other') : item,
        )
      : row
  const keyedRows = (rows: unknown, at: number) =>
    Array.isArray(rows) ? rows.map((row) => keyed(row, at)) : rows
  const daysOf = (days: unknown, name: string) =>
    list(days).map((day) => ({
      date: day.date,
      coverage: day.coverage,
      missing: keyed(day.missing),
      [name]: keyedRows(day[name], 0),
    }))
  const windowOf = (window: unknown) => ({
    ...fields(window),
    rows: keyedRows(fields(window).rows, 1),
  })
  const summary = valid ? given : {}
  const parts: Counter['parts'] = valid
    ? (Object.keys(PARTS) as Counter['parts']).filter((part) => listed.includes(part))
    : []
  const zone = fields(setting).timeZone ?? (valid ? summary.timeZone : 'UTC')
  let isZoneUnknown = typeof zone !== 'string'
  let calendar = setCalendar(undefined)
  if (typeof zone === 'string') {
    try {
      calendar = setCalendar({ timeZone: zone })
    } catch (error) {
      if (!(error instanceof Error && error.cause instanceof RangeError)) throw error
      isZoneUnknown = true
    }
  }
  const used = use.used.map((item) => ({
    ...item,
    root: null,
    name: local.find(({ repo }) => repo === item.root)?.lanes[0] ?? 'other',
  }))
  const usage = fields(summary.usage)
  const data = fields(usage.data)
  const windows = fields(data.windows)
  const start = time(fields(windows.day).startsAt, now)
  const unreadable: Counter['unreadable'] = []
  const skipped: Counter['skipped'] = []
  const toolOf = (id: 'claude' | 'codex' | 'gemini') => {
    const tool = fields(data[id])
    const { files, lines } = fields(fields(tool.data).skipped)
    if (amount(files) || amount(lines)) skipped.push(id)
    if (tool.state === 'missing' && tool.reason === 'unreadable') unreadable.push(id)
    const isOwn = ({ provider, hour }: HourSum) =>
      provider === id && start !== null && hour >= start && hour < start + 7 * DAY
    if (tool.state === 'missing' && used.some(({ sums }) => sums.some(isOwn)))
      return emptyTool(usage.observedAt, windows, absent(tool) ? start : null)
    const { hosts, hour, day } = fields(tool.data)
    if (id !== 'gemini' && data.gemini && absent(tool))
      return emptyTool(usage.observedAt, windows, start)
    return { ...tool, data: { hosts, hour: windowOf(hour), day: windowOf(day) } }
  }
  const tools = {
    claude: toolOf('claude'),
    codex: toolOf('codex'),
    ...(data.gemini ? { gemini: toolOf('gemini') } : {}),
  }
  const done = percent(fields(summary.progress).done)
  const isProgressDamaged = summary.progress != null && done === null
  const readingNow =
    parts.includes('usage') && (done !== null || usage.reason === 'first') ? { done } : null
  const [changes, code, machines] = [summary.changes, summary.code, summary.machines].map(fields)
  const computers = list(machines.data)
  const computer = computers.length === 1 ? computers[0] : undefined
  const value = {
    schemaVersion: 1,
    machines: parts.includes('machines')
      ? { ...machines, data: computer && [{ ...computer, cpuPct: null, cpu24h: null }] }
      : undefined,
    code: parts.includes('code')
      ? { ...code, data: { buckets: daysOf(fields(code.data).buckets, 'output') } }
      : undefined,
    usage: parts.includes('usage') ? { ...usage, data: tools } : undefined,
    changes: parts.includes('changes')
      ? { ...changes, data: { days: daysOf(fields(changes.data).days, 'projects'), rows: [] } }
      : undefined,
  }
  const panel = panelOf({ value, failure: reading.failure }, local, new Map(), calendar, now, {
    ...use,
    used,
  })
  const { content } = panel.tokens
  if (content && !content.gemini) {
    if (absent(tools.claude)) content.all = content.codex
    if (absent(tools.codex)) content.all = content.claude
  }
  let at: number | null = null
  let problem = !valid ? 'This telemetry summary is not supported. Run bld check.' : null
  for (const [key, numbers] of Object.values(PARTS)) {
    const section = panel[key]
    const seen = section.freshness
    if (seen.state !== 'unavailable') at = Math.max(at ?? seen.at, seen.at)
    if (seen.state === 'stale') problem ??= 'The telemetry numbers are old. Run bld check.'
    if (seen.state !== 'fresh')
      section.freshness = {
        ...seen,
        reason: `The ${numbers} could not be read. Run bld check.`,
      }
  }
  panel.quota.freshness = { state: 'unavailable', reason: 'Telemetry does not count quota.' }
  if (isProgressDamaged) problem ??= 'The telemetry progress could not be read. Run bld check.'
  if (reading.failure) problem = COUNTER_FAILURE
  return {
    ...panel,
    at,
    counter: { parts, reading: readingNow, skipped, unreadable, isZoneUnknown, problem },
  }
}
