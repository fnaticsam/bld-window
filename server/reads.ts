import type { JsonValue } from '@earendil-works/chord/json'
import { inProcess } from '../lib/errors.shared.ts'
import { retryAfter } from '../lib/timers.shared.ts'
import type { Cancel } from '../lib/timers.shared.ts'
import type { Device } from '../shared/events.ts'
import type { ReadEvent, ReadPayload, ReadSpec } from '../shared/protocol.ts'

type Send = (event: ReadEvent) => void
type Reader = Device | undefined
type Run = (spec: ReadSpec, signal: AbortSignal, reader: Reader) => Promise<unknown>

interface Entry {
  spec: ReadSpec
  reader: Reader
  subscribers: Map<symbol, { every?: number; send: Send }>
  sent?: string
  answeredAt: number
  running?: AbortController
  again?: Cancel
  shown: number
}

const privateActions = new Set([
  'models/login',
  'models/flow',
  'models/answer',
  'models/cancel',
  'models/logout',
  'models/profiles',
  'models/saveProfiles',
  'accounts/status',
  'accounts/choose',
])

let nextRev = 0

export const readKey = ({ extension, action, args, conversation }: ReadSpec, reader: Reader) =>
  JSON.stringify([
    extension,
    action,
    args ?? null,
    conversation ?? null,
    reader?.login ?? null,
    reader?.address ?? null,
    reader?.signedInAt ?? null,
  ])

const failure = (error: unknown, status?: number) => ({
  error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
  status: status ?? (error as { status?: number } | undefined)?.status ?? 500,
})

export function createReads(run: Run, now = () => Date.now()) {
  const entries = new Map<string, Entry>()
  const missing = new Set<string>()

  function publish(entry: Entry, startedAt: number, event: ReadPayload) {
    if (startedAt < entry.shown) return false
    entry.shown = startedAt
    entry.answeredAt = now()
    const stamped: ReadEvent = { ...event, rev: startedAt }
    const json = JSON.stringify(event)
    const temporary = 'error' in event && event.status >= 500
    if (temporary || json !== entry.sent) {
      entry.sent = temporary ? undefined : json
      for (const { send } of entry.subscribers.values()) send(stamped)
    }
    schedule(entry)
    return true
  }

  function schedule(entry: Entry) {
    entry.again?.()
    entry.again = undefined
    const every = Math.min(...[...entry.subscribers.values()].map((item) => item.every ?? Infinity))
    if (every === Infinity || entry.running) return
    const dueInMs = Math.max(0, entry.answeredAt + every - now())
    entry.again = retryAfter(dueInMs, () => runOnce(entry))
  }

  function runOnce(entry: Entry) {
    if (entry.running) return
    const controller = (entry.running = new AbortController())
    const startedAt = ++nextRev
    inProcess(
      'a read runs only for the pages subscribed to it, and they resubscribe to a new process, which runs it again',
      run(entry.spec, controller.signal, entry.reader)
        .then(
          (result) => ({ result: (result ?? null) as JsonValue }),
          (error: unknown) => {
            const event = failure(error)
            const name = `${entry.spec.extension}/${entry.spec.action}`
            const isMissing = event.status === 404
            if (controller.signal.aborted || (isMissing && missing.has(name))) return event
            if (isMissing) missing.add(name)
            console.error(`Read ${name} failed`)
            return event
          },
        )
        .then((event) => {
          if (controller.signal.aborted) return
          entry.running = undefined
          if (startedAt < entry.shown) {
            if (entry.sent === undefined && entry.subscribers.size) runOnce(entry)
            else schedule(entry)
          } else publish(entry, startedAt, event)
        }),
    )
  }

  return {
    subscribe(spec: ReadSpec, every: number | undefined, send: Send, reader?: Reader): Cancel {
      if (privateActions.has(`${spec.extension}/${spec.action}`)) {
        send({
          error: 'Open account settings directly for this action.',
          status: 403,
          rev: ++nextRev,
        })
        return () => {}
      }
      const key = readKey(spec, reader)
      let entry = entries.get(key)
      if (!entry) {
        entry = { spec, reader, subscribers: new Map(), answeredAt: 0, shown: 0 }
        entries.set(key, entry)
      }
      const id = Symbol(key)
      const own = entry
      own.subscribers.set(id, { every, send })
      if (own.sent === undefined) runOnce(own)
      else {
        send({ ...(JSON.parse(own.sent) as ReadPayload), rev: own.shown })
        schedule(own)
      }
      return () => {
        if (!own.subscribers.delete(id)) return
        if (own.subscribers.size) return schedule(own)
        own.running?.abort()
        own.again?.()
        entries.delete(key)
      }
    },
    answering(spec: ReadSpec, reader?: Reader) {
      const rev = ++nextRev
      const key = readKey(spec, reader)
      const entry = entries.get(key)
      return {
        rev,
        publish: (event: ReadPayload) => {
          const current = entries.get(key)
          if (current && current === entry) return publish(current, rev, event)
          return !(current && rev < current.shown)
        },
      }
    },
    refused: (status: number, message: string) => ({
      ...failure(message, status),
      rev: ++nextRev,
    }),
    size: () => entries.size,
  }
}
export type Reads = ReturnType<typeof createReads>
