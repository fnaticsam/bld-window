/** Cockpit on the server: who may use it, its places, and the live lanes other cockpit extensions resolve sessions from. */
import type { JsonValue } from '@earendil-works/chord/json'
import type { ActionContext } from '../../server/actions.ts'
import { defineApi } from '../../shared/extension-api.ts'
import type { Freshness, Lane, LaneLine, MainLead, Silence } from './refs.ts'

/** One place's settings, checked. A `tool` is only its lanes and docs. `added`: not from settings but from `addPlace`. `ultimate` is the loopback port of its BLD instance, whose `@ultimate` is then a lane, and `app` the https origin where the owner opens that BLD instance. */
export type PlaceSetting = {
  id: string
  title: string
  color: string
  tool?: true
  added?: true
  lanes: string[]
  ultimate?: number
  repo?: string
  app?: string
  prototypes: string[]
}

/**
 * A lane with what only the server may know. `tmux` is its private socket name and session, null for a session
 * outside tmux; `claudeSession` a Claude Code session's ID, when the feed gives it, with `isSessionUnsure` while another lane has the same one, so that it finds the chat but no request, and `pid` the process that runs it on its host; `thread` a Codex thread or joined Gemini chat ID; `port` an `@ultimate`'s loopback port. `ended` is the last session
 * of a main lane that has ended, as `seen` gave it. `silent`: it takes no messages now. Without it that is not so, or
 * not known. `label` is what settings call it on screen; `name` stays the one that finds it.
 */
export type ServerLane = Lane & {
  tmux: { socket: string; session: string } | null
  thread: string | null
  port: number | null
  ended: string | null
  claudeLink?: string
  claudeSession?: string
  gemini?: { session: string; path: string }
  isSessionUnsure?: true
  pid?: number
  silent?: Silence
  label?: string
}

export type CockpitService = {
  /**
   * Refuse everyone but the owner. Call it first in every cockpit action. `read` accepts the owner's login from
   * an address in `cockpit.devices`, or signed in with a passkey at `cockpit.address`; `write` also refuses a request that labels itself as an agent's or an app's. The
   * page sets that label itself, so it does not stop a script running in the page from sending in the owner's name.
   */
  admit(ctx: Pick<ActionContext, 'device' | 'by'>, to: 'read' | 'write'): Promise<void>
  /** What names one pairing of the device a request came from, to keep and ask about later; undefined while paired devices are not asked for. */
  pairingOf(device: ActionContext['device']): Promise<string | undefined>
  /** Whether that pairing is still there, at most 20 seconds old: a removed device is not, also when another took its name. Always true while paired devices are not asked for. Throws when `bld` does not answer. */
  isStillPaired(pairing: string | undefined): Promise<boolean>
  /** The places in settings, then the added ones whose name no setting uses, then `other` while a lane belongs to none; throws, naming the fix, when a setting is malformed. */
  places(): Promise<PlaceSetting[]>
  /** Keeps a place for the project `name` of the lane feed, when no place holds it yet. It never touches the settings file. */
  addPlace(name: string, color: string): Promise<void>
  /** One setting under `cockpit`, unchecked, for the extension that owns it; undefined when unset. */
  setting(key: string): Promise<JsonValue | undefined>
  /** What the user calls the `@ultimate` of every place; its lane already carries it. */
  leadName(place?: string): Promise<string>
  /** Give the name that another program uses for a place's own `@ultimate`. It shows while the user has not chosen one; the default word counts when they chose it. */
  nameUltimates(nameOf: (place: string) => Promise<string | undefined>): void
  /**
   * The lanes of a place as `LanesAction` gives them, with the server's own fields. Shares one cached feed read, which
   * `again` takes anew for everyone.
   */
  lanes(
    place: string,
    options?: { again?: boolean },
  ): Promise<{
    lanes: ServerLane[]
    main: MainLead
    hosts: { host: string; freshness: Freshness }[]
  }>
  /** Remember the session a lane runs, so that its chat can still be read when it is the main lane and has ended. */
  seen(place: string, lane: string, session: string): Promise<void>
  /**
   * Report the times (ms) of the finished answers in a part of a lane's chat that was read anyway, and what it last
   * said; `lanes` counts the unseen ones and gives the newest line. They stay in memory, because the next read of the chat gives them again.
   */
  answered(place: string, lane: string, session: string, times: number[], line?: LaneLine): void
  /** Up to which message time (ms) the user has seen each chat of a place, by lane id. */
  seenIn(place: string): Promise<(lane: string) => number>
  /** Remember that a place was active at `at` (ms), for activity `lanes` does not know: that of its own BLD instance. A time in the future is ignored. */
  activeAt(place: string, at: number): Promise<void>
}
/** The cockpit's shared service; `need` it, every cockpit extension requires `cockpit`. */
export const CockpitApi = defineApi<CockpitService>()('cockpit')
