/** Approving with Face ID or Touch ID, on the server: reads what the message commands prepare, prove and refuse. */
import { defineApi } from '../../shared/extension-api.ts'
import type { Refusal } from '../../lib/not-sent.shared.ts'
import type { Confirmation, Prepared } from './refs.ts'

/** Places, admission and settings come from the shared cockpit extension. */
export const requires = ['cockpit', 'settings']

export type ConfirmService = {
  /** Read a command's `confirm` reply; undefined when it is something else, such as a refusal. */
  prepared(reply: unknown): Prepared | undefined
  /** Check the shape of a proof from the page before a command gets it; throws when it has another one. */
  proof(value: unknown): Confirmation
  /** The sentence for a refusal about the scan, and whether a new scan can help; undefined for any other reply. `reason` is it without its claim that nothing was sent. */
  refusal(reply: unknown, host: string): (Refusal & { code: string; again: boolean }) | undefined
  /**
   * Whether an approval needs a scan now. True unless the checker, or its absence, says scans are off. `recent` takes an
   * answer up to 10 seconds old: for showing questions only, never for sending an answer.
   */
  needed(options?: { recent: true }): Promise<boolean>
}
/** What the Inbox and the chat use to pass approvals on; `need` it and require `cockpit-confirm`. */
export const ConfirmApi = defineApi<ConfirmService>()('cockpit-confirm')
