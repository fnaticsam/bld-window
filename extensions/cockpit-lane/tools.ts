import { errnoCode } from '../../lib/errors.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { AutomationListItem } from '../automations/refs.ts'
import { cut, isObject, objectsOf } from './records.ts'
import type { Json } from './records.ts'
import type { Job, JobsAction, Memory, MemoryAction, SetPausedAction } from './refs.ts'
import { askUltimate, readDoc, UltimateRefusal } from './stream.ts'
import { realPath } from './ultimate.ts'
import type { Missing, UltimateLead } from './ultimate.ts'
import type { UltimateWorks } from './works.ts'

const pressTimeoutMs = 15_000
const longestName = 160
const longestTrigger = 400
const longestBody = 10_000
const notOffered = 'This Ultimate does not offer that.'
const notRunning = 'This Ultimate is not running, so nothing was sent.'

const isMissingThere = (error: unknown) => error instanceof UltimateRefusal && error.status === 404
const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1)
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const memoryKinds: readonly unknown[] = ['decision', 'fact', 'lesson', 'archive']

export function memoriesOf(doc: unknown) {
  const { memories } = isObject(doc) ? doc : {}
  if (!isObject(memories)) throw new Error('its memory has an unknown shape')
  const all = Object.entries(memories)
  const known = all.flatMap(([slug, item]): Memory[] =>
    isObject(item) &&
    memoryKinds.includes(item.kind) &&
    typeof item.line === 'string' &&
    typeof item.body === 'string' &&
    typeof item.updated === 'number'
      ? [
          {
            slug: cut(slug, longestName),
            kind: item.kind as Memory['kind'],
            line: cut(item.line, longestName),
            body: cut(item.body, longestBody),
            updated: item.updated,
          },
        ]
      : [],
  )
  return {
    memories: known.toSorted((a, b) => b.updated - a.updated || a.slug.localeCompare(b.slug)),
    unread: all.length - known.length,
  }
}

function stateOf({ enabled, schedule, event, lastFireAt }: AutomationListItem, now: number) {
  if (enabled) return 'on'
  const hasPassed = schedule?.kind === 'at' && Date.parse(schedule.time) <= now
  const isOnce = schedule?.kind === 'at' || event?.once
  return hasPassed || (isOnce && lastFireAt !== undefined) ? 'over' : 'paused'
}

const isJob = (item: Json) =>
  typeof item.id === 'string' &&
  typeof item.name === 'string' &&
  typeof item.enabled === 'boolean' &&
  typeof item.trigger === 'string'

export function jobsOf(list: unknown, now: number) {
  if (!Array.isArray(list)) throw new Error('its scheduled jobs have an unknown shape')
  const known = objectsOf(list).filter(isJob) as unknown as AutomationListItem[]
  const jobs = known.map((item): Job => {
    const state = stateOf(item, now)
    return {
      id: item.id,
      name: cut(item.name, longestName),
      trigger: item.schedule?.kind === 'at' ? 'Once' : cut(capital(item.trigger), longestTrigger),
      state,
      nextAt: state === 'on' ? (item.nextAt ?? null) : null,
      lastAt: item.lastFireAt ?? null,
    }
  })
  const states: Job['state'][] = ['on', 'paused', 'over']
  return {
    jobs: jobs.toSorted(
      (a, b) =>
        states.indexOf(a.state) - states.indexOf(b.state) ||
        (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity) ||
        a.name.localeCompare(b.name),
    ),
    unread: list.length - known.length,
  }
}

export function ultimateTools(sources: {
  works: UltimateWorks
  leadOf: (host: ExtensionHost, place: string) => Promise<UltimateLead | Missing>
  now: () => number
}) {
  async function confirmed(host: ExtensionHost, place: string): Promise<UltimateLead | Missing> {
    const lead = await sources.leadOf(host, place)
    if (lead.state === 'unavailable') return lead
    const main = await sources.works.main(lead)
    return main.state === 'unavailable' ? main : lead
  }

  async function read<T extends object>(
    host: ExtensionHost,
    place: string,
    signal: AbortSignal,
    take: (lead: UltimateLead) => Promise<T>,
  ): Promise<({ state: 'known' } & T) | Missing> {
    const lead = await confirmed(host, place)
    if (lead.state === 'unavailable') return lead
    try {
      return { state: 'known', ...(await take(lead)) }
    } catch (error) {
      signal.throwIfAborted()
      const reason = isMissingThere(error)
        ? notOffered
        : `This could not be read: ${cut(messageOf(error), 300)}`
      return { state: 'unavailable', reason }
    }
  }

  async function isPaused(host: ExtensionHost, place: string) {
    const { signal } = new AbortController()
    const seen = await read(host, place, signal, async ({ port }) => {
      const brief = AbortSignal.timeout(pressTimeoutMs)
      const state = await askUltimate(port, ['pause', 'state'], null, brief)
      if (!isObject(state) || typeof state.paused !== 'boolean')
        throw new Error('its pause has an unknown shape')
      return { paused: state.paused, lasts: state.autoPlayAt === undefined }
    })
    return seen.state === 'known' ? seen : undefined
  }

  return {
    memory: (host: ExtensionHost, place: string, signal: AbortSignal) =>
      read(host, place, signal, async ({ port, root }) =>
        memoriesOf(
          await readDoc(
            port,
            async (path) => (await realPath(path)) === root,
            'lineage.memory',
            signal,
          ),
        ),
      ) satisfies Promise<NonNullable<(typeof MemoryAction)['result']>>,

    jobs: (host: ExtensionHost, place: string, signal: AbortSignal) =>
      read(host, place, signal, async ({ port }) =>
        jobsOf(await askUltimate(port, ['automations', 'list'], null, signal), sources.now()),
      ) satisfies Promise<NonNullable<(typeof JobsAction)['result']>>,

    async setPaused(
      host: ExtensionHost,
      place: string,
      paused: boolean,
    ): Promise<NonNullable<(typeof SetPausedAction)['result']>> {
      const refused = (reason: string) => ({ state: 'refused' as const, reason })
      const lead = await confirmed(host, place)
      if (lead.state === 'unavailable') return refused(lead.reason)
      let cause: unknown = 'it answered without saying so'
      try {
        const answer = await askUltimate(
          lead.port,
          ['pause', paused ? 'pause' : 'play'],
          null,
          AbortSignal.timeout(pressTimeoutMs),
        )
        if (isObject(answer) && answer.paused === paused) return { state: 'done' }
      } catch (error) {
        if (isMissingThere(error)) return refused(notOffered)
        if (errnoCode(error instanceof Error ? error.cause : undefined) === 'ECONNREFUSED')
          return refused(notRunning)
        cause = error
      }
      console.warn(`Cockpit: ${place} did not confirm ${paused ? 'Pause' : 'Play'}:`, cause)
      const seen = await isPaused(host, place)
      if (seen?.paused === paused && (seen.lasts || !paused)) return { state: 'done' }
      return seen && cause instanceof UltimateRefusal && cause.said !== undefined
        ? refused(cut(`This Ultimate refused it: ${cause.said}`, 400))
        : { state: 'unknown' }
    },
  }
}
