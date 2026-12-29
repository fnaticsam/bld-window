/**
 * Agent to agent: what lanes write to each other through the public program `bld`. `LaneMessageEntry` is one message as a
 * row in a lane's chat, for the reader of a BLD instance's history.
 */
import { defineApi } from '../../shared/extension-api.ts'
export { LaneMessageEntry } from './refs.ts'

/** Admission, settings, the lanes and the page points come from the shared cockpit extension. */
export const requires = ['cockpit']

export type LaneMessagesService = {
  /**
   * Whether `bld` may carry words that the user passes on to or from this lane. It never waits for `bld`: an `@ultimate` counts
   * once `bld` listed it as running, asked again behind the answer. Without `cockpit.bld` it is false, and nothing may be asked to find out more.
   */
  carries(place: string, lead: 'ultimate' | 'terminal'): Promise<boolean>
  /** The name `bld start` takes for a lane; undefined when it has no lasting one, when `bld start` would refuse it, without `cockpit.bld`, or when `bld` does not answer. */
  startsAs(lane: string): Promise<string | undefined>
  /** What `bld open` takes for a lane: its name, or its ID when the name is not enough; undefined for a lane that `bld` does not list or that was started without it, without `cockpit.bld`, or while `bld` has not said. It never waits for `bld`: it uses the last answer, and asks again behind it when that is 15 seconds old. */
  opensAs(lane: string): Promise<string | undefined>
}
/** What a lane's chat asks about `bld`; `need` it and require `cockpit-messages`. */
export const LaneMessagesApi = defineApi<LaneMessagesService>()('cockpit-messages')
