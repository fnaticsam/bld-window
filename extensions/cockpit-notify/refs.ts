/** The cockpit's phone notification in the browser: this device's subscription, and what waits. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'
import type { LeadKind } from '../cockpit/refs.ts'

/**
 * Who waits and what for, in words only a signed-in page reads: a push never carries them. `name` is what the user calls
 * the lane `laneId`, `lead` what leads it, null when that is not known, and `text` the question without its Markdown.
 */
export type Asker = { name: string; lead: LeadKind | null; laneId?: string; text?: string }

/**
 * One thing that waits. `id` is opaque: a notification carries only that. `project` is the title of its place.
 * `question` is the ask it opens and `lane` the main lane that stopped; with neither it opens the place's Inbox.
 */
export type Waits = Asker & {
  id: string
  kind: 'answer' | 'approval' | 'error' | 'ended'
  ranOut?: boolean
  project?: string
  place: string | null
  question?: string
  lane?: string
}

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it. */
export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } }

/**
 * `{ endpoint }`, null when this browser has none → `key` to subscribe with, whether the server sends to that endpoint
 * (`on`: not when `cockpit.devices` no longer lists the address it subscribed from), and while it does what waits, newest first; null until that is known.
 * `anyOn`: whether it sends to any device at all.
 * `unread` says why it is not known now which devices are still paired, and names the fix: then a device the server
 * keeps is null, not off, and none can be turned on.
 */
export const StateAction = actionRef<
  { endpoint: string | null },
  { key: string; on: boolean | null; anyOn: boolean | null; waits: Waits[] | null; unread?: string }
>('cockpit-notify', 'state')

/**
 * `{ subscription, replaces }` → `null`: send to this device from now on, and no longer to the endpoint it had before.
 * What waits already does not notify it.
 */
export const SubscribeAction = actionRef<
  { subscription: Subscription; replaces: string | null },
  null
>('cockpit-notify', 'subscribe')

/** `{ endpoint }` → `null`: forget that device. */
export const UnsubscribeAction = actionRef<{ endpoint: string }, null>(
  'cockpit-notify',
  'unsubscribe',
)

/** `{ endpoint }` → whether its push service took a test; `reason` says why not and names the fix. */
export const TestAction = actionRef<
  { endpoint: string },
  { sent: true } | { sent: false; reason: string }
>('cockpit-notify', 'test')
