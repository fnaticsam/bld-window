The Agent page: a live chat with a place's main lane, any other lane, or a worker, in the same transcript BLD uses for its own conversations. Workers and pull requests sit in a side panel that starts closed. On a phone it is a sheet: Back closes it, and finished workers fold into one row.

Reading never starts, resumes, attaches to or changes a session. The server resolves a lane to one running session and refuses when none or several match:

- Claude Code on this machine: its session record, checked against the running process, names the chat file. It is the one in the lane's tmux session or process; the feed's `session_id` and `pid` choose between several there. When none runs there, the session of the very process they name opens, wherever it runs on this machine, and without a `pid` the `session_id` finds one that runs outside tmux, but for a lane that the feed puts in tmux only one whose process runs there. A record that names a tmux pane counts for a lane only while its process runs in that pane and the lane's ID is made from its tmux names. On a Mac `/bin/ps` tells when a process started, and only a `pid` opens a session in tmux. A lane without a session that a fresh feed calls offline has ended: the page says so, and names `bld start` with its name when `bld` keeps one.
- A main lane that has ended: the last session seen in it names the chat file, so its conversation stays, also when that session runs in another lane now. The Inbox does not keep a question in plain words from a lane that has ended.
- Codex on this machine: the thread ID in the lane feed names it. When its newest page holds only steps, the last message before them is found by reading backwards.
- On another computer, Claude Code follows the same rules as on this machine. If no session runs in the lane, the exact process and session named in the list open wherever that process runs on that computer. `remote.py`, a fixed read-only program sent over the existing ssh, answers with only the bytes that are new. One read runs at a time for each open chat, and a failed one leaves the last answer on screen, marked as last known. Reads of one host share an ssh connection (`lib/ssh.ts`), which closes a little over a minute after the last. Two names never share one, even with the same address behind them. Whatever the user's own ssh settings say, these calls pass on no agent, X11 or Kerberos login to that computer, do not run its `LocalCommand` and never use a connection another program keeps open. The rest of those settings still counts: `ProxyJump`, `ProxyCommand`, `Match exec`, `KnownHostsCommand` and a jump host's own `LocalCommand` run as the user has them. After you change only a `ProxyCommand`, leave that computer unread for over a minute, because the old connection serves until then. With [`cockpit.laneChat`](../cockpit/README.md#settings) set, that program reads the chats instead: it is started without a shell as `PROGRAM NAME ARGUMENT`, with the computer's name and the same argument `remote.py` takes, and prints the same answer. Exit status 255 means that the computer does not answer; the page says so and never calls it off. When the lane list still names the session before a `/clear`, it can read the old chat, and the Inbox can count 3 for two questions until the list has the new session. Files and pictures by path still go over plain ssh. A send always reads the session anew.
- Another project's BLD instance: the history of its one `@ultimate` chat, found by name in that project's list, on 127.0.0.1, only while the project on that port has the same root as the place's `repo`.

When a session resumes in a different process, the old process ID no longer matches. If the list gives no `pid` for a lane outside tmux, the old lane can still show the chat and its question until the list catches up. When a lane moves to another project, a terminal question last seen before its computer went silent can disappear from the new project until the computer answers. The listed session ID stays in use for tmux lanes, because only it tells two sessions in one of them apart.

A question a Claude Code session has open stays out of the transcript and shows in full at the end of the chat, until the session has its answer. `CockpitLaneApi.waiting` gives the Inbox the same questions, and a reason for each waiting lane whose question it cannot read. After a permission request is answered from here, or a question without a scan, a lane list older than that answer no longer calls its lane paused. `ask` and `todos` give the Plans page a read-only action and the open to-dos of a place's own BLD instance; `questions` lists those for the user as questions, and `answer` and `finishTodo` close them. The automatic count of unread lane mail and the notice typed for new mail show as quiet notes.

With [`cockpit.bld`](../cockpit-messages/README.md) set, your own words that `bld` brought to a lane stand in its chat as rows, at the time they were written (`lane-messages.web.ts`). They come from `bld`, not from the session, so ones that wait to be read show too. What lanes wrote to each other stands only in [Agent to agent](../cockpit-messages/README.md), and the chat does not ask for it. While older messages of the chat are not loaded, rows older than the first loaded one are left out. When they cannot be read, the last rows stay.

A chat of a place's own BLD instance links from its bar to the same conversation in that BLD instance, when the place has an [`app`](../cockpit/README.md#settings) address.

A chat counts as [seen](../cockpit/README.md#what-was-seen) while its end is on screen and the page is visible (`seen.solid.tsx`). Only a finished answer moves the mark, not each step before it, except in a thread of a BLD instance, which counts any message as unseen. A mark that fails is sent again after a few seconds. A `New` line stands above the first answer that was unseen when the chat opened and stays there until you leave it.

In a BLD instance's chat such a message is an entry of its own, `bld.message`, with the sender `bld` stored; your own shows as the same row, also without `cockpit.bld`; one from a lane shows only without it. Text that `bld` put into a Codex session is a quiet line, never the user's own words, and its notice that only wakes a session is left out. In a Claude Code chat, words that `bld` brought from you show as yours only when everything the hook gave out is whole `bld` messages. A hook in that lane that gives out a perfect copy of one shows as your words too, because its ID is not checked against `bld`'s own list.

## Another BLD instance's work

`cockpit-lane/work` answers what a place's own BLD instance has in flight and landed, worked out with the same helpers as that BLD instance's own sidebar. `works.ts` holds one connection to each BLD instance for all open pages, as one page of it would, and closes it half an hour after the last page asked, because opening it again reads everything that BLD instance holds. It watches documents over that connection and otherwise runs only actions that read. Commits, turns, landings and timers are asked for when something moved, and never more often than its own page asks. When the Inbox looks for questions, the newest message in any chat of that BLD instance is also noted as the place's [last activity](../cockpit/README.md#when-a-place-was-last-active).

What cannot be read says so: `unavailable` with a reason before the first answer, then the last known work, marked as stale. A lost connection is tried again after half a minute, then after a minute each time it fails within five minutes. A new server process is tried at once. The project's own record of its standing agents must name the `@ultimate` chat the page shows; without it nothing is read or sent.

The word for what a conversation does comes from `doing.web.ts`, for the sidebar and the chat alike. While that BLD instance is paused, it reads `paused` unless a step still runs or a question waits for the user. A message from another conversation is named by its feature or title and its number.

A queued or landing branch shows its place, steps and checks at the end of its chat, and what runs now in its sidebar row. They come from the documents the connection already holds. The Lander's log and its reports use the cards of `workspaces`, inside its `LandingProject`, so their links open that project's conversations here and never this one's. `landings.ts` passes on only the fields those cards draw, hidden and capped: 200 steps, 50 commits, 8000 characters of output. Steps it cannot read are `unknown`; a log entry it cannot read becomes a note. The commits of a branch that has not landed are only counted, because no read-only action of its BLD instance names them.

A branch, thread, helper or the Lander opens as the lane `ultimate:<place>:<conversation>`. Only an open branch or thread takes messages; the server checks it again at each send, and the session binds the message to that one conversation.

Open threads are listed under `@ultimate`: the three written to last, and any other that works, failed or waits; the button for the rest counts the unread ones. A thread of another standing agent names it. A closed one leaves the list, and its chat says it has closed. **New thread** in `@ultimate`'s message box sends the next message, files included, through that BLD instance's `threads/start`, once for each press, and opens the thread. The mark is kept with the draft, so a refused message goes back marked, and never into a draft for the other destination. **Check** on a thread that was not confirmed asks what became of its key and sends nothing.

**Stop** shows in the bar of `@ultimate`, a branch or a thread while it runs, and asks once more before it does anything. It uses that BLD instance's own `abort` for that one conversation, after the checks a message gets. A branch that only waits for the Lander, a helper, the Lander, and Claude Code and Codex lanes have none. The page says `Stopped` only when that BLD instance confirmed it. A message it had not read yet stays queued there and goes in with the next one; the chat says so. When the run ends by itself, the question closes.

### Pause, memory and scheduled jobs

They are in the Details of that `@ultimate`, and a place without its own BLD instance shows none of them. `tools.ts` asks that BLD instance, only after the project on its port and its `@ultimate` are confirmed as for a message.

- **Pause** and **Play** run its own `pause/pause` and `pause/play`. Play is also beside the line that says it is paused. A second press within half a second is a double tap and does nothing. Running steps finish and nothing new starts; Details names the ones that still run, read from `pause/state` once for each pause. The automatic resume after a rate limit stays as that BLD instance has it.
- `setPaused` says `done` only when that BLD instance says so. After a lost reply it looks once more; if that does not show the change, the page says "Not confirmed" until the pause it already follows does.
- **Memory** is the `lineage.memory` document and **Scheduled jobs** is `automations/list`. Both are read when they are opened, never before and never again by themselves, and nothing here changes them. Secrets are hidden as in chats. An entry the cockpit does not understand is counted, not dropped.
- An action or document that release lacks reads "This Ultimate does not offer that", never as an empty list.

### Its questions

`questions.ts` lists the open questions on that BLD instance's board, reads their pictures from its history, and sends an answer through its `messages/answer`. `board.ts` turns a question into what a card shows and an answer into that BLD instance's words. `approval.ts` decides which could be an approval, and `asked.shared.ts` finds a question an idle chat ended with. The [Inbox](../cockpit-inbox/README.md#questions-of-a-places-own-ultimate) says what the user sees.

## A branch's changes

`Changes` in the chat's bar opens the code that branch changed, beside the chat or over it on a phone, drawn by the `diff` extension without its comments, review and editor links. A landing opens the same view when it is the last one of its branch; an earlier one has only its GitHub link.

- The server asks that project's own `diff` actions, `branch` and `image`, over loopback. The page names only a place, a conversation, a landed commit and a path. The conversation must be in that BLD instance's list, and an image's path in the changes just read; the server picks the commit itself.
- Changes are read when a page opens them, and again when the branch commits, stops working or lands. Nothing polls. Pages share a read under way or less than five seconds old, and the server forgets it after a minute. The page keeps it in memory only: `data-not-kept` stops the picture a reload would store.
- Each side of a hunk goes through the same hiding as chat text, whole, so that a key over several lines is found. A hidden line stays one line, so line numbers stay right. A `[hidden]` is therefore not what the file says.
- A file over 200 KB, or past 2 MB in all, is listed without its lines, and a line is cut after 2000 characters. A patch is never cut in the middle. More than 2000 files, an unknown answer or a failed read give a reason, never an empty list. Images cannot be searched for secrets; they are limited to 5 MB.

## Pictures of a branch

`Make pictures` in a branch's changes draws the parts of the project's gallery that use a file the branch changed, directly or through what they import, on a phone and a desktop, beside the same parts at the branch's base. A place has the button only with a setting of its own, read from the cockpit's project and never from the branch:

```json
{
  "cockpit": {
    "pictures": {
      "my-app": {
        "app": "apps/app",
        "installs": "/srv/installs/my-app",
        "chromium": "/path/to/chrome-headless-shell",
        "leaveOut": ["design"]
      }
    }
  }
}
```

- `app` is an Expo app whose `/_gallery?part=<id>` draws one section, from `*.gallery.tsx` files with `id` just before `slim`. It exports with `EXPO_PUBLIC_GALLERY=1`.
- `installs` is a folder that only `node extensions/cockpit-lane/pictures-install.ts <repository> origin/main <installs>` writes. It installs the landed lockfile from the registry with its manifests and patches alone, without install scripts and with a store of its own, makes the files read only, and renames the result to the lockfile's Git hash. The last three are kept. Run it after main's lockfile changes: a branch with another lockfile gets no pictures, and says why. `leaveOut` names folders the build does not need.
- The page names only a place and a conversation. The server finds the commit in the repository's own list of worktrees, so files that are not committed are not drawn, and the page says how many there are. Pictures belong to that commit and are marked old when the branch is at another.
- One branch is made at a time, others wait, and Stop ends it. A restart of the cockpit ends it too. When the cockpit is killed, the unit runs on until the cockpit starts again or its 5 minutes are over, and its `cockpit-branch-` folder stays in the temporary folder. It does not start with less than 8 GB of disk free, or when its memory would leave less than 10% free.
- Pictures are in `cockpit-branch-pictures` in the cockpit's state folder, readable by its user only: the last ones of each of the ten branches made most recently. The `branchPicture` action serves them, and it admits only the owner.
- Two pictures look the same when no pixel differs by more than 16 levels and no row has a tenth of its pixels changed, because photos and blurs are never drawn quite alike. A part over 16,000 pixels high is drawn only to there, and says so.

Before and after are built side by side in one unit, so the branch's code could change either picture, or say that they look the same. It also decides what its own gallery draws. Pictures help you look at honest work; they prove nothing about a branch you do not trust, whose code is what to read.

The gallery is code that has not landed, so `pictures-unit.ts` runs all of it, from unpacking to drawing, in one transient systemd unit with bubblewrap inside:

- Git unpacks the commits outside the unit, from a repository without settings of its own, so no filter, hook or signature check that a branch names can run. Each side is at most 1 GB.
- Its files are only `/usr`, the fonts, Node, Chromium, `playwright-core`, the `node_modules` and a copy of the two commits, all read only. The rest is in memory and goes with it: no home, no `/run`, no sockets, no environment.
- Its own network has only a loopback, and its own processes, IPC and users. It has no capabilities, cannot gain any, and cannot make another user namespace. Kernel keys, `bpf`, `ptrace` and other rare calls are refused.
- It ends at 10 GB of memory, 5 minutes or 800 processes, uses at most 8 cores, and can write 4 GB to its work folder.
- Chromium runs there without its own sandbox, which needs a user namespace. It draws only what already runs beside it.
- What comes back is one stream that `pictures-said.ts` reads: only the parts it was told of, each picture once, in a limited number of lines, each a PNG of at most 8 MB and 1440 by 16,000 pixels, 160 MB in all. Anything else ends the unit, and nothing of it is kept.

It needs Linux with a systemd user manager and `/usr/bin/bwrap`. On another system no pictures are offered, and nothing of this runs.

## Pictures and buttons in a chat

- A chat is read without its pictures' data. Each one is an empty image block whose `from` names its record (the entry on a BLD instance, the line's place in a session file) and which picture in it. `chatPicture` reads that one, for the owner, once it scrolls into view, and only while the same session runs there.
- What Claude Code sends the user with its tool `SendUserFile` shows in the chat with its caption: PNG, JPEG, WebP and GIF as pictures, any other file as its name, at most 100 of one call. The same pictures, the newest 8 since the user's last message, come with a question the session then asks (`TerminalAsk`); a very long stretch of work in between can leave the oldest out. The page names a picture by its record like any other. The server takes the path from that record and reads the file when it is looked at, on the lane's own computer (`remote.py` on another): only an ordinary file, never a link, of at most 6 MB and with the first bytes of a picture. When the record holds the file's SHA-256, a file that changed since is refused, so an old caption or question never gets a newer picture. Nothing is copied or stored. A picture a session only names in its words, or a Codex session made, is not shown.
- `chat-picture.ts` judges a picture by its content: JPEG, PNG, WebP or GIF, at most 6 MB, 40 megapixels and 12,000 pixels a side. Anything else, and a picture that is only a link, is refused with the reason in its place. So is one whose record in a session file is over 24 MB, or 8 MB on another host: Claude Code keeps some pictures twice in one record. The page holds only the pictures in view or open whole, and the last few it read, at most 24 MB of them.
- `Send to another lane` (`send-on.solid.tsx`) quotes a message under a line that says where it came from. Lanes led by Codex are left out of the list (`takesMessages`). The quote goes through the same `send` as the message box, to the session read when the lane was chosen, and never as an approval. Its pictures stay behind. A message in a worker's chat is never called the user's own. Text that was edited stays, whatever its chat does, until it is sent or cancelled or the user leaves the chat pages.
- When the message command knows `forwarded`, those words go as a quote with their source, never as the user's own message. The page shows them as they are, with a box of its own for a note. `send` finds the lane and the real session of the chat they come from itself, refuses when that chat has another session now, and keeps every check of an ordinary message. It asks the command once more right before, so one that no longer knows the field gets nothing. The command names it in the `knows` of its answer to the readiness test: `forwarded` for lanes in a terminal, `forwarded_ultimate` for an `@ultimate`, named by its project folder. It then gets `send … --forwarded` and `{ v, text, note, source: { lane, session, writer } }` as input. `writer` is what the chat shows, `owner` or `another agent`; the command decides whether that is so. The quoted words are as the page gave them: nothing checks them against the chat they come from. A chat never waits for that answer: it uses the last one and asks again behind it, at most once a minute, and only while `cockpit.bld` is set. Without `knows`, and to or from an `@ultimate` that `bld lanes` does not list as running, the quote is part of the text as before. Words that would not fit into one message of `bld` (9900 characters with its label) are not sent; the page says so first. One that was not sent can be tried again or dismissed, but not edited, because the draft holds only the user's own words.

## Sending

A message goes to the session its draft was written for, never to one that took over since. The page saves a key for each press before sending. The server recognises a repeat only among its last 200 keys. Only a check after a send, by the Check button or when the connection is back, says "Not sent", and it first makes that final: a key the server never saw is refused from then on, and one whose message went to the command is closed there. Following a message only looks, so until then it is "Not confirmed". A message whose key it has forgotten stays "Not confirmed" when no other receipt can be found.

An `@ultimate` and its open branches and threads take messages over its own loopback port. Claude Code takes them through the command `cockpit.laneMessage` names, an absolute path in the project settings; until it is set, answers and accepts the signed-in user, the page says sending isn't switched on. It must be a regular file of the server's user that nobody else can write, and so must `lane-question` beside it: `delegate status` there says whether the user switched sending on.

The cockpit sends nothing to a lane led by Codex, including approvals. Write in Codex itself.

While scans are on, a message to Claude Code can be marked as approval for one of four things: money, permanent deletion, sending out or giving access, passwords or keys. Send then opens the box of `extensions/cockpit-confirm`. The mark holds for one message. The questions open in a Claude Code terminal are answered in the lane's chat the same way, always with a scan. Any other message sends without one.

An `@ultimate` and its branches take no approvals, because their messages do not go through the command that checks a scan. Their chats offer no mark, and the server refuses a marked message to them.

`terminal.ts` runs that command:

- `send --actor … --lane … --session … --key …`, with the text on stdin. The actor comes only from the sign-in. The server starts it directly and in its own session (`lib/direct-child.ts`), because it refuses any other caller. With `none` for the lane, session and key it can send nothing, and its refusal says whether sending is set up.
- `confirm`, with the same arguments and `--approves <category>`, or `--prompt … --revision …` for a terminal question, answers with exactly what a scan must sign and sends nothing. `send --confirmed` then takes `{ v, text, confirmation }` on stdin.
- `status --key` follows a message until it is read, withdrawn or refused. What cannot be confirmed is shown as not confirmed, never as sent. It only looks: a send on its way can still arrive after it found nothing.
- `close --key … --actor …` settles that for a message, an approval, an answer or a permission. Only its `closed: true` means that nothing was sent; the key is then refused for good and the next try takes a new one. Any other reply without a record means that it is not known.
- `cards` runs every minute, also with no page open, and lists the questions open in a terminal. A chat offers to answer one only while scans are on, and only when its session and its words are those of the question in the chat.

`cards` also lists the permission requests open in terminals (`permissions`) and how recent ones closed (`ended`). `send --permission <id> --revision <revision>` answers one with `{"answer":"yes"}` or `{"answer":"no","words":"…"}`, and `status` says whether Claude Code used it. A `terminal_only` request is only shown. `in_terminal` names what else is open there and takes no answer from here, and why. Nothing open is ever dropped: a reason this version does not know still shows the card, without a way to answer.

A session that cannot take messages shows one line instead of the box. When the cockpit learns this from a refusal, the line stays for a few minutes before the box returns.

**Give a push**, first in the row under the message box, sends one fixed prompt (`push.shared.ts`) to the lane itself, the way Send does: same receipts, and the same reasons to wait, except that a file still uploading does not hold it. It leaves the draft, its files, **New thread** and an approval mark alone, and is never an approval. It waits while the last push is on its way or the lane still works on it; a lane that stopped or failed can be pushed again. Right-click, Shift+click or a long press puts the prompt into an empty box instead. On a phone the button makes room while an approval mark is on. A lane's chat, not a worker's, shows a message with exactly that text as "You gave a push", which opens to the full words.

## Closing a lane

An idle lane, or an ended one whose terminal is still open, has an X in the sidebar and `Close lane` in its Details. `close.solid.tsx` asks first; `close.ts` runs `lane-close`, the program beside the one `cockpit.laneMessage` names, directly and under the same file checks. Without that program neither is there.

- `look` reads the lane on its own machine and names exactly one terminal session. `close` takes that name back, so a session that took over the lane, or was used since, stays open. Before both, the server refuses a main lane, an `@ultimate`, a lane that works, asks, has a question in its chat or runs a worker, and one it cannot read. The program reads all of it again.
- One close runs at a time for a lane, and a repeat gets its answer. A lost reply is followed by `check`, which closes nothing. Until that knows, the box says the lane may have closed.
- The conversation and all files stay. The box then offers Reopen, or says why the lane cannot be reopened. Text typed but not sent is lost, and the box says so first.

## Reopening a lane

Under Quiet, the sidebar has a Closed fold, drawn by `cockpit-frame`. It is not there without `lane-close`, the program beside the one `cockpit.laneMessage` names. It asks `lane-close closed` only when it is opened, or when a lane opens or ends while it is open, and shows the ten newest of the place. A lane belongs to the place whose `lanes` name its project, as in the lane list, or its own name when the project is unknown. A reopened lane is hidden until a later list names its record again. One that cannot be reopened shows why instead of a button.

- The record of a closed lane stays on that lane's machine. The page names it by host, lane and record, and only those three and the owner's name reach `lane-close`. Account, folder, conversation and command never come to the cockpit. The page also sends the place and closing time, which only find the lane in the list again.
- Only the owner can list or reopen, in person, as for closing. The list is asked for with `api.action`, because a shared `useAction` read counts as the app's own.
- One reopen runs at a time for a lane, and a repeat gets its answer. A lost reply is followed by `opened`, which starts nothing, and so does every `Check again`. An error from before `lane-close` ran is a refusal and shows its reason.
- The chat opens once a reading of the lane list newer than the closing has the lane. The server looks for up to half a minute, and until then the lane is still starting. If the page moved on since the press, it stays where it is.

## Starting a lane

The plus beside Lanes, and New lane in the command palette, open a sheet to pick or name a project, a computer and a first message. The open project is picked already, but not while the sidebar lists every project: then the sheet asks. `new-lane.solid.tsx` draws it; `start.ts` runs `lane-start`, the program beside the one `cockpit.laneMessage` names, directly and under the same file checks. Without that program, or while it has no computers, nothing offers a new lane. A list with `creates: false`, as `bld` gives, means only its own projects can be started: the sheet then has no Create and nothing from GitHub, and while it has no project either, nothing offers a new lane.

- Computers and projects come only from `lane-start list`, and projects to copy from `lane-start github`. With one computer the sheet asks for none and does not name it. A computer that did not answer, or that lacks the project, cannot be picked.
- Only the owner can list, start or check, in person, as for closing. Only the request, computer, project, kind and GitHub name reach `lane-start`, with the owner's name. Folder, account and command never come to the cockpit.
- The server makes a request name before the first press starts anything, and the browser keeps it. `lane-start` starts once per request, so a second press, a reload or a lost reply cannot start another. A lost reply, also a proxy's own error, is followed by `started`, which starts nothing, and so does every `Check again`. When `started` is refused for a reason that is not about this start, such as unreadable settings, the start stays unknown and the sheet shows that reason. One device follows one start at a time; all tabs of it share that. `Leave it` makes room for another, and the one left stays under Not finished.
- A lane counts as open only when `lane-start` said so and the lane list has it. The page then goes to its chat, unless you moved on since the press.
- The first message waits in that browser and goes once, under its own key, after the lane opened. It goes only with the project it was written for; text left without a project stays in the sheet, in sight, also after a reload. When more than 15 minutes passed or the chat cannot take it, it stays in the sheet as not sent, with Send, and `Don’t send` also stops a Send that still waits for the chat. Once handed to the chat, a message that was refused or not confirmed is named under Lanes until it is dealt with in that chat, or until `Leave it`. It never goes while no page is open.
- What stopped halfway names what was already made, and `Try again` goes on with the same request. Other starts that did not finish are listed in the sheet, and one that has the name you chose takes the place of Start.
- A new project has no place in the settings, so the server adds one ([added places](../cockpit/README.md#added-places)).
- Claude Code writes no transcript before the first message. A running session without one is an empty chat that can be written to.

## Files in a message

The message box takes pictures, video, PDF and plain text (`txt`, `md`, `csv`, `json`, `log`): picked, pasted or dropped. On a phone the same button offers the camera and the photo library. The microphone beside it is the `dictation` extension's. The browser redraws every picture as JPEG or PNG of at most 2000 pixels and 2 MB, which also converts HEIC where the browser can read it. Each file is stored when it is attached, and Send waits for all of them.

- Only the owner can store or see one, and a request that calls itself an agent's cannot store one. `attach-check.ts` judges a file by its content, and by its name only to refuse more. It rebuilds each picture from the parts that draw it, so location, notes, colour profiles and anything appended are gone whatever the browser did. A PDF is only known by its first bytes and stored as it came, with whatever else is in it. A video (MP4, MOV, WebM) is also only known by its first bytes and keeps what the camera wrote into it, such as the location. Archives, web pages, SVG and programs are refused.
- One file is at most 8 MB and a message takes 8 files and 20 MB, with up to 256 MB of video on top. The cockpit keeps at most 6 GB of videos and 2 GB of everything else, so videos never leave a picture without room, and stores nothing with less than 5 GB of disk free.
- Files are in `cockpit-files` in the cockpit's state folder, mode 700, each 600, under a name the server makes from the time and the content's hash. The name a file had is only shown, with every unusual character replaced. Reading follows no link and refuses a file that changed.
- A file taken out of the box before it was in a message is deleted at once, with its stills and note (`dropFile`). A file that was in a message is made read only (400) and stays, because an agent may open it. After 30 days every file is deleted, sent or not. Only names of that shape are ever deleted.
- The browser gets a file back only as a picture (`attachedPicture`).

An agent cannot watch a video, so its line also names a note with 8 to 16 stills, taken where the picture changes and spread over the whole clip, and the words spoken in it with their times. `attach-video.ts` has them made by the `dictation.video` command (`extensions/dictation/README.md`), two videos at a time, from the moment the upload ends, and keeps them beside the video for as long, or the reason why there are none. Removing the video stops that work. The server does this because a phone cannot always decode a clip it did not record, cannot read out its sound, and loses the work when its page closes. A message waits two minutes at most for all of them together. Without the command, when it fails or when it is too slow, the video goes alone and its line tells the agent why.

Claude Code gets one line for each file at the end of the message, with its absolute path. For a lane on another machine, `attach-far.py` first writes a copy over the existing ssh to `~/.local/state/cockpit-files` there, with the same modes, disk check and 30 days. It deletes old copies at each delivery, and once a day when the cockpit asks. It checks each copy against its hash. The copy may take a minute plus the time its size needs at 4 Mbit/s. When it fails, the message is refused before it leaves. That machine needs only `python3`.

The session is checked before anything is copied and again before the message goes. Messages to one lane go in the order they were sent, so one waits while the files of the one before it are copied.

A BLD instance gets every file through its own `attachments` upload, which keeps it by that BLD instance's rules. Its history holds the pictures its agent looked at; the cockpit leaves their data out while it reads, so they cannot make a chat too large to open.

The pictures of an answer in the Inbox go the same way: `commentsOn` puts them on the computer of the lane that asked, and `answer` gives them to the BLD instance that asked. When the question could be an approval, also with scans off, the line of each picture tells the agent that it is not a yes or an approval.

Leaving a chat or reloading the page stops the files still on their way there. The chat then names them until something is written or attached.

A piece that gets no answer is sent again twice, sooner when the connection returns. It may take 10 seconds plus the time its size needs at 0.32 Mbit/s. After that the file stays in the message box as "Not uploaded" with "Try again", which goes on from the last piece that arrived, also after the cockpit restarted, for up to an hour. Send waits until it is uploaded or removed. A video does not hold up the files picked after it. A refusal is never sent again and says why.

A file never approves anything: a message marked as approval takes none, and the server refuses one that has them or a line in its text that names one.

Text on its way to the browser goes through `cut` or `cutDeep`, which hide the secrets they recognise (`lib/hide-secrets.shared.ts`) before shortening it. A bare random string with no known prefix or name beside it still shows.
