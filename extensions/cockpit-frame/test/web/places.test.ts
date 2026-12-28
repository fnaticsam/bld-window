import { expect, it } from 'vitest'
import { places } from '../../../cockpit/test/fixtures.ts'
import { menuPlaces } from '../../places.web.ts'

it('lists the most recently active first, and hides all but 15, the open one and those that ask', () => {
  const named = (count: number) =>
    Array.from({ length: count }, (_, at) => ({ ...places[0], id: `p-${at}` }))
  const all = named(20)
  const active = { 'p-3': 100, 'p-18': 200 }
  const { order, hidden } = menuPlaces(all, active, [all[16]])
  expect(order.slice(0, 5).map(({ id }) => id)).toEqual(['p-18', 'p-3', 'p-0', 'p-1', 'p-2'])
  expect(hidden.map(({ id }) => id)).toEqual(['p-14', 'p-15', 'p-17', 'p-19'])
  expect(menuPlaces(named(16), active, []).hidden).toEqual([])
})
