import { otherLook } from '../../lib/place-of.shared.ts'
import type { Place } from '../cockpit/refs.ts'

const shownAtFirst = 15

export const unlisted = (id: string): Place =>
  id === otherLook.id
    ? { ...otherLook, docs: false, design: false }
    : { ...otherLook, id, title: id, tool: false, docs: true, design: true }

export function menuPlaces(places: Place[], active: Record<string, number>, alwaysShown: Place[]) {
  const order = places.toSorted((a, b) => (active[b.id] ?? 0) - (active[a.id] ?? 0))
  const rest = order.slice(shownAtFirst).filter((place) => !alwaysShown.includes(place))
  return { order, hidden: rest.length > 1 ? rest : [] }
}
