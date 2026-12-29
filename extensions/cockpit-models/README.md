Settings → Models & accounts in the cockpit: which model, and how much effort, each agent of a project's own BLD instance uses, and changing both; with `cockpit.accounts` set also which accounts new work uses on every host. `cockpit-frame` turns it on. It lists the places in `cockpit.places` that have an `ultimate`.

## What changes together

Agents that name a model family run on that family's model, so they stand in one box and change together; the sheet lists the others under "Also changes", with the summaries or previews that follow the same family. All of it is computed from that project's own answer. Saving a family goes through that BLD instance's `models/saveFamilies`, which also moves its open top-level conversations on that family.

An agent whose file pins a model is "Set on its own" and is saved with `subagents/saveDefinition`, in the project.

## What is never written

- A file in the user's own agents folder, which every project shares, one that ships with BLD, one that is a link to a file outside the project, and an agent put together from several files.
- A file that would lose something: `saveDefinition` writes a fixed list of fields, so the file it would write is compared with the one there first (`definition-file.ts`).
- Any family while that project's saved families have a mistake: BLD counts them as empty, and a save would replace them.

These can be opened, and say why they cannot be changed here.

## Saving

`saveAgent` admits the owner to write, reads everything again, and refuses when the setting is not the one the page showed (`revision`). It then saves, reads once more, and says "saved" only when that reading has the chosen model and effort. Without that, it says "not saved" only if that BLD instance answered; a lost answer is unknown. One save per project runs at a time. Another program that saves between the reading and the save is not noticed: BLD's own actions have no such check.

Only models that BLD can use now are offered. While `~/.config/fleet/no-codex.json` names an `until` that is still to come, only Claude models are offered and accepted; a file without a full date, time and offset there counts as in force. An agent that already runs on something else is marked and left alone.

## The fleet

Off until `cockpit.accounts` is set in the cockpit project's `.ultimate/settings.json`; without it the part does not show and every switch is refused:

```json
{ "command": "/home/user/.local/bin/my-accounts", "project": "garden" }
```

`command` is an absolute path to a regular file of this user that nobody else can write. `project` is the id of the place whose own BLD instance the command switches too; the command names that place by the same id in its results.

The first part runs that command and shows nothing it did not say. `fleet` is its `status`, `switch` one of its `use`, `claude` and `codex` with `--expect` and the revision the page showed, so a choice made elsewhere meanwhile is refused, not overwritten. Account names are checked against the last status and go as arguments, never through a shell.

- A change can take minutes, so `switch` only starts it. The newest one is kept in `cockpit-models.switch`; a page that opens later shows it too. One runs at a time.
- After a restart a change that was running is `interrupted`: the page says that its result is not known. Nothing repeats it but the owner.
- "Saved" stands only where the command answered `saved`. What another host, the project's own BLD instance and the background workers still use is said beside it.
- While a dated rule against Codex runs, or is kept under "Claude only", Claude first asks once more and then passes `--lift-rule`. The server refuses it without that.
- The notes of the command are for a terminal. `fleet-words.shared.ts` reads the reasons it knows from them and says the others in general words.

### Who has moved, and asking again

`status` also says how far each running lane is, what an account still needs and until when a sign-in holds. A state this page does not know shows what the older fields say; a known state with an unknown reason says that the reason is not known. An older command has no `quota_at`: then neither the check nor asking again is offered.

- `fleet-words.shared.ts` has the words for every state and reason; a reason counts as known only when it has words there.
- The sheet that asks to switch runs `check` and lists what the owner still has to answer in a terminal. Its green tick needs every computer to be read, signed in and set up; what could not be read is said instead. It answers nothing itself, and Switch works without it.
- `asking.ts` is the only place that sends mail to lanes. On the owner's tap it runs `ask-moves --again`, for all lanes that were asked or tried and did not move, or for one of them; a second tap or tab is refused while it runs. A lane held by unsent text, or whose own record could not be read, can be asked alone. Lanes at work, or with something else for the owner to answer, have no such button.
- A reading that finds a lane with `next: "ask"` starts `ask-moves --due` by itself. The command decides again what is due. It is never `--again`, and it runs neither beside another ask nor beside a switch.
- A lane that the owner can do nothing for gets no card, whatever `next` says: one that can never switch by itself, one whose computer has no login for the account, and one at work that could not be checked. This page lists it. A card's title says which account the lane uses, its text why; that it keeps working stands there only where Fleet saw no question in it and its account is signed in with a known rest; a lane at an open question stands still, and its card says that instead.
- `stuck.ts` keeps the other lanes with `next: "card"`, and `api.ts` gives them to the Inbox, which shows a card for each. One lane and one chosen account make one card, also after a restart. Only a reading that names the lane otherwise, or no longer, withdraws it; a failed one, a computer that did not answer, or a lane listed without its state, does not. It remembers when each reason was first found until the lane has moved, ended or got another account, so the phone buzzes once for each. `leave` puts one away until its reason or the chosen account changes, or the lane has moved or ended. While anything polls the Inbox the fleet is read at most once a minute, so `--due` also runs with this page closed: at most once a minute, and only while a lane is due. The command by itself sends each lane at most two mails for one choice, 30 minutes apart; each tap on Ask again can send another.
- Known limits. After switching away and back within one reading, a card that was left stays away. When a lane whose card was left is asked again on this page and fails for the same reason, no card comes. While a computer does not answer, its card can still name the account chosen before, and Ask again is then refused.
- `stuck.ts` also keeps one card when 15% or less of its week is left on the Claude account chosen for the fleet (the first computer's). `weekIn` writes it from `left` and `week_resets`; the same account and week is the same card, also after a restart or a switch back. It goes when another account is chosen, more is left, or the week starts again. A reading older than 15 minutes or without these fields neither raises nor withdraws it. Its Switch only opens the sheet above, for the account with most left that is signed in there. Known limits: only the account chosen for the fleet is watched, so a computer that runs on another account than the fleet’s gets no reminder of its own, and Codex accounts get none; while the reading is old, an open card can show an older percentage.
- After a lost reply asking again is safe: the command sends no second mail within 5 minutes.

## Files

`page.solid.tsx` is the section: each part of it is one component with its own files. `agents*.ts*` are the agents, `fleet*.ts*`, `switch*.ts*` and `asking.ts` the accounts of the fleet, `stuck.ts` the lanes that need the owner, `command.solid.tsx` a command to copy, `ui.solid.tsx` what the Inbox shows of them, `wanted.web.ts` the way from there to the sheet, `sheet.solid.tsx` the dialog of both, `choice.solid.tsx` the menu any part can use. The way to a project's BLD instance is `CockpitLaneApi.agents`, which runs only the five actions it names.
