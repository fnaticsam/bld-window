import type {
  Asked,
  AskedLane,
  Change,
  CheckedHost,
  Fleet,
  FleetAccount,
  FleetHost,
  FleetLane,
  LaneReason,
  LastSwitch,
  OpenPoint,
  StuckLane,
  TargetResult,
} from './refs.ts'
import { dayWords, timeWords } from './words.shared.ts'

export type ReadFleet = Extract<Fleet, { state: 'read' }>
type Vendor = 'claude' | 'codex'

const modes = { 'claude-only': 'Claude only', 'claude-first': 'Claude first' }
export const codexNote = 'Codex only when asked for'
export const automatic = { name: 'auto', label: 'Automatic' }
const vendors = { claude: 'Claude', codex: 'Codex' }

export const modeWords = ({ mode, until }: ReadFleet, now: number) =>
  until === null ? modes[mode] : `Claude only until ${dayWords(until, now)}`

export const accountWords = ({ label, left }: FleetAccount) =>
  left === null ? label : `${label}, ${left}% left`

const labelIn = (fleet: ReadFleet, vendor: Vendor, name: string | null) =>
  name === automatic.name
    ? automatic.label
    : fleet.accounts[vendor].find((each) => each.name === name)?.label

export const setupWords = ({ notReady }: FleetAccount) =>
  notReady.length ? `Needs a one-time setup on ${notReady.join(' and ')}` : undefined

export const changeWords = (change: Change, fleet: ReadFleet) =>
  change.kind === 'mode'
    ? modes[change.to]
    : (labelIn(fleet, change.kind, change.to) ?? 'another account')

const notAsked = (host: string, last: LastSwitch | null) =>
  last?.state === 'ended' &&
  last.results.some(({ target, note }) => target === host && note.includes('could not be asked'))

function laneWords({ account, move }: FleetLane, host: string, last: LastSwitch | null) {
  if (account === null) return 'Account not known.'
  if (move === 'asked') return 'Asked to switch.'
  if (move === 'moved') return 'Switching when it can.'
  return notAsked(host, last) ? 'Not asked yet.' : 'Can’t switch by itself.'
}

const goesOn = 'It stays as it is.'

const states: Record<LaneReason['state'], Record<string, string>> = {
  moved: { handed_over: 'Switched', started_there: 'Started there', other: 'There' },
  finishing: {
    helpers: 'Its helpers still work. It switches when they are done.',
    command: 'A command still runs. It switches after that.',
    working: 'It finishes its step, then it switches.',
    starting: 'Its new session is opening.',
    unknown: 'Asked. Whether it still works couldn’t be checked.',
    other: 'Asked, but it hasn’t switched yet. The reason isn’t known.',
  },
  answer: {
    question: 'It asked you a question. Answer it, then it switches.',
    dialog: 'A question is open in its terminal on {host}. Answer it there.',
    typed: 'Unsent text stands in its terminal on {host}. Send or clear it, then ask it again.',
    other: 'It waits for you on {host}. The reason isn’t known.',
  },
  not_asked: {
    none: 'Not asked yet.',
    folder: '{label} may not work in its folder on {host} yet. Claude asks you that once.',
    remote_control: 'Claude asks you once about Remote Control for {label} on {host}.',
    welcome: '{label} still needs its first start on {host}.',
    sign_in: '{label} is signed out on {host}. Sign in again.',
    no_login: '{host} keeps its account: {label} has no login there.',
    unknown: 'Whether it can switch to {label} couldn’t be checked, so it isn’t asked yet.',
    other: 'Not asked yet. The reason isn’t known.',
  },
  asked: {
    none: 'Not switched yet.',
    command:
      'Claude still notes a command running in the background there. It can switch once that has stopped, or you can close the lane.',
    other: 'Not switched yet. The reason isn’t known.',
  },
  tried: {
    no_answer: 'The new session didn’t answer in time, so the old one goes on.',
    closed: 'The new session closed too early, so the old one goes on.',
    interrupted: 'The switch was cut off, so the old session goes on.',
    other: 'The switch didn’t work, so the old session goes on. The reason isn’t known.',
  },
  cannot: {
    not_cc: `It can’t switch by itself because of how it was started. ${goesOn}`,
    no_mailbox: `It has no mailbox, so it can’t be asked to switch. ${goesOn}`,
    fleet_lock: `Its work allows only one session at a time, so it can’t switch by itself. ${goesOn}`,
    account_unknown: `Which account it uses isn’t known, so it isn’t asked to switch. ${goesOn}`,
    codex: `Codex lanes can’t switch by themselves. ${goesOn}`,
    other: `It can’t switch by itself. The reason isn’t known. ${goesOn}`,
  },
}

export function knownReason(state: unknown, given: unknown): LaneReason | null {
  const reason = given === null ? 'none' : given
  const at = Object.entries(states).find(([name]) => name === state)
  if (!at || typeof reason !== 'string' || !Object.hasOwn(at[1], reason)) return null
  return { state: at[0] as LaneReason['state'], reason }
}

export const progressOf = (state: unknown, reason: unknown) =>
  knownReason(state, reason) ?? knownReason(state, 'other')

function reasonWords(
  { state, reason }: LaneReason,
  label: string,
  host: string,
  hasLogin: boolean,
) {
  const isForNewLanes = state === 'cannot' && reason !== 'codex' && hasLogin
  return `${states[state][reason]}${isForNewLanes ? ' A new lane uses {label}.' : ''}`
    .replace('{label}', () => label)
    .replace('{host}', () => host)
}

export const canAskAgain = ({ progress }: FleetLane) =>
  progress?.state === 'asked' || progress?.state === 'tried'

const isCardless = (progress: FleetLane['progress']) =>
  progress?.state === 'cannot' ||
  progress?.reason === 'no_login' ||
  (progress?.state === 'finishing' && progress.reason === 'unknown')
const needsOwner = ({ next, progress }: FleetLane) => next === 'card' && !isCardless(progress)

export const canAskAlone = (lane: FleetLane) =>
  canAskAgain(lane) ||
  (needsOwner(lane) && ['typed', 'unknown'].includes(lane.progress?.reason ?? ''))

const groups = ['needs', 'finishing', 'waiting', 'elsewhere', 'stays', 'moved', 'there'] as const
export type Group = (typeof groups)[number]
const groupOfReason: Record<string, Group> = {
  no_login: 'stays',
  none: 'waiting',
  unknown: 'waiting',
}
function groupOf(lane: FleetLane): Group {
  const { progress } = lane
  if (needsOwner(lane)) return 'needs'
  if (!progress) return 'elsewhere'
  if (progress.state === 'moved') return progress.reason === 'handed_over' ? 'moved' : 'there'
  if (progress.state === 'cannot') return 'stays'
  if (progress.state === 'asked') return 'waiting'
  return progress.state === 'finishing' ? 'finishing' : (groupOfReason[progress.reason] ?? 'needs')
}

const heldBy: Record<string, string> = {
  question: 'it asked you something and waits for your answer.',
  typed: 'text you haven’t sent is in its terminal on {host}.',
  folder: 'Claude first asks whether {label} may work in this lane’s folder on {host}.',
  remote_control: 'Claude first asks whether {label} may use Remote Control on {host}.',
  welcome: '{label} was never started on {host}, and Claude asks a few things the first time.',
  sign_in: '{label} is signed out on {host}.',
  command: 'Claude still notes a command running in the background there.',
  starting:
    'its new session has been opening for over half an hour. Whether it still works isn’t known.',
  no_answer: 'its new session didn’t answer in time.',
  closed: 'its new session closed right away.',
  interrupted: 'the switch was cut off.',
  none: 'it was asked and hasn’t followed.',
  unknown: 'how far this lane is couldn’t be read.',
}

function cardWords(
  { account, progress }: FleetLane,
  fleet: ReadFleet,
  to: FleetAccount | undefined,
  host: string,
) {
  const isChosen = to?.name === fleet.hosts[0].claude
  const from = fleet.accounts.claude.find(({ name }) => name === account)
  const label = to?.label ?? 'another account'
  if (progress?.reason === 'dialog')
    return {
      title: '{lane} waits for your answer in its terminal',
      words: `Claude asks something there on ${host}, and the lane stands still until you answer. ${
        from === to ? `It uses ${label} already.` : `Then it can switch to ${label}.`
      }`,
    }
  const held = heldBy[progress?.reason ?? ''] ?? 'it hasn’t followed. The reason isn’t known here.'
  const isKnown = from && isLeftKnown(from, fleet, fleet.at)
  const isSignedOut = from?.signIns.some((each) => each.host === host && each.ended)
  const isSignedIn = from?.signIns.some((each) => each.host === host && !each.ended)
  const wasSeenFree =
    progress?.reason === 'typed' ||
    (progress?.state === 'asked' && ['none', 'command'].includes(progress.reason))
  const isSaid = progress?.reason === 'question' || progress?.reason === 'starting'
  const meanwhile = isSaid
    ? ''
    : !from
      ? 'It stays as it is meanwhile.'
      : isSignedOut
        ? `${from.label} is signed out there, so it may stand still until it switches.`
        : isKnown && from.left === 0
          ? `${from.label} is used up, so it may stand still until it switches.`
          : isKnown && isSignedIn && wasSeenFree
            ? `Nothing is broken: it keeps working on ${from.label} meanwhile.`
            : `It stays on ${from.label} meanwhile.`
  return {
    title: from
      ? `{lane} still uses your ${from.label} account`
      : `{lane} hasn’t switched to your ${label} account`,
    words: `${isChosen ? 'You switched to' : `${host} uses`} ${label}, but ${held} ${meanwhile}`
      .trimEnd()
      .replaceAll('{label}', () => label)
      .replaceAll('{host}', () => host),
  }
}

function cardHelp(reason: string | undefined, run: string | null, label: string, host: string) {
  if (run)
    return reason === 'sign_in'
      ? `Sign in with this in a terminal on ${host}. Then it switches by itself.`
      : `Run this in a terminal on ${host} and answer there. Then it switches by itself.`
  if (reason === 'typed') return 'Send or clear that text, then ask it to switch.'
  if (reason === 'command')
    return `If asking doesn’t help, close the lane. A new one uses ${label}.`
  if (reason === 'starting') return `Look at it in its terminal on ${host}.`
  if (reason && reason in points) return `Start Claude with ${label} on ${host} once.`
  return null
}

export const stuckId = (on: FleetHost, { agent, name }: FleetLane) =>
  `switch:${on.host}:${agent}:${name}:${on[agent === 'codex' ? 'codex' : 'claude']}`

export function listed(fleet: ReadFleet, last: LastSwitch | null) {
  const { accounts, hosts } = fleet
  const lanes = hosts.flatMap((on) =>
    (on.lanes ?? []).flatMap((lane) => {
      const { host } = on
      const { account, agent, name, next, progress } = lane
      const vendor = agent === 'codex' ? 'codex' : 'claude'
      const chosen = hosts[0][vendor] === automatic.name ? null : hosts[0][vendor]
      const isElsewhere = chosen && account !== chosen
      if (!progress && !isElsewhere && next !== 'card') return []
      const to = accounts[vendor].find((each) => each.name === on[vendor])
      const label = to?.label ?? 'The chosen account'
      const isKept = progress?.state === 'moved' && account !== chosen
      const point = to?.open.find(
        (open) => open.host === host && open.kind === progress?.reason && open.lanes.includes(name),
      )
      const signIn = to?.signIns.find((each) => each.host === host)
      const run = point?.run ?? (progress?.reason === 'sign_in' ? signIn?.run : null) ?? null
      const words = isKept
        ? `Runs on ${to?.label ?? 'another account'}, the account ${host} uses.`
        : progress
          ? reasonWords(progress, label, host, to !== undefined)
          : laneWords(lane, host, last)
      return [
        {
          key: JSON.stringify([host, agent, name]),
          host,
          name,
          group: isKept ? ('stays' as const) : groupOf(lane),
          asked: progress?.state === 'asked' ? progress.asked : null,
          words,
          run,
          canAsk: canAskAlone(lane),
          isAskedWithAll: canAskAgain(lane),
          card: needsOwner(lane)
            ? {
                id: stuckId(on, lane),
                state: progress?.state ?? null,
                cause: `${progress?.state}/${progress?.reason}`,
                ...cardWords(lane, fleet, to, host),
                help: cardHelp(progress?.reason, run, label, host),
                askAgain: canAskAlone(lane) && fleet.asksAgain ? fleet.revision : null,
              }
            : null,
        },
      ]
    }),
  )
  return groups.flatMap((group) => lanes.filter((lane) => lane.group === group))
}
export type Listed = ReturnType<typeof listed>[number]

export const stuckIn = (fleet: ReadFleet): Omit<StuckLane, 'at'>[] =>
  listed(fleet, null).flatMap(({ asked, card, host, name, run }) =>
    card ? [{ ...card, host, name, asked, run }] : [],
  )

const littleLeft = 15
const leftHoldsMs = 15 * 60_000
const hourMs = 60 * 60_000
export const weekId = (account: string | null) => `switch:week=${account}:`

export const isLeftKnown = ({ left, weekEnds }: FleetAccount, { leftAt }: ReadFleet, now: number) =>
  left !== null &&
  weekEnds !== null &&
  weekEnds > now &&
  leftAt !== null &&
  Math.abs(now - leftAt) < leftHoldsMs

export function weekIn(fleet: ReadFleet, now: number): Omit<StuckLane, 'at'> | undefined {
  const [{ claude, host }] = fleet.hosts
  const used = fleet.accounts.claude.find(({ name }) => name === claude)
  if (!used || !isLeftKnown(used, fleet, now) || used.left! > littleLeft) return undefined
  const others = fleet.accounts.claude.filter(
    ({ hosts, name, signIns }) =>
      name !== claude &&
      hosts.includes(host) &&
      !signIns.some((each) => each.host === host && each.ended),
  )
  const known = others.filter((each) => isLeftKnown(each, fleet, now))
  const [most] = known
    .filter(({ left }) => left! > used.left!)
    .toSorted((a, b) => b.left! - a.left!)
  const none =
    known.length === others.length
      ? 'No other account has more left.'
      : 'What the other accounts have left isn’t known.'
  return {
    id: `${weekId(used.name)}${Math.round(used.weekEnds! / hourMs) * hourMs}`,
    host,
    name: 'Claude account',
    state: null,
    cause: 'week',
    title: used.left
      ? `${used.label} is nearly used up: ${used.left}% left`
      : `${used.label} is used up`,
    asked: null,
    words: most ? `${most.label} has most left: ${most.left}%.` : none,
    help: most ? 'Switch opens the list first, nothing moves yet.' : null,
    run: null,
    askAgain: null,
    weekEnds: used.weekEnds!,
    ...(most ? { to: most.name } : {}),
  }
}

export function whyWords({
  asked,
  weekEnds,
  words,
}: Pick<StuckLane, 'asked' | 'weekEnds' | 'words'>) {
  if (weekEnds) return `Its week starts again on ${timeWords(weekEnds)}. ${words}`
  return asked === null ? words : `${words} Last asked ${timeWords(asked)}.`
}

export function countWords(lanes: Listed[]) {
  const count = (...of: Group[]) => lanes.filter(({ group }) => of.includes(group)).length
  const needs = count('needs')
  const counts: [number, string][] = [
    [needs, needs === 1 ? 'needs you' : 'need you'],
    [count('finishing', 'waiting'), 'finishing'],
    [count('moved'), 'switched'],
  ]
  const known = counts.filter(([many]) => many)
  const elsewhere = count('elsewhere')
  if (!known.length && elsewhere) return `${elsewhere} on another account`
  return known.map((each) => each.join(' ')).join(', ')
}

export const askedWords: Record<AskedLane['result'], string> = {
  sent: 'Asked.',
  recent: 'Asked a moment ago.',
  not_needed: 'No need to ask.',
  cannot: 'Couldn’t be asked.',
  failed: 'Not sent. Try later.',
}

export function askTroubles(answer: Asked): string[] {
  if (answer.state === 'refused') return [answer.reason]
  if (answer.state === 'unknown')
    return [
      'No answer came, so it isn’t certain that the mail went out. You can safely ask again: a lane asked in the last 5 minutes gets no second mail.',
    ]
  return answer.hosts.flatMap(({ target, result, note }) => {
    if (result === 'refused') return [`Nothing was asked on ${target}. ${whyRefused(note)}`]
    if (result !== 'unanswered') return []
    return [`${target} didn’t answer, so it isn’t certain whether its lanes were asked.`]
  })
}

const signInDaysAhead = 7
type SignInDue = { ended: boolean; words: string; run: string | null }
export function signInsDue({ accounts }: ReadFleet, now: number) {
  return accounts.claude.flatMap(({ label, signIns }) =>
    signIns.flatMap(({ host, ended, ends, run }): SignInDue[] => {
      if (ended) return [{ ended, words: `${label} on ${host} is signed out. Sign in again.`, run }]
      if (ends === null || ends - now > signInDaysAhead * 24 * 60 * 60_000) return []
      const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(ends)
      return [{ ended, words: `${label} on ${host}: sign in again by ${day}`, run }]
    }),
  )
}

const points: Record<string, string> = {
  folder: 'Allow the folder',
  remote_control: 'Choose whether to allow Remote Control',
  welcome: 'Go through the first start',
  sign_in: 'Sign in again',
}
export const pointWords = ({ kind, folder }: OpenPoint) =>
  [points[kind] ?? 'Start it once and answer what Claude asks', folder?.split('/').at(-1)]
    .filter(Boolean)
    .join(' ')

export const needsNothing = (checked: CheckedHost[], { accounts }: ReadFleet, name: string) => {
  const notReady = accounts.claude.find((each) => each.name === name)?.notReady ?? []
  return checked.every(
    ({ host, open, unsure }) => !unsure && open?.length === 0 && !notReady.includes(host),
  )
}

export const unsureWords = (checked: CheckedHost[], label: string) =>
  checked.flatMap(({ host, lanes, unsure }) => {
    if (!lanes || !unsure) return []
    return unsure === 'steps'
      ? [`What ${label} still needs on ${host} couldn’t be read.`]
      : [`Whether ${label} is still signed in on ${host} isn’t known.`]
  })

export const staying = (checked: CheckedHost[], label: string, loginOn: string[]) =>
  checked.flatMap(({ host, lanes, open }) =>
    (lanes ?? [])
      .filter(({ name, stays, why }) => {
        const waits = open?.some((point) => point.lanes.includes(name))
        return stays && (!waits || why?.state === 'cannot')
      })
      .map(({ name, why }) => ({
        host,
        title: name,
        words: why
          ? reasonWords(why, label, host, loginOn.includes(host))
          : 'It can’t switch by itself.',
      })),
  )

function lanesToAsk({ hosts }: ReadFleet, account: FleetAccount, checked?: CheckedHost[]) {
  const asked = hosts.filter(({ host, answered }) => answered && account.hosts.includes(host))
  const lanes = asked.flatMap((host) => host.lanes ?? [])
  const count = checked
    ? checked.flatMap((host) => host.lanes ?? []).filter(({ asked: moves }) => moves).length
    : lanes.filter(
        ({ agent, account: on }) => agent === 'claude' && on !== null && on !== account.name,
      ).length
  if (!count) return []
  return [
    count === 1
      ? '1 running lane is asked to switch when it reaches a safe point.'
      : `${count} running lanes are asked to switch when they reach a safe point.`,
  ]
}

export const endingRule = (change: Change, { rule }: ReadFleet): Change =>
  change.kind === 'mode' && change.to === 'claude-first' && rule !== null
    ? { ...change, liftRule: true }
    : change

export function whatHappens(change: Change, fleet: ReadFleet, checked?: CheckedHost[]): string[] {
  if (change.kind === 'mode') {
    if (change.to === 'claude-only')
      return [
        `New work on ${fleet.hosts.map(({ host }) => host).join(' and ')} uses only Claude until you change it. What runs now goes on.`,
      ]
    return change.liftRule
      ? ['This ends your rule early. New work still uses Claude first, and Codex when asked for.']
      : ['New work uses Claude, and Codex only when asked for.']
  }
  const account = fleet.accounts[change.kind].find(({ name }) => name === change.to)
  if (!account) return ['New Codex work goes to an account with room. What runs now goes on.']
  const { label, hosts, notReady } = account
  if (change.kind === 'codex') return [`New Codex work starts on ${label}. What runs now goes on.`]
  const on = (host: string) => checked?.find((each) => each.host === host)
  const isSaidByLane = (host: string) =>
    on(host)?.lanes?.some(({ why }) => why?.reason === 'no_login')
  return [
    `New work starts on ${label}.`,
    ...lanesToAsk(fleet, account, checked),
    ...fleet.hosts
      .filter(({ host }) => !hosts.includes(host) && !isSaidByLane(host))
      .map(({ host }) => `${host} keeps its account: ${label} has no login there.`),
    ...(checked ?? [])
      .filter(({ lanes }) => !lanes)
      .map(({ host }) => `${host} couldn’t be read, so what its lanes will do isn’t known.`),
    ...notReady
      .filter((host) => !on(host)?.open?.some(({ kind }) => kind !== 'sign_in'))
      .map(
        (host) =>
          `${label} needs a one-time setup on ${host}: start Claude with it there once and answer its first questions. Until then ${host} may keep its account, or new lanes wait at those questions.`,
      ),
  ]
}

function hostNow(first: FleetHost, other: FleetHost, fleet: ReadFleet): string[] {
  if (!other.answered) return [`${other.host} didn’t answer, so what it uses isn’t known.`]
  const said: string[] = []
  if (other.mode !== first.mode)
    said.push(
      other.mode === 'claude-first'
        ? `${other.host} still allows Codex.`
        : `${other.host} still uses Claude only.`,
    )
  for (const vendor of ['claude', 'codex'] as const) {
    if (first[vendor] === null || other[vendor] === first[vendor]) continue
    if (vendor === 'codex' && first.mode === 'claude-only') continue
    const label = labelIn(fleet, vendor, other[vendor])
    const chosen = fleet.accounts[vendor].find(({ name }) => name === first[vendor])
    const isWithout = chosen && !chosen.hosts.includes(other.host)
    const why = isWithout ? `: ${chosen.label} has no login there.` : '.'
    said.push(
      label
        ? `${other.host} ${isWithout ? 'keeps' : 'still uses'} ${vendors[vendor]} on ${label}${why}`
        : `${other.host} keeps its own ${vendors[vendor]} account${why}`,
    )
  }
  return said
}

function projectNow(first: FleetHost, fleet: ReadFleet): string[] {
  return (['claude', 'codex'] as const).flatMap((vendor) => {
    const [chosen, active] = [first[vendor], fleet.project[vendor]]
    const isUnused = vendor === 'codex' && (chosen === 'auto' || first.mode === 'claude-only')
    if (chosen === null || isUnused || active === chosen) return []
    if (active === null)
      return [`${fleet.project.title} didn’t answer, so its account isn’t known.`]
    const label = labelIn(fleet, vendor, active) ?? 'another account'
    return [`${fleet.project.title} still uses ${label} for now.`]
  })
}

function workersThen({ results }: { results: TargetResult[] }): string[] {
  const workers = results.find(({ target }) => target === 'workers')
  if (!workers || workers.result === 'saved' || workers.result === 'same') return []
  const { result, note } = workers
  if (result === 'refused') return ['Background workers were not switched.']
  if (result === 'unanswered') return ['Which account background workers use isn’t known.']
  const old = /still start on ([\w -]+)/.exec(note)?.[1]
  if (old) return [`Background workers were still on ${old}.`]
  if (/no fresh usable quota/.test(note))
    return ['New background workers wait: the account they use has no quota left.']
  const wanted = /wait until ([\w -]+) can be used/.exec(note)?.[1]
  return [
    wanted
      ? `New background workers wait until ${wanted} can be used.`
      : 'Background workers had not switched yet.',
  ]
}

const refusals: [RegExp, string][] = [
  [/changed this/, 'This changed meanwhile. Check it and ask again.'],
  [/older Fleet/, 'Its Fleet has to be updated first.'],
  [/still running/, 'Another change is still running. Try again in a minute.'],
  [/has no \w+ login here/, 'That account has no login there.'],
  [/login/, 'That account needs a one-time setup there first.'],
  [/owner's rule/, 'Your rule keeps Codex off. Choose Claude first again and confirm it.'],
]
const whyRefused = (note: string) =>
  refusals.find(([sign]) => sign.test(note))?.[1] ?? 'Something there has to be repaired first.'

const refusedHosts = (results: TargetResult[], { hosts, project }: ReadFleet) =>
  results
    .filter(
      ({ target, result }) =>
        result === 'refused' && ![hosts[0].host, project.id, 'workers'].includes(target),
    )
    .map(({ target, note }) => `${target} was not changed. ${whyRefused(note)}`)

export const needsAttention = (fleet: ReadFleet) => {
  const [first, ...others] = fleet.hosts
  return [...others.flatMap((other) => hostNow(first, other, fleet)), ...projectNow(first, fleet)]
}

export type Outcome = { headline: string; more: string[]; again: boolean; onlyNow: boolean }

const unsure = 'It isn’t known whether it was saved. Check what is shown here.'

export function outcomeOf(
  last: Exclude<LastSwitch, { state: 'running' }>,
  fleet: ReadFleet,
): Outcome {
  const wanted = changeWords(last.change, fleet)
  const lasting = (headline: string) => ({ headline, more: [], again: true, onlyNow: false })
  if (last.state === 'interrupted')
    return lasting(`bld restarted while switching to ${wanted}. ${unsure}`)
  if (last.state === 'unknown') return lasting(`Switching to ${wanted} gave no answer. ${unsure}`)
  if (last.conflict)
    return {
      headline: 'This changed meanwhile. Check it and choose again.',
      more: [],
      again: false,
      onlyNow: true,
    }
  const first = fleet.hosts[0].host
  const main = last.results.find(({ target }) => target === first)
  if (!main || main.result === 'unanswered')
    return lasting(`Switching to ${wanted} gave no answer. ${unsure}`)
  if (main.result === 'refused')
    return {
      headline: `Not switched to ${wanted}. ${whyRefused(main.note)}`,
      more: [],
      again: true,
      onlyNow: true,
    }
  const more = [...refusedHosts(last.results, fleet), ...workersThen(last)]
  const isEverywhere = last.results.every(({ result }) => result === 'saved' || result === 'same')
  const said = main.result === 'same' ? `${wanted} was already set` : 'Saved'
  return {
    headline: isEverywhere ? `${said}.` : `${said}, but not everywhere yet.`,
    more,
    again: last.results.some(({ result }) => result === 'refused' || result === 'unanswered'),
    onlyNow: isEverywhere,
  }
}
