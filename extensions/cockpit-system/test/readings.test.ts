import { expect, it } from 'vitest'
import { fleetReader, parseAnswer, programFor, targetOf } from '../read.ts'
import type { Answer, Source } from '../read.ts'
import {
  activityPart,
  cleanupPart,
  costsPart,
  disksPart,
  storageOf,
  usagePart,
} from '../readings.ts'

const now = Date.parse('2026-01-05T10:00:00Z')
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
const week = (left: number) => ({
  used_pct: 100 - left,
  remaining_pct: left,
  resets_at: '2026-01-08T09:00:00Z',
})
const account = (label: string, change: object = {}) => ({
  vendor: 'claude',
  profile: label,
  label,
  email: `${label}@example.com`,
  dir: `/home/example/.accounts/${label}`,
  plan: 'max',
  status: 'ok',
  weekly: week(50),
  last_good: { measured_at: ago(5), status: 'ok', weekly: week(50) },
  ...change,
})

const machines = {
  quota: {
    laptop: {
      at: ago(5),
      accounts: [
        account('rose', {
          profile: 'default',
          last_good: { measured_at: ago(20), status: 'ok', weekly: week(61) },
        }),
        account('fern', { weekly: null, last_good: null, status: 'signed out' }),
        account('moss', { vendor: 'codex', label: 'moss@example.com' }),
      ],
    },
    box: {
      at: ago(2),
      accounts: [
        account('rose', { last_good: { measured_at: ago(2), status: 'ok', weekly: week(60) } }),
        account('rose', { email: null, weekly: null, last_good: null, status: 'signed out' }),
      ],
    },
    tablet: null,
  },
  machines: {
    box: {
      at: ago(2),
      status: 'ok',
      cpu: { pct: 31 },
      mem: { total_b: 100, avail_b: 46 },
      net: { tailscale_ip: '192.0.2.7' },
      top: [{ name: 'secret-process', pid: 7 }],
      disk: [
        { mount: '/home/example/data', total_b: 500e9, free_b: 100e9 },
        { mount: '/', total_b: 960e9, free_b: 120e9 },
      ],
      storage: {
        scan: {
          at: ago(60),
          partial: false,
          items: [
            { category: 'safe_regenerable', status: 'ok', bytes: 9e9, path: '~/.cache' },
            { category: 'safe_regenerable', status: 'ok', bytes: 4e9, path: '~/.cache/deep' },
            { category: 'review_needed', status: 'ok', bytes: 3e9, path: '/home/example/old' },
            { category: 'keep', status: 'ok', bytes: 800e9, path: '/home/example/photos' },
          ],
        },
      },
      fly_runners: {
        month: '2026-01',
        month_spend_usd: 61.5,
        cap_usd: 150,
        paused: true,
        pause_reason: 'spend-alert',
        observed_at: ago(2),
      },
    },
    laptop: { at: ago(31), status: 'ok', cpu: { pct: null }, disk: null },
  },
}
const policy = {
  policy_json: {
    at: ago(3),
    codex_profile: 'unknown-one',
    claude_profile: { box: 'rose', laptop: 'rose' },
  },
}
const dashboard = {
  generated_at: ago(61),
  coverage: { headline: 'Partial: 3 of 5 sources' },
  stats: { periods: [{ id: 'week', label: 'This week', commits: 3 }], merges_complete: false },
}

it('counts an account seen on two machines once, from its newest reading', () => {
  const { items } = usagePart({ value: machines }, { value: policy }, now)
  expect(items[1].accounts).toMatchObject([
    { label: 'fern', left: null, at: null, resetsAt: null, inUse: false },
    { label: 'rose', left: 60, at: now - 120_000, inUse: true },
  ])
  expect(items[0].accounts).toMatchObject([{ label: 'Account 1', left: 50, inUse: null }])
  const split = { policy_json: { ...policy.policy_json, claude_profile: { a: 'rose', b: 'fern' } } }
  expect(
    usagePart({ value: machines }, { value: split }, now).items[1].accounts.map((a) => a.inUse),
  ).toEqual([null, null])
  const workers = {
    policy_json: {
      ...policy.policy_json,
      worker_accounts: { claude: { box: { account: 'fern' }, laptop: { account: 'fern' } } },
    },
  }
  expect(
    usagePart({ value: machines }, { value: workers }, now).items[1].accounts.map((a) => a.inUse),
  ).toEqual([true, false])
})

it('keeps unknown values unknown and tells old readings from fresh ones', () => {
  const part = disksPart({ value: machines }, now)
  expect(part.freshness.state).toBe('fresh')
  expect(part.items).toMatchObject([
    { host: 'box', at: now - 120_000 },
    { host: 'laptop', disks: null },
    { host: 'tablet', disks: null, at: null },
  ])
  expect(storageOf(part, now)[0]).toMatchObject({ free: 120e9, total: 960e9 })
  expect(storageOf(part, now)[1]).toMatchObject({ free: null, total: null })
  expect(storageOf(part, now + 60 * 60_000)[0]).toMatchObject({ free: null, total: null })
  expect(disksPart({ value: machines }, now + 29 * 60_000).freshness.state).toBe('stale')
  expect(usagePart({ value: machines }, {}, now + 80 * 60_000).freshness.state).toBe('fresh')
  expect(usagePart({ value: machines }, {}, now + 89 * 60_000).freshness.state).toBe('stale')
  expect(activityPart({ value: dashboard }, now)).toMatchObject({
    freshness: { state: 'stale' },
    coverage: 'Partial: 3 of 5 sources',
    periods: [{ merged: null, added: null, complete: false }],
  })
})

it('totals what could go without counting a folder twice, and costs with their pause', () => {
  expect(cleanupPart({ value: machines }, now).items).toEqual([
    {
      host: 'box',
      at: now - 3_600_000,
      partial: false,
      items: [
        { what: 'Caches and builds', bytes: 9e9, safe: true },
        { what: 'Needs a look first', bytes: 3e9, safe: false },
      ],
    },
  ])
  expect(costsPart({ value: machines }, now).items).toMatchObject([
    { period: 'January so far', usd: 61.5, cap: 150, paused: 'spend alert' },
  ])
  expect(costsPart({ value: { machines: { box: {} } } }, now)).toMatchObject({
    items: [],
    freshness: { state: 'unavailable' },
  })
})

it('sends no address, path, process or account folder to the browser', () => {
  const reading = { value: machines }
  const sent = JSON.stringify([
    usagePart(reading, { value: policy }, now),
    disksPart(reading, now),
    cleanupPart(reading, now),
    costsPart(reading, now),
    activityPart(
      { value: { ...dashboard, coverage: { headline: 'a@example.com ~/x /home/example/y' } } },
      now,
    ),
  ])
  expect(sent).not.toMatch(/example|@|\/home|~\/|\.cache|\.accounts|192\.0|secret-process/)
})

it('reads only listed paths on a plain host', () => {
  expect(() => programFor('fleet.sock', '/admin/killswitch')).toThrow('may not read')
  const socket = 'Library/Application Support/Monitor/monitor.sock'
  expect(targetOf({ host: 'laptop', socket }, 'socket')).toEqual({ host: 'laptop', path: socket })
  expect(targetOf({ host: 'laptop', socket }, 'summary')).toHaveProperty('failure')
  expect(targetOf(undefined, 'socket')).toEqual({
    failure: 'Not connected. Set cockpit.telemetry.',
  })
  for (const bad of [
    { host: '-oProxyCommand=x', socket },
    { host: 'a b', socket },
    { host: 'laptop', socket: '/etc/x' },
    { host: 'laptop', socket: 'a/../../x' },
    { host: 'laptop', socket: "a';x" },
  ])
    expect(targetOf(bad, 'socket')).toHaveProperty('failure')
  expect(parseAnswer('laptop', 'HTTP/1.1 503 No\r\n\r\n{}')).toHaveProperty('failure')
  expect(parseAnswer('laptop', 'HTTP/1.1 200 OK\r\n\r\n{')).toHaveProperty('failure')
  expect(parseAnswer('laptop', 'HTTP/1.1 200 OK\r\n\r\n{"a":1}')).toEqual({ value: { a: 1 } })
})

it('shares one read at a time, keeps the last good answer, and lets a part fail alone', async () => {
  let clock = 0
  let running = 0
  const asked: Source[] = []
  const answers: Partial<Record<Source, Answer>> = {}
  const read = fleetReader(
    async (_, source) => {
      expect(++running).toBe(1)
      asked.push(source)
      await Promise.resolve()
      running--
      return answers[source] ?? { value: source }
    },
    () => clock,
  )
  const target = { host: 'laptop', path: 'fleet.sock' }
  answers.dashboard = { failure: 'It answered 503.', reached: true }
  const all = () =>
    Promise.all((['machines', 'machines', 'dashboard'] as const).map((s) => read(target, s)))
  expect(await all()).toEqual([
    { value: 'machines' },
    { value: 'machines' },
    { value: undefined, failure: 'It answered 503.' },
  ])
  expect(asked).toEqual(['machines', 'dashboard'])
  clock = 60_000
  answers.machines = { failure: 'Asleep.', reached: false }
  expect(await all()).toEqual([
    { value: 'machines', failure: 'Asleep.' },
    { value: 'machines', failure: 'Asleep.' },
    { value: undefined, failure: 'Asleep.' },
  ])
  expect(asked).toHaveLength(3)
})
