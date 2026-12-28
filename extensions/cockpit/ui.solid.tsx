/**
 * Cockpit for Solid. A screen provides `CockpitPages` with the page it draws, or null while it has none; `cockpit-frame`
 * shows the one that is open, beside the sidebar. `InboxTabs` is the title of the Inbox; a page with an `inboxTab` stands beside it there, not in the main menu. `CockpitNavigation` gives the place and page on this device and moves between them: read
 * it with `useProvided(CockpitNavigation, () => null)`. It is per device, so the phone never moves the desktop.
 * `cockpit-inbox` provides `CockpitLaneQuestions`, the open questions of one lane, which the chat shows in its flow;
 * `asking` is the one open in the lane's own terminal, shown when the Inbox does not have it yet, and `picker` is the
 * same one when it can be answered here with a scan. `folded` draws them as one line that opens the Inbox.
 * `cockpit-notify` provides `CockpitInboxNotice`, which the Inbox shows under its open questions, and `CockpitWithAlerts`, which shows its children only while a device is known to get alerts.
 * `cockpit-messages` provides `CockpitHealth`; `OrHealth` around the words of an empty page puts there why a part of `bld` is off or broken, with its fix, and leaves the words while it works or no `bld` is set.
 * `cockpit-frame` provides `CockpitSidebarFoot`, the usage, Telemetry and Settings that end the sidebar, for the Inbox's own column.
 * `LeadMark` draws the mark of what leads a lane, and `leadNames` is its name.
 * `PlaceIcon` draws a project's icon in its colour: a picture, a drawn path, or a plain square without one.
 * `Badge` is the number of questions in an Inbox, hidden at zero; `WaitsDot` says without a number that something waits for an answer, `WorkingDots` that something works.
 * `BarStart` begins every page's title bar: it hides the sidebar on a wide window and leads back to the lanes on a phone,
 * with a dot for `waitsElsewhere`: how many questions wait in the place outside the open chat.
 * `laneState` is the one state of a lane, wherever it shows: the open chat sets `openChat`, which knows sooner than the
 * feed, `isOld` says whether a reading is marked old, `isOut` whether a lane's allowance is used up now, and `lanesEvery` is how often to poll `LanesAction`.
 * `useOldSince` takes the `kept` of a read and gives the time of an answer the page has only kept for over half a minute;
 * `asOf` marks what that answer called fresh as stale since then, with `readingAgain` as the reason.
 * `ageOf` says how long ago something was pressed at `at`, by the clock that noted it, so a wrong clock does not matter.
 * `replyWasLost` says whether a request got no reply, or only one from a proxy, so nobody knows if it arrived, and `whyFailed` gives the sentence to
 * show for any failed request.
 * `markSeen` sends `MarkSeenAction` and says whether it was noted; a failure is only logged, so mark again later.
 * `whyDeaf` says why a lane takes no messages from other lanes and what helps.
 * `wholeTime` says when something was: the time, before today with its day, and `dayOf` the day alone.
 * `soonerWhileChecking` polls again within a second while an answer says `checking`, and as often as given after that.
 */
export {
  CockpitHealth,
  CockpitInboxNotice,
  CockpitLaneQuestions,
  CockpitNavigation,
  CockpitPages,
  CockpitSidebarFoot,
  CockpitWithAlerts,
} from './points.web.ts'
export { Badge, LeadMark, leadNames, PlaceIcon, WaitsDot, WorkingDots } from './marks.solid.tsx'
export { BarStart } from './bar.solid.tsx'
export { InboxTabs } from './inbox-tabs.solid.tsx'
export { useOldSince } from './kept.web.ts'
export { dayOf, whyDeaf, wholeTime } from './deaf.solid.tsx'
export { OrHealth } from './health.solid.tsx'
export { ageOf, replyWasLost, whyFailed } from './lost.web.ts'
export { markSeen } from './seen.web.ts'
export {
  asOf,
  isOld,
  isOut,
  lanesEvery,
  laneState,
  waitsElsewhere,
  openChat,
  readingAgain,
  soonerWhileChecking,
} from './state.web.ts'
export type { LaneState, OpenChat } from './state.web.ts'
export type { DesignSection, Navigation, Page } from './points.web.ts'
