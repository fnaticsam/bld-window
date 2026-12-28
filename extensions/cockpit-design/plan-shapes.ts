import type {
  Decision,
  Delivery,
  Hit,
  Journey,
  LibraryDoc,
  Outcome,
  Phase,
  Proof,
  Roadmap,
  Span,
} from './docs-refs.shared.ts'

type Json = Record<string, unknown>
type Shape<T> = (value: unknown) => T

export const plainExcerpt = (markdown: string) =>
  markdown
    .replaceAll(/\[([^\][]*)\]\([^()]*\)/g, '$1')
    .replaceAll(/\*\*|`|^\s*(?:#+|[-*+>]) /g, '')
    .replaceAll(/^[\s|]+|[\s|]+$/g, '')
    .replaceAll(/\s*\|[\s|]*/g, ' · ')
    .replaceAll(/\s+/g, ' ')

const strange = () =>
  new Error('The plan is in a shape the cockpit does not know. Update the cockpit and the project.')

const only =
  <T>(is: (value: unknown) => value is T): Shape<T> =>
  (value) => {
    if (!is(value)) throw strange()
    return value
  }
const orNull =
  <T>(shape: Shape<T>): Shape<T | null> =>
  (value) =>
    value === null ? null : shape(value)
const listOf =
  <T>(shape: Shape<T>, most: number): Shape<T[]> =>
  (value) => {
    if (!Array.isArray(value) || value.length > most) throw strange()
    return value.map(shape)
  }
const matching = (pattern: RegExp) =>
  only((value): value is string => typeof value === 'string' && pattern.test(value))

const object = only(
  (value): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value),
)
const flag = only((value) => typeof value === 'boolean')
const text = only((value) => typeof value === 'string')
const count = only((value): value is number => Number.isSafeInteger(value) && Number(value) >= 0)
const duration = only((value): value is number => Number.isFinite(value) && Number(value) >= 0)
const time = (value: unknown) => count(Date.parse(text(value)))
const sha = matching(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)
const path = matching(/^(?!.*(?:^|\/)\.\.?(?:\/|$))[\w./-]{1,256}$/)

const edition =
  <T>(shape: (sha: string, data: Json) => T): Shape<T> =>
  (value) => {
    const { sha: at, data } = object(value)
    return shape(sha(at), object(data))
  }

const counts = ({ total, landed, held }: Json) => ({
  total: count(total),
  landed: count(landed),
  held: orNull(count)(held),
})

function phase(value: unknown): Phase {
  const { n, name, state, approved, doc, ...rest } = object(value)
  return {
    ...counts(rest),
    n: count(n),
    name: text(name),
    state: matching(/^[a-z-]{1,20}$/)(state),
    approved: flag(approved),
    doc: orNull(path)(doc),
  }
}

function decision(value: unknown): Decision {
  const { title, owner, state, packets } = object(value)
  const named = text(owner)
  return {
    title: text(title),
    owner: named === 'design' || named === 'later' || named === 'unassigned' ? named : 'user',
    state: orNull(text)(state),
    tasks: listOf((item) => {
      const task = object(item)
      return {
        phase: count(task.phase),
        id: matching(/^[\w-]{1,60}$/)(task.id),
        doc: path(task.doc),
      }
    }, 2000)(packets),
  }
}

export const roadmapShape = edition(
  (at, { updated, phases, decisions, warnings, ...rest }): Roadmap => ({
    ...counts(rest),
    sha: at,
    updated: orNull(time)(updated),
    phases: listOf(phase, 100)(phases),
    decisions: listOf(decision, 500)(decisions),
    warnings: listOf(text, 200)(warnings),
  }),
)

function proof(value: unknown): Proof {
  const { sha: tested, build, checkedAt, status } = object(value)
  return {
    sha: sha(tested),
    build: text(build),
    checkedAt: time(checkedAt),
    passed: matching(/^(?:pass|fail)$/)(status) === 'pass',
  }
}

export const journeyShape = edition((at, { source, preview, phones, warnings }): Journey => ({
  sha: at,
  rehearsed: text(source) === 'test-present',
  preview: orNull(proof)(preview),
  phones: orNull(proof)(phones),
  warnings: listOf(text, 50)(warnings),
}))

function span(value: unknown): Span {
  const { complete, landed, failed, medianMs, p90Ms, timed } = object(value)
  return {
    complete: flag(complete),
    landed: count(landed),
    failed: count(failed),
    medianMs: orNull(duration)(medianMs),
    p90Ms: orNull(duration)(p90Ms),
    timed: count(timed),
  }
}

function outcome(value: unknown): Outcome {
  const { at, sha: tip, state, pushed } = object(value)
  return {
    at: count(at),
    sha: matching(/^[0-9a-f]{7,64}$/)(tip),
    landed: matching(/^(?:landed|failed)$/)(state) === 'landed',
    pushed: flag(pushed),
  }
}

export function deliveryShape(value: unknown): Delivery {
  const { available, lander, queue, today, previous, recent, attention, advice } = object(value)
  if (!flag(available)) throw new Error('The project has no record of its landings yet.')
  const { queued, running, oldestAt } = object(queue)
  return {
    lander: orNull(count)(lander),
    queue: { queued: count(queued), running: count(running), oldestAt: orNull(count)(oldestAt) },
    today: span(today),
    previous: span(previous),
    recent: listOf(outcome, 200)(recent),
    attention: listOf(outcome, 200)(attention),
    advice: text(advice),
  }
}

function libraryDoc(value: unknown): LibraryDoc {
  const { path: at, title, about, group, archived } = object(value)
  return {
    path: path(at),
    title: text(title),
    about: text(about),
    group: text(group),
    archived: flag(archived),
  }
}

export function catalogShape(value: unknown) {
  const { sha: at, data } = object(value)
  return { sha: sha(at), docs: listOf(libraryDoc, 2000)(data) }
}

export function hitsShape(value: unknown) {
  const { sha: at, data } = object(value)
  return {
    sha: sha(at),
    hits: listOf((item): Hit => {
      const { heading, line, excerpt } = object(item)
      return {
        ...libraryDoc(item),
        heading: text(heading),
        line: count(line),
        excerpt: plainExcerpt(text(excerpt)),
      }
    }, 20)(data),
  }
}

export const pageShape = edition((at, data) => ({
  ...libraryDoc(data),
  sha: at,
  heading: text(data.heading),
  line: count(data.line),
  text: (data.tableHead === undefined ? '' : text(data.tableHead)) + text(data.text),
  next: orNull((item) => {
    const { line, offset } = object(item)
    return { line: count(line), offset: count(offset) }
  })(data.next),
}))
export type Page = ReturnType<typeof pageShape>
