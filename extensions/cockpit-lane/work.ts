import type { TaskGraph } from '@earendil-works/pi-durable'
import { autoPlayAt } from '../../lib/auto-play.shared.ts'
import { compareUrl } from '../../lib/compare.shared.ts'
import { hiddenConversationIds } from '../../lib/hidden-conversations.shared.ts'
import { inFlight } from '../../lib/in-flight.shared.ts'
import { openQuestion } from '../../lib/message-state.shared.ts'
import { parkedConversations } from '../../lib/parked.shared.ts'
import { underwayOf } from '../../lib/underway.shared.ts'
import type { EventRecord } from '../../shared/events.ts'
import type { ConversationSummary } from '../../shared/protocol.ts'
import type { AutomationListItem } from '../automations/refs.ts'
import type { ActivityAction } from '../conversations/refs.ts'
import type { KeptWork, OverviewState } from '../conversations/types.ts'
import type { MessagesData } from '../messages/refs.ts'
import type { PauseDocState, RunningTask } from '../pause/refs.ts'
import type { Run } from '../subagents/refs.ts'
import type { LandedData } from '../workspaces/refs.ts'
import type { WorkspaceIndex } from '../workspaces/types.ts'
import { stepsOf } from './landings.ts'
import { cut } from './records.ts'
import type {
  Doing,
  Flight,
  Helper,
  Landing,
  Paused,
  Sending,
  Submission,
  Thread,
  TimerWait,
  Work,
} from './refs.ts'
import type { Held } from './stream.ts'

export type Asked = {
  landings?: Landing[]
  progress?: KeptWork[] | 'unknown'
  activity?: NonNullable<(typeof ActivityAction)['result']>
  timers?: TimerWait[] | null
  running?: { since: number | undefined; tasks: RunningTask[] | null }
}

const longestName = 160
const longestSummary = 4000
const name = (text: string | undefined) => (text ? cut(text, longestName) : null)

const fileLine = 'Attached file: `'
function titleOf({ label, title }: ConversationSummary) {
  const at = label === 'thread' && title ? title.indexOf(fileLine) : -1
  if (at < 0) return name(title)
  const [file] = title!.slice(at + fileLine.length).split('`', 1)
  return name(title!.slice(0, at).trim() || file)
}

const isTop = (item: ConversationSummary) =>
  item.parentConversationId === undefined && item.ownerTaskId === undefined

export function landingsOf(events: EventRecord<LandedData>[], github: unknown): Landing[] {
  const repo =
    typeof github === 'string' && /^github\.com\/[\w.-]+\/[\w.-]+$/.test(github) ? github : null
  const isSha = (sha: string) => /^[0-9a-f]{7,64}$/.test(sha)
  return events.map(({ data, at }) => ({
    sha: data.sha,
    title: name(data.title),
    summary: data.summary ? cut(data.summary, longestSummary) : null,
    feature: name(data.feature),
    from: data.conversationId,
    at: Date.parse(at),
    commits: data.commitCount,
    subjects: data.commits.map(({ subject }) => cut(subject, longestName)),
    paths: data.paths.map((path) => cut(path, longestName)),
    target: cut(data.target, longestName),
    pushed: name(data.pushed),
    compare:
      repo && isSha(data.base) && isSha(data.sha) ? compareUrl(repo, data.base, data.sha) : null,
  }))
}

export function timersOf(items: AutomationListItem[], standing: Record<string, number>) {
  return items.flatMap(({ name: title, enabled, schedule, nextAt, subscribers }) =>
    enabled && schedule?.kind === 'at' && nextAt !== undefined
      ? [
          {
            name: cut(title, longestName),
            nextAt,
            subscribers: subscribers.flatMap((each) => {
              const id = typeof each === 'number' ? each : standing[each.replace(/^@/, '')]
              return id === undefined ? [] : [id]
            }),
          },
        ]
      : [],
  )
}

export function readWork(held: Held, landings: readonly Landing[] = []) {
  const conversations = held.conversations as unknown as ConversationSummary[]
  const { conversations: rows } = held.overview as unknown as OverviewState
  const index = held.workspaces as unknown as WorkspaceIndex
  const standing = held.standing as Record<string, number>
  const tasks = held.tasks as unknown as TaskGraph
  const byId = new Map<number, ConversationSummary>(conversations.map((item) => [item.id, item]))
  const parked: ReadonlySet<number> = parkedConversations(tasks, held.pause.paused === true)
  const waiting = new Set<number>(
    conversations
      .filter(({ id, busy }) => !busy && !parked.has(id) && rows[id]?.runState === 'queued')
      .map(({ id }) => id),
  )
  const overview: OverviewState['conversations'] = { ...rows }
  for (const id of waiting) overview[id] = { ...rows[id], runState: 'idle' }
  const underway = underwayOf(conversations, {
    overview,
    queue: index.queue,
    started: (held.background as { started?: Record<string, string[]> }).started,
    pending: (held.pending as { pending?: Record<string, Record<string, 'test'>> }).pending,
    live: tasks.tasks,
  })
  const concluded = held.ui['ext.conversations.concluded']
  const hidden: ReadonlySet<number> = hiddenConversationIds(
    conversations,
    Array.isArray(concluded) ? (concluded as number[]) : [],
  )
  const busy = (id: number) => !parked.has(id) && underway(id) === 'self'
  const doing = (id: number): Doing => ({
    id,
    runState: overview[id]?.runState ?? null,
    underway: underway(id) ?? null,
    parked: parked.has(id),
  })
  const listedSource = (id: number | undefined) => {
    const visited = new Set<number>()
    let current = id
    while (current !== undefined && byId.get(current)?.label === 'thread') {
      if (visited.has(current)) return undefined
      visited.add(current)
      current = byId.get(current)?.branchOf?.conversationId
    }
    return current
  }
  const latestFirst = conversations
    .filter((item) => item.parentConversationId === undefined)
    .toSorted((a, b) => (b.inputAt ?? 0) - (a.inputAt ?? 0) || b.id - a.id)
  const top = latestFirst.filter((item) => item.label !== 'thread')
  const branches = Map.groupBy(top, (item) => {
    const source = listedSource(item.branchOf?.conversationId)
    return source === item.id ? undefined : source
  })
  const open = new Set<number>()
  const visited = new Set<number>()
  const visit = (parent: number) => {
    if (visited.has(parent)) return
    visited.add(parent)
    for (const { id, inputAt } of branches.get(parent) ?? []) {
      if (hidden.has(id)) continue
      const branch = { id, busy: busy(id), inputAt }
      if (inFlight(branch, index, underway(id) !== undefined, landings)) open.add(id)
      visit(id)
    }
  }
  for (const id of Object.values(standing)) visit(id)
  const owned = Map.groupBy(
    conversations.filter((item) => item.ownerTaskId !== undefined),
    (item) => item.parentConversationId,
  )
  const below = (id: number): ConversationSummary[] =>
    ((owned as Map<number | undefined, ConversationSummary[]>).get(id) ?? []).flatMap((child) => [
      child,
      ...below(child.id),
    ])
  const seen = (held.ui['ext.conversations.seen'] ?? {}) as Record<string, number>
  const since = held.ui['ext.conversations.seenSince'] as number | null | undefined
  const unseen = ({ id, branchOf, answerAt }: ConversationSummary) => {
    const at = seen[id] ?? (branchOf ? since : undefined)
    return typeof at === 'number' && (answerAt ?? 0) > at
  }
  return {
    busy,
    byId: (id: number) => byId.get(id),
    doing,
    failedAt: (id: number) =>
      overview[id]?.runState === 'error' && !busy(id) ? (byId.get(id)?.inputAt ?? 0) : undefined,
    flights: top
      .filter((item) => open.has(item.id))
      .map((item) => ({ item, below: below(item.id) })),
    hidden,
    index,
    latestAt: Math.max(0, ...conversations.map((item) => latestOf(item) ?? 0)),
    overview,
    running: (id: number) => !parked.has(id) && byId.get(id)?.busy === true,
    standing,
    threads: latestFirst.filter((item) => item.label === 'thread' && !hidden.has(item.id)),
    underway,
    unseen,
    waits: (id: number) => waiting.has(id),
  }
}
export type ReadWork = ReturnType<typeof readWork>

export const latestOf = ({ inputAt, answerAt }: ConversationSummary) =>
  Math.max(inputAt ?? 0, answerAt ?? 0) || null

function landerOf(read: ReadWork): Work['lander'] {
  const { index } = read
  const [source, id] =
    Object.entries(index.landerConversations).find(([, each]) => !read.hidden.has(each)) ?? []
  if (id === undefined) return null
  const queue = index.queue.filter((item) => item.source === source)
  return {
    ...read.doing(id),
    landing: queue.some((item) => item.state === 'landing'),
    queued: queue.filter((item) => item.state === 'queued').length,
    latestAt:
      Object.values(index.results)
        .findLast((result) => result.lander === id && result.sha)
        ?.steps.at(-1)?.at ?? null,
  }
}

const submissionsIn = ({ queue, landerConversations }: WorkspaceIndex): Submission[] =>
  queue.map((item) => ({
    id: cut(item.id, longestName),
    from: item.conversationId,
    state: item.state,
    position: queue.filter(({ source }) => source === item.source).indexOf(item) + 1,
    tip: cut(item.tip, longestName),
    target: cut(item.target, longestName),
    lander: landerConversations[item.source] ?? null,
    steps: stepsOf(item.steps),
  }))

function notLanded({ queue, results }: WorkspaceIndex, id: number) {
  if (queue.some((item) => item.conversationId === id)) return null
  const last = Object.values(results).findLast((result) => result.conversationId === id)
  return last?.outcome === 'failed' ? cut(last.reason ?? 'The Lander gave no reason.', 300) : null
}

function workIn({ index }: ReadWork, id: number, progress: Asked['progress']): Flight['work'] {
  if (index.items[id]?.state !== 'ready') return null
  if (!progress) return 'reading'
  if (progress === 'unknown') return 'unknown'
  const kept = progress.find((item) => item.id === id)
  return kept ? { commits: kept.unlanded, edits: kept.uncommitted } : 'unknown'
}

function activityIn(
  read: ReadWork,
  { item, below }: ReadWork['flights'][number],
  stats: Asked['activity'],
): Flight['activity'] {
  const own = stats?.[item.id]
  if (!stats || !own) return null
  return {
    turns: own.turns,
    calls: own.calls,
    cost: below.reduce((sum, child) => sum + (stats[child.id]?.cost ?? 0), own.cost),
    lastAt: own.lastAt ?? null,
    workers: below.filter((child) => read.busy(child.id)).length,
  }
}

export const runningIn = (held: Held): ReadonlySet<number> =>
  new Set(
    Object.values((held.tasks as unknown as TaskGraph).tasks)
      .filter(({ state }) => state.status === 'running')
      .map(({ id }) => id),
  )

function finishing(held: Held, read: ReadWork, { running }: Asked): Paused['finishing'] {
  const now = runningIn(held)
  if (!now.size) return []
  if (!running || running.since !== held.pause.since) return 'reading'
  return (
    running.tasks
      ?.filter(({ task }) => now.has(task))
      .map(({ task, conversationId: id, title, what, startedAt }) => ({
        task,
        chat: id,
        title: read.byId(id) ? chatName(read, id)!.title : name(title),
        what: cut(what, longestName),
        since: startedAt ?? null,
      })) ?? null
  )
}

function pausedOf(held: Held, read: ReadWork, asked: Asked): Paused | null {
  const pause = held.pause as unknown as PauseDocState
  if (!pause.paused) return null
  const { since, limit, manual } = pause
  return {
    since: since ?? null,
    limited: limit && !manual ? cut(limit.model, longestName) : null,
    playsAt: autoPlayAt(pause) ?? null,
    finishing: finishing(held, read, asked),
  }
}

export function shownWork(
  held: Held,
  read: ReadWork,
  asked: Asked,
  seenAt: (id: number) => number,
): Omit<Work, 'freshness'> {
  const runs = held.runs as Record<string, Run>
  const { messages } = held.messages as unknown as MessagesData
  const { overview } = read
  const helper = (item: ConversationSummary): Helper => ({
    ...read.doing(item.id),
    parent: item.parentConversationId!,
    label: name(item.label),
    title: name(overview[item.id]?.activity ?? item.title),
    model: name(runs[item.id]?.model),
    adhoc: runs[item.id]?.adhoc === true,
  })
  const thread = (item: ConversationSummary): Thread => {
    const source = item.branchOf?.conversationId
    const agent = Object.entries(read.standing).find(([, id]) => id === source)?.[0]
    return {
      ...read.doing(item.id),
      title: titleOf(item),
      feature: name(overview[item.id]?.feature),
      from: agent === 'ultimate' ? null : (name(agent) ?? `#${source ?? '?'}`),
      unseen: read.unseen(item) && (item.answerAt ?? 0) > seenAt(item.id),
      latestAt: latestOf(item),
    }
  }
  const ultimate = read.byId(read.standing.ultimate)
  if (!ultimate) throw new Error('It has no @ultimate. Open @ultimate there once.')
  return {
    state: 'open',
    paused: pausedOf(held, read, asked),
    ultimate: { ...read.doing(ultimate.id), latestAt: latestOf(ultimate) },
    lander: landerOf(read),
    threads: read.threads.map(thread),
    flights: read.flights.map((flight) => {
      const { item, below } = flight
      return {
        ...read.doing(item.id),
        title: name(item.title),
        feature: name(overview[item.id]?.feature),
        queue: read.index.queue.find((each) => each.conversationId === item.id)?.state ?? null,
        notLanded: notLanded(read.index, item.id),
        reviewing: below.some(
          (child) =>
            child.parentConversationId === item.id &&
            read.busy(child.id) &&
            runs[child.id]?.agent === 'reviewer',
        ),
        unseen: read.unseen(item),
        latestAt: latestOf(item),
        work: workIn(read, item.id, asked.progress),
        activity: activityIn(read, flight, asked.activity),
        helpers: below.map(helper),
      }
    }),
    submissions: submissionsIn(read.index),
    landings: asked.landings ?? null,
    asks: messages.flatMap((message) =>
      openQuestion(message) && typeof message.from === 'number' ? [message.from] : [],
    ),
    timers: asked.timers === undefined ? 'reading' : asked.timers,
  }
}

export type About = {
  title: string | null
  feature: string | null
  busy: boolean
  running: boolean
  waits: boolean
  sending: Sending
}

export function chatName(read: ReadWork, id: number) {
  const item = read.byId(id)
  return (
    item && {
      title: item.label === 'lander' ? 'Lander' : titleOf(item),
      feature: name(read.overview[id]?.feature),
    }
  )
}

export function aboutChat(read: ReadWork, id: number): About | undefined {
  const item = read.byId(id)
  if (!item) return undefined
  const closed = (reason: string): Sending => ({ state: 'unavailable', reason })
  const sending = (): Sending => {
    if (item.label === 'lander')
      return closed('The Lander works through its queue by itself, so its chat is read only.')
    if (!isTop(item)) return closed('This helper takes messages through its branch.')
    const kind = item.label === 'thread' ? 'thread' : 'branch'
    if (read.hidden.has(id)) return closed(`This ${kind} has closed. Its conversation stays here.`)
    if (!item.branchOf) return closed('This chat takes messages only in its own Ultimate.')
    return { state: 'ready' }
  }
  return {
    ...chatName(read, id)!,
    busy: read.busy(id),
    running: read.running(id),
    waits: read.waits(id),
    sending: sending(),
  }
}

export const lastLanding = (read: ReadWork, id: number) =>
  Object.values(read.index.results).findLast(
    ({ outcome, conversationId }) => outcome === 'landed' && conversationId === id,
  )

export function lastMove(held: Held, read: ReadWork, id: number) {
  const { events = [] } = held.events as { events?: EventRecord<{ conversation?: number }>[] }
  const committed = events.findLast(
    ({ kind, data }) => kind === 'event.coding-tools.committed' && data.conversation === id,
  )
  return JSON.stringify([
    read.busy(id),
    committed?.id ?? null,
    lastLanding(read, id)?.sha ?? null,
    read.index.items[id]?.state ?? null,
  ])
}
