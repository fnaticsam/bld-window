import type { JsonValue } from '@earendil-works/chord/json'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import type { Freshness } from '../cockpit/refs.ts'
import type { Reading } from './read.ts'
import { clean, fields, freshness, list, percent, time, WINDOW } from './readings.ts'
import type { Fields } from './readings.ts'
import type { Machine, OwnRow, Part } from './refs.ts'

export const DAY = 24 * 60 * 60_000
export const ID = /^[a-z0-9][a-z0-9-]{0,80}$/
const REPO = /^[\w-][\w.-]*\/[\w-][\w.-]*$/
export const DATE = /^\d{4}-\d{2}-\d{2}$/

class Unreadable extends Error {}
export function must<T>(value: T | null | undefined | false): T {
  if (value === null || value === undefined || value === false) throw new Unreadable()
  return value
}
export const maybe = <T>(value: unknown, read: (value: unknown) => T | null | false): T | null =>
  value === null ? null : must(read(value))
export const rows = (value: unknown) => list(must(Array.isArray(value) && value))
export const matching = (value: unknown, pattern: RegExp) =>
  must(typeof value === 'string' && pattern.test(value) && value)

export function part<T>(
  { value, failure }: Reading,
  name: 'changes' | 'machines' | 'usage' | 'code' | 'quota',
  what: string,
  now: number,
  read: (data: unknown, at: number) => T,
): { content?: T; freshness: Freshness } {
  const missing = (reason: string) => ({ freshness: { state: 'unavailable' as const, reason } })
  if (value === undefined) return missing(failure ?? 'The fleet app has no summary yet.')
  const summary = fields(value)
  const section = fields(summary[name])
  if (summary.schemaVersion === 1 && section.state === 'missing')
    return missing(`The fleet app could not read its ${name}. Open it to see why.`)
  try {
    must(summary.schemaVersion === 1 && (section.state === 'ok' || section.state === 'stale'))
    const at = must(time(section.observedAt, now))
    const content = read(section.data, at)
    const seen = freshness(what, at, WINDOW[name], { value, failure }, now)
    if (section.state === 'stale' && seen.state === 'fresh')
      return {
        content,
        freshness: { state: 'stale', at, reason: `The fleet app has no newer ${what} reading.` },
      }
    return { content, freshness: seen }
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error
    return missing(`This page cannot read the fleet app's ${name}. Update this page to match it.`)
  }
}

export function setIcons(setting: JsonValue | undefined): Map<string, string> {
  return new Map(
    Object.entries(fields(fields(setting).projects)).flatMap(([id, value]) => {
      const { icon } = fields(value)
      if (icon === undefined) return []
      if (
        typeof icon !== 'string' ||
        !(
          /^data:image\/(?:png|svg\+xml);base64,[\w+/]{1,12000}={0,2}$/.test(icon) ||
          /^M[a-z\d\s.,-]{1,1000}$/i.test(icon)
        )
      )
        throw new Error(
          `Set cockpit.telemetry.projects.${id}.icon to a small PNG or SVG data URL, or the path of a 24 px line drawing.`,
        )
      return [[id, icon]]
    }),
  )
}

export function setOwnRows(setting: JsonValue | undefined, places: { id: string }[]): OwnRow[] {
  return Object.entries(fields(fields(setting).projects)).flatMap(([id, value]) => {
    const { title, color } = fields(value)
    if (title === undefined) return []
    const name = `cockpit.telemetry.projects.${id}`
    if (id === 'other' || id === 'nolane')
      throw new Error(
        `Take title out of ${name}: the summary keeps lines without a project under that name. Name the lane differently to give it a row.`,
      )
    if (!ID.test(id) || places.some((place) => place.id === id))
      throw new Error(
        `Take title out of ${name}, or name a lane there, in lowercase with dashes, that is not a place of its own.`,
      )
    if (typeof title !== 'string' || !title.trim()) throw new Error(`Set ${name}.title to a text.`)
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))
      throw new Error(`Set ${name}.color to #rrggbb.`)
    return [{ id, title, color }]
  })
}

const KINDS = ['laptop', 'desktop', 'server'] as const
export type Kinds = Map<string, Machine['kind']>

export function setKinds(setting: JsonValue | undefined): Kinds {
  return new Map(
    Object.entries(fields(fields(setting).machines)).map(([host, value]) => {
      const kind = KINDS.find((known) => known === value)
      if (!kind) throw new Error(`Set cockpit.telemetry.machines.${host} to ${KINDS.join(', ')}.`)
      return [host, kind]
    }),
  )
}

function calendarOf(timeZone: string) {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone })
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, timeStyle: 'medium' })
  return {
    timeZone,
    date: (at: number) => date.format(at),
    clock: (at: number) => clock.format(at),
  }
}
export type Calendar = ReturnType<typeof calendarOf>

export function setCalendar(setting: JsonValue | undefined): Calendar {
  const { timeZone = 'UTC' } = fields(setting)
  try {
    return calendarOf(String(timeZone))
  } catch (error) {
    throw new Error('Set cockpit.telemetry.timeZone to a time zone like Europe/Vienna.', {
      cause: error,
    })
  }
}

export const nameOf = (id: string) =>
  id
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')

export function changeOf(row: Fields, now: number) {
  const at = must(time(row.mergedAt, now))
  const repo = matching(row.repo, REPO)
  const number = maybe(row.pr, (pr) => Number.isSafeInteger(pr) && Number(pr) > 0 && Number(pr))
  const said = typeof row.sentence === 'string' ? hideSecrets(row.sentence.slice(0, 2000)) : null
  const text = clean(said, 400) ?? 'A change without a description'
  return {
    id: number === null ? `${repo} ${at} ${text}` : `${repo}/${number}`,
    project: matching(row.projectId, ID),
    text,
    pr: number === null ? null : { number, url: `https://github.com/${repo}/pull/${number}` },
    live: maybe(row.liveAt, (live) => time(live, now)),
    at,
  }
}

const WEEK = 7 * 24 * 60 * 60_000

export function landedPart(reading: Reading, now: number) {
  const { content, freshness: seen } = part(reading, 'changes', 'change', now, (data, seenAt) =>
    rows(fields(data).rows)
      .map((row) => changeOf(row, now))
      .filter(({ at }) => at > seenAt - WEEK),
  )
  return {
    landed: Object.fromEntries(
      (content ?? []).flatMap(({ id, pr, text, at, live }) =>
        pr ? [[id.toLowerCase(), { title: text, at, live }]] : [],
      ),
    ),
    freshness: seen,
  }
}

const STATES = ['healthy', 'busy', 'asleep', 'unknown'] as const

function countedAt(summary: unknown, host: string, now: number): number | null {
  const { claude, codex } = fields(fields(fields(summary).usage).data)
  const seen = [claude, codex].map((provider) => {
    const hosts = list(fields(fields(provider).data).hosts)
    return time(hosts.find(({ id }) => id === host)?.observedAt, now)
  })
  return seen.reduce((a, b) => (a === null || b === null ? null : Math.min(a, b)))
}

function hoursOf(value: unknown, now: number): Machine['hours'] {
  const { startsAt, hourlyPct } = fields(value)
  return {
    startsAt: must(time(startsAt, now)),
    cpu: (must(Array.isArray(hourlyPct) && hourlyPct) as unknown[]).map((hour) =>
      maybe(hour, percent),
    ),
  }
}

function machineOf(row: Fields, summary: unknown, kinds: Kinds, now: number): Machine {
  const at = maybe(row.observedAt, (seen) => time(seen, now))
  const known = must(STATES.find((state) => state === row.availability))
  const host = matching(row.id, ID)
  const machine = {
    host,
    kind: kinds.get(host) ?? null,
    cpu: maybe(row.cpuPct, percent),
    memory: maybe(row.memoryUsedPct, percent),
    disk: maybe(row.diskUsedPct, percent),
    hours: maybe(row.cpu24h, (hours) => hoursOf(hours, now)),
    at,
    counted: countedAt(summary, host, now),
  }
  if (known === 'healthy' || known === 'busy')
    if (row.state === 'ok' && at !== null && now - at <= WINDOW.machines)
      return { ...machine, state: known }
  const state = known === 'asleep' ? 'asleep' : 'silent'
  return { ...machine, state, cpu: null, memory: null, disk: null, hours: null }
}

export function machinesPart(reading: Reading, kinds: Kinds, now: number): Part<Machine> {
  const { content, freshness: seen } = part(reading, 'machines', 'machine', now, (data) =>
    rows(data).map((row) => machineOf(row, reading.value, kinds, now)),
  )
  const quiet = ({ state }: Machine) => Number(state === 'silent' || state === 'asleep')
  return {
    items: (content ?? []).toSorted(
      (a, b) => quiet(a) - quiet(b) || a.host.localeCompare(b.host, 'en'),
    ),
    freshness: seen,
  }
}
