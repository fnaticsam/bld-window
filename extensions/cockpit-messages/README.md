What lanes write to each other, as a feed to read along: the quiet second tab of the Inbox, "Agent to agent". The messages come from `bld`, a program that carries them between Claude Code, Codex and Pi Durable lanes on one computer. It only reads: nothing here sends, wakes a lane or marks a message as read. The tab never has a badge, a count or a dot, and a message between lanes never alerts the phone.

`cockpit-lane` turns this extension on. The tab and its feed exist only while `cockpit.bld` names the program:

```json
{ "cockpit": { "bld": "/home/you/bld/bld" } }
```

It must be an absolute path to a regular file of the server's user that nobody else can write, as for `cockpit.laneMessage`; anything else is not run, and the feed says why.

## What it shows

- Each message, newest first and all projects together: who wrote to whom, when, and up to three lines of it. Each earlier day has its date above it, and a message that involves another project carries that project's colour and name. One that did not arrive says so; whether it still waits stands in the opened thread. A tap opens the whole thread at that message. On a computer it stands beside the feed, the newest until you open one.
- Who speaks is what `bld` stored. Words are called yours only when it says so: your own message, or your answer to a lane's question. Words you passed on carry the lane they come from. A sender this page does not know counts as another lane. What is yours also has a sign of its own, a person or the arrow of words passed on, which no lane can put before its name; and a lane whose name begins with "you" is written as `lane "You"`.
- A lane is found by the ID `bld` gives it, which is the one in the lane list, and a place's own BLD instance by its folder, never by a name. A lane the cockpit does not show has its name and no link. Two lanes with one name also show their folder.
- On top stands each lane that takes no messages now, the open project's first; it opens to since when, why and what helps. A closed lane, or one that was started without `bld`, is named only while a message waits for it. The sidebar and the chats do not repeat it. A lane that is only busy is not one of them: its message says that the lane will see it after this step, if `bld` lists that lane; otherwise it only waits.
- The list holds the newest 200 messages that `bld` gives, and says so when it is full; a thread that is not among them says that too. How long a message is kept or waits is up to `bld`; a last day shows only on a message that brings one. Your own words are for one session: when that one ended before it took them, the message says so, once the lane list was read after it was sent.

## When something is off

An empty page says why. `bld health --json` lists the parts `lanes`, `messages` and `answers`; for one that is off or broken, its words and its one fix stand where the empty lane list, the empty feed or an Inbox without questions would say nothing. They are the words of `bld`, shown as they are. If `bld` itself cannot run, that reason stands there. Above a list that is not empty, only what is broken with `messages` stands as a quiet line, without what a line about the same lane there already says, and that `bld` could not list its lanes. The other screens ask through `OrHealth` of `cockpit`, so without this extension they stay as they are.

The part `messages` may carry a `note`, one sentence that always holds for its messages, such as that nobody checks who wrote them. It stands above the feed and above an opened thread, always in sight, whatever the state. `bld` itself sends none. The note comes with the messages and is the last one given; until `bld` has said whether there is one, the feed says that this is not known. It is kept by the path of the program: another program put at the same path has the old note until its own `health` answers, so give a new version a new path, or restart the server after the swap.

While answers from here are on, the last line of the feed says since when and until when, in the words of `bld`, so that nobody can switch them on unseen. When that cannot be read, the line says so.

## Reading `bld`

`bld.ts` runs `bld messages --json` and `bld health --json`, and `bld lanes --json` when the server starts, every 15 seconds behind an open feed or chat and for a lane that is paused at a check, and for the chat of a lane that has ended, directly, one run at a time for all pages together, and again 2.5 seconds after it ended at the earliest. Secrets are hidden as in chats. The page gets the first 600 characters of each message and the whole text of the thread that is open; a chat gets only your own words to its lane, never what lanes wrote. What cannot be read gives a reason with its fix, never an empty list.
