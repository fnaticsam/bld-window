/** The cockpit's Inbox in the browser: the questions lanes asked and the answers to them. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'
import type { Freshness, LeadKind, SentPicture, Silence } from '../cockpit/refs.ts'
import type { Confirmation, Preparing } from '../cockpit-confirm/refs.ts'
import type { Permission, SentFile } from '../cockpit-lane/refs.ts'
import type { StuckLane } from '../cockpit-models/refs.ts'

/** A picture the ledger copied when the question was asked, named by the SHA-256 of its bytes. */
export type Picture = { hash: string; mimeType: string; width: number; height: number; alt: string }

/** One choice of a question. `preview` is text whose spaces and lines matter, such as a diff or a sketch. */
export type Option = {
  label: string
  description: string
  preview?: string
  recommended: boolean
  picture: Picture | null
}

/** One question of an ask. `hint` is the asker's example of a typed answer. A `SentPicture` is read where it lies. */
export type Question = {
  header: string
  question: string
  hint?: string
  multiSelect: boolean
  options: Option[]
  pictures: (Picture | SentPicture)[]
}

/**
 * An open ask. `lane` is the mailbox that asked, `label` what the user calls its lane when that differs; `laneId` is the live lane it belongs to, set only when exactly one
 * matches. `chat` starts the qid of every question of the session a card without words came from, set only when no lane has that session. `lead` is what leads it, null when that is not known. `place` is null when no place owns its lane. `ready` can be answered here, `pending` has an answer
 * being recorded, `terminal` is answered where it was asked, `chat` only in the BLD instance that asked it. `why` is the
 * reason for either, when it is known; for `terminal` it also says where to answer. `app` is where that BLD instance shows it, at `origin` when settings give its address. Its questions take typed answers too, and some may stay unanswered. `approval` is set only when the lane declared one,
 * `mayApprove` when an answer to a place's own BLD instance or to a terminal question could be one, and `asksApproval` when its words really ask for one,
 * which only changes what the page says. `adds` is the sentence every answer carries. `project` is the title of its place.
 * `comments` says whether the ledger can take a comment. `prototype` is the prototype it is about. `permission` makes it
 * a permission dialog of a Claude Code session: `questions` then only holds its title, and `AnswerPermissionAction` answers it. `todo` makes it a to-do
 * of the user, and is the revision `FinishTodoAction` ticks it with, or null when only its own chat may close it. `move` makes it a card
 * the cockpit raised itself: the lane cannot follow an account switch without the user, and `questions` only holds its title.
 * `hiddenBytes` is how much longer its questions and options can be in an answer than shown, because secrets in them are hidden.
 * `offSince` is when its computer was last seen (ms), set while that computer does not answer, and `readAt` when a question that is only the last one seen was last read.
 */
export type Ask = {
  qid: string
  chat?: string
  revision: string | null
  place: string | null
  host: string
  lane: string
  label?: string
  laneId?: string
  lead: LeadKind | null
  at: number
  delivery: 'ready' | 'pending' | 'terminal' | 'chat'
  offSince?: number
  readAt?: number
  why?: string
  app?: {
    origin?: string
    port: number
    tailnetPort?: number
    conversation: number
    message?: number
  }
  truncated: boolean
  hiddenBytes?: number
  approval: { categories: string[]; action: string } | null
  project?: string
  mayApprove?: true
  asksApproval?: true
  adds?: string
  todo?: string | null
  comments: boolean
  prototype: { id: string; version: number | null } | null
  permission?: Permission
  move?: StuckLane
  questions: Question[]
}

/** A lane that waits for the user while its question is not among the asks; `reason` says so to the user, `detail` the
 * technical cause, `link` the same session in the Claude app, and `readAt` when the ones shown for it were read. `more`
 * holds the qids of open ones left out only because there are too many. `cannotRead` names
 * its computer when that or the chat gives no answer, so a question it had may still be open. */
export type Unread = {
  place: string
  laneId: string
  reason: string
  detail?: string
  link?: string
  readAt?: number
  more?: string[]
  cannotRead?: string
}

/** A question an idle lane ended its last message with, in plain words. It opens that chat and takes no answer here. */
export type Said = {
  place: string
  laneId: string
  lane: string
  host: string
  lead: LeadKind
  at: number
  text: string
}

/** A lane that takes no messages now, and why. */
export type Silent = Silence & {
  place: string
  laneId: string
  lane: string
  label?: string
  host: string
}

/**
 * `null` → every open ask, newest first, across all places: those in the question ledger, whose reading `freshness`
 * dates, those open only in a lane's terminal, and those a place's own BLD instance asked. `said` are the ones only asked in
 * the words of a chat. `hadAsked` names the lanes that asked so when last read and whose chat cannot be read now. `unread` names the lanes whose question is missing here, `behind` those that show something else, so no line says it. `silent` are the lanes that take no messages. `stopped` are the places whose BLD instance is not running here, so questions it had open are not among the asks; that is no fault. With `checking` the terminals, chats and
 * BLD instances are still being read, so theirs may be missing for a few seconds.
 */
export const AsksAction = actionRef<
  null,
  {
    asks: Ask[]
    said: Said[]
    hadAsked?: Pick<Said, 'place' | 'laneId'>[]
    unread: Unread[]
    behind?: Unread[]
    silent?: Silent[]
    stopped?: string[]
    freshness: Freshness
    checking?: true
  }
>('cockpit-inbox', 'asks')

/** An ask the user answered at `sentAt` (ms), with the chosen option indices and the comment or own words per question. */
export type Answered = { ask: Ask; picks: number[][]; comments: string[]; sentAt: number }

/**
 * `null` → what the user answered before, newest first, across all places: to cards in the question ledger and to the
 * places' own BLD instances. `missing` says whose answers cannot be read now; with `checking` some are still being read.
 */
export const AnsweredAction = actionRef<
  null,
  { answered: Answered[]; missing: { of: string; reason: string }[]; checking?: true }
>('cockpit-inbox', 'answered')

/** `{ qid, hash }` → one picture of an open ask, base64. Refused for a hash the ask does not name. */
export const PictureAction = actionRef<
  { qid: string; hash: string },
  { mimeType: string; data: string }
>('cockpit-inbox', 'picture')

/**
 * One answer to an ask. `selections` lists the chosen option indices per question and `comments` one comment or null per
 * question. `files` are the pictures that go with each comment, stored by `UploadFileAction`: the answer goes only once the agent that
 * asked can open them all, and an approval takes none. `age` is how long ago it was first sent (ms). `key` is a UUIDv4 kept while the choice stays the same, so a repeat replays it.
 */
export type Answer = {
  qid: string
  revision: string
  key: string
  selections: number[][]
  comments: (string | null)[]
  files?: SentFile[][]
  age?: number
}

/**
 * An answer, with the proof of its scan when it needs one → whether the ledger recorded it. `newKey` marks a definite
 * refusal, after which a new try needs a new key. `scan` says a new scan can send it with the same key. `lost` says it
 * may have been recorded, so look before saying it was not. `onlyThisTry` says the refusal tells nothing about an earlier try with the same key; `reason` is then `message` without its claim that nothing was sent. `open` says that the answer to a to-do arrived but the to-do is not ticked.
 */
export const AnswerAction = actionRef<
  Answer & { confirmation?: Confirmation },
  | { sent: true; open?: true }
  | {
      sent: false
      message: string
      reason?: string
      newKey?: true
      onlyThisTry?: true
      scan?: true
      lost?: true
    }
>('cockpit-inbox', 'answer')

/**
 * Ticks a to-do in its own BLD instance if it still is `revision`. `done` only when that BLD instance shows it closed, `closedAs` its
 * words when they had changed just before. `unknown`: it may be closed. With `check` it only looks and never sends.
 */
export const FinishTodoAction = actionRef<
  { qid: string; revision: string; check?: true },
  { state: 'done'; closedAs?: string } | { state: 'refused' | 'unknown'; reason: string }
>('cockpit-inbox', 'finishTodo')

/** An answer → exactly what its scan would sign. It records nothing. */
export const PrepareAction = actionRef<Answer, Preparing>('cockpit-inbox', 'prepare')

/** How a question that left the list ended. `unknown`: the ledger cannot say. */
export type Outcome = 'open' | 'answered' | 'withdrawn' | 'expired' | 'closed' | 'unknown'

/** Whether the ledger recorded the answer sent with one key. `unknown`: it cannot say, so neither may the page. `closed`: a terminal answer never left. */
export type Admission = 'sent' | 'closed' | 'not_sent' | 'unknown'

/**
 * `{ qid, key, age }` → how a question that left the list ended, and whether the answer sent from here with that key is
 * recorded. `age` is how long ago it was first sent (ms), so a key the server may have forgotten is
 * `unknown`, also without its age. A cached read gives none, because an age is true only at once. Also asked when the reply to an answer is lost. It never sends anything.
 * For a question in the ledger or a terminal it only looks, and then never says `not_sent` of a key, because an answer on its way may still
 * be recorded. `close`, for the user's own check after a send, refuses the key from then on unless it carried an answer:
 * `not_sent` is then final, and the next send needs a new key.
 */
export const OutcomeAction = actionRef<
  { qid: string; key?: string; age?: number; close?: true },
  { outcome: Outcome; answer: Admission }
>('cockpit-inbox', 'outcome')
