import type { Freshness } from '../cockpit/refs.ts'
import type { Reading } from './read.ts'
import type {
  AccountUsage,
  ActivityPart,
  Cleanup,
  Cost,
  MachineDisks,
  Part,
  ProviderUsage,
  Storage,
} from './refs.ts'

export type Fields = Record<string, unknown>

const MINUTE = 60_000
export const WINDOW = {
  quota: 90 * MINUTE,
  machines: 30 * MINUTE,
  changes: 60 * MINUTE,
  code: 60 * MINUTE,
  usage: 120 * MINUTE,
  dashboard: 60 * MINUTE,
  cleanup: 48 * 60 * MINUTE,
}
const CLOCK_SKEW = 5 * MINUTE

export const fields = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {}
export const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : [])
export const amount = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
export const count = (value: unknown) => (Number.isSafeInteger(value) ? amount(value) : null)
export const percent = (value: unknown) => {
  const number = amount(value)
  return number !== null && number <= 100 ? number : null
}

export function clean(value: unknown, max = 80): string | null {
  if (typeof value !== 'string') return null
  const text = value
    .slice(0, 2000)
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .replace(/\S+@\S+/g, '[address]')
    .replace(/(?:~|\/(?:home|Users|root))\/\S*/g, '[path]')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '[address]')
    .trim()
  return text ? (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text) : null
}

export function time(value: unknown, now: number): number | null {
  const at = typeof value === 'string' ? Date.parse(value) : amount(value)
  if (at === null || !Number.isFinite(at) || at > now + CLOCK_SKEW) return null
  return Math.min(at, now)
}

export function freshness(
  what: string,
  at: number | null,
  limit: number,
  { failure }: Reading,
  now: number,
): Freshness {
  if (at === null)
    return { state: 'unavailable', reason: failure ?? `The fleet app has no ${what} reading yet.` }
  if (failure) return { state: 'stale', at, reason: failure }
  if (now - at > limit)
    return {
      state: 'stale',
      at,
      reason: `The last ${what} reading is more than ${limit / MINUTE} minutes old.`,
    }
  return { state: 'fresh', at }
}

const newest = (times: (number | null)[]) => {
  const known = times.filter((at) => at !== null)
  return known.length ? Math.max(...known) : null
}
const oldest = (times: (number | null)[]) => {
  const known = times.filter((at) => at !== null)
  return known.length ? Math.min(...known) : null
}

function hosts(value: unknown): [string, Fields][] {
  const { machines, quota } = fields(value)
  const names = new Set([...Object.keys(fields(machines)), ...Object.keys(fields(quota))])
  return [...names]
    .filter((name) => /^[a-z0-9][a-z0-9-]{0,40}$/i.test(name))
    .toSorted()
    .map((name) => [name, fields(fields(machines)[name])])
}

function remaining(value: unknown): number | null {
  const window = fields(value)
  const left = percent(window.remaining_pct)
  const used = percent(window.used_pct)
  if (left === null && window.remaining_pct != null) return null
  if (left !== null && used !== null && Math.abs(left + used - 100) > 0.11) return null
  return left ?? (used === null ? null : 100 - used)
}

type Sighting = { vendor: string; email: string | null; name: string } & Pick<
  AccountUsage,
  'plan' | 'left' | 'resetsAt' | 'at'
>

function seenAccount(row: Fields, quotaAt: unknown, now: number): Sighting {
  const good = fields(row.last_good)
  const kept = 'weekly' in good
  const from = kept ? good : row
  const at = time(kept ? good.measured_at : (fields(row.latest_check).checked_at ?? quotaAt), now)
  const measured = at !== null && (from.status === 'ok' || from.status === 'low')
  const reset = fields(from.weekly).resets_at
  const resetsAt = typeof reset === 'string' ? Date.parse(reset) : Number.NaN
  const over = at !== null && now - at > WINDOW.quota && resetsAt <= now
  const left = from.limit_reached === true ? 0 : remaining(from.weekly)
  const shown = measured && !over ? left : null
  return {
    vendor: String(row.vendor),
    email: typeof row.email === 'string' && row.email ? row.email.toLowerCase() : null,
    name: [row.label, row.profile].find((name) => typeof name === 'string') ?? '',
    plan: clean(from.plan ?? row.plan, 24),
    left: shown,
    resetsAt: shown !== null && Number.isFinite(resetsAt) ? resetsAt : null,
    at: shown === null ? null : at,
  }
}

function inUse(policy: Reading, vendor: string, now: number): string | null {
  const stated = fields(fields(policy.value).policy_json)
  const at = time(stated.at, now)
  if (at === null || now - at > WINDOW.quota) return null
  if (vendor === 'codex')
    return typeof stated.codex_profile === 'string' ? stated.codex_profile : null
  const workers = Object.values(fields(fields(stated.worker_accounts).claude))
  const names = new Set(
    workers.length
      ? workers.map((row) => fields(row).account)
      : Object.values(fields(stated.claude_profile)),
  )
  const [only] = names
  return names.size === 1 && typeof only === 'string' ? only : null
}

const better = (a: Sighting, b: Sighting) =>
  (a.left === null) === (b.left === null) ? (a.at ?? 0) > (b.at ?? 0) : a.left !== null

export function usagePart(machines: Reading, policy: Reading, now: number): Part<ProviderUsage> {
  const rows = Object.values(fields(fields(machines.value).quota)).flatMap((host) =>
    list(fields(host).accounts).map((row) => seenAccount(row, fields(host).at, now)),
  )
  const items = (['codex', 'claude'] as const).flatMap((provider) => {
    const mine = rows.filter((row) => row.vendor === provider)
    const emailOf = new Map(mine.flatMap((row) => (row.email ? [[row.name, row.email]] : [])))
    const merged = new Map<string, Sighting>()
    for (const row of mine) {
      const key = row.email ?? emailOf.get(row.name) ?? row.name
      const known = merged.get(key)
      if (!known || better(row, known)) merged.set(key, row)
    }
    if (!merged.size) return []
    const current = inUse(policy, provider, now)
    const accounts = [...merged.values()].toSorted((a, b) => a.name.localeCompare(b.name))
    const stated = accounts.filter((row) => row.name === current).length === 1
    const taken = new Set<string>()
    return [
      {
        provider,
        accounts: accounts.map(({ name, plan, left, resetsAt, at }, index) => {
          const short = /[@/\\]/.test(name) ? null : clean(name, 32)
          const label = short && !taken.has(short) ? short : `Account ${index + 1}`
          taken.add(label)
          return {
            id: `${provider}:${label}`,
            label,
            plan,
            left,
            resetsAt,
            at,
            inUse: stated ? name === current : null,
          }
        }),
      },
    ]
  })
  const measured = oldest(items.flatMap((item) => item.accounts.map((account) => account.at)))
  return { items, freshness: freshness('quota', measured, WINDOW.quota, machines, now) }
}

function diskName(mount: unknown, index: number) {
  if (mount === '/') return 'Main disk'
  const last =
    typeof mount === 'string' && !/^\/(?:home|Users|root)(?:\/|$)/.test(mount)
      ? clean(mount.split('/').at(-1), 40)
      : null
  return last ? `Other disk, ${last}` : `Other disk ${index + 1}`
}

function disksOf(machine: Fields): MachineDisks['disks'] {
  if (!Array.isArray(machine.disk)) return null
  const disks = list(machine.disk)
    .toSorted((a, b) => Number(b.mount === '/') - Number(a.mount === '/'))
    .flatMap((disk, index) => {
      const free = amount(disk.free_b)
      const total = amount(disk.total_b)
      if (free === null || !total || free > total) return []
      return [{ name: diskName(disk.mount, index), free, total }]
    })
  return disks.length ? disks : null
}

export function disksPart(reading: Reading, now: number): Part<MachineDisks> {
  const items = hosts(reading.value).map(([host, machine]): MachineDisks => {
    const at = time(machine.at, now)
    if (at === null) return { host, disks: null, memory: null, at }
    return {
      host,
      disks: disksOf(machine),
      memory: percent(fields(machine.mem).used_pct),
      at,
    }
  })
  const at = newest(items.map((item) => item.at))
  return { items, freshness: freshness('machine', at, WINDOW.machines, reading, now) }
}

export const storageOf = ({ items }: Part<MachineDisks>, now: number): Storage[] =>
  items.map(({ host, disks, memory, at }) => {
    const current = at !== null && now - at <= WINDOW.machines
    const main = current ? disks?.find((disk) => disk.name === 'Main disk') : undefined
    return {
      host,
      free: main?.free ?? null,
      total: main?.total ?? null,
      memory: current ? memory : null,
      at: main ? at : null,
    }
  })

const CATEGORIES = [
  { id: 'safe_regenerable', what: 'Caches and builds', safe: true },
  { id: 'safe_old_scratch', what: 'Old scratch files', safe: true },
  { id: 'review_needed', what: 'Needs a look first', safe: false },
]

export function cleanupPart(reading: Reading, now: number): Part<Cleanup> {
  const items = hosts(reading.value).flatMap(([host, machine]): Cleanup[] => {
    const scan = fields(fields(machine.storage).scan)
    const at = time(scan.at, now)
    if (at === null || !Array.isArray(scan.items)) return []
    const found = list(scan.items).flatMap(({ category, status, bytes, path }) => {
      const size = amount(bytes)
      const readable = status === 'ok' || status === 'partial'
      return size && readable ? [{ category, size, path: String(path), part: status !== 'ok' }] : []
    })
    const counted = found.filter(
      (item) => !found.some((other) => item.path.startsWith(`${other.path}/`)),
    )
    return [
      {
        host,
        at,
        partial: scan.partial === true || counted.some((item) => item.part),
        items: CATEGORIES.flatMap(({ id, what, safe }) => {
          const bytes = counted
            .filter((item) => item.category === id)
            .reduce((sum, item) => sum + item.size, 0)
          return bytes ? [{ what, bytes, safe }] : []
        }),
      },
    ]
  })
  const at = newest(items.map((item) => item.at))
  return { items, freshness: freshness('storage scan', at, WINDOW.cleanup, reading, now) }
}

function periodOf(month: unknown, now: number) {
  const start = typeof month === 'string' && /^\d{4}-\d{2}$/.test(month) ? Date.parse(month) : NaN
  if (!Number.isFinite(start)) return null
  const name = new Date(start).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })
  return new Date(now).toISOString().startsWith(String(month)) ? `${name} so far` : `All of ${name}`
}

export function costsPart(reading: Reading, now: number): Part<Cost> {
  const items = hosts(reading.value).flatMap(([, machine]): Cost[] => {
    const runners = fields(machine.fly_runners)
    const usd = amount(runners.month_spend_usd)
    const period = periodOf(runners.month, now)
    const at = time(runners.observed_at, now)
    if (usd === null || period === null || at === null) return []
    const reason = clean(runners.pause_reason, 60)?.replaceAll('-', ' ')
    return [
      {
        name: 'Test machines',
        period,
        usd,
        cap: amount(runners.cap_usd),
        paused: runners.paused === true ? (reason ?? 'no reason given') : null,
        at,
      },
    ]
  })
  const at = oldest(items.map((item) => item.at))
  return { items, freshness: freshness('cost', at, WINDOW.machines, reading, now) }
}

export function activityPart(reading: Reading, now: number): ActivityPart {
  const dashboard = fields(reading.value)
  const stats = fields(dashboard.stats)
  const at = time(dashboard.generated_at, now)
  return {
    freshness: freshness('activity', at, WINDOW.dashboard, reading, now),
    coverage: clean(fields(dashboard.coverage).headline, 120),
    periods: list(stats.periods).flatMap((period) => {
      const id = clean(period.id, 40)
      const label = clean(period.label, 24)
      if (!id || !label) return []
      return [
        {
          id,
          label,
          commits: count(period.commits),
          merged: count(period.merges),
          added: count(period.lines_added),
          complete: stats.merges_complete === true,
        },
      ]
    }),
    days: list(stats.daily)
      .slice(-14)
      .flatMap(({ date, commits }) =>
        typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
          ? [{ date, commits: count(commits) }]
          : [],
      ),
  }
}
