/** The cockpit's models and accounts on the server: the lanes that cannot follow an account switch without the owner. */
import { defineApi } from '../../shared/extension-api.ts'
import type { StuckLane } from './refs.ts'

/** Admission and places come from `cockpit`, the way to a project's own BLD instance from `cockpit-lane`. */
export const requires = ['cockpit', 'cockpit-lane']

export type CockpitModelsService = {
  /**
   * The lanes the owner has to help and has not put away, as last read and kept over a restart. A lane leaves the list only when a reading
   * says so, never because one failed. It answers at once and reads again by itself at most once a minute, so poll it freely.
   */
  stuck(): Promise<StuckLane[]>
}
/** The accounts of the fleet; `want` it, and admit the user yourself. */
export const CockpitModelsApi = defineApi<CockpitModelsService>()('cockpit-models')
