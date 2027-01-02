/** The cockpit's Agent page in the browser: a session's transcript and messages to it. Browser-safe. */
import { defineEntry } from '@earendil-works/pi-durable'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'
import type { Asking, Freshness, LeadKind, TerminalAsk } from '../cockpit/refs.ts'
import type { Confirmation, Preparing } from '../cockpit-confirm/refs.ts'
import type { BranchDiff } from '../diff/refs.ts'
import type { MemoryItem } from '../lineage/refs.ts'
import type { LanderStep } from '../workspaces/types.ts'

/**
 * A quiet line in the chat for what neither the user nor the session said: a helper's report, a pull request, a point
 * where the history was condensed. `text` opens under it, from the start with `open`; `href` is where it leads. `from`
 * is the conversation of another project's BLD instance that wrote it, named as that BLD instance names it.
 */
export const NoteEntry = defineEntry<{
  label: string
  text?: string
  open?: boolean
  href?: string
  from?: { id: number; title: string | null; feature: string | null }
}>('cockpit-lane.note')

/**
 * A file the session sent the user. A picture has `from`, which `ChatPictureAction` takes; any other file is only named.
 * `width` and `height` are there when the record tells them.
 */
export type FileSent = { name: string; from?: PictureFrom; width?: number; height?: number }

/** The files the session sent the user with one call, and what it wrote with them. */
export const SentEntry = defineEntry<{ caption?: string; files: FileSent[] }>('cockpit-lane.sent')

/**
 * Whether a message can go to the session now; `reason` says why not, and what would change that. `paused` passes by
 * itself, so the draft stays open. `unavailable` lasts: the page shows the reason instead of a box to write in.
 * `ended`: because the session is over, so what still waits for it never arrives.
 */
export type Sending =
  | { state: 'ready' }
  | { state: 'paused' | 'unavailable'; reason: string; ended?: true }

/**
 * Where a message is. `sending`: its press is still being handled. `queued`: the session takes it at its next step, or
 * when its turn ends. `sent`: the session has it. `read`: the model replied after it. `withdrawn`: it never arrived and
 * no longer will. `refused`: nothing was sent. `unknown`: it may have arrived, so it is never shown as sent. `reason`
 * is a sentence for the user on what to do. `id` names the message in the transcript of a session that took it: there
 * its entry carries `data: { message: id }`. `thread` is the conversation a sent message started, when it is known.
 */
export type Receipt = { id?: string; thread?: number } & (
  | { state: 'sending' | 'queued' | 'sent' | 'read' }
  | { state: 'withdrawn' | 'refused' | 'unknown'; reason: string }
)

/**
 * One session's transcript, oldest first; its entries carry `foreignConversation` (`lib/ids.shared.ts`), and their IDs
 * grow and stay the same across reads. `session` identifies this exact session and changes when another one takes over
 * the lane; it goes back with every message. `before` pages to earlier entries, absent at the start; when it is past
 * the last entry a page holds, that page missed some. `skipped` counts records the reader did not understand in these
 * entries, so nothing goes missing silently. `asking` is the question open in the session's own terminal; it is not in
 * `entries`. `picker` is that same question as an answer from here must name it, always with a scan; without it only the
 * terminal can answer. `lastMessage` is the last thing said before `entries`, when they hold only steps and it
 * could be found cheaply; the steps between the two are left out until `before` reaches them. `about` names the
 * conversation of another project's BLD instance this is, when it is not its `@ultimate`: null while its list cannot be read.
 * `canStop` while that conversation runs and `StopAction` can end its run. `waits` when it rests but still holds a
 * message it has not read, as after a stop: that one goes in together with the next. `seenAt` is the message time (ms) up
 * to which the user has seen this chat; `asksPermission` while its session waits for a yes to go on, as last known; a worker's has none. `takesForwards`: the message command can carry `forwarded` words to and
 * from this lane, as last known.
 */
export type Session = {
  state: 'open'
  lane: string
  lead: LeadKind
  session: string
  entries: EntryRecord[]
  busy: boolean | null
  before?: string
  lastMessage?: EntryRecord
  skipped: number
  freshness: Freshness
  sending: Sending
  asking?: TerminalAsk
  picker?: Asking
  about?: { id: number; title: string | null; feature: string | null } | null
  canStop?: true
  waits?: true
  asksPermission?: true
  takesForwards?: true
  seenAt?: number
}

/**
 * `{ place, lane?, worker? }` → the transcript's latest entries: the main orchestrator's without `lane`, a worker's
 * with both. `unavailable` is a sentence for the user on why the session cannot be read, never an empty transcript; it
 * is a result, not an error, because a polled read that throws repeats its notice.
 */
export const SessionAction = actionRef<
  { place: string; lane?: string; worker?: string },
  Session | { state: 'unavailable'; reason: string }
>('cockpit-lane', 'session')

/** `{ …session, before }` → the page of entries before that cursor; `refused` when the session changed or cannot be read. */
export const EarlierAction = actionRef<
  { place: string; lane: string; worker?: string; session: string; before: string },
  | { state: 'page'; entries: EntryRecord[]; before?: string; skipped: number }
  | { state: 'refused'; reason: string }
>('cockpit-lane', 'earlier')

/**
 * Where a picture of a chat is, as its image block's `from` says. The block itself comes without the picture: its `data` is
 * empty. `at` is the entry of a BLD instance or the record of a terminal's session, `index` counts the pictures in it, or
 * the files that record sent.
 */
export type PictureFrom = { at: number; index: number }

/**
 * `{ …session, at, index }` → one picture of that exact session as base64. `refused`: it can never be shown here;
 * `unavailable`: it cannot be read now. `reason` is a sentence for the user. JPEG, PNG, WebP and GIF, judged by
 * content.
 */
export const ChatPictureAction = actionRef<
  { place: string; lane: string; worker?: string; session: string } & PictureFrom,
  | { state: 'shown'; mimeType: string; data: string }
  | { state: 'refused' | 'unavailable'; reason: string }
>('cockpit-lane', 'chatPicture')

/** What a message can approve. */
export type Category = 'spending' | 'deletion' | 'external-message' | 'credentials'

/**
 * Why a message needs a scan: it approves one of the four things, or it answers the questions open in the terminal. The
 * text of such an answer is the chosen option indices per question, as JSON.
 */
export type NeedsScan = { approves: Category } | { prompt: string; revision: string }

/**
 * A dialog in which a Claude Code session asks before it runs one tool call. `fields` is the whole input of that call,
 * and `revision` names exactly these words. `warning` is what Claude Code says about it; without `warningKnown` it could
 * not be read, so there may be one. `ourWarning` is not Claude Code's: the message command read the call itself and
 * says in plain words that it deletes something or can hide what it does. Null there never means safe. `refusedAt` is
 * when Claude Code refuses it by itself (ms), null when it waits for as long as it takes. With `onlyThere`, which
 * says why and where to answer, only the terminal can answer it, and without its words `tool` is `terminal`.
 * With `mayBeQuestion` it came without words and its chat does not tell yet, so it may be the question that chat shows next. `helper` is the type of the subagent or workflow step that asks.
 */
export type Permission = {
  codex?: true
  id: string
  revision: string
  at: number
  tool: string
  folder: string
  fields: { name: string; text: string }[]
  warning: string | null
  warningKnown: boolean
  ourWarning: string | null
  refusedAt: number | null
  onlyThere?: string
  mayBeQuestion?: true
  helper?: string
}

/**
 * How a permission dialog closed: by an answer from `here`, in its `terminal`, `refused` by Claude Code when its two
 * minutes were over, or `gone` with its session. `unknown`: nobody can say, so neither may the page.
 */
export type PermissionEnding =
  | 'here'
  | 'passed'
  | 'handedOver'
  | 'terminal'
  | 'refused'
  | 'gone'
  | 'unknown'

/**
 * The answer to exactly the dialog that `id` and `revision` name: this one call once, or not, with `words` for Claude.
 * → `used`: Claude Code took it or bld passed it to Codex. `ended`: the dialog closed another way, so it did not count. `refused`: nothing was
 * sent. `unknown`: it may still count; `check` then only looks what became of the same `key` and never sends.
 */
export const AnswerPermissionAction = actionRef<
  {
    id: string
    revision: string
    key: string
    answer: 'yes' | 'no'
    words?: string
    check?: true
  },
  | { state: 'used' | 'unknown' }
  | { state: 'ended'; ending: PermissionEnding }
  | { state: 'refused'; reason: string }
>('cockpit-lane', 'answerPermission')

/** `{ id }` → how a permission dialog that left the list closed. */
export const PermissionEndingAction = actionRef<{ id: string }, { ending: PermissionEnding }>(
  'cockpit-lane',
  'permissionEnding',
)

/** A file `UploadFileAction` stored: its `id`, and the name it had, which is only ever shown as text. */
export type SentFile = { id: string; name: string }

/**
 * Where words come from that the user passes on. `place`, `lane`, `worker` and `session` name that chat as it was read; the server
 * finds its real session itself. `writer` is what the chat shows, and the message command judges it. `note` is what the user
 * adds, kept apart from the words.
 */
export type Forwarded = {
  place: string
  lane: string
  worker?: string
  session: string
  writer: 'owner' | 'another agent'
  note?: string
}

/**
 * One message to one session. `key` is a new UUID for each press, kept before it is sent. With `files`, `text` may be
 * empty, and the message goes only once the agent can open every one of them. An approval takes no files. With `thread`,
 * a message to an `@ultimate` starts a thread there instead of going to its own chat. With `forwarded`, `text` is only the quoted
 * words; it takes no files, thread or approval, and is refused unless the message command knows it.
 */
export type Message = {
  place: string
  lane: string
  session: string
  key: string
  text: string
  files?: SentFile[]
  thread?: true
  needs?: NeedsScan
  forwarded?: Forwarded
}

/**
 * The next piece of a file for a message, base64, in order → `{}` until the last one, then the `id` it is stored under.
 * A repeat of the newest piece gets the same answer.
 * `upload` is a new UUID for each file. The server judges a file by its content: JPEG and PNG, already made small,
 * video, PDF and plain text. It throws a sentence for the user when it refuses one.
 */
export const UploadFileAction = actionRef<
  { upload: string; name: string; size: number; offset: number; data: string },
  { id?: string }
>('cockpit-lane', 'uploadFile')

/**
 * Deletes a file the user took out of the message box, by its `id` or, before it has one, its `upload`. A file that was
 * in a message on its way to an agent stays.
 */
export const DropFileAction = actionRef<{ file: string }, null>('cockpit-lane', 'dropFile')

/** `{ id }` → a stored picture as base64, null when it is no longer kept. No other kind of file is ever given. */
export const AttachedPictureAction = actionRef<{ id: string }, { data: string | null }>(
  'cockpit-lane',
  'attachedPicture',
)

/**
 * A message, with the proof of its scan when it needs one → what happened to it. Asking again with its key never sends
 * twice, and answers where the first message is. `scan` marks a refusal that a new scan can overcome.
 */
export const SendAction = actionRef<
  Message & { confirmation?: Confirmation },
  Receipt & { scan?: true }
>('cockpit-lane', 'send')

/**
 * `{ …session }` → ends the run of that one conversation of another project's BLD instance, and nothing in any other lane.
 * `stopped`: its BLD instance confirmed it. `idle`: it was not running any more. `refused`: nothing was asked of it.
 * `unknown`: it may have stopped. `reason` is a sentence for the user.
 */
export const StopAction = actionRef<
  { place: string; lane: string; session: string },
  { state: 'stopped' | 'idle' } | { state: 'refused' | 'unknown'; reason: string }
>('cockpit-lane', 'stop')

/** A message that needs a scan → exactly what the scan would sign. It records nothing. */
export const PrepareAction = actionRef<Message, Preparing>('cockpit-lane', 'prepare')

/**
 * `{ keys }` → where the messages sent with these keys are now, by key, with the thread one started. It only looks, so a key
 * that nothing is known of is `unknown`: its message may still be on its way.
 */
export const ReceiptsAction = actionRef<{ keys: string[] }, { receipts: Record<string, Receipt> }>(
  'cockpit-lane',
  'receipts',
)

/**
 * What became of one message, for a check after its send. A key that carried nothing is `refused` from then on, so a late
 * request with it cannot send either, and the next try needs a new key. `age` is how long ago it was pressed (ms): a key the
 * server may have forgotten is `unknown`, and so is one without its age once any was forgotten.
 */
export const CheckMessageAction = actionRef<{ key: string; age?: number }, Receipt>(
  'cockpit-lane',
  'checkMessage',
)

/**
 * What a conversation in another project's BLD instance does, as its own sidebar reads it: `runState` of its latest run,
 * what is `underway` (its own run, a helper's `below`, or a `background` command) and whether a pause `parked` it.
 */
export type Doing = {
  id: number
  runState: 'working' | 'queued' | 'idle' | 'answered' | 'error' | null
  underway: 'self' | 'below' | 'background' | null
  parked: boolean
}

/** A helper of a branch: `label` its agent, `model` what it runs on, `adhoc` when it has no definition of its own. */
export type Helper = Doing & {
  parent: number
  label: string | null
  title: string | null
  model: string | null
  adhoc: boolean
}

/**
 * A branch in flight. `queue` is its place with the Lander. `work` counts the commits not landed and the files not
 * committed: null without a worktree, `reading` before the first answer, `unknown` when it could not be read. `activity` is
 * null until it is known. `notLanded` says why its last landing failed, until it submits again. `latestAt` is its last message (ms); `unseen` when nobody opened it there since its answer.
 */
export type Flight = Doing & {
  title: string | null
  feature: string | null
  queue: 'queued' | 'landing' | null
  notLanded: string | null
  reviewing: boolean
  unseen: boolean
  latestAt: number | null
  work: { commits: number; edits: number } | 'reading' | 'unknown' | null
  activity: {
    turns: number
    calls: number
    cost: number
    lastAt: number | null
    workers: number
  } | null
  helpers: Helper[]
}

/** An open thread. `from` names the standing agent it came from, null for `@ultimate`; the rest is as in `Flight`. */
export type Thread = Doing & {
  title: string | null
  feature: string | null
  from: string | null
  unseen: boolean
  latestAt: number | null
}

/**
 * What conversation `from` has with the Lander until it lands or fails: `position` in the queue from 1, commit `tip`
 * for branch `target`, and the `steps` so far. `lander` is the conversation with the full log.
 */
export type Submission = {
  id: string
  from: number
  state: 'queued' | 'landing'
  position: number
  tip: string
  target: string
  lander: number | null
  steps: LanderStep[] | 'unknown'
}

/** What the Lander landed: up to ten `subjects` of its `commits`, up to eight `paths`. `compare` shows the change. */
export type Landing = {
  sha: string
  title: string | null
  summary: string | null
  feature: string | null
  from: number
  at: number
  commits: number
  subjects: string[]
  paths: string[]
  target: string
  pushed: string | null
  compare: string | null
}

/** Conversations in `subscribers` that wait until `nextAt` (ms). */
export type TimerWait = { name: string; nextAt: number; subscribers: number[] }

/**
 * A pause of a place's own BLD instance, from `since` (ms): `limited` names the model whose rate limit caused it, null when
 * somebody pressed Pause. `playsAt` (ms) is when it goes on by itself, null when somebody must press Play. `finishing` are
 * the steps that still run: null when they could not be read.
 */
export type Paused = {
  since: number | null
  limited: string | null
  playsAt: number | null
  finishing:
    | { task: number; chat: number; title: string | null; what: string; since: number | null }[]
    | 'reading'
    | null
}

/**
 * The work of a place's own BLD instance. `paused` is null while it runs. `landings` is null while they cannot be read. `asks` lists who waits for the
 * user, once for each open question, and `timers` who waits for a time: null when they could not be read.
 */
export type Work = {
  state: 'open'
  freshness: Freshness
  paused: Paused | null
  ultimate: Doing & { latestAt: number | null }
  lander: (Doing & { landing: boolean; queued: number; latestAt: number | null }) | null
  threads: Thread[]
  flights: Flight[]
  submissions: Submission[]
  landings: Landing[] | null
  asks: number[]
  timers: TimerWait[] | 'reading' | null
}

/**
 * `{ place }` → what the place's own BLD instance has in flight and landed. All pages share one connection to it, which closes a
 * minute after the last one asked. `unavailable` says why there is nothing to show, never an empty list.
 */
export const WorkAction = actionRef<
  { place: string },
  Work | { state: 'unavailable'; reason: string }
>('cockpit-lane', 'work')

/**
 * `{ place, paused }` → pauses the place's own BLD instance, or lets it go on. Running steps finish and nothing new starts.
 * Only the owner can, in person. `unknown`: no reply came, and it did not show the change when looked at again.
 */
export const SetPausedAction = actionRef<
  { place: string; paused: boolean },
  { state: 'done' } | { state: 'refused'; reason: string } | { state: 'unknown' }
>('cockpit-lane', 'setPaused')

/** What a BLD instance has learned, newest first, with secrets hidden. */
export type Memory = Pick<MemoryItem, 'kind' | 'line' | 'body' | 'updated'> & { slug: string }

/**
 * `{ place }` → what the place's own BLD instance remembers. `unread` counts what the cockpit does not understand;
 * `unavailable` says why there is nothing to show, never an empty list.
 */
export const MemoryAction = actionRef<
  { place: string },
  { state: 'known'; memories: Memory[]; unread: number } | { state: 'unavailable'; reason: string }
>('cockpit-lane', 'memory')

/** A scheduled job: `trigger` in words, times in ms. `over`: it was to run once, and that has passed. */
export type Job = {
  id: string
  name: string
  trigger: string
  state: 'on' | 'paused' | 'over'
  nextAt: number | null
  lastAt: number | null
}

/** `{ place }` → what the place's own BLD instance runs by itself, next one first. `unread` and `unavailable` as in `MemoryAction`. */
export const JobsAction = actionRef<
  { place: string },
  { state: 'known'; jobs: Job[]; unread: number } | { state: 'unavailable'; reason: string }
>('cockpit-lane', 'jobs')

/**
 * `{ place, conversation, landing? }` → the code a branch of the place's own BLD instance changed: what it works on, or what it
 * landed last. With `landing`, a landed commit, only when that is the branch's last landing. Secrets are hidden as in
 * chats, line by line, so that line numbers stay right; a file over the cockpit's caps is listed without its lines.
 * `unavailable` says why the changes cannot be shown, never an empty list. Pages share one read, taken when one of them asks.
 */
export const ChangesAction = actionRef<
  { place: string; conversation: number; landing?: string },
  { state: 'open'; diff: BranchDiff } | { state: 'unavailable'; reason: string }
>('cockpit-lane', 'changes')

/**
 * `{ …branch, path, side }` → an image `ChangesAction` listed at `path`, before or after the change, as a data URL. `src` is
 * null when that side has no such file; a path that is not in the list is refused.
 */
export const ChangedImageAction = actionRef<
  { place: string; conversation: number; landing?: string; path: string; side: 'before' | 'after' },
  { state: 'open'; src: string | null } | { state: 'unavailable'; reason: string }
>('cockpit-lane', 'changedImage')

/** Where the pictures of one branch are in the making. `waiting` while another branch's are being made. */
export type PicturesJob = {
  state: 'queued' | 'working'
  step: 'waiting' | 'preparing' | 'building' | 'drawing'
}

/** One kept picture: `high` is its height in its own pixels, and `cut` says it stops before the entry does. */
export type BranchShot = { high: number; cut: boolean }

/**
 * An entry at one size. A null side was not drawn. `changedAt` is the first pixel row that differs. `same` when both
 * sides are equal as far as they were drawn; only the after picture is kept then.
 */
export type PicturedView = {
  before: BranchShot | null
  after: BranchShot | null
  changedAt: number | null
  same: boolean
}

/** A part of the project's gallery that uses a file the branch changed. */
export type PicturedEntry = { id: string; phone: PicturedView; desktop: PicturedView }

/**
 * The pictures kept for a branch, of its exact `commit`. `moved` says the branch is at another commit now, null when that
 * is not known. `uncommitted` counts the files left out because they were not committed, null when not known. `noBefore`
 * says why there is nothing to compare with. `more` counts the entries over the cap, which were not drawn.
 */
export type BranchPictures = {
  commit: string
  at: number
  moved: boolean | null
  uncommitted: number | null
  noBefore: string | null
  more: number
  entries: PicturedEntry[]
}

/**
 * `{ place, conversation }` → the pictures of that branch and what is being made; `off` for a place without
 * `cockpit.pictures`. `failure` is why the last try made none, until the next one.
 */
export const PicturesAction = actionRef<
  { place: string; conversation: number },
  | { state: 'off' }
  | {
      state: 'on'
      job: PicturesJob | null
      failure: string | null
      made: BranchPictures | null
    }
>('cockpit-lane', 'pictures')

/**
 * `{ place, conversation }` → starts making the pictures of that branch's commit, or says why not. The server finds the
 * commit itself, and one branch is made at a time.
 */
export const MakePicturesAction = actionRef<
  { place: string; conversation: number },
  { state: 'asked' } | { state: 'unavailable'; reason: string }
>('cockpit-lane', 'makePictures')

/** `{ place, conversation }` → stops making that branch's pictures. The ones it had stay. */
export const StopPicturesAction = actionRef<
  { place: string; conversation: number },
  { state: 'stopped' }
>('cockpit-lane', 'stopPictures')

/** One picture of `BranchPictures` as base64 PNG, by the position of its entry; null when it is no longer kept. */
export const BranchPictureAction = actionRef<
  {
    place: string
    conversation: number
    commit: string
    entry: number
    side: 'before' | 'after'
    size: 'phone' | 'desktop'
  },
  { data: string | null }
>('cockpit-lane', 'branchPicture')

/**
 * What closing a lane would end, read now on its own machine. `session` names exactly that terminal session, and closing
 * takes it back. `reopens` is why it cannot be opened again from here once it is closed, null when it can. `agentEnded`:
 * only its terminal is still open.
 */
export type Closing =
  | {
      state: 'open'
      session: string
      since: number | null
      agentEnded: boolean
      reopens: string | null
    }
  | { state: 'gone'; at: number }
  | { state: 'refused'; reason: string }

/**
 * `closed` ended it, `gone` found it ended, `refused` left it open, and `unknown` could not tell: check again. `record`
 * names what `ReopenLaneAction` opens again, null when there is none to name.
 */
export type Closed =
  | { state: 'closed'; at: number; record: string | null }
  | { state: 'gone'; at: number }
  | { state: 'refused'; reason: string }
  | { state: 'unknown' }

/** `{ place, lane }` → what closing it would end, or why it stays open. Only the owner can ask, in person. */
export const LookToCloseAction = actionRef<{ place: string; lane: string }, Closing>(
  'cockpit-lane',
  'lookToClose',
)

/**
 * `{ place, lane, host, session }` → closes that session, after everything is read again. `check` only says whether it closed.
 * Only the owner can, in person.
 */
export const CloseLaneAction = actionRef<
  { place: string; lane: string; host: string; session: string; check?: true },
  Closed
>('cockpit-lane', 'closeLane')

/**
 * A lane that was closed at `at` (ms), on its own machine under `record`. `reason` is why it cannot be opened again from
 * here, null when it can. `mail`: unread mail waits for it, and it may act on that once it is open.
 */
export type ClosedLane = {
  lane: string
  record: string
  host: string
  name: string
  lead: Exclude<LeadKind, 'ultimate'>
  at: number
  reason: string | null
  mail: boolean
}

/** `null` → whether lanes are closed and kept here: `lane-close` is installed. */
export const ClosedOfferedAction = actionRef<null, { offered: boolean }>(
  'cockpit-lane',
  'closedOffered',
)

/** `{ place }` → its ten newest closed lanes, and the machines that did not answer. Only the owner can ask, in person. */
export const ClosedLanesAction = actionRef<
  { place: string },
  { lanes: ClosedLane[]; unread: string[] }
>('cockpit-lane', 'closedLanes')

/**
 * `opened`: it runs as `lane`, and `LanesAction` lists it. `starting`: it is still coming up, or asks something in its
 * terminal, as `reason` says. `refused` started nothing, and `unknown` could not tell: check again.
 */
export type Reopened =
  | { state: 'opened'; lane: string }
  | { state: 'starting'; reason: string | null }
  | { state: 'refused'; reason: string }
  | { state: 'unknown' }

/**
 * Opens a closed lane again, under the `at` it was closed. `check` only says whether it opened and never starts anything.
 * Only the owner can, in person.
 */
export const ReopenLaneAction = actionRef<
  Pick<ClosedLane, 'lane' | 'record' | 'host' | 'at'> & { place: string; check?: true },
  Reopened
>('cockpit-lane', 'reopenLane')

/** What a new lane is started in: a project that is set up, a new empty one, or a copy of a GitHub project. */
export type StartKind = 'project' | 'empty' | 'github'

/** What a start is doing: its folder, the copy, its GitHub project, saving to that, the project list, or Claude itself. */
export type StartStep = 'folder' | 'copy' | 'github' | 'save' | 'list' | 'open'

export type StartAgent = Exclude<LeadKind, 'ultimate'>

/** One start, for ever the same under its `request`, which the server made. `repo` is `owner/name`, for a copy only. */
export type LaneStart = {
  agent?: StartAgent
  request: string
  host: string
  project: string
  kind: StartKind
  repo?: string
}

/**
 * What a new lane can be started with, read now. A computer or project with a `reason` is shown but cannot be used.
 * `projects` has one row for each computer a project is on: `open` is its lane there, `asks` that Claude will probably ask
 * in the terminal whether to trust its folder, and `place` where the cockpit shows it, null when nowhere yet. `unfinished`
 * are starts that never opened, from any device: `left` says what they made, and `again` that they can go on. `closed`
 * is the newest lane of each project that can be opened again. Without `creates` only the listed projects can be started:
 * nothing new and no copy from GitHub.
 */
export type NewLaneChoices = {
  agents?: StartAgent[]
  writes?: boolean
  creates: boolean
  computers: { id: string; name: string; reason: string | null }[]
  projects: {
    name: string
    host: string
    color: string
    repo: string | null
    open: string | null
    asks: boolean
    reason: string | null
    place: string | null
  }[]
  unfinished: {
    agent?: StartAgent
    request: string
    host: string
    name: string
    kind: StartKind
    repo: string | null
    at: number
    state: 'starting' | 'stopped'
    reason: string | null
    left: string | null
    again: boolean
  }[]
  closed: (ClosedLane & { project: string; place: string | null })[]
}

/** One of the owner's own GitHub projects. `name` is what it is called here, null when no name fits; `fork` what it was forked from. */
export type GithubProject = {
  repo: string
  name: string | null
  private: boolean
  fork: string | null
}

/**
 * `opened`: it runs as `lane`, and `LanesAction` of `place` lists it; `notes` says what a copy brings. `starting`: it is
 * still coming up, or asks something in its terminal. `refused`: `left` says what was made all the same, and with
 * `again` the same request goes on from there. `open` is the lane that has the name, and `request` the start that has it.
 * `unknown` could not tell, for `reason` if it is known: check again.
 */
export type Started =
  | { state: 'opened'; lane: string; place: string; notes: string | null }
  | { state: 'starting'; step: StartStep | null; reason: string | null }
  | {
      state: 'refused'
      code: string
      reason: string
      left: string | null
      again: boolean
      open: { host: string; lane: string; place: string | null } | null
      request: string | null
    }
  | { state: 'unknown'; reason?: string }

/** `{}` → whether lanes can be started from here: the program is installed and computers are set up. `creates` as in `NewLaneChoices`. Only the owner can ask, in person, as for all actions of a new lane. */
export const NewLaneOfferedAction = actionRef<
  Record<string, never>,
  { offered: boolean; creates: boolean }
>('cockpit-lane', 'newLaneOffered')

/** `{}` → what a new lane can be started with. It asks every computer. */
export const NewLaneChoicesAction = actionRef<Record<string, never>, NewLaneChoices>(
  'cockpit-lane',
  'newLaneChoices',
)

/** `{}` → the owner's own GitHub projects, the last pushed first; `more` when there are others. */
export const GithubProjectsAction = actionRef<
  Record<string, never>,
  { projects: GithubProject[]; more: boolean }
>('cockpit-lane', 'githubProjects')

/** `{}` → the name of one start. Keep it before `StartLaneAction` is called. */
export const NewLaneRequestAction = actionRef<Record<string, never>, { request: string }>(
  'cockpit-lane',
  'newLaneRequest',
)

/** Starts that lane, or goes on with that very start. `check` only says what became of it and never starts anything. */
export const StartLaneAction = actionRef<LaneStart & { check?: true }, Started>(
  'cockpit-lane',
  'startLane',
)
