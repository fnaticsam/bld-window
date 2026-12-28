/** The models of the agents in each project's own Ultimate, and the accounts new work uses on every host. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** A project with an Ultimate of its own. */
export type Project = { id: string; title: string }

/** A model that Ultimate can use now: `ref` is `provider/id`, `efforts` the thinking levels it takes. */
export type ModelChoice = { ref: string; name: string; efforts: string[] }

/** The rule that no work runs on Codex: `until` (ms) when it ends, null when its file does not say. */
export type CodexOff = { until: number | null }

/**
 * One choice of model and effort, and every agent that follows it. `effort` null: nothing sets it. `ownEffort` marks an
 * agent whose own file sets its effort, whatever is chosen here. `features` are the other things that follow it. `alone`:
 * it belongs to one agent only. `problem`: `codex` and `other` name what it runs on against the rule, `unusable` a model
 * that Ultimate cannot use now. `locked` is a sentence on why it cannot be changed here. `revision` names what was shown.
 */
export type Setting = {
  id: string
  revision: string
  model: string | null
  modelName: string
  effort: string | null
  agents: { name: string; effort: string | null; ownEffort?: true }[]
  features: string[]
  alone?: true
  problem?: 'codex' | 'other' | 'unusable'
  locked?: string
}

/** The agents of `place`, or a sentence on why they cannot be shown. */
export type Agents = { place: string } & (
  | { state: 'read'; settings: Setting[]; models: ModelChoice[]; codexOff?: CodexOff }
  | { state: 'unavailable'; reason: string }
)

/** null → the projects with an Ultimate of their own, in the cockpit's order. */
export const ProjectsAction = actionRef<null, { projects: Project[] }>('cockpit-models', 'projects')

/** `{ place }` → what the agents of that project's Ultimate run on. */
export const AgentsAction = actionRef<{ place: string }, Agents>('cockpit-models', 'agents')

/**
 * What a save came to, as read back afterwards. `refused`: it is not set, and `reason` says why. `unknown`: it could not be
 * read back.
 */
export type Saved = { state: 'saved' } | { state: 'refused' | 'unknown'; reason: string }

/**
 * Sets the model and effort of one `Setting`, if it still is `revision`. `timeZone` is the reader's, for the date in a
 * refusal. Only the owner may, from the cockpit itself.
 */
export const SaveAgentAction = actionRef<
  {
    place: string
    setting: string
    revision: string
    model: string
    effort: string | null
    timeZone: string
  },
  Saved
>('cockpit-models', 'saveAgent')

/** Whether new work may use Codex: never, or only when asked for. */
export type Mode = 'claude-only' | 'claude-first'

/** What the owner answers once in a terminal on `host`, with `run`, before `lanes` can start on an account; `run` null: not known. */
export type OpenPoint = {
  host: string
  kind: string
  folder: string | null
  lanes: string[]
  run: string | null
}

/** A sign-in that holds until `ends` (ms, null: not known) or has `ended`. `run` signs in again, null: not known. */
export type SignIn = { host: string; ended: boolean; ends: number | null; run: string | null }

/** An account by its `name` for the command and its `label` for people. `left` is the percentage left this week, `weekEnds` (ms) when that week starts again, `hosts` where it has a login, `notReady` those of them that need a one-time setup first. `open` is what the lanes that run now wait for. */
export type FleetAccount = {
  name: string
  label: string
  hosts: string[]
  left: number | null
  weekEnds: number | null
  notReady: string[]
  signIns: SignIn[]
  open: OpenPoint[]
}

/** How far a lane is on its way to the chosen account. `reason` is one that `fleet-words.shared.ts` has words for. */
export type LaneReason = {
  state: 'moved' | 'finishing' | 'answer' | 'not_asked' | 'asked' | 'tried' | 'cannot'
  reason: string
}

/** An agent session that runs now. `account` null: not known. `asked`: it was asked to move; `moved`: it has begun to. `progress` null: not known, or no account is chosen for it; its `asked` (ms) is the last mail to the lane. `next`: `ask` when the server may ask it now, `card` when the owner has to know. */
export type FleetLane = {
  name: string
  agent: string
  account: string | null
  move: 'none' | 'asked' | 'moved'
  progress: (LaneReason & { asked: number | null }) | null
  next: 'ask' | 'card' | null
}

/** What one host is set to. `answered` false: nothing else about it is known. `lanes` null: they could not be read. */
export type FleetHost = {
  host: string
  answered: boolean
  mode: Mode | null
  claude: string | null
  codex: string | null
  lanes: FleetLane[] | null
}

/**
 * What new work uses, read at `at` (ms). The first of `hosts` holds the choice; the others follow it. `until` (ms) is when
 * "Claude only" ends by itself, `rule` the date that allowing Codex would end early. `project` is the place
 * named in `cockpit.accounts`, with the account its own Ultimate runs on now, null when it did not say. `asksAgain`: the
 * command can check an account and ask lanes again; an older one cannot. `leftAt` (ms) is when what is left was read, null: not known. `off`: no `cockpit.accounts` is set.
 */
export type Fleet =
  | {
      state: 'read'
      at: number
      revision: number | null
      asksAgain: boolean
      leftAt: number | null
      mode: Mode
      until: number | null
      rule: number | null
      accounts: { claude: FleetAccount[]; codex: FleetAccount[] }
      hosts: FleetHost[]
      project: { id: string; title: string; claude: string | null; codex: string | null }
    }
  | { state: 'off' | 'unavailable'; reason: string }

/** A choice for the whole fleet. `liftRule` ends the dated rule against Codex early. `to` of `codex` may be `auto`. */
export type Change =
  | { kind: 'mode'; to: Mode; liftRule?: true }
  | { kind: 'claude' | 'codex'; to: string }

/** What one target answered, as the command said it: only `saved` was written and read back. */
export type TargetResult = {
  target: string
  result: 'saved' | 'same' | 'waiting' | 'refused' | 'unanswered'
  note: string
}

/** The newest change. `unknown`: it ended without an answer, `interrupted`: the server restarted during it; neither is repeated. `conflict`: the choice was no longer the one the page showed. */
export type LastSwitch = { change: Change; at: number } & (
  | { state: 'running' }
  | { state: 'interrupted' }
  | { state: 'unknown'; endedAt: number }
  | { state: 'ended'; endedAt: number; results: TargetResult[]; conflict?: true }
)

/** null → what new work uses on every host. It asks the other hosts, so it can take some seconds. */
export const FleetAction = actionRef<null, Fleet>('cockpit-models', 'fleet')

/** null → the newest change, null when there was none. Cheap enough to poll. */
export const LastSwitchAction = actionRef<null, { last: LastSwitch | null }>(
  'cockpit-models',
  'lastSwitch',
)

/**
 * Starts a change, if the choice still has the `revision` the page showed. It goes on without the page; one runs at a
 * time. Only the owner may, from the cockpit itself.
 */
export const SwitchAction = actionRef<
  { change: Change; revision: number },
  { state: 'started' } | { state: 'refused'; reason: string }
>('cockpit-models', 'switch')

/** What one host would do with an account. `open` or `lanes` null: not known; an ended sign-in is in `open` also when no lane runs there. `unsure`: the steps it needs could not be read, or whether its sign-in still holds. A lane is `asked` and moves, `stays`, or is there already; `why` null: for a reason this page does not know. */
export type CheckedHost = {
  host: string
  open: OpenPoint[] | null
  unsure: 'steps' | 'signIn' | null
  lanes: { name: string; asked: boolean; stays: boolean; why: LaneReason | null }[] | null
}

/** The name of a Claude account → what choosing it would do now, and what it still needs; null when that is not known. It changes nothing. */
export const CheckAction = actionRef<{ account: string }, { hosts: CheckedHost[] | null }>(
  'cockpit-models',
  'check',
)

/** What became of asking one lane. `recent`: a mail went out less than 5 minutes ago, so none now. */
export type AskedLane = LaneRef & {
  result: 'sent' | 'recent' | 'not_needed' | 'cannot' | 'failed'
}
export type LaneRef = { host: string; name: string }
/** `unknown`: no answer came, so mail may have gone out; asking again is safe, because Fleet sends none within 5 minutes. */
export type Asked =
  | { state: 'answered'; lanes: AskedLane[]; hosts: TargetResult[] }
  | { state: 'unknown' }
  | { state: 'refused'; reason: string }

/**
 * A lane that cannot follow an account switch without the owner. `id` stays the same for one lane and one chosen account,
 * `at` (ms) is when it was first found for this `cause`, the same however often it comes back until the lane has moved, ended or got another account, `asked` (ms) the last mail to it, for the reader's own clock, null when that does not matter. `title` has `{lane}` where the lane's name belongs. `words` say why it did not
 * switch and whether it works meanwhile, `cause` names that reason for `LeaveAction`, `help` what the owner can do beyond that, `run` is the one command for it. `askAgain` is the revision
 * `AskAgainAction` takes, null when asking again does not help.
 * With `weekEnds` it is no lane but the chosen Claude account, nearly used up until then (ms): one card per account and week. `to` is the
 * account with most left, for `SwitchTo`; without it no other is known to have more.
 */
export type StuckLane = LaneRef & {
  id: string
  at: number
  state: LaneReason['state'] | null
  cause: string
  title: string
  asked: number | null
  words: string
  help: string | null
  run: string | null
  askAgain: number | null
  weekEnds?: number
  to?: string
}

/**
 * `id` and `cause` of a `StuckLane` → puts it away until its cause or the chosen account changes, also over a restart.
 * It changes nothing in the lane or the fleet. Nothing happens when the lane is no longer stuck for that cause.
 */
export const LeaveAction = actionRef<Pick<StuckLane, 'id' | 'cause'>, null>(
  'cockpit-models',
  'leave',
)

/**
 * Asks one lane, or every lane that did not move, once more to move to the chosen account, if the choice still has the
 * `revision` the page showed. One runs at a time. Only the owner may, from the
 * cockpit itself.
 */
export const AskAgainAction = actionRef<{ revision: number; lane?: LaneRef }, Asked>(
  'cockpit-models',
  'askAgain',
)
