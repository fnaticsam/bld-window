import { actionRef } from '../../shared/extension-api.ts'
import type { Freshness } from '../cockpit/refs.ts'

export type Reading<T> =
  | { state: 'read'; value: T; freshness: Exclude<Freshness, { state: 'unavailable' }> }
  | { state: 'unavailable'; reason: string }

export type Task = { phase: number; id: string; doc: string }
export type Decision = {
  title: string
  owner: 'user' | 'design' | 'later' | 'unassigned'
  state: string | null
  tasks: Task[]
}
type Counts = { total: number; landed: number; held: number | null }
export type Phase = Counts & {
  n: number
  name: string
  state: string
  approved: boolean
  doc: string | null
}
export type Roadmap = Counts & {
  sha: string
  updated: number | null
  phases: Phase[]
  decisions: Decision[]
  warnings: string[]
}

export type Proof = { sha: string; build: string; checkedAt: number; passed: boolean }
export type Journey = {
  sha: string
  rehearsed: boolean
  preview: Proof | null
  phones: Proof | null
  warnings: string[]
}
export type Walkthrough = {
  heading: string
  title: string
  about: string
  earlier: string
  path: string
}

export type Span = {
  complete: boolean
  landed: number
  failed: number
  medianMs: number | null
  p90Ms: number | null
  timed: number
}
export type Outcome = { at: number; sha: string; landed: boolean; pushed: boolean }
export type Delivery = {
  lander: number | null
  queue: { queued: number; running: number; oldestAt: number | null }
  today: Span
  previous: Span
  recent: Outcome[]
  attention: Outcome[]
  advice: string
}
export type Todo = { id: number; text: string; owner: 'user' | 'ultimate' }

export type Plan = {
  state: 'plan'
  walkthrough: Walkthrough | null
  roadmap: Reading<Roadmap>
  journey: Reading<Journey> | null
  delivery: Reading<Delivery>
  todos: Reading<Todo[]>
}

export const PlanAction = actionRef<{ place: string }, Plan | { state: 'none' }>(
  'cockpit-design',
  'plan',
)

export type LibraryDoc = {
  path: string
  title: string
  about: string
  group: string | null
  archived: boolean
}
export const LibraryAction = actionRef<
  { place: string },
  Reading<{ sha: string; scoped: boolean; docs: LibraryDoc[]; note: string | null }>
>('cockpit-design', 'library')

export type Hit = LibraryDoc & { heading: string; line: number; excerpt: string }
export const FindAction = actionRef<
  { place: string; query: string; scope: string },
  { state: 'read'; sha: string; hits: Hit[] } | { state: 'unavailable'; reason: string }
>('cockpit-design', 'find')

export type Spot = {
  path: string
  sha?: string
  line?: number
  offset?: number
  task?: string
  section?: string
}
export type ReadPage = {
  state: 'read'
  sha: string
  path: string
  title: string
  group: string | null
  archived: boolean
  heading: string
  line: number
  markdown: string
  plain: string | null
  next: { line: number; offset: number } | null
}
export const ReadAction = actionRef<
  Spot & { place: string; own?: string },
  ReadPage | { state: 'unavailable'; reason: string; moved?: true }
>('cockpit-design', 'read')
