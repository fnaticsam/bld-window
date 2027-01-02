import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { isMissing, meansNone } from '../../lib/errors.shared.ts'
import { onlyOursToChange } from '../../lib/own-command.ts'
import { askBeside, isHost, isLane, isSha64, warn } from './close.ts'
import { cut, isObject, stringOf } from './records.ts'
import type { Json } from './records.ts'
import type { GithubProject, LaneStart, NewLaneChoices, StartAgent, StartStep } from './refs.ts'

type Project = { name: string; color: string }
export type Reply = { project: Project | null } & (
  | { state: 'opened'; lane: string; notes: string | null }
  | { state: 'starting'; step: StartStep | null; reason: string | null }
  | {
      state: 'refused'
      code: string
      reason: string
      left: string | null
      again: boolean
      open: { host: string; lane: string } | null
      request: string | null
    }
  | { state: 'unknown'; reason?: string }
)
type Listed = Pick<NewLaneChoices, 'agents' | 'writes'> & {
  creates: boolean
  computers: NewLaneChoices['computers']
  projects: Omit<NewLaneChoices['projects'][number], 'place'>[]
  unfinished: NewLaneChoices['unfinished']
}

const second = 1000
const looks = { timeoutMs: 45 * second, maxBytes: 256 * 1024 }
const starts = { timeoutMs: 150 * second, maxBytes: 64 * 1024 }
const offeredForMs = 10 * 60 * second
const notOfferedForMs = 60 * second

const kinds = ['project', 'empty', 'github'] as const
const steps = ['folder', 'copy', 'github', 'save', 'list', 'open'] as const
const matches =
  (pattern: RegExp) =>
  (value: unknown): value is string =>
    typeof value === 'string' && pattern.test(value)
const isNewName = matches(/^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){1,19}$/)
const isProject = matches(/^[a-z0-9][a-z0-9._-]{0,31}$/)
const isListedName = matches(/^[\w.-]{1,64}$/)
const isFolderName = matches(/^(?!-)[^\p{Cc}]{1,100}$/u)
const isColor = matches(/^#[0-9a-f]{6}$/i)
const isRepo = matches(
  /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/,
)

const said = (value: unknown) => {
  const text = stringOf(value)
  return text ? cut(text, 400) : null
}

export const newRequest = () => randomBytes(32).toString('hex')

const isAgent = (value: unknown): value is StartAgent =>
  value === 'claude' || value === 'codex' || value === 'gemini'

export function laneToStart({ request, host, project, kind, repo, agent }: Json): LaneStart {
  const known = kinds.find((each) => each === kind)
  const isNamed = known === 'project' ? isFolderName(project) : isNewName(project)
  if (!isSha64(request) || !isHost(host) || !known || !isNamed || typeof project !== 'string')
    throw new Error('Name the new lane as the page does. Reload the page.')
  if (agent !== undefined && (!isAgent(agent) || known !== 'project'))
    throw new Error('Choose an agent from the list.')
  if (known !== 'github') {
    if (repo !== undefined) throw new Error('Only a copy from GitHub names a GitHub project.')
    return { request, host, project, kind: known, ...(agent && { agent }) }
  }
  if (!isRepo(repo)) throw new Error('Name the GitHub project as owner/name.')
  return { request, host, project, kind: known, repo }
}

const unreadable = () =>
  new Error('The list of new lanes has a shape this cockpit does not read. Update lane-start.')
const rows = (value: unknown): Json[] => {
  if (!Array.isArray(value) || !value.every(isObject)) throw unreadable()
  return value
}

const createsIn = ({ creates }: Json) => creates !== false

function listedIn(reply: Json): Listed {
  const creates = createsIn(reply)
  const agents = Array.isArray(reply.agents) ? reply.agents.filter(isAgent) : undefined
  if (reply.agents !== undefined && !agents) throw unreadable()
  const [isShown, isStartable] = creates ? [isListedName, isProject] : [isFolderName, isFolderName]
  return {
    creates,
    agents,
    writes: agents ? reply.writes === true : true,
    computers: rows(reply.computers).map(({ id, name, reason }) => {
      if (!isHost(id)) throw unreadable()
      return { id, name: said(name) ?? id, reason: said(reason) }
    }),
    projects: rows(reply.projects).flatMap(({ name, host, color, repo, open, asks, ...more }) => {
      if (!isHost(host) || typeof name !== 'string') throw unreadable()
      if (!isShown(name)) return []
      return [
        {
          name,
          host,
          color: isColor(color) ? color : '#8d8782',
          repo: isRepo(repo) ? repo : null,
          open: isLane(open) ? open : null,
          asks: asks === true,
          reason: isStartable(name) ? said(more.reason) : 'Start this lane in its terminal.',
        },
      ]
    }),
    unfinished: rows(reply.unfinished).map(({ request, host, name, kind, repo, at, ...more }) => {
      const known = kinds.find((each) => each === kind)
      const began = Date.parse(stringOf(at) ?? '')
      if (!isSha64(request) || !isHost(host) || !isStartable(name) || !known || Number.isNaN(began))
        throw unreadable()
      return {
        request,
        host,
        name,
        kind: known,
        repo: isRepo(repo) ? repo : null,
        ...(isAgent(more.agent) && { agent: more.agent }),
        at: began,
        state: more.state === 'starting' ? 'starting' : 'stopped',
        reason: said(more.reason),
        left: said(more.left),
        again: more.again === true && (known !== 'github' || isRepo(repo)),
      }
    }),
  }
}

function githubIn(reply: Json): GithubProject[] {
  return rows(reply.projects).flatMap(({ repo, name, private: isPrivate, fork }) =>
    isRepo(repo)
      ? [
          {
            repo,
            name: isNewName(name) ? name : null,
            private: isPrivate === true,
            fork: said(fork),
          },
        ]
      : [],
  )
}

function replyIn(reply: Json | undefined): Reply {
  const named = isObject(reply?.project) ? reply.project : {}
  const project =
    isFolderName(named.name) && isColor(named.color)
      ? { name: named.name, color: named.color }
      : null
  if (reply?.result === 'opened' && isLane(reply.lane))
    return { state: 'opened', lane: reply.lane, notes: said(reply.notes), project }
  if (reply?.result === 'starting') {
    const step = steps.find((each) => each === reply.step) ?? null
    return { state: 'starting', step, reason: said(reply.reason), project }
  }
  if (reply?.result !== 'refused') return { state: 'unknown', project: null }
  const open = isObject(reply.open) ? reply.open : {}
  return {
    state: 'refused',
    code: stringOf(reply.code) ?? '',
    reason: said(reply.reason) ?? 'Try again.',
    left: said(reply.left),
    again: reply.again === true,
    open: isHost(open.host) && isLane(open.lane) ? { host: open.host, lane: open.lane } : null,
    request: isSha64(reply.request) ? reply.request : null,
    project,
  }
}

const program = 'lane-start'
const notSetUp = 'Starting from here isn’t set up yet.'
const saysNothingOfTheStart = new Set([
  '',
  'answers_off',
  'forbidden',
  'not_owner',
  'no_identity',
  'invalid_request',
  'computers_unread',
  'no_computers',
  'unknown_computer',
  'not_shown',
])

export function laneStarter(now = () => Date.now()) {
  const underway = new Map<string, Promise<Reply>>()
  let known: { until: number; isOffered: boolean; creates: boolean } | undefined
  let asking: Promise<boolean> | undefined
  const key = (actor: string, lane: LaneStart) => JSON.stringify([actor, lane])

  async function read(message: string, verb: 'list' | 'github', actor: string, failed: string) {
    const reply = await askBeside(message, program, verb, { actor }, looks).catch(
      (error: unknown) => {
        warn('new lanes cannot be read', error)
        throw new Error(failed)
      },
    )
    if (verb === 'list' && reply?.result === 'list') {
      const creates = createsIn(reply)
      const hasNone = !creates && Array.isArray(reply.projects) && !reply.projects.length
      const lasts = hasNone ? notOfferedForMs : offeredForMs
      const until = reply.agents === undefined ? now() + lasts : now()
      known = { until, isOffered: reply.code !== 'no_computers' && !hasNone, creates }
    }
    if (reply?.result !== verb) throw new Error(said(reply?.reason) ?? failed)
    return reply
  }

  const list = async (message: string, actor: string) =>
    listedIn(await read(message, 'list', actor, 'The computers could not be read. Try again.'))

  async function isOffered(message: string, actor: string) {
    const choices = await list(message, actor).catch(meansNone)
    return !!choices && !!known?.isOffered && choices.agents?.length !== 0
  }

  async function outcome(message: string, actor: string, lane: LaneStart, check: boolean) {
    const { request, host, project, kind, repo, agent } = lane
    const named =
      check && !agent
        ? { actor, host, request }
        : { actor, host, project, kind, ...(repo && { repo }), ...(agent && { agent }), request }
    try {
      const verb = check ? 'started' : 'start'
      const reply = replyIn(await askBeside(message, program, verb, named, check ? looks : starts))
      return check && reply.state === 'refused' && saysNothingOfTheStart.has(reply.code)
        ? { state: 'unknown' as const, reason: reply.reason, project: null }
        : reply
    } catch (error) {
      warn('a lane cannot be started', error)
      if (check) return { state: 'unknown' as const, reason: notSetUp, project: null }
      return {
        state: 'refused' as const,
        code: 'not_installed',
        reason: notSetUp,
        left: null,
        again: true,
        open: null,
        request: null,
        project: null,
      }
    }
  }

  return {
    list,

    creates: () => known?.creates ?? true,

    github: async (message: string, actor: string) => {
      const reply = await read(message, 'github', actor, 'GitHub did not answer. Try again.')
      return { projects: githubIn(reply), more: reply.more === true }
    },

    async offered(message: string, actor: string) {
      const installed = await onlyOursToChange(join(dirname(message), program))
        .then(() => true)
        .catch((error: unknown) => {
          if (!isMissing(error)) warn('new lanes cannot be started', error)
          return false
        })
      if (!installed) return false
      if (known && now() < known.until) return known.isOffered
      asking ??= isOffered(message, actor).finally(() => {
        asking = undefined
      })
      return await asking
    },

    async start(message: string, actor: string, lane: LaneStart): Promise<Reply> {
      const running = underway.get(key(actor, lane))
      if (running) return await running
      const starting = outcome(message, actor, lane, false).finally(() =>
        underway.delete(key(actor, lane)),
      )
      underway.set(key(actor, lane), starting)
      return await starting
    },

    check: async (message: string, actor: string, lane: LaneStart): Promise<Reply> =>
      await (underway.get(key(actor, lane)) ?? outcome(message, actor, lane, true)),
  }
}
