The Telemetry page: tokens per project, net code, changes merged, quota per account, a box per machine, storage, costs and activity, from the same readings the fleet app shows. Only the cockpits' own token use it counts itself; it starts no cleanup. It is off until `extensions.enable` names `cockpit-system`.

"The fleet app" is a separate program that watches your machines. It is not part of this repository; [docs/bld/commands.md](../../docs/bld/commands.md#telemetry-page) describes what the page reads from it.

## Connecting

Under `cockpit` in the project's `.ultimate/settings.json`:

```json
{
  "cockpit": {
    "telemetry": {
      "host": "laptop",
      "socket": "path/in/its/home/fleet.sock",
      "summary": "path/in/its/home/summary.json",
      "projects": { "my-app": { "icon": "M12 3v14M5 17h14" } },
      "machines": { "laptop": "laptop", "build-box": "server" }
    }
  }
}
```

- `host`: the machine the fleet app runs on, by its ssh name. The machine serving the cockpit must already reach it over ssh without a prompt, and it needs `python3`.
- `socket`: the fleet app's Unix socket, relative to the home folder there. It gives quota, disks, cleanup, costs and activity.
- `summary`: the summary file the fleet app writes there (`schemaVersion` 1), relative to the same home folder. It gives everything from the tokens to the machine boxes.
- `projects`: the icon of a place, by the place's id; optional. `icon` is a small PNG or SVG data URL, or the path of a 24 px line drawing. The icon a place's `repo` has committed comes first, here and in the place switcher (`icons.ts` lists where it looks). A lane can be there too, see below.
- `timeZone`: the time zone whose days the fleet app counts, such as `Europe/Vienna`; optional, `UTC` without it.
- `machines`: what each machine is, by its name in the summary: `laptop`, `desktop` or `server`; optional. It gives the machine its sign; one not named here has a grey server.

A part whose setting is missing says it is not connected.

## Local telemetry

`bld telemetry on` sets `cockpit.telemetry` to `{ "summary": ".bld/telemetry/summary.json" }`, without `host`; with `BLD_HOME` set, the path starts with that folder instead of `.bld`. The page reads only a `telemetry/summary.json` inside this computer's home folder, a plain file of at most 256 KB, without following links, not even for a folder on the way. It needs `python3`.
Projects match place IDs exactly, not lanes; the cockpit's own calls match by repository. Unmatched counts go under Other.
The page leaves out any part the counter does not supply. It keeps no chat text or change titles and shows no fleet data. The sidebar has no usage line, but it asks this extension once when it opens and can say "Reading usage" until the answer is there.
`bld telemetry off` stops the counter and deletes its numbers, not your chats.

## A lane with its own row

A lane with a `title` and a `color` (`#rrggbb`) under `projects`, by its name in the summary, is a project of its own on this page:

```json
"projects": { "side-app": { "title": "Side App", "color": "#2563eb" } }
```

Its tokens, lines and changes then count in its own row and no longer in the place that lists it in `lanes`. Everything outside this page keeps the lane where it is. When more than seven projects have amounts in a chart it keeps a row, however small, and the smallest other one folds into Other. `icon` is optional. Without a `title` nothing changes. The name must not be the id of a place, nor `other` or `nolane`, which the summary uses for work without a project.

## How full is full

`ui.solid.tsx` holds the one rule for a disk, memory or processor: high from 75% used, full from 85%. The half circles, the storage bars and the sidebar's storage line all judge by it. It also passes on `when`, the one wording for a quota's reset (`today 14:00`, `tomorrow 14:00`, `Fri 2 Jan, 14:00`), which the sidebar uses for its usage meter and for a lane that is out of Claude.

## Opening at a section

The page opens at quota or storage when its page object carries `part: 'usage'` or `part: 'storage'`.

## The page

`system.solid.tsx` lays the page out and reads its two actions every minute: `PanelAction` for everything down to the machines, `FleetAction` for storage, costs and activity. `refs.ts` describes every field. Each box has its own file (`tokens`, `tiles`, `code`, `quota`, `changes`, `machines`, `upkeep`), and `chart.solid.tsx` draws all bars and lines. `view.web.ts` holds what the viewer chose, for all boxes: a chosen project lights up in each of them. The Claude and Codex switch acts on tokens only, the 24 hours and 7 days one also on the headline figures of code and changes, and on which hours or days the lines of code open with.

When the summary has `code.data.hour`, the code card opens with the last 24 hours: lines of code and tests added and removed in all work, merged or not, above and below the line of each hour, in the slots of the tokens. It says when lines may be missing or counted twice, and marks an hour without lines as not known then. Written documents have a line of their own and are in no other figure. The projects below are those with lines in these hours, by added plus removed. Without that field the card opens with today's net lines, as before.

The Net code lines card shows unmerged net code separately when the fleet summary includes `waiting`. It never adds waiting work to merged totals or token ratios.

A chart is never blank while there is something to draw:

- Bars and lines are placed in percentages, so the first drawing needs no measured size; measuring only improves the labels.
- Every chart has a least height and draws again when its size changes.
- Movement is taken off by a timer, so a bar that did not finish growing still ends in its place.
- Drawing needs no container query, `color-mix`, `ResizeObserver` or `IntersectionObserver`; without them only layout, tints and movement are plainer.

## The panel

`panel.ts` turns the summary into the panel, on the server, so that a phone gets about 16 KB instead of the whole summary.

- `PanelAction` (`null`): tokens, code, changes merged, quota and machines. It reads the summary only. Each section has its own `content` and `freshness`; one that is not as agreed is null with its reason, and the others go on.
- `DayAction` (`{ date }`): the texts of all changes of one day in that `timeZone`, for when someone opens that day or picks a project. The panel itself carries the newest five of today.

What a page must know to draw them:

- **Colors and titles** are not in them. `place` is the id of a place in `PlacesAction`, which has its `title` and `color`, or of a row in the panel's `own`, which carries both; `place: null` is Other. A place keeps its color whatever its rank, and its rank differs per chart.
- **Totals** are not sent. Add up the shares of a chart, Other included; a total from anywhere else can disagree.
- **Other** has `others.projects` projects. With `more`, say "at least", and with 0 and `more` give no number: the fleet app put projects there without naming them.
- **Matching.** A project of the summary belongs to the place that lists it in `lanes`, both in lowercase with anything but letters and digits as a dash, so the lane `my.app` has `my-app`. A lane with its own row comes first.
- **Days.** Hours are moments, to show in the viewer's time. The 7 days of tokens are UTC days: format `startsAt + n * step` in UTC. The dates of code and changes are days in `today.timeZone`, already written as dates; never move them to another zone. Only a last date equal to `today.date` is today.
- **Claude or Codex** exists for tokens only. A provider that was not read is null, and then so is `all`.
- **Partly counted.** `coverage` says it per step of code and changes, `missing` names the projects a step of code lacks, `uncounted` for the first steps of tokens, `counted` per machine. A step whose coverage is `missing` holds 0 but means unknown; a summary that has counts there is refused. A day the summary calls `current` is `partial` once that day is over.
- **Lines per hour** are `code.content.hours`, null when the summary has none. An hour or project without lines is zero only when `isWhole`, and an hour that starts at or after `countedAt` is unknown, also when the summary has lines for it. They cover all work and tests, so they never add up to the days.
- **Net code** is `added` minus `removed`, from the code counts of each day's `output` rows. Tests, and the broader totals in `projects`, are not in it. A day without `output` was not counted.
- **Quota** comes from the summary, so an account can be minutes apart from the sidebar, which asks the fleet app itself. The ids are the same.

## The cockpits' own tokens

The fleet app counts lanes, from their transcripts. An Ultimate's own model calls leave none, so `cockpits.ts` counts them from the call trace of every project's Ultimate on this computer and `panel.ts` adds them to the same project's tokens. Cockpits on other computers are missing.

- Every five minutes it reads the rows that are new since the last look, read-only and a few at a time, and keeps sums per hour for eight days in a document of the root conversation: numbers under a hash of the project's folder, never a text. The log names no project either.
- A trace keeps its newest rows only, so the days before the first look can be incomplete. They count as `uncounted`, and so does everything while a trace could not be read, or is gone from a project that has run; the sums it had until then stay.
- An Ultimate belongs to the place whose `repo` is its folder, or else to the one that lists its name in `lanes`.
- Only Claude and OpenAI models count, as in the rest of the card.
- A call that failed or was stopped is missing without a mark: the trace keeps no token numbers for it.

**Per merge** is a project's tokens divided by its merged changes in the same span, from the times of the changes in the summary. It is a dash without merged changes, while the span is not fully counted, or when the summary's changes do not reach back to its start. While no project has a number, the column is not there.

## Reading

`read.ts` runs one of two fixed programs over ssh: one makes a GET for one of three listed paths, the other reads the summary, up to 256 KB. One read runs at a time, an answer or a failure is kept for about a minute, and all actions share it. After a failure the last good reading stays, marked stale with the reason.

`readings.ts`, `summary.ts` and `panel.ts` build the browser's objects from chosen fields. A part of the summary that is not as agreed is refused whole, never shown in part. An email address only tells two sightings of one account apart, and never leaves the server; neither do paths, processes, host addresses or commands. An account seen on several machines counts once, from its newest good reading.
