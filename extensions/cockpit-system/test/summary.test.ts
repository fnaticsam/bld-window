import { expect, it } from 'vitest'
import { landedPart, machinesPart, setIcons } from '../summary.ts'

const now = Date.parse('2026-01-05T10:00:00Z')
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
const row = {
  projectId: 'garden',
  repo: 'example/garden',
  pr: 7,
  sentence:
    'Beds <img src=x> water themselves, says a@example.com in /home/example/y with ghp_a1b2c3d4e5f6g7h8i9j0',
  mergedAt: ago(30),
  liveAt: ago(20),
}
const machine = {
  id: 'box',
  state: 'ok',
  observedAt: ago(2),
  availability: 'healthy',
  cpuPct: 5,
  memoryUsedPct: null,
  diskUsedPct: 84,
  cpu24h: { startsAt: ago(180), hourlyPct: [3, null, 9] },
}
const summary = (change: object = {}, machines: object[] = [machine]) => ({
  value: {
    schemaVersion: 1,
    changes: {
      state: 'ok',
      observedAt: ago(10),
      data: { rows: [{ ...row, pr: null, mergedAt: ago(40) }, row] },
      ...change,
    },
    machines: { state: 'ok', observedAt: ago(3), data: machines },
  },
})

it('gives each landed pull request by its number, with cleaned text', () => {
  const part = landedPart(summary(), now)
  expect(part.freshness).toEqual({ state: 'fresh', at: now - 600_000 })
  expect(Object.keys(part.landed)).toHaveLength(1)
  expect(part.landed).toMatchObject({ 'example/garden/7': { live: now - 1_200_000 } })
  expect(JSON.stringify(part)).not.toMatch(/@|\/home|ghp_/)
})

it('says so when the summary is old, missing or not as agreed', () => {
  const state = (reading: Parameters<typeof landedPart>[0], at = now) =>
    landedPart(reading, at).freshness.state
  expect(state(summary(), now + 51 * 60_000)).toBe('stale')
  expect(state(summary({ state: 'stale' }))).toBe('stale')
  expect(state({ ...summary(), failure: 'Asleep.' })).toBe('stale')
  expect(state({ failure: 'Asleep.' })).toBe('unavailable')
  expect(state(summary({ state: 'missing', observedAt: null, data: null }))).toBe('unavailable')
  expect(state({ value: { ...summary().value, schemaVersion: 2 } })).toBe('unavailable')
  for (const bad of [{ repo: 'evil.example/a/b' }, { pr: '7' }, { mergedAt: 'x' }])
    expect(state(summary({ data: { days: [], rows: [{ ...row, ...bad }] } }))).toBe('unavailable')
})

it('gives no loads for a machine that does not answer, and lists it last', () => {
  const away = { ...machine, id: 'laptop', state: 'stale', availability: 'unknown', cpuPct: 47 }
  const { items } = machinesPart(summary({}, [away, machine]), new Map([['box', 'server']]), now)
  const hours = { startsAt: now - 180 * 60_000, cpu: [3, null, 9] }
  expect(items).toMatchObject([
    { host: 'box', kind: 'server', state: 'healthy', cpu: 5, memory: null, disk: 84, hours },
    {
      host: 'laptop',
      kind: null,
      state: 'silent',
      cpu: null,
      disk: null,
      hours: null,
      at: now - 120_000,
    },
  ])
  expect(machinesPart(summary(), new Map(), now + 29 * 60_000).items[0]).toMatchObject({
    state: 'silent',
    cpu: null,
  })
})

it('refuses a project icon that is not a drawing', () => {
  for (const icon of ['https://example.com/a.png', 'data:text/html;base64,AA', '"><script>'])
    expect(() => setIcons({ projects: { a: { icon } } })).toThrow(
      'cockpit.telemetry.projects.a.icon',
    )
})
