/** The cockpit's Inbox on the server: the open questions its page lists, for another cockpit extension to follow. */
import { defineApi } from '../../shared/extension-api.ts'
import type { Freshness } from '../cockpit/refs.ts'
import type { AsksAction } from './refs.ts'

/** Places, lanes, admission and the page points come from `cockpit`, the scan of an approval from `cockpit-confirm`;
 * `cockpit-lane` reads the questions open in the terminals of lanes and takes the answers to them. */
export const requires = ['cockpit', 'cockpit-confirm', 'cockpit-lane']
/** The icons of places, without which a place has only its colour, and the lanes an account switch left behind. */
export const wants = ['cockpit-system', 'cockpit-models']

export type CockpitInboxService = {
  /**
   * What `AsksAction` answers, from the same shared reading. `ledger` names the asks the question ledger holds, those of
   * them the cockpit cannot read (`unreadable`), and dates its reading: only while that is fresh does an ask in neither
   * list mean it was settled. `onBoard` maps an ask in the ledger to the same question on the board of a place's own BLD instance.
   */
  open(): Promise<{
    list: NonNullable<(typeof AsksAction)['result']>
    ledger: {
      qids: string[]
      unreadable: string[]
      onBoard: Record<string, string>
      freshness: Freshness
    }
  }>
  /**
   * The ids of what this machine knows by itself to be open: the questions in the ledger and on the boards of the
   * places' own BLD instances, and the permission requests in its own terminals, and the lanes that cannot follow an account switch. Cheap enough to ask every few seconds, to learn when `open` has something new.
   */
  openIds(): Promise<string[]>
}
/** The open questions of the cockpit; `need` it after requiring `cockpit-inbox`, and admit the user yourself. */
export const CockpitInboxApi = defineApi<CockpitInboxService>()('cockpit-inbox')
