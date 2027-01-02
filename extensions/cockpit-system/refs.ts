/** The cockpit's Telemetry page in the browser: tokens, code, changes, quota, machines, storage, costs and activity. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'
import type { Freshness } from '../cockpit/refs.ts'

/**
 * One account's week. `left` is the share left (0 to 100), null when no reading exists. `inUse` is null when the
 * source does not say. `at` is when it was measured. Labels never hold an email address.
 */
export type AccountUsage = {
  id: string
  label: string
  plan: string | null
  left: number | null
  resetsAt: number | null
  at: number | null
  inUse: boolean | null
}

/** The accounts of one provider. */
export type ProviderUsage = { provider: 'claude' | 'codex'; accounts: AccountUsage[] }

/**
 * A machine's main disk and the share of its memory in use (0 to 100) now; null is unknown, also when the last reading
 * is too old to be the current one.
 */
export type Storage = {
  host: string
  free: number | null
  total: number | null
  memory: number | null
  at: number | null
}

/** `null` → what the meter and storage line at the bottom of the sidebar show. `hasNoSource` means local telemetry has neither. */
export const UsageAction = actionRef<
  null,
  { providers: ProviderUsage[]; storage: Storage[]; freshness: Freshness; hasNoSource?: true }
>('cockpit-system', 'usage')

/**
 * `null` → the icon of each place that has one: its repository's own before the one set. It is an image as a data URL, or
 * the path of a 24 px line drawing.
 */
export const IconsAction = actionRef<null, { icons: Record<string, string> }>(
  'cockpit-system',
  'icons',
)

/**
 * `null` → the pull requests that landed in the last week, by `owner/name/number` in lowercase, for naming one
 * elsewhere. `live` is when exactly its merge commit was deployed to production, null when it was not or nobody knows. One
 * that is missing here may still have landed.
 */
export const LandedAction = actionRef<
  null,
  {
    landed: Record<string, { title: string; at: number; live: number | null }>
    freshness: Freshness
  }
>('cockpit-system', 'landed')

/**
 * A machine as it was last seen. `kind` is what the settings call it. Loads are shares of the whole (0 to 100), `hours`
 * the processor load of each hour from `startsAt` on. Null is unknown, so a machine that does not answer has no loads. `counted` is until when its
 * Claude and its Codex tokens are both counted, null when either never was or nobody knows.
 */
export type Machine = {
  host: string
  kind: 'laptop' | 'desktop' | 'server' | null
  state: 'healthy' | 'busy' | 'asleep' | 'silent'
  cpu: number | null
  memory: number | null
  disk: number | null
  hours: { startsAt: number; cpu: (number | null)[] } | null
  at: number | null
  counted: number | null
}

/** The disks and memory in use (0 to 100) of a machine; null is unknown. */
export type MachineDisks = {
  host: string
  disks: { name: string; free: number; total: number }[] | null
  memory: number | null
  at: number | null
}

/**
 * What could be cleaned up on a machine, by category, for reading only. `safe` can be made again; the rest needs a
 * look first. `partial`: the scan missed some, so sizes are at least these.
 */
export type Cleanup = {
  host: string
  at: number | null
  partial: boolean
  items: { what: string; bytes: number; safe: boolean }[]
}

/** What a source spent in its period; `cap` is its limit. `paused` says why it stopped, null when it runs. */
export type Cost = {
  name: string
  period: string
  usd: number
  cap: number | null
  paused: string | null
  at: number | null
}

/** Totals over one period; null is unknown. `complete` is false when merges may be missing. */
export type Period = {
  id: string
  label: string
  commits: number | null
  merged: number | null
  added: number | null
  complete: boolean
}

/** One part of the page: what was read, or a sentence on why it is not there. */
export type Part<T> = { items: T[]; freshness: Freshness }

/** How much of the fleet the totals cover, the totals, and commits per day (null: unknown), oldest first. */
export type ActivityPart = {
  freshness: Freshness
  coverage: string | null
  periods: Period[]
  days: { date: string; commits: number | null }[]
}

/** `null` → storage, costs and activity of the Telemetry page. Each part stands alone, so one missing source leaves the others. */
export const FleetAction = actionRef<
  null,
  {
    disks: Part<MachineDisks>
    cleanup: Part<Cleanup>
    costs: Part<Cost>
    activity: ActivityPart
  }
>('cockpit-system', 'fleet')

/** One section of the panel. `content` is null when there is none to show; `freshness` then says why. */
export type Section<T> = { content: T | null; freshness: Freshness }

/** A lane that has a row of its own on this page, by the settings, instead of counting in its place. */
export type OwnRow = { id: string; title: string; color: string }

/**
 * A project's amounts in a chart, one per step. `place` is the id of a cockpit place or of an `OwnRow`, which gives its
 * title and color; null is Other. The shares of a chart are at most seven places, biggest over the whole chart first,
 * then Other when it has any. An `OwnRow` goes before bigger places when there are more than seven. They are the whole chart: every total is their sum.
 */
export type Share = { place: string | null; amounts: number[] }

/**
 * How many projects are in Other. `more`: the fleet app had put some there itself without saying which, so it is at least
 * this many, and 0 is an unknown number.
 */
export type Others = { projects: number; more: boolean }

/**
 * Tokens per step, oldest first; step n runs from `startsAt` + n * `step` (ms) and the last is still running. `reread`
 * is how many of them were earlier text read again. `compactions` of a share is how often its long chats were shortened, as
 * far as counted, `merged` how many changes landed in the whole span, null when nobody said. In the first `uncounted`
 * steps a machine or a cockpit was not counted, so they are at least this much.
 */
export type TokenChart = {
  startsAt: number
  step: number
  shares: (Share & { compactions: number; merged: number | null })[]
  others: Others
  reread: number
  uncounted: number
}

/**
 * The last 24 hours and the last 7 days, which are UTC days. `usual` is the mean of the `days` full days on which every
 * machine was counted; null when there is none.
 */
export type Tokens = {
  hours: TokenChart
  days: TokenChart
  usual: { tokens: number; days: number } | null
}

/** Whether a step was counted: `partial` is at least this much, `missing` has amounts of 0 that mean unknown. */
export type Coverage = 'complete' | 'partial' | 'missing'

/**
 * Lines added and removed per step, by project as in `Share`, places with the most of both first. `missing` names the
 * projects a partial step lacks, as far as the fleet app says. `rival` is the most that one project in Other can have
 * moved in the last step, added minus removed, up or down.
 */
export type CodeChart = {
  dates: string[]
  coverage: Coverage[]
  missing: string[][]
  shares: { place: string | null; added: number[]; removed: number[] }[]
  others: Others
  rival: number
  waiting?: Share[]
}

/**
 * Lines of code and tests added and removed in all work, merged or not, per hour: step n runs from `startsAt` + n * `step`
 * (ms). `isWhole` is false when lines may be missing or counted twice; an hour or project without lines is then unknown,
 * not zero, as is any hour from `countedAt` on, whatever the summary has for it. `documents` are the lines of written documents in the counted hours, never
 * part of the shares; null when nobody counted them or no hour is counted.
 */
export type HourChart = {
  startsAt: number
  step: number
  countedAt: number
  isWhole: boolean
  shares: CodeChart['shares']
  others: Others
  documents: { added: number; removed: number } | null
}

/**
 * A change that landed. `pr` links to GitHub; null: it landed without one. `name` is what to call its project; `place` is
 * null when no place has it.
 */
export type PanelChange = {
  id: string
  text: string
  pr: { number: number; url: string } | null
  at: number
  place: string | null
  name: string
}

/**
 * Changes per day, 14 days. `today` is null when today was not read; its `before` is how many had landed yesterday by the
 * time of day of the reading, null when yesterday's are not all known by time. `latest` are the newest five of today.
 */
export type ChangesChart = {
  dates: string[]
  coverage: Coverage[]
  shares: Share[]
  others: Others
  today: { count: number; before: number | null } | null
  latest: PanelChange[]
}

/**
 * One account's week, with the `id` it has in `AccountUsage`. `pace` is the share it uses a day, null when not known. `runsOutAt` is when it is used up at the pace of the last
 * hours, null when that is not before its reset or not known. `weeks` is the share left (0 to 100, null: not measured) at
 * the end of each step (ms) of the last four weeks. `resets` are those of these weeks, oldest first: `used` is the share
 * used by then.
 */
export type AccountQuota = {
  id: string
  provider: 'claude' | 'codex'
  label: string
  left: number | null
  resetsAt: number | null
  pace: number | null
  runsOutAt: number | null
  at: number | null
  weeks: { startsAt: number; step: number; left: (number | null)[] } | null
  resets: { at: number; used: number }[]
}

/** Local-only metadata: supported parts, first-read completion (0–100 or unknown), incomplete token counts,
 * tools whose chats were unreadable, a UTC fallback flag and one summary-wide warning. */
export type Counter = {
  parts: ('usage' | 'code' | 'changes' | 'machines')[]
  reading: { done: number | null } | null
  skipped: ('claude' | 'codex' | 'gemini')[]
  unreadable: ('claude' | 'codex' | 'gemini')[]
  isZoneUnknown: boolean
  problem: string | null
}

/** The date it is in the time zone whose days the fleet app counts. */
export type Today = { date: string; timeZone: string }

/**
 * `null` → the instrument panel, from the summary file alone. `at` is when that file was written. Dates in `code` and
 * `changes` are the days the fleet app counts, in `today.timeZone`: `days` are the last 14, `weeks` the last 12 by their
 * Monday, `months` the last 6 by their first day. `today` is the date there now; a chart whose last date is earlier has
 * no today yet; `hours` is null when the fleet app does not count by hour. `counter` marks local telemetry, where `at`
 * is the newest section reading and `tokens.all` can be one tool when the other is absent.
 */
export const PanelAction = actionRef<
  null,
  {
    at: number | null
    today: Today
    own: OwnRow[]
    counter?: Counter
    tokens: Section<Record<'all' | 'claude' | 'codex' | 'gemini', Tokens | null>>
    code: Section<Record<'days' | 'weeks' | 'months', CodeChart> & { hours: HourChart | null }>
    changes: Section<ChangesChart>
    quota: Section<AccountQuota[]>
    machines: Part<Machine>
  }
>('cockpit-system', 'panel')

/**
 * Every change of one of those days, `YYYY-MM-DD`, that has a sentence, newest first, to read when the user opens the list.
 * There may be fewer than the panel counts.
 */
export const DayAction = actionRef<{ date: string }, Section<PanelChange[]>>(
  'cockpit-system',
  'day',
)
