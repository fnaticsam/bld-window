/** Approving with Face ID or Touch ID, in the browser: what is signed, and whether scans are set up. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/**
 * Exactly what one scan approves: twelve texts, always all present, empty when unused. `text` is what will be delivered
 * or, for an answer, the question and the chosen answers as the message command rendered them.
 */
export type Statement = {
  id: string
  kind: 'message' | 'picker' | 'inbox'
  actor: string
  host: string
  lane: string
  session: string
  question: string
  revision: string
  category: string
  issued: string
  expires: string
  text: string
}

/** A statement ready to sign: its challenge, the site the keys belong to and the keys that may sign it. */
export type Prepared = {
  statement: Statement
  challenge: string
  rp: string
  credentials: { id: string; transports: string[] }[]
}

/** The proof one scan gives. It goes back with the same content, stays in memory and is never logged. */
export type Confirmation = {
  v: 1
  id: string
  issued: string
  expires: string
  credential: string
  authenticatorData: string
  clientDataJSON: string
  signature: string
}

/** What preparing an approval gives. `sent`: this content was already recorded, so no scan is needed. `newKey`: the next try needs one. `reason`: `message` without its claim that nothing was sent. */
export type Preparing =
  | { state: 'ready'; prepared: Prepared }
  | { state: 'sent' }
  | { state: 'refused'; message: string; reason?: string; newKey?: true }

/** What sending an approval gives. `again`: prepare it once more, for a new scan. `unknown`: it may have arrived. */
export type Delivered =
  | { state: 'sent' | 'unknown' }
  | { state: 'refused'; message: string; again?: true }

/**
 * Whether approvals need a scan. `broken` refuses them until it is repaired; it never counts as `off`. `rp` is the site
 * the keys belong to and `origins` the exact page addresses that may use them, both from the checker's own list.
 */
export type Status =
  | { state: 'off' }
  | { state: 'broken'; reason: string }
  | { state: 'on'; keys: { name: string }[]; rp: string; origins: string[] }

/** `null` → whether scans are set up, the names of the keys, and the signed-in user a new key would belong to. */
export const StatusAction = actionRef<null, Status & { actor?: string }>(
  'cockpit-confirm',
  'status',
)
