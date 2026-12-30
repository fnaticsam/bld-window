# Outside commands

The window reads some things through commands that are **not in this repository**. `bld` brings the main ones.
`bld setup` writes their settings for Claude Code and the built-in Pi Durable agents. Codex comes later. You can write the remaining commands yourself. Without a command, its part of the page is missing or says that it is not set up. Everything else keeps working.

| Command                                     | Setting, under `cockpit`                                | Needed for                                                 | In `bld` | Without it                                       |
| ------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------- | -------- | ------------------------------------------------ |
| [Lane list](#lane-list)                     | `laneList`, else `~/.local/bin/fleet-lanes`             | Claude Code and Codex lanes                                | yes      | Only Pi Durable agents show                      |
| [`bld`](#bld)                               | `bld`                                                   | The Messages page, and why something is off                | yes      | No Messages page                                 |
| [Question command](#question-command)       | `laneQuestion`, else `~/.local/bin/lane-question`       | Questions agents put in the Inbox                          | yes      | The Inbox shows questions from Pi Durable agents |
| [Message command](#message-command)         | `laneMessage`                                           | Writing to Claude Code and Codex, answering their terminal | yes      | Those chats are read only                        |
| [Chat reader](#chat-reader)                 | `laneChat`                                              | Reading chats on another computer                          | yes      | They are read over ssh                           |
| [`lane-close`](#lane-close)                 | beside the message command                              | Closing and reopening a lane                               | no       | Close it in its terminal                         |
| [`lane-start`](#lane-start)                 | beside the message command                              | Starting a lane or a project                               | no       | Nothing offers a new lane                        |
| [Accounts command](#accounts-command)       | `accounts`                                              | Switching accounts                                         | no       | That part does not show                          |
| [`fleet-confirm`](#fleet-confirm)           | `fleetConfirm`, else `/usr/local/libexec/fleet-confirm` | Face ID or Touch ID approvals                              | no       | Approvals work without a scan                    |
| [Telemetry page](#telemetry-page)           | `telemetry`                                             | Tokens, quota, disks, costs                                | no       | Each part says it is not connected               |
| [Prototype catalogue](#prototype-catalogue) | `catalogue`                                             | The list of prototypes                                     | no       | The page says it is not connected                |
| [Sign-in gate](#sign-in-gate)               | `address`                                               | A public address                                           | no       | This computer and Tailscale only                 |

Settings go in the `.ultimate/settings.json` of the project that serves the cockpit:

```json
{
  "cockpit": {
    "laneList": "/home/you/.bld/program/compat/lane-list",
    "laneQuestion": "/home/you/.bld/program/compat/lane-question",
    "laneMessage": "/home/you/.bld/program/compat/lane-message",
    "laneChat": "/home/you/.bld/program/compat/lane-chat",
    "bld": "/home/you/.bld/program/bld"
  }
}
```

**Rules for all of them.** Paths are absolute. Commands are started directly, never through a shell, and print JSON to
stdout. The lane list, `bld`, the message command with what stands beside it, the chat reader and the accounts command
must each be a regular file, not a link, that belongs to the server's user and that nobody else can write. The code is the
exact contract; each section names the file.

With other commands than `bld`'s, `cockpit.helpCommands` changes the two commands the page tells you to type:
`{ "check": "bld check", "answersOn": "bld answers on" }`. They are only shown, never run.

## Lane list

Read by `extensions/cockpit/feed.ts`. Run with `--json`, at most every 15 seconds or so, with 4 seconds to answer and at
most 1 MB. It gets only `HOME`, `BLD_HOME` and a plain `PATH`
from the environment.

```json
{
  "v": 1,
  "generated_at": "2026-01-05T10:00:00Z",
  "stale": [],
  "hosts": { "box": { "checked_at": "2026-01-05T10:00:00Z" } },
  "lanes": [
    {
      "id": "lane-1",
      "host": "box",
      "name": "my-app",
      "project": "my-app",
      "agent": "claude",
      "state": "working",
      "task": "Fix the login page",
      "questions": 0,
      "last_activity": "2026-01-05T09:59:00Z",
      "session_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
      "pid": 4242,
      "socket": "lanes",
      "session": "my-app"
    }
  ],
  "workers": []
}
```

- `id` is unique and stays the same. `host` must be a key of `hosts`: for lanes on this machine its own host name, exactly
  as the system gives it. Another host is read over ssh, or by the [chat reader](#chat-reader). `stale` names hosts whose
  reading is old. Another host in it counts as not answering while any host is not in it.
- `project` is looked up in the `lanes` of the places in `cockpit.places`. A lane no place names shows under **Other**.
- `agent` is `claude`, `codex` or `ultimate`. `state` is `working`, `waiting`, `blocked`, `idle` or `offline`. Leave out
  each project's own Pi Durable agent: the window has it from `ultimate` in `cockpit.places`.
- `session_id` is Claude Code's full session ID and `pid` the process that runs it. With both, the window opens that chat
  if Claude Code's own record names the same two and the process still has the start time in that record. On a Mac, a
  session inside tmux opens only this way.
- `thread_id` is Codex's thread, a full ID.
- `socket` (`lanes`, `gui` or `default`) and `session` name the tmux session.
- `deaf_reason` says why a lane takes no messages from other lanes, and `deaf_since` since when: `not_delivered`,
  `lane_closed`, `no_turn`, `not_listening`, `without_bld`, `paused` or `limit`.
- Optional: `prs`; `workers` on a lane (counts) and at the top (rows); `mail` and `hook` (whether a message can reach it);
  `rc` (a claude.ai link); and `held`, where `null` says that nothing keeps the lane open, so it may be closed.

## bld

Read by `extensions/cockpit-messages/bld.ts`; its [README](../../extensions/cockpit-messages/README.md) says what the page
shows. Each call has 10 seconds and must end with exit code 0.

| Call              | Answer                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `messages --json` | `{"v":1,"messages":[…]}`, the messages between lanes, newest first                                                                    |
| `health --json`   | `{"v":1,"parts":[…]}`: `part` (`lanes`, `messages`, `answers`), `state` (`working`, `off`, `broken`), `text` and `fix`                |
| `lanes --json`    | a bare list, used only to find each place's own Pi Durable agent: `agent`, `state`, `folder`, `name`, `port`. It is not the lane list |

A Mac also needs `bld phone pair` and `bld phone verify`; see [On a Mac](#on-a-mac).

## Question command

Read by `extensions/cockpit-inbox/ledger.ts` and `answer.ts`. Requests come as one line of JSON on stdin. Exit code 0,
or 2 for a refusal that is still JSON, such as `{"error":"invalid_request"}`; 15 seconds.

| Call                      | stdin                                                                         | Answer                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `cards`                   | `{"v":3}`                                                                     | `{"v":3,"cards":[…]}`, the open questions                                                        |
| `picture`                 | `{"v":3,"qid","hash"}`                                                        | `{"data":"<base64>"}`                                                                            |
| `answered`                |                                                                               | `{"v":1,"answered":[…]}`, the last answers                                                       |
| `state <qid>`             |                                                                               | `{"state":"open"}` or `{"settlement":{…}}`                                                       |
| `answer`                  | `v`, `qid`, `revision`, `key`, `actor`, `selections`, `comments`, `confirmed` | `{"decision":"accepted"}`, `pending` or `refused` with a `code`                                  |
| `admission <actor> <key>` |                                                                               | `{"admission":"admitted"}` when that answer counts. It only looks; anything else means not known |
| `close-key <actor> <key>` |                                                                               | `{"admission":"admitted"}`, or `{"closed":true}`: it did not count and never will                |
| `confirm`                 | as `answer`                                                                   | what a scan must sign; `bld` refuses it with `confirm_off`                                       |
| `delegate status`         |                                                                               | `{"reason":"on"}` while the user allows sending from here                                        |

`answer` must be safe to repeat with the same `key`. When its result is not clear, the window calls `close-key`. Only
`closed` lets it say that nothing was recorded, and the next try has a new key. From then on `answer` and `confirm` refuse
the closed key with `{"error":"key_closed"}`. `{"error":"key_conflict"}` means that the key came with another answer before.
A card that takes no answer here may say why in `terminal_only`, as under [Message command](#message-command).
`askOf` in `ledger.ts` lists the fields of a card. With `bld`, agents ask with `bld ask`, and you switch
answering on in a terminal with `bld answers on`. That switch is for Claude Code; Pi Durable agents have none, so a device you let in
can answer its agents, write to them and pause them at once.

## Message command

Read by `extensions/cockpit-lane/terminal.ts`; [Sending](../../extensions/cockpit-lane/README.md#sending) describes the
rules. It needs a question command named `lane-question` in the same folder.

- `send --actor A --lane L --session S --key K`, text on stdin. Answers
  `{"result":"sent"|"queued"|"refused","id","code","reason"}`. With `none` as lane, session and key it must send nothing
  and refuse with `invalid_request`: the window uses that as a check. `knows` in that refusal may list `forwarded` and
  `forwarded_ultimate`.
- `send … --forwarded` passes on words of one lane to another, for a command that `knows` it. stdin is
  `{"v":1,"text","note","source":{"lane","session","writer"}}`.
- `send … --permission ID --revision R` answers a permission request with `{"answer":"yes"}` or
  `{"answer":"no","words":"…"}`. `send … --prompt ID --revision R` answers a terminal question with one list per question:
  the choices, then the user's own words when there are any.
- `status --key K` says what became of a message in `state`: `queued`, `sent`, `read`, `withdrawn`, `expired` or `refused`,
  and for an answer also `answered_in_terminal` or `timed_out`. Without a record it answers `{"id":null,"state":"unknown"}`.
  It only looks: a message on its way can still arrive after that.
- `close --key K --actor A` settles a key without a record, or a refused one. `{"closed":true}` means that nothing was sent
  and that the key is refused from then on, with the code `key_closed`. If the message did go out, it answers as `status`.
  Without `closed` the window says that it is not known.
- `cards` lists open terminal questions (`prompts`), permission requests (`permissions`), closed ones (`ended`) and
  hosts that did not answer (`unreachable`). `in_terminal` lists what else is open there and takes no answer from
  here: `id`, `revision`, `host`, `session`, `opened` (a time) and `terminal_only`, the reason:
  `too_long`, `hidden_text`, `helper`, `plan`, `quotes`, `line_break`, `same_words`, `unknown_field`, `not_allowed` (that
  computer lets this one only look) or `no_answer` (it does not answer now). Any other shows in general words.
- `_cards`, with `{}` on stdin, lists the permission requests of this machine alone, for a quick look.
- `confirm`, with the arguments of `send`, answers what a scan must sign. `bld` refuses it with `confirm_off`.

The refusal codes the window has words for are in `refusals` in `terminal.ts`. `not_owner` means that the actor may not
send.

**This command writes to running agents and grants permissions. Treat it as the most sensitive part of a setup.**

## Chat reader

Optional. Called by `extensions/cockpit-lane/remote.ts` as `PROGRAM HOST ARGUMENT`, with 15 seconds and at most 12 MB.
`ARGUMENT` is JSON in URL-safe base64. The program prints what `remote.py` beside that file prints for the same argument.
Exit code 0 is an answer, 255 means that the computer does not answer, and any other that the program failed. Files and
pictures by path still go over ssh.

## lane-close

Read by `extensions/cockpit-lane/close.ts`. `look`, `close` and `check` take `--actor`, `--host` and `--lane`; `close` and
`check` also take the `--session` that `look` named. Answers have a `result`: `open`, `closed`, `gone` or `refused` with a
`reason`. Only a lane that the list gives with `"held": null` and a tmux session offers it.

`closed` lists the lanes closed lately. `reopen` opens one again and `opened` says what became of that, without starting
anything. [Reopening a lane](../../extensions/cockpit-lane/README.md#reopening-a-lane) has the rules.

## lane-start

Read by `extensions/cockpit-lane/start.ts`. `list` names the computers, projects and starts that did not finish, `github`
the projects to copy. `start` takes `--request`, `--host`, `--project` and `--kind`, and `--repo` for a copy; it must start
once per request. `started` says what became of a request and starts nothing. Answers have a `result`: `opened`, `starting`
or `refused`. [Starting a lane](../../extensions/cockpit-lane/README.md#starting-a-lane) has the rules.

## Accounts command

Read by `extensions/cockpit-models/fleet.ts`. Off until it is set:

```json
{ "cockpit": { "accounts": { "command": "/home/you/bin/my-accounts", "project": "my-app" } } }
```

`project` is the `id` of the place whose own Pi Durable agent the command switches too. Every call ends with `--json`.

| Call                                                                                                          | Answer                                                        | Time   |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------ |
| `status`                                                                                                      | hosts, accounts and what each host uses; exit code 0          | 2 min  |
| `use <mode>`, `claude <account>`, `codex <account>`; `use` with `--lift-rule` when it ends a dated rule early | `{"results":[{"target","result","note"}]}`                    | 15 min |
| `check <account>`                                                                                             | `{"hosts":{"box":{"missing","signin","lanes"}}}`; exit code 0 | 2 min  |
| `ask-moves --again`, for one lane `--lane <host>:<lane>`                                                      | `{"lanes":[{"host","lane","result"}],"results":[…]}`          | 15 min |
| `ask-moves --due`                                                                                             | the same                                                      | 15 min |

All but `status` and `check` also take `--expect <revision>`, the `revision` of the last `status`. A target is a host, that
place's `id` or `workers`; its `result` is `saved`, `same`, `waiting`, `refused` or `unanswered`.

`status` may also give these. Times are ISO 8601 with a time zone.

- `quota_at`: when `left` was read. The key alone, even with `null`, says that the command knows `check` and `ask-moves`.
  Without it the window calls neither.
- On an account: `left`, the percentage of the week that is left, and `week_resets`, when the week starts again. At 15 or
  less on the first host's Claude account the Inbox shows a card, but only with both and a `quota_at` under 15 minutes old.
  Also `signin`, for each host `{"state":"ok"|"ended","ends","run"}`, and `missing`, for each host a list of
  `{"kind","folder","lanes","run"}`: what you answer once in a terminal before those lanes can start. `kind` is `folder`,
  `remote_control`, `welcome` or `sign_in`; another shows general words. `run` is the command to type; only `missing` must
  have it. Without these two the page names no such step.
- On a lane: `switch`, `{"state","reason","asked","next"}`, with `asked` the time of the last mail to it. Without it, or
  with a state not listed here, the page goes by the lane's `account` and `move`. `next` is `ask` when the lane may be asked
  now, which makes the window run `ask-moves --due`, or `card` when you have to know: the Inbox shows it, unless you
  can do nothing for it.

| `state`     | `reason`; any other shows as not known                                          |
| ----------- | ------------------------------------------------------------------------------- |
| `moved`     | `handed_over`, `started_there`                                                  |
| `finishing` | `helpers`, `command`, `working`, `starting`, `unknown`                          |
| `answer`    | `question`, `dialog`, `typed`                                                   |
| `not_asked` | `null`, `folder`, `remote_control`, `welcome`, `sign_in`, `no_login`, `unknown` |
| `asked`     | `null`, `command`                                                               |
| `tried`     | `no_answer`, `closed`, `interrupted`                                            |
| `cannot`    | `not_cc`, `no_mailbox`, `fleet_lock`, `account_unknown`, `codex`                |

`check` changes nothing. `missing` and `signin` are as above for that one host, and `signin` may be `{"state":"none"}`.
`lanes` lists `{"lane","then","reason"}`: `then` is `asked` or `stays`, anything else means there already; `reason` is one
of `not_asked` or `cannot`. A field that is `null` or missing shows as not known.

`ask-moves --again` runs only when you ask for it; `--due` runs by itself, and the command decides again which lanes are
due. A lane's `result` is `sent`, `recent` (asked less than 5 minutes ago, so no second mail), `not_needed`, `cannot` or
`failed`. `lanes` is optional, `results` is not. Asking again after a lost answer must be safe.

While `~/.config/fleet/no-codex.json` holds an `until` in the future, or none that can be read, only Claude models are
offered. Without that file, or once the time has passed, Codex is offered too.

## fleet-confirm

Read by `extensions/cockpit-confirm/server.ts` and `replies.ts`. `status` answers `{"v":1,"state":"off"}`, or `"on"` with
`credentials`, `rp` and `origins`. The statement a scan signs is in `statement.shared.ts` and starts with
`fleet-confirm/1`. The checking itself belongs in the message and question commands, against keys only root can change
(`/etc/fleet-confirm/keys.json`).

## Telemetry page

Off until `extensions.enable` names `cockpit-system`. Read by `extensions/cockpit-system/read.ts` from a monitoring
program, over ssh with `python3`. `cockpit.telemetry` has `host`, `socket` (a Unix socket answering `/fleet/machines`,
`/usage/policy` and `/fleet/dashboard`), `summary` (a JSON file with `schemaVersion` 1), and optionally `projects`,
`machines` and `timeZone`, whose days the summary counts (`UTC` without it). `readings.ts` and `summary.ts` name every
field of the answers, and [its README](../../extensions/cockpit-system/README.md) the settings.

## Prototype catalogue

`cockpit.catalogue` is the absolute path of a Git clone with `catalog/prototypes.json` on `origin/main`. See
[cockpit-design](../../extensions/cockpit-design/README.md) for this and the other settings of the Designs and Plans pages.

## Sign-in gate

Only for a public address; nothing here is used unless `cockpit.address` is set. The checks are in
`extensions/cockpit/public-address.ts` and described in [the cockpit README](../../extensions/cockpit/README.md#the-public-address).

A gate on the same machine signs people in and adds a header to every request: an Ed25519 JWT with its own name as `iss`,
the address as `aud`, yours as `sub` and a life of 10 seconds. Its public key is at
`/etc/cockpit-ingress/assertion-public.pem`. The names are in `/etc/cockpit-ingress/sign-in.json`, not in the settings,
because agents can edit those. Only root may be able to change either file. These four keys and no others, here with the
values that count when the file is missing:

```json
{
  "header": "x-cockpit-assertion",
  "issuer": "cockpit-ingress",
  "name": "owner",
  "services": ["caddy.service", "cockpit-auth.service"]
}
```

`services` are the system services requests may come from. **No gate is included. Do not put the window on the public
internet without one that has been reviewed.**

## Start switches

These come only from the environment the service starts with, never from a settings file. `bld setup` writes the
last one into the service, and on a Mac all three.

- `ULTIMATE_REQUIRE_GATE=1` refuses every request that does not come from a paired device. Only for a Mac: on Linux
  `bld phone add` gives no code yet, so nobody would get in.
- `ULTIMATE_BLD` is the absolute path of the `bld` that checks those devices.
- `ULTIMATE_BUILTIN_EXTENSIONS=1` loads only the extensions in this repository.

[Running](../running.md) says more.

## On a Mac

A Mac cannot tell who sent a Tailscale login, so there the cockpit opens only to paired devices:

- Start it with `ULTIMATE_REQUIRE_GATE=1` and `ULTIMATE_BLD`. `bld phone add` in a terminal gives the code to type on the
  device. [Paired devices](../../extensions/cockpit/README.md#paired-devices) has the rules.
- The window calls `bld phone pair` with `{"code","address"}` on stdin, which answers `{"secret"}` or `{"left"}`, the
  tries left; and `bld phone verify` with `{"secret","address"}`, which answers `{"name"}`, `null` for a device that is
  not paired. `bld phone list --json` answers `[{"name","paired"}]`, the devices that still count; notifications go only
  to them.
- To publish the address yourself and name it in [`tailscale.port`](../../extensions/tailscale/README.md), you need the
  Tailscale app in `/Applications`, not only the command line tool.
- The lane list must give `session_id` and `pid`, or Claude Code chats in tmux do not open.
