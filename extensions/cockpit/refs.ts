/** Cockpit in the browser: the places it shows and the lanes and workers live in each. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** What leads a session. No kind is a default: each is shown by its own name. */
export type LeadKind = 'claude' | 'codex' | 'gemini' | 'ultimate'

/**
 * A project or a tool the cockpit can show, from settings. `docs` and `design` say whether it has those pages: both need
 * a repository to read, and a tool has no design system. `app` is the https origin of its own BLD instance, when settings give
 * one: `<app>/?conversation=<id>` opens a conversation there, and `&message=<id>` a question in it.
 * `leadName` is the name of the project's lead (`@ultimate`), when it has one.
 */
export type Place = {
  id: string
  title: string
  color: string
  tool: boolean
  docs: boolean
  design: boolean
  app?: string
  leadName?: string
}

/**
 * How fresh a reading is. `at` is when it was taken (ms). `stale`: the last good reading, older than it should be;
 * with `checking` a newer one is seconds away, so nothing is marked old yet, but nothing may be sent on it either;
 * with `off` that computer does not answer while another one does.
 * `unavailable`: there is none; `reason` is a sentence for the user and names the fix.
 */
export type Freshness =
  | { state: 'fresh'; at: number }
  | { state: 'stale'; at: number; reason: string; checking?: true; off?: true }
  | { state: 'unavailable'; reason: string }

/** One helper of a lane. `parent` is the worker that started it; null hangs it off the lane. */
export type Worker = {
  id: string
  parent: string | null
  name: string
  kind: string
  state: 'working' | 'finished' | 'failed' | 'stopped' | 'lost' | 'unknown'
  startedAt: number | null
  lastActivity: number | null
}

/** A pull request the lane worked on; `action` is the last thing it did to it. */
export type PullRequest = { repo: string; number: number; action: string }

/**
 * What a chat last said, as plain text: Claude Code's recap, or the opening of the newest finished answer. `at` is when
 * (ms). `out`: it is Claude Code's notice that the allowance is used up, `until` (ms) when the notice says so.
 */
export type LaneLine = { text: string; at: number; out?: { until?: number } }

/**
 * A live session. `id` is the feed's opaque lane id, the only name the browser uses for it, and `name` is what the cockpit calls it (`laneName` in `lib/lane-name.shared.ts`). Null anywhere means the
 * feed could not tell, and is shown as unknown, never as none or zero. `workersComplete` is false when the list may
 * miss some; `workersOlder` counts the ones that ended too long ago to be listed. `closable`: the feed knows nothing that keeps it open, and it is
 * not a main lane. `unseen` counts the finished answers of its chat the user has not seen, up to 10; without it they are not known yet.
 * `line` is what its chat last said, once that was read.
 */
export type Lane = {
  id: string
  place: string | null
  host: string
  name: string
  lead: LeadKind | null
  state: 'working' | 'waiting' | 'idle' | 'offline' | 'unknown'
  task: string | null
  lastActivity: number | null
  questions: number | null
  prs: PullRequest[] | null
  workers: Worker[] | null
  workersComplete: boolean
  workersOlder: number | null
  closable?: true
  unseen?: number
  line?: LaneLine
  deaf?: Deaf
}

/** What `bld` looks after, by the names it uses: `answers` are the ones the user gives from here. */
export type HealthPart = 'lanes' | 'messages' | 'answers'

/** Why a lane takes no messages from other lanes, as `bld` says in the lane feed, and since when (ms), null when it does not say. */
export type Deaf = {
  since: number | null
  reason:
    | 'not_delivered'
    | 'lane_closed'
    | 'no_turn'
    | 'not_listening'
    | 'without_bld'
    | 'paused'
    | 'limit'
    | 'unknown'
}

/**
 * Why a lane counts as silent. `since` is when the oldest mail an idle lane has left unread arrived (ms), null when its
 * mail is not the matter. `unreachable`: the message command cannot reach its session before its next turn.
 */
export type Silence = { since: number | null; unreachable: boolean }

/**
 * The main lane of a place: the one the user chose, until the user chooses another; nothing else picks one. `ended`: it
 * no longer runs, and its conversation stays. `choose`: there are lanes and none is chosen. `none`: there are no lanes.
 */
export type MainLead =
  | { state: 'set' | 'ended'; lane: string; reason: string }
  | { state: 'choose' | 'none'; reason: string }

/**
 * The questions a Claude Code session has open in its own terminal, as its chat shows them. Only that terminal can answer
 * them, unless an `Asking` comes with them. `qid` is the name the question ledger gives the same question. `pictures`
 * are those it sent since the user's last message, oldest first; `isBelowPictures` says that in the chat no words stand
 * between them and the question.
 */
export type TerminalAsk = {
  qid: string
  host: string
  lane: string
  at: number
  questions: {
    header: string
    question: string
    multiSelect: boolean
    options: { label: string; description: string }[]
  }[]
  pictures?: SentPicture[]
  isBelowPictures?: true
}

/**
 * A picture a session sent the user as a file, still in that file. `from` names it by its session, record and place in
 * that record, as `ChatPictureAction` of `cockpit-lane` takes it; `hash` only tells it from the others beside it. `width` and
 * `height` are 4 and 3 when the record does not tell them. `caption` is what the session wrote with it.
 */
export type SentPicture = {
  hash: string
  width: number
  height: number
  alt: string
  caption?: string
  from: { place: string; lane: string; session: string; at: number; index: number }
}

/** When each place was last active (ms), to the minute, by place id. A place never seen active is not in it. */
export type LastActive = Record<string, number>

/** For every place, the `active` time up to which the user has looked at it: a newer one is news. */
export type LastLooked = Record<string, number>

/** `null` → every place in settings order, then those added from the page, `leadName`, what the user calls the `@ultimate` of every place, and when each was `active` and `looked` at. */
export const PlacesAction = actionRef<
  null,
  { places: Place[]; leadName: string; active: LastActive; looked: LastLooked }
>('cockpit', 'places')

/** `{ name }` → names the `@ultimate` of every place in the cockpit, on every device; empty gives it back its own name. */
export const NameLeadAction = actionRef<{ name: string }, { leadName: string }>(
  'cockpit',
  'nameLead',
)

/**
 * `{ place }` → the place's lanes, with its main lane among them also when that has ended (an `@ultimate` is a lane too, with
 * id `ultimate:<place>`), how fresh each host's part is and which one is the cockpit's own, and when every place, not only this one, was last `active` and `looked` at.
 */
export const LanesAction = actionRef<
  { place: string },
  {
    lanes: Lane[]
    main: MainLead
    hosts: { host: string; freshness: Freshness; isOwn?: true }[]
    active: LastActive
    looked: LastLooked
  }
>('cockpit', 'lanes')

/**
 * `{ place, lane, at }` → the user saw that chat up to the message of time `at` (ms); without `lane`, looked at the place while
 * `at` was its `active` time. There is one mark for all devices, and it only moves forward.
 */
export const MarkSeenAction = actionRef<{ place: string; lane?: string; at: number }, null>(
  'cockpit',
  'markSeen',
)

/** `null` → the lanes of every place as `LanesAction` gives them, each with its `place`, for one list of all. */
export const AllLanesAction = actionRef<
  null,
  { lanes: Lane[]; hosts: { host: string; freshness: Freshness }[] }
>('cockpit', 'allLanes')

/** `null` → every lane of every place, for finding one by name. */
export const EveryLaneAction = actionRef<
  null,
  { lanes: { place: string; id: string; name: string; host: string }[] }
>('cockpit', 'everyLane')

/** `{ place, lane }` → makes the lane the main lane of the place, on every device. Only the owner can, in person. */
export const ChooseMainAction = actionRef<{ place: string; lane: string }, { main: MainLead }>(
  'cockpit',
  'chooseMain',
)

/**
 * The questions of a `TerminalAsk` as the message command holds them, so that they can be answered from here.
 * `prompt` and `revision` name exactly these questions in an answer. An option's `description` holds its preview too.
 */
export type Asking = {
  prompt: string
  revision: string
  questions: {
    header: string
    question: string
    multiSelect: boolean
    options: { label: string; description: string }[]
  }[]
}
