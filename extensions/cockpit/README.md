The parts every cockpit extension shares: the places it can show, who may use it, the live lanes of each place, and the page points its screens plug into. The cockpit is one signed-in window on work led by Claude Code, Codex or Pi Durable agents. It watches: reading never starts, resumes, attaches to or changes a session, and never calls a model.

It is off by default. Enable `cockpit-frame` in the project settings of the instance that serves the cockpit; that turns on this extension and the screens with it.

## Settings

Under `cockpit` in the project's `.ultimate/settings.json`:

```json
{
  "defaultSurface": "cockpit",
  "extensions": { "enable": ["tailscale", "cockpit-frame"] },
  "port": 4770,
  "tailscale": { "port": 8450 },
  "cockpit": {
    "owner": "you@example.com",
    "devices": ["100.64.0.2", "fd7a:115c:a1e0::2"],
    "address": "https://cockpit.example.com",
    "places": [
      {
        "id": "my-app",
        "title": "My App",
        "color": "#7341ce",
        "lanes": ["my-app"],
        "ultimate": 4749,
        "repo": "/home/you/projects/my-app",
        "app": "https://my-app.example.com",
        "prototypes": ["My App"]
      },
      {
        "id": "tools",
        "title": "Tools",
        "color": "#2f7d5b",
        "tool": true,
        "lanes": ["tools"]
      }
    ]
  }
}
```

- `owner`: the one login that may read or act. Without it every request is refused. `"local": true` also accepts a request without a login, for a test server on loopback only.
- `devices`: the tailnet addresses of the owner's own devices, such as a phone and a laptop, both the IPv4 and the IPv6 address of each (`tailscale ip` on the device). Over Tailscale the whole server refuses any other address: its pages, live feed, general routes and the actions of every extension, not only the cockpit's own. The answer (403) names the setting to correct, or with `bld` set says to run `bld phone add` or `bld setup` on the computer; a file that cannot be read, or has no `cockpit` part, refuses too; nobody gets in over Tailscale until it is right, while direct requests on this machine still do. The file is read for each request, so a change needs no restart, and an event stream that is already open is asked again at a change and every 15 seconds: it ends when its device may no longer come in. Never list a machine that runs agents, this one included: a program there gets the owner's real login just by opening the cockpit's address.
- `address`: the cockpit's public address, when an ingress serves one ([below](#the-public-address)). Without it only Tailscale opens the cockpit.
- `port` and `tailscale.port`: this server's fixed loopback port and the HTTPS port [an administrator published](../tailscale/README.md#an-address-an-administrator-published) for it, so that the server needs no Tailscale operator rights.
- `laneNames`: optional, beside `places`: what a lane is called on screen instead of its own name, like `{ "my-app": "app" }`. Mail, links and settings keep the lane's own name.
- `leadName`: optional, beside `places`: what the cockpit calls every place's `@ultimate` until the user names it in Settings → Lead agent, and again when they save an empty name there. While neither gives a name and `bld` is set, each `@ultimate` has the name of its lane in `bld`, found by the folder of the place, or else by its port.
- `lanes`: the project names in the lane feed that belong to the place, and the mailbox of its `@ultimate`, so that its questions are found. A lane of a project no place names shows under Other.
- `tool`: true for a place that is only its lanes and Plans. It has no Designs.
- `ultimate`: the loopback port of the place's own BLD instance, when it has one. Its `@ultimate` is then a lane like any other, and the sidebar shows what it has in flight and landed.
- `repo`: where the place's docs and design system are read from, at its committed HEAD. A place with `ultimate` needs it, because the project on the port must be this one. When two places have a project of the same name, a lane belongs to the one with exactly the lane's folder. A lane whose folder is neither shows under the first of them.
- `app`: optional, the https address where you open the place's own BLD instance, the one on its `ultimate` port: only the origin, with a port if it needs one. The project menu, the chats of that BLD instance and the questions it must answer itself then link there, in a new tab. Without it there is no such link, except on questions when that BLD instance is on this machine's tailnet name. The links are `/?conversation=<id>` and `&message=<id>`, so a sign-in page in front of it must return to the full address, query included; one that returns to `/` loses the conversation and the question.
- `laneList`: the absolute path of the command that lists the lanes, `~/.local/bin/fleet-lanes` without it ([lanes](#lanes)). It must be a regular file of this user that nobody else can write.
- `laneChat`: optional, the absolute path of a program that reads the chats of lanes on another machine ([reading](../cockpit-lane/README.md)). It must be a regular file of this user that nobody else can write. Without it the cockpit reads them over its own ssh.
- `helpCommands`: optional: the commands an error tells you to run, when yours are called something else. The defaults are `{ "check": "bld check", "answersOn": "bld answers on" }`: what checks the lane list, and what switches on answers to Claude Code from the window. They are only shown, never run.
- `laneMessage`: the absolute path of the command that sends to Claude Code and Codex ([sending](../cockpit-lane/README.md#sending)). Without it their chats are read only.
- `bld`: optional, the absolute path of the program `bld`, which carries messages between lanes. It turns on [Agent to agent](../cockpit-messages/README.md), the second tab of the Inbox.
- `prototypes`: the project names in the prototype catalogue that belong to the place.

The server must admit only the owner, because its own `@ultimate` has a shell. The cockpit therefore does not start while `tailscale.allow` in `~/.ultimate/settings.json` names anyone but `owner`. It checks this only when it starts, so restart after changing that list. It also starts only on Linux, where the [tailscale](../tailscale/README.md#security) extension can check that a login really came from Tailscale, or on a Mac with [paired devices](#paired-devices); `"local": true` lifts this for a test server. None of this stops a program running as the server's own user from editing these settings or the code.

## The public address

`public-address.ts` admits the owner at `cockpit.address`, for an ingress on the same machine that signs people in. A tailnet login belongs to a machine, so every program on it has it; that is why `devices` lists addresses. Here the login belongs to a browser: the ingress lets in only one that root approved and that then signed in with a passkey, so no address is needed. All of this must hold for each request:

- It names this address as its host, and as its origin when it has one.
- It carries the assertion header (`header` below) the gate signed for this address less than 10 seconds ago. The public key is `/etc/cockpit-ingress/assertion-public.pem`, which root alone may change, up to `/`. The path is not a setting.
- That assertion names your ingress and you (`issuer` and `name` below). One that is signed right but names others is refused with a notice that shows both.
- Its connection comes from one of the `services` below, by cgroup, as [tailscale](../tailscale/README.md#security) checks `tailscaled`. An assertion that another program got hold of is refused.

These names come from `/etc/cockpit-ingress/sign-in.json`, not from the settings, because an agent can edit those. Like the key it is refused unless root alone may change it, up to `/`. It gives these four and nothing else, or the address stays shut with a notice. Without the file the values shown here count, and a notice says so:

```json
{
  "header": "x-cockpit-assertion",
  "issuer": "cockpit-ingress",
  "name": "owner",
  "services": ["caddy.service", "cockpit-auth.service"]
}
```

`issuer` and `name` are the `iss` and `sub` your ingress signs. Your ingress must replace the header on every request it passes on. `services` are system services by their plain name; name only the ones that pass requests on, and never one that runs agents.

An open page gets text until its stream ends. The server asks again for each open stream what it asks for a new request: when its settings change, and every 15 seconds. So it ends:

- for a device taken out of `devices`, at once, and within 30 seconds at the longest;
- here, when `address` no longer names this address, within the same time. A sign-in that ended at the ingress is noticed within 5 minutes: this server ends each stream here by then, and the page connects again and needs a sign-in. An ingress that cuts streams sooner makes that time shorter;
- for a [paired device](#paired-devices), within about 35 seconds of `bld phone remove`, or up to about 50 when `bld` answers slowly.

When the settings, Tailscale or `bld` cannot be asked, the page ends too and comes back by itself when they can. What a page already shows stays on its screen.

A known limit: when the settings change twice within a moment, or the project's folder is renamed away and back, the server can miss the last change. A listed device may then stay refused until the settings are saved once more or the server restarts. Nobody who is not listed gets in by it.

`write` still refuses what labels itself as an agent's or an app's. The key and the names are read at the start, so restart after changing them. The device check stays when the cockpit refuses to start, such as over `tailscale.allow`; when the cockpit is on but its code cannot be loaded, every device is refused until it loads. Turning the cockpit off while the server runs also refuses every device, and so does a later start without it: a server that had the cockpit on once keeps the empty file `~/.ultimate/projects/<name>/cockpit-was-on`, and while that file is there, or `ULTIMATE_BLD` is set, no device gets in until the cockpit has loaded. So a missing or damaged settings file opens nothing, and putting it back lets the listed devices in without a restart. If you turned the cockpit off on purpose, delete that file and restart, without `ULTIMATE_BLD` if that is set; the server then serves devices without this check. Three cases stay open when Tailscale is on in `~/.ultimate/settings.json`: the settings file is already missing at the very first start of this version, that file could not be written, which the log says, or it was deleted, alone or with its folder. A program with root, or one that changes this server's own code, can still pose as the owner, as over Tailscale. While this server restarts, any program on the machine can take its port and receive the owner's requests or answer them with its own page, also as over Tailscale, unless [a socket unit holds the port](../../docs/running.md#running-the-server).

## Paired devices

On a Mac a local program can claim the owner's Tailscale login, so a server started with `ULTIMATE_REQUIRE_GATE=1` in its environment opens nothing to the login alone. A Mac needs this. Do not set it on Linux yet: there `bld phone add` gives no code, so the window would be shut to everybody. `ULTIMATE_BLD` is the absolute path of the `bld` it asks; without one that runs, nothing opens and the terminal says why. Both come only from the environment the service starts with, because agents can edit settings. `pairing/gate.ts` sees every request this server admits, after the login and `devices`, before any page, route, stream or file:

- Without a vouched login it answers 403. That includes direct loopback requests, so commands, previews and other programs on this machine cannot use this server at all.
- Without the cookie of a paired device it answers 401: a page that asks for the code of `bld phone add` to a browser, one line of text to anything else.
- The code goes to `bld phone pair`, which returns a secret for this one address, host and port. It becomes the cookie: `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`, until 30 days after its last use. `bld` keeps only its hash, and counts the wrong codes.
- `bld phone verify` checks the cookie; its answer counts for at most 20 seconds, and open streams are checked every 15. So `bld phone remove` shuts a device out within about 35 seconds, or up to about 50 when `bld` answers slowly. Each check counts as a use, so a device whose page stays open never reaches the 30 days. When `bld` does not answer, nobody gets in; the next request asks again. At most four unknown cookies are checked at once; 40 more wait in line for up to five seconds, and the rest get a 503. At most two codes are tried at once; any other is told at once to try again, without a line. A device that was paired before never waits: this server keeps a hash of its cookie in `paired-devices.json`, only to skip that line, and `bld` still decides.

A page on an iPhone's Home Screen may keep its own cookies: pair in Safari, add the page, then pair once more inside it. A browser sends a cookie to every port of a host, so serve nothing else from this machine's tailnet name: a link to another port there, once opened, hands over the cookie. Pages embed nothing from another origin, and a remote picture in a chat is a button that opens it in a new tab. While the cockpit's code cannot be loaded, reloads or is turned off, the server refuses every request.

Pairing keeps out other devices, and programs that only talk to the port. It does not stop a hostile program that runs as your own user and changes `bld`'s files.

An ordinary stop or restart keeps the port until the address in Tailscale is gone, so no other program gets what your phone sends. That does not hold when the window crashes, is killed (`kill -9`), takes more than 10 seconds to close, or when Tailscale does not take the address away: then the address can stay while the port is free. Any program on this computer, also one of another account, can take the port then, receive a phone's cookie and use it, or show the phone a false page.

After such a theft, removing the phone is not enough, because a false page can leave something behind in its browser. Do all of this:

1. Stop that program, and take the address away with the `tailscale serve … off` line for its port.
2. Run `bld phone remove` for every device.
3. On each phone, delete the app from the Home Screen and the website data of this address.
4. Start the window again and pair each phone anew. A new HTTPS port is safest, because a browser treats it as another site.

Nothing on this machine is let through without the cookie, so with pairing on these get a 403 from this server: `launcher` (it cannot see this server as ready, restart it or send it a prompt), another BLD instance's remote calls and lane chats that name this server, the `browser` tool on this server's own address, `scripts/restart-status.ts`, and any `curl` to its actions. The supervisor reads the process, not the address, and goes on working. `launcher` starts and hard-restarts nothing, and `instance` starts no preview: their agents would answer on an open local port, to any account of this machine. Both name the command that starts it in a terminal.

The first start with the switch leaves a folder `only-paired-devices` in this BLD instance's state directory (`~/.ultimate/projects/<name>`) and one in the project's own `.ultimate/`, where every start of that project looks, whatever its state directory. While one of them is there, no start works without the switch: not a hard restart, a wake or a preview by another BLD instance, not a service that lost its environment, not a command in a terminal. Git ignores the folder, so it is not committed and stays after `git clean -fd`. So a clone or another worktree starts without pairing, and so does this project with a new state directory after `git clean -fdx`. A start with the switch is refused while the same project is already open without it, and names that process. It looks in the project's usual state directory; one that runs on a state directory of its own, such as a preview, it cannot see, so stop those yourself. `ULTIMATE_REQUIRE_GATE=0` does not lift it, because a program hands its environment to what it starts. To switch pairing off on purpose, stop this BLD instance, take the switch out of its service, delete both folders, and start it. Agents that run as your own user can delete them too, as they can change `bld`'s files; they guard against a start that forgets the switch, not against agents.

`bld` reads some of these words, so change them only together with it: it asks a window `GET /api/bld-asks`, a path that does not exist, and takes the 403 `Open this at its https address, on a paired device.` as shut and the 404 `{"error":"Unknown endpoint"}` as open. In a window's log it looks for the beginnings of the three refusals to start. `test/pairing.test.ts` holds them all.

## Lanes

`feed.ts` runs the `laneList` command with `--json`, once for all readers and at most every 15 seconds. It reads both the current output and the older one without pull requests, parents and worker counts; what the output does not say stays unknown. When a host is stale or the command fails, the last lanes stay, marked stale. The first stale reading after a gap is only the feed's own cache, so it says `checking` and is read again 2.5 seconds later; the screens mark a lane as last known only when that reading is stale too. When another host is still fresh, a stale one is also `off`: the lane list then says "no answer" on its lanes, with when it was last seen on a line above them, and its cards say that it does not answer. The host the cockpit runs on is never `off`, as long as the feed gives its name in full or shortened at a dot or hyphen; another host with such a name is taken for it. When the command fails, only a host that was already `off` stays so. A Claude Code lane may carry `session_id`, its full session ID, by which its chat is opened, and `pid`, the process that runs it there. Their tmux session, session ID, process ID, project folder and Codex thread stay in server memory only: use them to read, and refuse to send until the host is fresh again. A lane is `closable` when the feed says nothing holds it open (`held` is null), its host is fresh and it is not a main lane; a feed without `held` makes none closable. A lane is `deaf` when the feed gives a `deaf_reason`, with `deaf_since` as its time: it takes no messages from other lanes now. Only `bld` writes these two; a reason this cockpit does not know still counts, and points to `bld check`. An old reading makes no lane deaf. `last_activity` does not say when a wait began: `bld` gives the last prompt or end of a turn there, and `fleet-lanes` falls back to other times when a session file does not date its state. So never tell two waits apart by it. A lane is `silent` when it has been idle for 10 minutes over unread mail at least an hour old (`mail.since`), or when the message command does not know its session (`hook` is false); a stale host or a feed without these two makes none silent. Only the Inbox shows it.

## The main lane

The Agent page opens on the place's main lane: the one the owner chose, saved on the server (`mains.ts`) for every device. Nothing else picks or changes it. Until one is chosen the page asks for it, or opens the only lane that is not closed. When the chosen lane ends, the page says so and keeps its conversation, read from the last session `seen` recorded.

## When a place was last active

`active.ts` keeps, in one durable document, when each place was last active: the newest activity of any of its lanes, noted whenever its lanes are read, and of its own BLD instance, which `cockpit-lane` reports through `activeAt`. It is written only when it moves by a minute or more, so it survives a closed lane and a restart. A time in the future is ignored. `places` and `lanes` answer with it as `active`; the project menu sorts by it and colours a project whose `active` is newer than its `looked`.

## Other

While some lane belongs to no place, the last place in the list is Other, with exactly those lanes; it has no Plans and no Designs. A place of your own with the id `other` takes them instead, with its title and colour.

## Added places

A project started from [New lane](../cockpit-lane/README.md#starting-a-lane) that no place names gets one through `addPlace`: its name, its colour and its lanes, nothing else. `added.ts` keeps them in one durable document and never writes the settings. A place in the settings with the same id or lane wins, so add it there to give it a title, docs or its own BLD instance.

## What was seen

`seen.ts` keeps, in one durable document, how far each lane's chat was read and when each place was last looked at, for all devices together. `markSeen` only moves a mark forward. The marks are times of messages, never of a device's clock. Everything from before the document's first start counts as seen. Writing a mark drops those of removed places and all but the newest 100 of a place.

A lane's `unseen` counts the answers after its mark. `cockpit-lane` reports the answers in each chat page it reads anyway through `answered`; the newest 10 of each lane stay in memory. After a restart a lane has no `unseen` until its chat is read again: unknown, not zero.

## Contracts

`refs.ts` holds the places, lanes and workers the browser reads; `api.ts` the server service, whose `admit` every private cockpit action calls first; `ui.solid.tsx` the pages and the navigation between them.
