import { mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { temp } from '../../../test/helpers.ts'
import { readTrace } from '../cockpits.ts'
import { hourColumns } from '../columns.web.ts'
import { counterOf } from '../counter.ts'
import { panelOf, withOwnRows } from '../panel.ts'
import { ask, localTarget } from '../read.ts'
import { setCalendar, setOwnRows } from '../summary.ts'

const at = '2026-01-05T10:00:00Z'
const names = Array.from({ length: 8 }, (_, index) => `p${index}`)
const places = [...names, 'q.fan'].map((lane) => ({ id: `my-${lane}`, title: lane, lanes: [lane] }))
const rows = [
  ...names.map((lane, index) => [5, lane, 90 - index, 10, 50, null]),
  ...['q-fan', 'shed', 'other', 'nolane'].map((lane) => [6, lane, 1, 0, 0, 2]),
]
const data = {
  hosts: [{ id: 'box', observedAt: at, coveredFrom: '2026-01-01T00:00:00Z' }],
  hour: { startsAt: '2026-01-04T11:00:00Z', stepSeconds: 3600, rows },
  day: { startsAt: '2025-12-30T00:00:00Z', stepSeconds: 86_400, rows },
}
const both = { claude: { state: 'ok', data }, codex: { state: 'ok', data } }
const value = { schemaVersion: 1, usage: { state: 'ok', observedAt: at, data: both } }

it('names the seven biggest places, folds the rest into Other and loses no token', () => {
  const { tokens, code } = panelOf(
    { value },
    places,
    new Map(),
    setCalendar(undefined),
    Date.parse(at),
  )
  const { hours, usual } = tokens.content!.all!
  const named = names.slice(0, 7).map((name) => `my-${name}`)
  expect(hours.shares.map(({ place }) => place)).toEqual([...named, null])
  expect(hours.shares.flatMap(({ amounts }) => amounts).reduce((a, b) => a + b)).toBe(1552)
  expect(hours).toMatchObject({ others: { projects: 3, more: true }, reread: 800 })
  expect(hours.shares.at(-1)!.compactions).toBe(16)
  expect(usual).toEqual({ tokens: 386, days: 4 })
  expect(code).toMatchObject({ content: null, freshness: { state: 'unavailable' } })
})

it('gives a lane its own row, even a small one, and takes it out of its place', () => {
  const [own, group] = [{ id: 'q-fan', title: 'Q', color: '#2563eb' }, ['p0', 'q.fan']]
  const all = places.slice(0, 8).map((place, index) => (index ? place : { ...place, lanes: group }))
  const mine = withOwnRows(all, setOwnRows({ projects: { p0: { color: 'x' }, 'q-fan': own } }, all))
  const panel = panelOf({ value }, mine, new Map(), setCalendar(undefined), Date.parse(at))
  const totals = panel.tokens.content!.all!.hours.shares.map(({ amounts }) => Math.max(...amounts))
  expect([panel.own, totals]).toEqual([[own], [200, 198, 196, 194, 192, 190, 2, 374]])
})

const [now, zoom] = [Date.parse(at), [{ id: 'q-fan', title: 'Q', color: '#2563eb' }]]

it("keeps a project's own calls when its only or first lane has a row", () => {
  const sums = [{ hour: now - 3_600_000, provider: 'claude' as const, all: 5000, reread: 0 }]
  const used = [{ wholeSince: 0, lastRow: 1, sums, root: '/home', name: 'Home app' }]
  const use = { allWholeSince: 0, used }
  for (const lanes of [['q.fan'], ['q.fan', 'p0']]) {
    const mine = withOwnRows([{ id: 'home', title: 'Home', lanes, repo: '/home' }], zoom)
    const { tokens } = panelOf({ value }, mine, new Map(), setCalendar(undefined), now, use)
    expect(tokens.content!.claude!.hours.shares[0].place).toBe('home')
  }
})

it('knows no lines after the cutoff, and names a row with only unmerged lines', () => {
  const [output, waiting] = [names.map((lane) => [lane, 90, 0]), [['q-fan', 4, 0]]]
  const buckets = [{ date: '2026-01-05', coverage: 'complete', output, waiting }]
  const times = { startsAt: '2026-01-04T11:00:00Z', countedAt: '2026-01-05T09:00:00Z' }
  const lines = [21, 22].map((hour) => [hour, 'p0', 9, 1])
  const hour = { ...times, stepSeconds: 3600, steps: 24, coverage: 'complete', rows: lines }
  const code = { state: 'ok', observedAt: at, data: { buckets, hour } }
  const [reading, mine] = [{ value: { schemaVersion: 1, code } }, withOwnRows(places, zoom)]
  const { content } = panelOf(reading, mine, new Map(), setCalendar(undefined), now).code
  expect(hourColumns(content!.hours!, now).columns[22].isUnknown).toBe(true)
  expect(content!.days).toMatchObject({ waiting: [{ place: 'q-fan' }], shares: { length: 7 } })
})

it('counts net code from the code of each day, without its tests or broader totals', () => {
  const day = { date: '2026-01-04', coverage: 'complete', projects: [['p0', 9, 900]] }
  const output = [
    ['p0', 30, 10, 500, 0],
    ['shed', 5, 25, 0, 0],
  ]
  const buckets = [day, { ...day, date: '2026-01-05', output }]
  const code = { state: 'ok', observedAt: at, data: { buckets } }
  const reading = { value: { schemaVersion: 1, code } }
  const { days } = panelOf(reading, places, new Map(), setCalendar(undefined), Date.parse(at)).code
    .content!
  expect(days).toMatchObject({ coverage: ['missing', 'complete'], rival: 20 })
  expect(days.shares).toEqual([
    { place: 'my-p0', added: [0, 30], removed: [0, 10] },
    { place: null, added: [0, 5], removed: [0, 25] },
  ])
})

it("adds a cockpit's own calls once, and knows a project without merged changes", async () => {
  const file = join(await temp(), 'trace.sqlite')
  using db = new DatabaseSync(file)
  db.exec('CREATE TABLE calls (at REAL, kind TEXT, name TEXT, result TEXT)')
  const add = db.prepare('INSERT INTO calls VALUES (?, ?, ?, ?)')
  const result = '{"input":1,"output":2,"cacheRead":30,"cacheWrite":4}'
  const call = (kind: string) => add.run(now - 60_000, kind, 'x/claude-1', result)
  call('model')
  call('tool')
  const none = { wholeSince: 0, lastRow: 0, sums: [] }
  const once = await readTrace(file, none, now)
  call('model')
  const used = await readTrace(file, await readTrace(file, once, now), now)
  expect(used).toMatchObject({ wholeSince: 0, lastRow: 3, sums: [{ all: 74, reread: 60 }] })
  const change = { projectId: 'p0', repo: 'o/p0', pr: 1, mergedAt: at, liveAt: null }
  const days = [{ date: '2026-01-04', coverage: 'complete', projects: [['p0', 1]] }]
  const changes = { state: 'ok', observedAt: at, data: { days, rows: [change] } }
  const reading = { value: { ...value, changes } }
  const use = { allWholeSince: 0, used: [{ ...used, root: null, name: 'P0' }] }
  const { tokens } = panelOf(reading, places, new Map(), setCalendar(undefined), now, use)
  const [first, second] = tokens.content!.claude!.hours.shares
  expect(first.amounts.filter(Boolean)).toEqual([100, 74])
  expect([first.merged, second.merged]).toEqual([1, 0])
  const place = { id: 'p0', title: 'P', lanes: ['p1'], repo: '/project', color: '', prototypes: [] }
  const twins = ['a--b', 'a-b'].map((id) => ({ ...place, id, repo: `/${id}` }))
  const given = { value: { ...value, source: 'bld', parts: ['usage'] } }
  const mine = (root: string) => ({ ...use, used: [{ ...used, root, name: 'P1' }] })
  const local = counterOf(given, [place], {}, mine(place.repo), now)
  const share = local.tokens.content!.all!.hours.shares.find((row) => row.place === 'p0')
  expect(share?.amounts.filter(Boolean)).toEqual([200, 74])
  expect(counterOf({ value }, [place], {}, use, now).tokens.content).toBeNull()
  const apart = counterOf(given, twins, {}, mine('/a--b'), now)
  expect(apart.tokens.content!.claude!.hours.shares.map((row) => row.place)).toEqual(['a--b', null])
})

it('reads only a small plain summary inside home, without following links', async () => {
  const home = await temp()
  const [agreed, folder] = ['.bld/telemetry/summary.json', join(home, '.bld/telemetry')]
  const file = join(home, agreed)
  await mkdir(folder, { recursive: true })
  await writeFile(file, '{"schemaVersion":1}')
  await writeFile(join(folder, 'other.json'), '{}')
  const read = async (summary = agreed) => {
    const target = localTarget({ summary }, home)
    return 'failure' in target ? target : ask(target, 'summary')
  }
  const refused = async (summary?: string) =>
    expect(await read(summary)).toHaveProperty('failure', expect.stringContaining('bld check'))
  expect(await read()).toEqual({ value: { schemaVersion: 1 } })
  const other = 'apps/my-bld/telemetry/summary.json'
  await mkdir(join(home, 'apps/my-bld/telemetry'), { recursive: true })
  await writeFile(join(home, other), '{"schemaVersion":2}')
  expect(await read(other)).toEqual({ value: { schemaVersion: 2 } })
  await mkdir(join(home, 'counter'))
  await writeFile(join(home, 'counter/good'), '{}')
  const outside = [`../${agreed}`, `/${agreed}`, `apps/../${agreed}`, join(home, agreed)]
  for (const bad of [...outside, '.bld/telemetry/other.json', 'counter/good']) await refused(bad)
  await rename(folder, join(home, 'moved'))
  await symlink('../moved', folder)
  await refused()
  await rm(file)
  await symlink('other.json', file)
  await rm(folder)
  await rename(join(home, 'moved'), folder)
  await refused()
  await rm(file)
  await writeFile(file, '{}'.padEnd(257 * 1024))
  await refused()
})

it('refuses contradictory days, broken counts and a summary without a known part', () => {
  const changesOf = (coverage: string, count: number, date = '2026-01-05') => {
    const days = [{ date, coverage, projects: [['p0', count]] }]
    const changes = { state: 'ok', observedAt: at, data: { days, rows: [] } }
    const reading = { value: { schemaVersion: 1, changes } }
    return panelOf(reading, places, new Map(), setCalendar(undefined), now).changes.content
  }
  expect([changesOf('missing', 1), changesOf('complete', 1.6)]).toEqual([null, null])
  expect(changesOf('current', 1)?.coverage).toEqual(['complete'])
  expect(changesOf('current', 1, '2026-01-04')?.coverage).toEqual(['partial'])
  const unknown = { value: { ...value, source: 'bld', parts: ['unknown'] } }
  const { counter } = counterOf(unknown, [], {}, { allWholeSince: 0, used: [] }, now)
  expect(counter?.problem).toContain('not supported')
})

const bld = (more: object, failure?: string) =>
  counterOf(
    { value: { ...value, source: 'bld', parts: ['usage', 'code', 'changes'], ...more }, failure },
    [],
    {},
    { allWholeSince: 0, used: [] },
    now,
  )
const dayOf = (more: object) => ({
  state: 'ok',
  observedAt: at,
  data: { days: [{ date: '2026-01-05', ...more }], buckets: [{ date: '2026-01-05', ...more }] },
})

it('calls kept numbers old while the summary cannot be read', () => {
  const { counter, tokens } = bld({}, 'no answer')
  expect(tokens.content).not.toBeNull()
  expect([tokens.freshness.state, !!counter?.problem]).toEqual(['stale', true])
})

it('keeps the other parts when the progress is damaged, and says so', () => {
  const changes = dayOf({ coverage: 'complete', projects: [['p0', 1]] })
  for (const progress of ['x', [], {}, { done: 101 }]) {
    const { counter } = bld({ changes, progress })
    expect([counter?.reading, counter?.problem]).toEqual([
      null,
      expect.stringContaining('progress'),
    ])
  }
  expect(bld({ changes, progress: { done: 3 } }).counter).toMatchObject({
    reading: { done: 3 },
    problem: null,
  })
})

it('takes no empty list, inexact total or waiting lines of a missing day for a number', () => {
  const big = Number.MAX_SAFE_INTEGER
  const complete = { coverage: 'complete' }
  for (const projects of [
    null,
    [
      ['p0', big],
      ['p1', 2],
    ],
  ])
    expect(bld({ changes: dayOf({ ...complete, projects }) }).changes.content).toBeNull()
  for (const more of [
    { ...complete, output: null },
    { ...complete, output: [['p0', big, 2]] },
  ])
    expect(bld({ code: dayOf(more) }).code.content).toBeNull()
  const code = dayOf({ coverage: 'missing', waiting: [['p0', 4, 0]] })
  const hosted = { value: { schemaVersion: 1, code } }
  expect(panelOf(hosted, places, new Map(), setCalendar(undefined), now).code.content).toBeNull()
  const tool = {
    state: 'ok',
    data: { ...data, day: { ...data.day, rows: [[5, 'p0', big, 2, 0, 0]] } },
  }
  const usage = {
    ...value.usage,
    data: { claude: tool, codex: { state: 'missing', reason: 'absent' } },
  }
  expect(bld({ usage }).tokens.content).toBeNull()
})
