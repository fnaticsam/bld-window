import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import type { JsonValue } from '@earendil-works/chord/json'
import type { JsonObject } from '@earendil-works/pi-durable'
import { exec } from '../../lib/exec.ts'
import { onlyOursToChange, UnsafeCommand } from '../../lib/own-command.ts'
import { helpCommands } from '../../lib/help-commands.ts'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import { isHere } from '../../lib/is-here.ts'
import { otherLook, otherPlace, placeOf } from '../../lib/place-of.shared.ts'
import type { PlaceSetting, ServerLane } from './api.ts'
import type { Deaf, Freshness, Lane, LeadKind, PullRequest, Silence, Worker } from './refs.ts'

type Private = Pick<
  ServerLane,
  'tmux' | 'thread' | 'gemini' | 'claudeSession' | 'claudeLink' | 'pid'
>
type FeedLane = Omit<ServerLane, 'place'> & { project: string | null; repo?: string }
export type Feed = { hosts: { host: string; freshness: Freshness }[]; lanes: FeedLane[] }

const SHARED_FOR = 15_000
const CHECK_AGAIN_AFTER = 2500
const fields = (value: JsonValue | undefined, what: string): JsonObject => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`The lane feed has no valid ${what}.`)
  return value
}
const list = (value: JsonValue | undefined, what: string) => {
  if (!Array.isArray(value)) throw new Error(`The lane feed has no valid ${what}.`)
  return value.map((item) => fields(item, what))
}
const countOf = (value: JsonValue | undefined) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
const text = (value: JsonValue | undefined, length = 100) =>
  typeof value === 'string'
    ? value
        .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
        .trim()
        .slice(0, length) || null
    : null
const matching = (value: JsonValue | undefined, shape: RegExp) =>
  typeof value === 'string' && shape.test(value) ? value : null
const time = (value: JsonValue | undefined) => {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isNaN(at) ? null : at
}
const shown = (value: JsonValue | undefined, length?: number) =>
  text(typeof value === 'string' ? hideSecrets(value) : value, length)
function required<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`The lane feed has no valid ${what}.`)
  return value
}
const hostOf = (value: JsonValue | undefined) =>
  required(matching(value, /^[a-z0-9][a-z0-9.-]{0,62}$/i), 'host')
const idOf = (value: JsonValue | undefined) =>
  required(matching(value, /^[A-Za-z0-9:_-]{1,128}$/), 'id')

const leads: Record<string, LeadKind> = {
  claude: 'claude',
  codex: 'codex',
  gemini: 'gemini',
  ultimate: 'ultimate',
}
const laneStates: Record<string, Lane['state']> = {
  working: 'working',
  waiting: 'waiting',
  blocked: 'waiting',
  idle: 'idle',
  offline: 'offline',
}
const results: Record<string, Worker['state']> = {
  finished: 'finished',
  failed: 'failed',
  stopped: 'stopped',
  lost: 'lost',
}
const pick = <T>(table: Record<string, T>, key: JsonValue | undefined): T | undefined =>
  typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined

function workerState({ state, result, kind }: JsonObject): Worker['state'] {
  if (state === 'working') return 'working'
  if (result !== undefined) return pick(results, result) ?? 'unknown'
  if (state === 'idle') return 'finished'
  if (state === 'offline') return 'lost'
  return state === 'blocked' && kind === 'codex-remote' ? 'failed' : 'unknown'
}

function pullRequests(value: JsonValue | undefined): PullRequest[] | null {
  if (value === undefined || value === null) return null
  return list(value, 'pull requests').map((row) => {
    const { number } = row
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1)
      throw new Error('The lane feed has no valid pull request number.')
    return {
      repo: required(matching(row.repo, /^[\w.-]+\/[\w.-]+$/), 'pull request repository'),
      number,
      action: required(text(row.last_action, 40), 'pull request action'),
    }
  })
}

function workersByLane(value: JsonValue | undefined) {
  const lanes = new Map<string, Worker[]>()
  const seen = new Set<string>()
  for (const row of list(value, 'workers')) {
    const id = idOf(row.id)
    if (typeof row.lane_id !== 'string' || seen.has(id)) continue
    seen.add(id)
    const worker: Worker = {
      id,
      parent: row.link === 'exact' ? matching(row.parent_id, /^[A-Za-z0-9:_-]{1,128}$/) : null,
      name: shown(row.name) ?? id,
      kind: text(row.kind, 40) ?? 'unknown',
      state: workerState(row),
      startedAt: time(row.started_at),
      lastActivity: time(row.last_activity),
    }
    const workers = lanes.get(row.lane_id)
    if (workers) workers.push(worker)
    else lanes.set(row.lane_id, [worker])
  }
  return lanes
}

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function privateFields(row: JsonObject): Private {
  const socket = matching(row.socket, /^(lanes|gui|default)$/)
  const session = matching(row.session, /^[A-Za-z0-9._-]{1,64}$/)
  const claudeLink = matching(row.rc, /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{1,64}$/)
  const claudeSession = row.agent === 'claude' && matching(row.session_id, uuid)?.toLowerCase()
  const gemini = row.agent === 'gemini' && matching(row.session_id, uuid)?.toLowerCase()
  const { pid } = row
  return {
    ...(typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 1 ? { pid } : {}),
    ...(claudeLink ? { claudeLink } : {}),
    ...(gemini && typeof row.chat_file === 'string'
      ? { gemini: { session: gemini, path: row.chat_file } }
      : {}),
    ...(claudeSession ? { claudeSession } : {}),
    tmux: socket && session ? { socket, session } : null,
    thread:
      row.agent === 'codex' || gemini
        ? (matching(row.thread_id, uuid)?.toLowerCase() ?? null)
        : null,
  }
}

const MAIL_IS_LATE = 60 * 60_000
const SETTLED_AFTER = 10 * 60_000

function silenceOf(row: JsonObject, now: number): Silence | undefined {
  const changedAt = time(row.last_activity)
  if (changedAt === null || now - changedAt < SETTLED_AFTER) return undefined
  const oldest = row.mail ? time(fields(row.mail, 'mail').since) : null
  const isLate = row.state === 'idle' && oldest !== null && now - oldest >= MAIL_IS_LATE
  const unreachable = row.hook === false
  return isLate || unreachable ? { since: isLate ? oldest : null, unreachable } : undefined
}

const deafReasons: Record<string, Deaf['reason']> = {
  not_delivered: 'not_delivered',
  lane_closed: 'lane_closed',
  no_turn: 'no_turn',
  not_listening: 'not_listening',
  without_bld: 'without_bld',
  paused: 'paused',
  limit: 'limit',
}
const deafOf = (row: JsonObject): Deaf | undefined =>
  typeof row.deaf_reason === 'string'
    ? { since: time(row.deaf_since), reason: pick(deafReasons, row.deaf_reason) ?? 'unknown' }
    : undefined

export function parseFeed(output: string, now: number, confirmed = new Map<string, Private>()) {
  const data = fields(JSON.parse(output) as JsonValue, 'reading')
  const made = time(data.generated_at)
  if (data.v !== 1 || made === null || made > now + 5000 || !Array.isArray(data.stale))
    throw new Error(
      'The lane feed has a shape this cockpit does not read. Update the command that lists the lanes.',
    )
  const stale = new Set(data.stale.map(hostOf))
  const isOff = (host: string, all: string[]) =>
    !isHere(host, hostname()) && all.some((name) => !stale.has(hostOf(name)))
  const hosts = Object.entries(fields(data.hosts, 'hosts')).map(([name, value], _, all) => {
    const host = hostOf(name)
    const at = time(fields(value, 'host').checked_at)
    const freshness: Freshness =
      at === null
        ? { state: 'unavailable', reason: `${host} has not been read yet.` }
        : stale.has(host)
          ? isOff(
              host,
              all.map(([each]) => each),
            )
            ? { state: 'stale', at, reason: `${host} does not answer.`, off: true }
            : { state: 'stale', at, reason: `There is no recent reading from ${host}.` }
          : { state: 'fresh', at }
    return { host, freshness }
  })
  const fresh = new Set(hosts.filter((h) => h.freshness.state === 'fresh').map((h) => h.host))
  const workers = workersByLane(data.workers)
  const seen = new Set<string>()
  const lanes = list(data.lanes, 'lanes').map((row): FeedLane => {
    const id = idOf(row.id)
    const host = hostOf(row.host)
    if (seen.has(id)) throw new Error('The lane feed names one lane twice.')
    if (!hosts.some((item) => item.host === host))
      throw new Error('The lane feed has a lane on a host it does not list.')
    seen.add(id)
    const known = fresh.has(host) ? privateFields(row) : confirmed.get(id)
    if (known) confirmed.set(id, known)
    const counts =
      row.workers === undefined || row.workers === null
        ? undefined
        : fields(row.workers, 'worker counts')
    const gemini = row.agent === 'gemini'
    const own = gemini ? [] : workers.get(id)
    const workersComplete = gemini || counts?.status === 'complete'
    const silent = fresh.has(host) ? silenceOf(row, now) : undefined
    const deaf = fresh.has(host) ? deafOf(row) : undefined
    return {
      id,
      host,
      project: text(row.project),
      ...(typeof row.repo === 'string' && row.repo ? { repo: row.repo } : {}),
      name: required(text(row.name), 'lane name'),
      lead: pick(leads, row.agent) ?? null,
      state: pick(laneStates, row.state) ?? 'unknown',
      task: shown(row.task, 240),
      lastActivity: time(row.last_activity),
      questions: gemini ? null : countOf(row.questions),
      prs: pullRequests(row.prs),
      workers: own ?? (workersComplete ? [] : null),
      workersComplete,
      workersOlder: gemini ? null : countOf(counts?.older),
      ...(gemini && known?.gemini ? { gemini: known.gemini } : {}),
      ...(known?.claudeLink ? { claudeLink: known.claudeLink } : {}),
      ...(known?.claudeSession ? { claudeSession: known.claudeSession } : {}),
      ...(known?.pid ? { pid: known.pid } : {}),
      tmux: known?.tmux ?? null,
      thread: known?.thread ?? null,
      port: null,
      ended: null,
      ...(row.held === null &&
      known?.tmux &&
      fresh.has(host) &&
      (!gemini || isHere(host, hostname()))
        ? { closable: true }
        : {}),
      ...(silent ? { silent } : {}),
      ...(deaf ? { deaf } : {}),
    }
  })
  for (const id of confirmed.keys()) if (!seen.has(id)) confirmed.delete(id)
  const conflicts = (lane: FeedLane) =>
    lane.thread &&
    lanes.some(
      (other) =>
        other !== lane &&
        other.thread === lane.thread &&
        other.state !== 'offline' &&
        (fresh.has(other.host) || !fresh.has(lane.host)),
    )
  const isShared = ({ id, claudeSession }: FeedLane) =>
    !!claudeSession &&
    lanes.some((other) => other.id !== id && other.claudeSession === claudeSession)
  return {
    hosts,
    lanes: lanes.map((lane) => {
      if (conflicts(lane)) return { ...lane, thread: null }
      return isShared(lane) ? { ...lane, isSessionUnsure: true as const } : lane
    }),
  }
}

async function run(command: string) {
  await onlyOursToChange(command)
  const home = homedir()
  const { stdout } = await exec(command, ['--json'], {
    cwd: home,
    env: {
      HOME: home,
      PATH: `${join(home, '.local/bin')}:/usr/local/bin:/usr/bin:/bin`,
      BLD_HOME: process.env.BLD_HOME,
    },
    timeout: 4000,
    killSignal: 'SIGKILL',
    maxBuffer: 1024 * 1024,
  })
  return stdout
}

function outdated(feed: Feed | undefined, failed: string): Feed {
  if (!feed)
    return {
      hosts: [{ host: hostname(), freshness: { state: 'unavailable', reason: failed } }],
      lanes: [],
    }
  return {
    lanes: feed.lanes.map(({ silent: _silent, deaf: _deaf, ...lane }) => lane),
    hosts: feed.hosts.map(({ host, freshness }) => ({
      host,
      freshness:
        freshness.state === 'unavailable'
          ? freshness
          : {
              state: 'stale',
              at: freshness.at,
              reason: failed,
              ...(freshness.state === 'stale' && freshness.off ? { off: true } : {}),
            },
    })),
  }
}

export function feedReader(
  fetch: () => Promise<string>,
  now: () => number = Date.now,
  check = helpCommands.check,
) {
  const confirmed = new Map<string, Private>()
  let last: Feed | undefined
  let shared: Promise<Feed> | undefined
  let until = 0
  let readAt = Number.NEGATIVE_INFINITY
  let wasStale = new Set<string>()
  const fetched = async () => {
    try {
      last = parseFeed(await fetch(), now(), confirmed)
      return last
    } catch (error) {
      console.warn('Cockpit: the lane feed failed', error instanceof Error ? error.message : error)
      return outdated(
        last,
        error instanceof UnsafeCommand
          ? error.message
          : `The lane feed did not answer. Run ${check} on this machine to see why.`,
      )
    }
  }
  const read = async (): Promise<Feed> => {
    const { lanes, hosts } = await fetched()
    const known = now() - readAt < 2 * SHARED_FOR ? wasStale : new Set<string>()
    const checking = hosts.some((item) => item.freshness.state === 'stale' && !known.has(item.host))
    wasStale = new Set(hosts.flatMap((item) => (item.freshness.state === 'stale' ? item.host : [])))
    readAt = now()
    until = readAt + (checking ? CHECK_AGAIN_AFTER : SHARED_FOR)
    return {
      lanes,
      hosts: hosts.map(({ host, freshness }) => ({
        host,
        freshness:
          freshness.state === 'stale' && !known.has(host)
            ? { ...freshness, checking: true }
            : freshness,
      })),
    }
  }
  const recent = (again = false) => {
    if (!shared || again || now() >= until) {
      until = Number.POSITIVE_INFINITY
      shared = read()
    }
    return shared
  }
  const known = async () => last ?? (await recent())
  return Object.assign(recent, { known })
}

const readers = new Map<string, ReturnType<typeof feedReader>>()
export function feedOf(command = join(homedir(), '.local/bin/fleet-lanes'), check?: string) {
  const key = JSON.stringify([command, check])
  const known = readers.get(key) ?? feedReader(() => run(command), Date.now, check)
  readers.set(key, known)
  return known
}

export const strayLanes: PlaceSetting = { ...otherLook, lanes: [], prototypes: [] }

const homeOf = (places: PlaceSetting[], { project, repo }: FeedLane) =>
  placeOf(
    places.filter((place) => repo && place.repo === repo),
    project,
  ) ?? placeOf(places, project)

export function withOther(places: PlaceSetting[], { lanes }: Feed): PlaceSetting[] {
  const isKnown = places.some(({ id }) => id === otherPlace)
  if (isKnown || lanes.every((lane) => homeOf(places, lane))) return places
  return [...places, strayLanes]
}

const ultimateLane = (place: PlaceSetting, port: number): ServerLane => ({
  id: `ultimate:${place.id}`,
  place: place.id,
  host: hostname(),
  name: '@ultimate',
  lead: 'ultimate',
  state: 'unknown',
  task: null,
  lastActivity: null,
  questions: null,
  prs: null,
  workers: null,
  workersComplete: false,
  workersOlder: null,
  tmux: null,
  thread: null,
  port,
  ended: null,
})

export async function lanesOf(
  place: PlaceSetting,
  places: PlaceSetting[],
  read: () => Promise<Feed>,
): Promise<{ lanes: ServerLane[]; hosts: Feed['hosts'] }> {
  const feed = await read()
  const { ultimate } = place
  return {
    hosts: feed.hosts,
    lanes: [
      ...(ultimate === undefined ? [] : [ultimateLane(place, ultimate)]),
      ...feed.lanes
        .filter((lane) => (homeOf(places, lane)?.id ?? otherPlace) === place.id)
        .map(({ project: _project, repo: _repo, ...lane }) => ({ ...lane, place: place.id })),
    ],
  }
}
