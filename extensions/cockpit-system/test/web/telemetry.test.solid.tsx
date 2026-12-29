import { expect, it } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { codeColumns } from '../../columns.web.ts'
import { panelOf } from '../../panel.ts'
import { setCalendar } from '../../summary.ts'
import { TelemetryView } from '../../system.solid.tsx'
import { createView } from '../../view.web.ts'

it('says that a chosen project is part of Other, not that it used nothing', () => {
  const at = '2026-01-05T10:00:00Z'
  const looks = { color: '#7a4200', tool: false, docs: false, design: false }
  const places = Array.from('abcdefgh', (id) => ({ ...looks, id, title: id, lanes: [id] }))
  const rows = places.map(({ id }, index) => [5, id, 90 - index, 0, 0, null])
  const hour = { startsAt: '2026-01-04T11:00:00Z', stepSeconds: 3600, rows }
  const day = { startsAt: '2025-12-30T00:00:00Z', stepSeconds: 86_400, rows }
  const hosts = [{ id: 'box', observedAt: at, coveredFrom: '2025-12-30T00:00:00Z' }]
  const read = { state: 'ok', data: { hosts, hour, day } }
  const usage = { state: 'ok', observedAt: at, data: { claude: read, codex: read } }
  const [view, now] = [createView(), Date.parse(at)]
  const panel = panelOf(
    { value: { schemaVersion: 1, usage } },
    places,
    new Map(),
    setCalendar(undefined),
    now,
  )
  view.light('h')
  const props = { panel, fleet: undefined, places, now, view, icons: {} }
  const page = renderSolid(() => <TelemetryView {...props} />)
  expect(page.textContent).toContain('h is part of Other here.')
})

it('never shows an uncounted day as zero lines, and keeps a counted zero', () => {
  const shares = [{ place: 'a', added: [0, 0], removed: [0, 0] }]
  const rest = { missing: [[], []], others: { projects: 0, more: false }, rival: 0 }
  const days = { ...rest, shares, dates: ['2026-01-04', '2026-01-05'] }
  const chart = { ...days, coverage: ['missing' as const, 'complete' as const] }
  const { columns } = codeColumns(chart, 'days', { date: '2026-01-05', timeZone: 'UTC' }, 0)
  expect(columns.map(({ cells }) => cells![0])).toEqual(['—', '0'])
})
