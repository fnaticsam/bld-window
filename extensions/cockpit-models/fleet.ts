import { runDirectChild } from '../../lib/direct-child.ts'
import { isMissing } from '../../lib/errors.shared.ts'
import { onlyOursToChange, UnsafeCommand } from '../../lib/own-command.ts'
import type { CockpitService } from '../cockpit/api.ts'
import { exactly, keptRule } from './codex-off.ts'
import { knownReason, progressOf } from './fleet-words.shared.ts'
import type {
  Asked,
  AskedLane,
  Change,
  CheckedHost,
  Fleet,
  FleetAccount,
  FleetHost,
  FleetLane,
  Mode,
  OpenPoint,
  SignIn,
  TargetResult,
} from './refs.ts'

type Fields = Record<string, unknown>
export type ReadFleet = Extract<Fleet, { state: 'read' }>
type Accounts = { command: string; project: { id: string; title: string } }

const second = 1000
const statusMs = 120 * second
const longerThanItsOwnLimits = 15 * 60 * second
const replyBytes = 1024 * 1024
const accountName = /^[a-z0-9][a-z0-9_-]{0,40}$/i
const longestNote = 1000
const fix = 'in the cockpit project .ultimate/settings.json'

export const switchingOff = {
  state: 'off' as const,
  reason: `Switching accounts is off. Set cockpit.accounts ${fix}.`,
}

function record(value: unknown): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Expected an object')
  return value as Fields
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Expected a list')
  return value
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new Error('Expected a text')
  return value
}
const orNull = <T>(value: unknown, read: (given: unknown) => T) =>
  value === null || value === undefined ? null : read(value)
const timeOf = (value: unknown) => {
  const at = exactly(value)
  return Number.isNaN(at) ? null : at
}
const known = <T extends string>(words: readonly T[], value: unknown) =>
  words.find((each) => each === value) ?? null
function oneOf<T extends string>(words: readonly T[]) {
  return (value: unknown): T => {
    const found = known(words, value)
    if (found === null) throw new Error(`Expected one of ${words.join(', ')}`)
    return found
  }
}
const modeOf = oneOf<Mode>(['claude-only', 'claude-first'])
const moveOf = oneOf<FleetLane['move']>(['none', 'asked', 'moved'])
const resultOf = oneOf<TargetResult['result']>([
  'saved',
  'same',
  'waiting',
  'refused',
  'unanswered',
])
const askResultOf = oneOf<AskedLane['result']>(['sent', 'recent', 'not_needed', 'cannot', 'failed'])

const openOn = (host: string, value: unknown): OpenPoint[] | null =>
  orNull(value, (rows) =>
    list(rows).map((row) => {
      const { kind, folder, lanes, run } = record(row)
      return {
        host,
        kind: text(kind),
        folder: orNull(folder, text),
        lanes: list(lanes).map(text),
        run: text(run),
      }
    }),
  )

function signInOn([host, value]: [string, unknown]): SignIn[] {
  const { state, ends, run } = record(value ?? {})
  if (state !== 'ok' && state !== 'ended') return []
  return [{ host, ended: state === 'ended', ends: timeOf(ends), run: orNull(run, text) }]
}

function nameOf(value: unknown): string {
  const name = text(value)
  if (!accountName.test(name)) throw new Error('Expected the name of an account')
  return name
}

function accountOf(value: unknown): FleetAccount {
  const { name, label, hosts, left, ready, signin, missing, week_resets: weekEnds } = record(value)
  const on = list(hosts).map(text)
  const isReady = record(ready ?? {})
  return {
    name: nameOf(name),
    label: text(label),
    hosts: on,
    left: typeof left === 'number' && left >= 0 && left <= 100 ? Math.round(left) : null,
    weekEnds: timeOf(weekEnds),
    notReady: on.filter((host) => isReady[host] === false),
    signIns: Object.entries(record(signin ?? {})).flatMap(signInOn),
    open: Object.entries(record(missing ?? {})).flatMap(([host, rows]) => openOn(host, rows) ?? []),
  }
}

function laneOf(value: unknown): FleetLane {
  const { lane, agent, account, move, switch: progress } = record(value)
  const { state, reason, asked, next } = record(progress ?? {})
  const at = progressOf(state, reason)
  return {
    name: text(lane),
    agent: text(agent),
    account: orNull(account, text),
    move: moveOf(move),
    progress: at && { ...at, asked: timeOf(asked) },
    next: known(['ask', 'card'], next),
  }
}

function hostOf([host, value]: [string, unknown]): FleetHost {
  const { state, mode, claude, codex, lanes, lanes_read: lanesRead } = record(value)
  if (state !== 'read')
    return { host, answered: false, mode: null, claude: null, codex: null, lanes: null }
  return {
    host,
    answered: true,
    mode: modeOf(mode),
    claude: orNull(claude, nameOf),
    codex: orNull(codex, nameOf),
    lanes: lanesRead === false ? null : list(lanes).map(laneOf),
  }
}

export async function accountsIn(
  cockpit: Pick<CockpitService, 'places' | 'setting'>,
): Promise<Accounts | undefined> {
  const setting = await cockpit.setting('accounts')
  if (setting === undefined) return undefined
  const { command, project } = record(setting)
  if (typeof command !== 'string' || !command.startsWith('/'))
    throw new Error(`Set cockpit.accounts.command to an absolute path ${fix}.`)
  const place = (await cockpit.places()).find(({ id }) => id === project)
  if (!place)
    throw new Error(`Set cockpit.accounts.project to the id of a place in cockpit.places ${fix}.`)
  return { command, project: { id: place.id, title: place.title } }
}

function fleetOf(
  answer: unknown,
  { project }: Accounts,
  at: number,
  kept: number | null,
): ReadFleet {
  const { v, revision, mode, until, accounts, hosts, ultimate, ...added } = record(answer)
  if (v !== 1) throw new Error('Expected version 1')
  const { claude, codex } = record(accounts)
  const own = record(ultimate)
  const each = Object.entries(record(hosts)).map(hostOf)
  if (!each.length) throw new Error('Expected a host')
  const end = orNull(until, exactly)
  if (Number.isNaN(end)) throw new Error('Expected a time')
  return {
    state: 'read',
    at,
    revision: typeof revision === 'number' ? revision : null,
    asksAgain: 'quota_at' in added,
    leftAt: timeOf(added.quota_at),
    mode: modeOf(mode),
    until: end,
    rule: end ?? kept,
    accounts: { claude: list(claude).map(accountOf), codex: list(codex).map(accountOf) },
    hosts: each,
    project: {
      ...project,
      claude: orNull(record(own.claude).active, text),
      codex: orNull(record(own.codex).active, text),
    },
  }
}

const resultsOf = (answer: unknown): TargetResult[] =>
  list(record(answer).results).map((value) => {
    const { target, result, note } = record(value)
    return {
      target: text(target),
      result: resultOf(result),
      note: typeof note === 'string' ? note.slice(0, longestNote) : '',
    }
  })

function checkedOf([host, value]: [string, unknown]): CheckedHost {
  const { missing, lanes, signin } = record(value)
  const open = openOn(host, missing)
  const isSignInKnown = known(['ok', 'ended', 'none'], record(signin ?? {}).state) !== null
  const ended = signInOn([host, signin]).filter((each) => each.ended)
  const isListed = open?.some(({ kind }) => kind === 'sign_in')
  const signIns = ended.map(({ run }) => ({ host, kind: 'sign_in', folder: null, lanes: [], run }))
  return {
    host,
    open: signIns.length && !isListed ? [...signIns, ...(open ?? [])] : open,
    unsure: open ? (isSignInKnown ? null : 'signIn') : 'steps',
    lanes: orNull(lanes, (rows) =>
      list(rows).map((row) => {
        const { lane, then, reason } = record(row)
        const why = knownReason('not_asked', reason) ?? knownReason('cannot', reason)
        return { name: text(lane), asked: then === 'asked', stays: then === 'stays', why }
      }),
    ),
  }
}

function askedOf(value: unknown): AskedLane {
  const { host, lane, result } = record(value)
  return { host: text(host), name: text(lane), result: askResultOf(result) }
}

const wordsOf = (change: Change) =>
  change.kind === 'mode'
    ? ['use', change.to, ...(change.liftRule ? ['--lift-rule'] : [])]
    : [change.kind, change.to]

const unavailable = (reason: string): Fleet => ({ state: 'unavailable', reason })

export function fleetCommand(userHome: string, accounts: () => Promise<Accounts | undefined>) {
  async function call(args: string[], timeoutMs: number) {
    const set = await accounts()
    if (!set) throw new Error(switchingOff.reason)
    await onlyOursToChange(set.command)
    return await runDirectChild(set.command, [...args, '--json'], {
      timeoutMs,
      maxBytes: replyBytes,
    })
  }
  return {
    async read(): Promise<Fleet> {
      const at = Date.now()
      const set = await accounts()
      if (!set) return switchingOff
      try {
        await onlyOursToChange(set.command)
        const ran = await runDirectChild(set.command, ['status', '--json'], {
          timeoutMs: statusMs,
          maxBytes: replyBytes,
        })
        if ('stopped' in ran || ran.code !== 0)
          return unavailable('The fleet did not answer. Try again in a minute.')
        return fleetOf(JSON.parse(ran.stdout), set, at, await keptRule(userHome, at))
      } catch (error) {
        if (isMissing(error))
          return unavailable(`${set.command} is not there. Install it, or change cockpit.accounts.`)
        if (error instanceof UnsafeCommand) return unavailable(error.message)
        console.warn('Cockpit: the answer of the accounts command cannot be used:', error)
        return unavailable('The fleet gave an answer this page can’t read.')
      }
    },

    async change(change: Change, revision: number): Promise<TargetResult[] | undefined> {
      try {
        const args = [...wordsOf(change), '--expect', String(revision)]
        const ran = await call(args, longerThanItsOwnLimits)
        return 'stopped' in ran ? undefined : resultsOf(JSON.parse(ran.stdout))
      } catch (error) {
        console.warn('Cockpit: the accounts command did not say what became of a change:', error)
        return undefined
      }
    },

    async check(account: string): Promise<CheckedHost[] | null> {
      try {
        const ran = await call(['check', account], statusMs)
        if ('stopped' in ran || ran.code !== 0) return null
        return Object.entries(record(record(JSON.parse(ran.stdout)).hosts)).map(checkedOf)
      } catch (error) {
        console.warn('Cockpit: the accounts command did not check an account:', error)
        return null
      }
    },

    async ask(how: string[], revision: number): Promise<Asked> {
      try {
        const args = ['ask-moves', ...how, '--expect', String(revision)]
        const ran = await call(args, longerThanItsOwnLimits)
        if ('stopped' in ran) return { state: 'unknown' }
        const answer = record(JSON.parse(ran.stdout))
        const lanes = list(answer.lanes ?? []).map(askedOf)
        return { state: 'answered', lanes, hosts: resultsOf(answer) }
      } catch (error) {
        console.warn('Cockpit: the accounts command did not say which lanes it asked:', error)
        return { state: 'unknown' }
      }
    },
  }
}
export type FleetCommand = ReturnType<typeof fleetCommand>

export function changeFrom(value: unknown): Change {
  const { kind, to, liftRule } = record(value)
  if (kind === 'mode')
    return { kind, to: modeOf(to), ...(liftRule === true ? { liftRule: true as const } : {}) }
  if (kind !== 'claude' && kind !== 'codex') throw new Error('Choose what to change.')
  return { kind, to: nameOf(to) }
}

export const isOffered = (change: Change, { accounts }: ReadFleet) =>
  change.kind === 'mode' ||
  (change.kind === 'codex' && change.to === 'auto') ||
  accounts[change.kind].some(({ name }) => name === change.to)
