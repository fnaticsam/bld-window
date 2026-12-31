import { dirname, join } from 'node:path'
import { runDirectChild } from '../../lib/direct-child.ts'
import { errnoCode, isMissing } from '../../lib/errors.shared.ts'
import { onlyOursToChange, UnsafeCommand } from '../../lib/own-command.ts'
import { cut, isObject, parseLine, stringOf } from './records.ts'
import type { Json } from './records.ts'
import type { Closed, ClosedLane, Closing, Reopened as Listed } from './refs.ts'

type Reopened = Exclude<Listed, { state: 'opened' }> | { state: 'opened'; lane: string }
export type LaneToClose = { actor: string; host: string; lane: string }
export type LaneToReopen = LaneToClose & { record: string }

const second = 1000
const limits = { timeoutMs: 150 * second, maxBytes: 64 * 1024 }

export const isSha64 = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
export const isLane = (value: unknown): value is string =>
  typeof value === 'string' && /^l-[0-9a-f]{16}$/.test(value)
export const isHost = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9.-]{0,62}$/i.test(value)

export function recordIn({ host, lane, record }: Json) {
  if (!isHost(host) || !isLane(lane) || !isSha64(record))
    throw new Error('Name a closed lane as the list of closed lanes does.')
  return { host, lane, record }
}

function closedLane(row: unknown): ClosedLane & { project: string | null } {
  const { name, project, agent, at, reason, mail } = isObject(row) ? row : {}
  const closedAt = Date.parse(stringOf(at) ?? '')
  if (
    !isObject(row) ||
    typeof name !== 'string' ||
    (agent !== 'claude' && agent !== 'codex') ||
    Number.isNaN(closedAt) ||
    (reason !== null && typeof reason !== 'string') ||
    typeof mail !== 'boolean'
  )
    throw new Error('A closed lane has a shape this cockpit does not read.')
  return {
    ...recordIn(row),
    name: cut(name, 100),
    project: stringOf(project) ?? null,
    lead: agent,
    at: closedAt,
    reason: reason === null ? null : cut(reason, 400),
    mail,
  }
}

const refusedBy = (reply: Json, otherwise = 'It stays open. Try again.') => ({
  state: 'refused' as const,
  reason: cut(stringOf(reply.reason) ?? otherwise, 400),
})

export const warn = (what: string, error: unknown) =>
  console.warn(
    `Cockpit: ${what}:`,
    error instanceof UnsafeCommand ? error.message : (errnoCode(error) ?? 'no reason given'),
  )

export async function askBeside(
  message: string,
  name: string,
  verb: string,
  named: Record<string, string>,
  within: { timeoutMs: number; maxBytes: number },
) {
  const program = join(dirname(message), name)
  const flags = Object.entries(named).flatMap(([flag, value]) => [`--${flag}`, value])
  await onlyOursToChange(program)
  const run = await runDirectChild(program, [verb, ...flags], within)
  return 'stopped' in run || run.code !== 0 ? undefined : parseLine({ at: 0, text: run.stdout })
}

export const isInstalled = (message: string, name: string) =>
  onlyOursToChange(join(dirname(message), name)).then(
    () => true,
    (error: unknown) => !isMissing(error),
  )

export function laneCloser() {
  const underway = new Map<string, Promise<Closed>>()
  const opening = new Map<string, Promise<Reopened>>()

  const ask = (message: string, verb: string, named: Record<string, string>) =>
    askBeside(message, 'lane-close', verb, named, limits)

  async function outcome(...asked: Parameters<typeof ask>): Promise<Closed> {
    const reply = await ask(...asked)
    if (reply?.result === 'closed')
      return {
        state: 'closed',
        at: Date.now(),
        record: isSha64(reply.record) ? reply.record : null,
      }
    if (reply?.result === 'gone') return { state: 'gone', at: Date.now() }
    return reply?.result === 'refused' ? refusedBy(reply) : { state: 'unknown' }
  }

  async function opened(
    message: string,
    verb: 'reopen' | 'opened',
    { actor, host, lane, record }: LaneToReopen,
  ): Promise<Reopened> {
    try {
      const reply = await ask(message, verb, { actor, host, lane, record })
      if (reply?.result === 'opened' && isLane(reply.lane))
        return { state: 'opened', lane: reply.lane }
      if (reply?.result === 'starting') {
        const reason = stringOf(reply.reason)
        return { state: 'starting', reason: reason === undefined ? null : cut(reason, 400) }
      }
      return reply?.result === 'refused' ? refusedBy(reply, 'Try again.') : { state: 'unknown' }
    } catch (error) {
      warn('a lane cannot be reopened', error)
      return verb === 'opened'
        ? { state: 'unknown' }
        : {
            state: 'refused',
            reason: `Reopening from here isn’t set up yet. Reopen it in its terminal on ${host}.`,
          }
    }
  }

  return {
    async look(message: string, lane: LaneToClose): Promise<Closing> {
      try {
        const reply = await ask(message, 'look', { ...lane })
        if (reply?.result === 'gone') return { state: 'gone', at: Date.now() }
        if (reply?.result === 'refused') return refusedBy(reply)
        const session = stringOf(reply?.session)
        if (reply?.result !== 'open' || !session)
          return { state: 'refused', reason: `${lane.host} did not answer. Try again.` }
        const since = Date.parse(stringOf(reply.since) ?? '')
        return {
          state: 'open',
          session,
          since: Number.isNaN(since) ? null : since,
          agentEnded: reply.agent === null,
          reopens:
            reply.reopens === null
              ? null
              : cut(
                  stringOf(reply.reopens) ?? 'It cannot be reopened from here. Update lane-close.',
                  400,
                ),
        }
      } catch (error) {
        warn('a lane cannot be closed', error)
        return {
          state: 'refused',
          reason: `Closing from here isn’t set up yet. Close it in its terminal on ${lane.host}.`,
        }
      }
    },

    async close(message: string, lane: LaneToClose, session: string): Promise<Closed> {
      const running = underway.get(lane.lane)
      if (running) return await running
      const closing = outcome(message, 'close', { ...lane, session }).finally(() =>
        underway.delete(lane.lane),
      )
      underway.set(lane.lane, closing)
      return await closing
    },

    check: async (message: string, lane: LaneToClose, session: string): Promise<Closed> =>
      await (underway.get(lane.lane) ?? outcome(message, 'check', { ...lane, session })),

    async closed(message: string, actor: string) {
      if (!(await isInstalled(message, 'lane-close'))) return { lanes: [], unread: [] }
      const failed = 'The closed lanes could not be read. Close this list and open it to try again.'
      const reply = await ask(message, 'closed', { actor }).catch((error: unknown) => {
        warn('the closed lanes cannot be read', error)
        throw new Error(failed)
      })
      if (reply?.result === 'refused') throw new Error(refusedBy(reply, failed).reason)
      const { lanes, unread } = reply ?? {}
      if (!Array.isArray(lanes) || !Array.isArray(unread) || !unread.every(isHost))
        throw new Error(failed)
      return { lanes: lanes.map(closedLane), unread }
    },

    async reopen(message: string, lane: LaneToReopen): Promise<Reopened> {
      const running = opening.get(lane.lane)
      if (running) return await running
      const reopening = opened(message, 'reopen', lane).finally(() => opening.delete(lane.lane))
      opening.set(lane.lane, reopening)
      return await reopening
    },

    checkReopened: async (message: string, lane: LaneToReopen): Promise<Reopened> =>
      await (opening.get(lane.lane) ?? opened(message, 'opened', lane)),
  }
}
