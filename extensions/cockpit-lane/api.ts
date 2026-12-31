/** The cockpit's Agent page on the server: the questions lanes have open in their own terminals. */
import type { JsonValue } from '@earendil-works/chord/json'
import { defineApi } from '../../shared/extension-api.ts'
import type { Asking, LeadKind, TerminalAsk } from '../cockpit/refs.ts'
import type { ServerLane } from '../cockpit/api.ts'
import type { Permission, SentFile } from './refs.ts'

/** Places, lanes, admission and the page points come from `cockpit`, the scan of an approval from `cockpit-confirm`;
 * `diff` draws a branch's changes, and `cockpit-messages` has what other lanes wrote to this one. */
export const requires = ['cockpit', 'cockpit-confirm', 'cockpit-messages', 'diff']
/** Names the pull requests of a lane that landed; without it they show what the lane last did to them. */
export const wants = ['cockpit-system']

/** A lane that waits for the user: its question, its permission dialog, or a sentence on why that is not known, with its session in the Claude app.
 * `kept` says why the question is only the last one seen, `readAt` when that was (ms), and `cannotRead` names the computer when a question there may still be open. */
export type Waiting = { laneId: string } & (
  | { asking: TerminalAsk; kept?: string; readAt?: number }
  | { permission: Permission; lane: string; host: string }
  | { reason: string; link?: string; cannotRead?: string }
)

/** An open request of a session that no listed lane has. */
export type Stray = { host: string; session: string; permission: Permission }

/**
 * Whether a place's main lane stopped on an error, at `at` (ms). `ranOut`: the error is that its allowance is used up. `ended`: it no
 * longer runs, first seen at `at` and for five minutes since. `unknown`: its chat or its machine cannot be read, or it ended more recently and may come back by itself.
 */
export type Stopped =
  | { state: 'stopped'; laneId: string; at: number; ranOut: boolean }
  | { state: 'ended'; laneId: string; at: number }
  | { state: 'no' }
  | { state: 'unknown' }

/** An open to-do in the inbox of a place's own BLD instance, for the `user` or its `@ultimate`. */
export type Todo = { id: number; text: string; owner: 'user' | 'ultimate' }

/** A picture of a question, named by the SHA-256 of its bytes. */
export type AskPicture = { hash: string; mimeType: string; width: number; height: number }

/**
 * An open question a place's own BLD instance asked with its `ask` tool: its `@ultimate` or a branch, named by `laneId`.
 * `revision` names exactly these words and the bytes of these pictures. With `why` it can only be answered in that BLD instance, whose app
 * shows it at `address`; `tailnetPort` is its HTTPS port there. `mayApprove` marks one whose answer could be an
 * approval. `asksApproval` marks those whose words really ask for one: only for what the page calls them, never to allow
 * anything. While approvals need a scan none is marked so, every answer ends with the sentence `adds`, and a question that
 * plainly asks for what that sentence rules out has a `why`. Any question takes a typed answer; `hint` is the asker's example of
 * one, and an option's `preview` is text whose spaces and lines matter.
 * An open to-do for the user in that BLD instance's inbox is such a question too: `todo` is then the revision `finishTodo` takes,
 * or null when only its own chat may close it.
 */
export type UltimateAsk = {
  qid: string
  revision: string
  place: string
  laneId: string
  lane: string
  at: number
  why?: string
  mayApprove?: true
  asksApproval?: true
  adds?: string
  todo?: string | null
  address: { port: number; tailnetPort?: number; conversation: number; message?: number }
  pictures: AskPicture[]
  questions: {
    body: string
    question: string
    hint?: string
    multiSelect: boolean
    options: { label: string; description: string; preview?: string; recommended: boolean }[]
  }[]
}

/** The chosen option indices per question, and one comment or null per question: the answer itself where none is chosen. A
 * question with neither is left unanswered, but not all of them. */
export type UltimateAnswer = { selections: number[][]; comments: (string | null)[] }

/** The pictures the user attached to each comment, stored by `UploadFileAction`. */
export type AnswerFiles = { files?: SentFile[][] }

/** A question of a BLD instance the user answered at `at` (ms), with the answer; its pictures are left out. */
export type AnsweredAsk = { ask: UltimateAsk; answer: UltimateAnswer; at: number }

/** A question an idle lane ended its last message with. It is only words in a chat: nothing here can answer it.
 * `since` is when the turn began (ms), as far as the chat page shows. `isOld`: that chat cannot be read now. */
export type ChatQuestion = {
  laneId: string
  lane: string
  host: string
  lead: LeadKind
  at: number
  since: number
  text: string
  isOld?: true
}

/** What `agents` runs: the settings of a project's agents, `extension/action`. The last two save. */
export type AgentCall =
  | 'models/families'
  | 'subagents/definitions'
  | 'subagents/definition'
  | 'models/saveFamilies'
  | 'subagents/saveDefinition'

/** The answer of a place's own BLD instance, or why there is none; `refused`: it surely did not do what was asked. */
export type UltimateSaid =
  | { state: 'answered'; answer: unknown }
  | { state: 'unavailable'; reason: string; refused?: true }

/**
 * The questions a Claude Code session has open in its terminal, held by its hook so that an answer from here reaches them.
 * With `onlyThere`, which says why and where to answer, only the terminal can answer them, and `questions` is empty.
 */
export type OpenPicker = Asking & { host: string; session: string; onlyThere?: string }

export type CockpitLaneService = {
  /**
   * Copies the pictures of an answer to `computer`, where the lane that asked runs, and returns the comments with a line for
   * each picture after the words, as a message to that lane has them. The same pictures give the same lines. The caller has
   * admitted the user to write and found the question open there. Throws a sentence for the user when one cannot be there.
   */
  commentsOn(
    computer: string,
    answer: { comments: (string | null)[] } & AnswerFiles,
  ): Promise<(string | null)[]>
  /** The open terminal questions and whether they take an answer from here without a scan: while answers need one, only those with `onlyThere`. */
  pickers(): Promise<OpenPicker[]>
  /** The ids of the permission requests open in the terminals of this machine, read without asking another one. */
  permissionsHere(): Promise<string[]>
  /**
   * Answers the terminal questions `revision` names, once, with the chosen option indices and the comment or own words
   * per question, and `files` as `commentsOn` puts them there. The caller has admitted the user to write, as `actor`. A repeated `key` never sends twice. `unknown`: it may have arrived.
   */
  answerPicker(
    actor: string,
    answer: {
      host: string
      session: string
      revision: string
      key: string
      selections: number[][]
      comments: (string | null)[]
    } & AnswerFiles,
  ): Promise<{ state: 'sent' } | { state: 'refused' | 'unknown'; reason: string }>
  /**
   * Whether the answer to terminal questions sent with `key` arrived. It sends nothing. `not_sent`: it was sent and does not
   * count. With `closeAs`, the actor of a user who checks after a send, a key that carried nothing is `closed`, refused from
   * then on, and the next try needs a new one. Without it a key is only looked at. The caller has admitted that user to write.
   */
  pickerOutcome(key: string, closeAs?: string): Promise<'sent' | 'closed' | 'not_sent' | 'unknown'>
  /** The lanes of a place that wait for the user in their own terminal. Reads their chats; it changes nothing. */
  waiting(place: string): Promise<Waiting[]>
  /** The permission requests open in terminals whose lane is none of `lanes`, as far as the last list of lanes goes. */
  strays(
    lanes: Pick<
      ServerLane,
      'id' | 'host' | 'lead' | 'state' | 'claudeSession' | 'isSessionUnsure'
    >[],
  ): Promise<Stray[]>
  /** Whether the place's main lane, the one the user chose, rests on an error now, or has ended. */
  stopped(place: string): Promise<Stopped>
  /**
   * Runs `[extension, action]` in the place's own BLD instance, once the project on its port is confirmed. The caller names only
   * actions that read. The answer is that project's and unchecked: secrets are hidden and texts cut at 8000 characters.
   * `unavailable` carries what that BLD instance said against it.
   */
  ask(
    place: string,
    action: [extension: string, action: string],
    args: JsonValue,
    signal: AbortSignal,
  ): Promise<UltimateSaid>
  /**
   * Runs one `AgentCall`, and nothing else, in the place's own BLD instance, once the project on its port is confirmed. The answer
   * is exact, neither cut nor with secrets hidden, so that it can be saved back unchanged: keep it on the server. Before a
   * save the caller has admitted the user to write. An `unavailable` save that was not `refused` may still arrive.
   */
  agents(
    place: string,
    call: AgentCall,
    args: JsonValue,
    signal: AbortSignal,
  ): Promise<UltimateSaid>
  /** Every model the place's own BLD instance knows, as its `GET /api/models` lists them, with whether it can use it. */
  models(place: string, signal: AbortSignal): Promise<UltimateSaid>
  /** The open to-dos of the place's own BLD instance, over the connection its work is read with. */
  todos(
    place: string,
  ): Promise<{ state: 'known'; todos: Todo[] } | { state: 'unavailable'; reason: string }>
  /**
   * The open questions of the place's own BLD instance: `reason` says why newer ones may be missing, `more` the qids of open ones left out
   * because there are too many, `readAt` when these were
   * read if that is not now, and `checking` that they or their pictures are being read. `stopped`: it is not running on this machine and none of its questions are known. A place without a BLD instance has none.
   */
  questions(place: string): Promise<{
    asks: UltimateAsk[]
    reason?: string
    more?: string[]
    readAt?: number
    checking?: true
    stopped?: true
  }>
  /** What the user answered to the place's own BLD instance, newest first, as far as its board still holds it. */
  answered(place: string): Promise<{ answered: AnsweredAsk[]; reason?: string; checking?: true }>
  /** One picture an open question of a BLD instance names, base64. */
  picture(qid: string, hash: string): Promise<{ mimeType: string; data: string }>
  /**
   * Answers one question through its BLD instance, which takes one answer: a repeated `key` first looks whether it arrived. `age` is how long ago
   * it was first sent (ms): with it, a key the server may have forgotten is told from a new one. The caller has admitted the user to write. It is
   * refused when the question is not open, is not `revision`, or has a `why`. `unknown`: it may have arrived.
   * It goes only once that BLD instance has every one of its `files`.
   * The answer to a to-do goes to the place's `@ultimate` as a message that quotes it, never twice, and once it arrived the to-do is
   * ticked; `open` says that this failed.
   */
  answer(
    qid: string,
    revision: string,
    key: string,
    answer: UltimateAnswer & AnswerFiles,
    age?: number,
  ): Promise<{ state: 'sent'; open?: true } | { state: 'refused' | 'unknown'; reason: string }>
  /**
   * Ticks an open to-do in its BLD instance if it still is `revision`. The caller has admitted the user to write. `done` only when that
   * BLD instance shows it closed; refused while scans are on when it asks for an approval; `closedAs` its words when they had changed just before. `unknown`: it may be closed. With `check` it only looks.
   */
  finishTodo(
    qid: string,
    revision: string,
    check?: true,
  ): Promise<
    { state: 'done'; closedAs?: string } | { state: 'refused' | 'unknown'; reason: string }
  >
  /**
   * How a question stands, and whether the answer sent with `key` arrived. `age` is how long ago it was first sent
   * (ms): a key the server may have forgotten is `unknown`, also without its age. It sends nothing.
   */
  outcome(
    qid: string,
    key?: string,
    age?: number,
  ): Promise<{
    outcome: 'open' | 'answered' | 'withdrawn' | 'closed' | 'unknown'
    answer: 'sent' | 'not_sent' | 'unknown'
  }>
  /** The questions idle lanes of a place ended their last message with; `unread` names those whose chat cannot be read. */
  asked(place: string): Promise<{
    asked: ChatQuestion[]
    unread: { laneId: string; reason: string }[]
    checking?: true
  }>
}
/** The cockpit's chats; `need` it after requiring `cockpit-lane`. */
export const CockpitLaneApi = defineApi<CockpitLaneService>()('cockpit-lane')
