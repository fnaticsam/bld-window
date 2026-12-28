import type { Waits } from './refs.ts'

const hash = (...parts: string[]) => `#/${parts.map(encodeURIComponent).join('/')}`

export const inboxOf = (place: string) => hash(place, 'inbox')

export function hrefOf({ place, question, lane }: Waits, firstPlace: string) {
  const at = place ?? firstPlace
  if (lane) return hash(at, 'agent', lane)
  return question ? hash(at, 'inbox', question) : inboxOf(at)
}

export function hrefFor(id: string, waits: Waits[], firstPlace: string) {
  const [newest] = waits
  if (!newest) return inboxOf(firstPlace)
  const one = waits.find((item) => item.id === id) ?? (waits.length === 1 ? newest : undefined)
  if (one) return hrefOf(one, firstPlace)
  const asked = waits.find(({ lane }) => !lane)
  return asked ? inboxOf(asked.place ?? firstPlace) : hrefOf(newest, firstPlace)
}

export function takeWaits(address: URL) {
  const id = address.searchParams.get('waits')
  address.searchParams.delete('waits')
  return id ?? undefined
}
