import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { temp } from '../../../test/helpers.ts'
import { readTrace } from '../cockpits.ts'
import { panelOf } from '../panel.ts'
import { setCalendar } from '../summary.ts'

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
  const now = Date.parse(at)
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
})
