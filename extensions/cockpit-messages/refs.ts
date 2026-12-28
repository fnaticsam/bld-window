/** The messages between lanes in the browser, as the program `bld` keeps them. Browser-safe. */
import { defineEntry } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'
import type { Deaf, HealthPart } from '../cockpit/refs.ts'

/**
 * Who speaks, as `bld` stored it, never worked out from the text: another `lane`, the `owner`, the owner's answer to a
 * lane's question (`owner_answer`), or words the owner passed on (`forwarded`), which are not the owner's own.
 */
export type Speaker = 'lane' | 'owner' | 'owner_answer' | 'forwarded'

/** One end of a message by its name, null when `bld` does not name it. `at` is the lane the cockpit shows for it, null when it shows none. */
export type MessageEnd = { name: string | null; at: { place: string; lane: string } | null }

/**
 * One message. `state` is where it is: `waiting` or `woken` until the lane has it, `sent` when nobody can prove that it
 * was read, `unknown` after a crash, `ended` when it was for one session, as all words of the owner are, and that one ended before it took them. `note` is what the owner added to words they passed on. Times are in ms. `expires`: when `bld` stops trying to deliver it, left out when `bld` names no such time. `isNext`: the lane that gets it works now and sees it after its step; only for a lane that `bld` itself lists and did not find started without it. `held`: why it still waits, when `bld` says so. `isCut`: `text` or `note`
 * is only its start.
 */
export type LaneMessage = {
  id: string
  thread: string
  sender: Speaker
  from: MessageEnd
  to: MessageEnd
  type: 'note' | 'question' | 'result'
  text: string
  note?: string
  state:
    | 'waiting'
    | 'woken'
    | 'read'
    | 'answered'
    | 'sent'
    | 'expired'
    | 'refused'
    | 'unknown'
    | 'ended'
  created: number
  expires?: number
  isNext?: true
  held?: 'paused' | 'not_listening'
  isCut?: true
}

/**
 * A message as a row in a lane's own chat. `message` is its ID in `bld`, `from` where the words come from. With `cockpit.bld` set a
 * chat shows only the user's own words; what lanes wrote stands in the feed. `isCut`: `text` or `note` is only its start.
 */
export const LaneMessageEntry = defineEntry<
  Pick<LaneMessage, 'sender' | 'text' | 'note'> & {
    message: string
    from: string | null
    to: string | null
    state?: LaneMessage['state']
    at?: number
    isCut?: true
  }
>('cockpit-messages.message')

/** The messages, newest first. `deaf`: the lanes that take none now, a closed one or one started without `bld` only while a message waits for it. `unreadLanes`: why `bld` could not list its lanes when last asked. `note`: one sentence that `bld` wants said wherever its messages are shown, whatever the state of its part `messages`, the last one it gave; null when it gave none, absent while nobody knows. */
export type ReadMessages = {
  state: 'read'
  messages: LaneMessage[]
  deaf: { place: string; lane: string; name: string; deaf: Deaf }[]
  unreadLanes?: string
  note?: string | null
}

/** `null` → whether `cockpit.bld` is set; without it the Inbox has no second tab. */
export const MessagesOfferedAction = actionRef<null, { offered: boolean }>(
  'cockpit-messages',
  'offered',
)

/**
 * `null` → the newest 200 messages of all lanes, newest first, with secrets hidden and long texts cut. `{ place, lane }` → only the user's own
 * words to that lane, `{ thread }` → those of one thread and `{ message }` → that one, with their whole text; all without `deaf`. Reading marks nothing as read. `off`: `cockpit.bld`
 * is not set. `unread` says why they cannot be read and names the fix, never an empty list.
 */
export const MessagesAction = actionRef<
  null | { place: string; lane: string } | { thread: string } | { message: string },
  { state: 'off' } | ReadMessages | { state: 'unread'; reason: string }
>('cockpit-messages', 'messages')

/**
 * `null` → the parts of `bld` that are off or broken, each with its one fix, null when `bld` names none. `unread`: `bld` itself
 * cannot say, and why. `isOff`: it is only off, nothing is broken. `lane`: the ID of the one lane it is about, when that is certain. `answering` is what `bld` says while answers from here are on, with since when. Without `cockpit.bld` there are no parts.
 */
export const HealthAction = actionRef<
  null,
  {
    parts: { part: HealthPart; text: string; fix: string | null; isOff?: true; lane?: string }[]
    answering?: string
    note?: string
    unread?: string
  }
>('cockpit-messages', 'health')
