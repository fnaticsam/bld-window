import type { Reading } from './docs-refs.shared.ts'

type Known = { value: unknown; at: number }
type Read = { asked: number; answer: Promise<Reading<unknown>>; known: Known | undefined }

const sharedForMs = 50_000
const againAfterMs = 5000
const sentence = (error: unknown) => (error as Error).message.split('\n')[0]

export function sharedReads(now: () => number = Date.now) {
  const reads = new Map<string, Read>()
  return function shared<T>(key: string, load: () => Promise<T>): Promise<Reading<T>> {
    const last = reads.get(key)
    if (last && now() - last.asked < sharedForMs) return last.answer as Promise<Reading<T>>
    const read: Read = {
      asked: now(),
      known: last?.known,
      answer: load().then(
        (value) => {
          read.known = { value, at: now() }
          return { state: 'read', value, freshness: { state: 'fresh', at: read.known.at } }
        },
        (error: unknown) => {
          const reason = sentence(error)
          read.asked = now() - sharedForMs + againAfterMs
          if (!read.known) return { state: 'unavailable', reason }
          const { value, at } = read.known
          return { state: 'read', value, freshness: { state: 'stale', at, reason } }
        },
      ),
    }
    reads.set(key, read)
    return read.answer as Promise<Reading<T>>
  }
}
