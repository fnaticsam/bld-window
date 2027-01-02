# bld window

The bld window shows your Claude Code sessions in one place and lets you answer their questions from your phone.

On a Linux computer or Mac that stays on, agents keep working after you close your terminal. Tap an answer in the Inbox.

Pi Durable agents come with bld. On the command line they are called `ultimate`. You can see local Codex lanes here and write to them in Codex itself.

**Early version.** Nobody outside the project has audited its security. Read what setup shows you before you say yes.

- **Tested:** setup, restart and removal on fresh virtual Linux machines with a simulated phone, and one try by the owner on a virtual Mac with a real iPhone.
- **Alerts on an iPhone:** they failed in that try. After a repair, a test alert arrived once on the owner's iPhone, from their own copy with the same alert code. This public version has not been tried for it.
- **Known problem:** after a restart, bld did not open on the phone in the first moments. The cause is unknown.

[What was tested](https://github.com/fnaticsam/bld/blob/main/docs/limits.md#how-far-it-is-tested)

## Start with bld

The [bld program](https://github.com/fnaticsam/bld) sets up the window, starts agents and carries messages between them.

Start with Git and Python 3.9 or newer. On a Mac, use Terminal on the Mac itself.

```sh
git clone https://github.com/fnaticsam/bld
cd bld
./bld check
```

Follow the instructions for Node 26, pnpm 10 or newer and tmux 3.2 or newer. Sign in to Claude Code. Pi Durable agents need Git 2.54 or newer. Use the same Tailscale account on both devices.

```sh
./bld setup
```

Setup shows every change in the terminal before you approve it. Run `bld undo` to remove bld. [Connect your phone](https://github.com/fnaticsam/bld/blob/main/docs/start.md). On a Mac, run `bld phone add` for the pairing code.

Optional skills include [Grill Me](https://github.com/fnaticsam/bld/blob/main/skills/grill-me/SKILL.md), [Quiet UI](https://github.com/fnaticsam/bld/blob/main/skills/quiet-ui/SKILL.md) and [Feedback](https://github.com/fnaticsam/bld/blob/main/skills/proto-feedback-kit/skills/proto-feedback/SKILL.md).

## Access

The window is for one person. Only devices you let in can open it over your own Tailscale network. No public address. No account with us.

- **Claude Code.** Your phone can read immediately. It can answer only after you say yes in a terminal. Approve during setup or run `bld answers on`. For a joined computer, run `bld join` there.
- **Pi Durable agents** have no such switch. A device you let in can answer them, write to them and pause them immediately.

[Several computers](https://github.com/fnaticsam/bld/blob/main/docs/computers.md) can share one window for Claude Code.

## Window code

This repository holds BLD's window and its built-in Pi Durable agent code.

[MIT license](LICENSE) · [NOTICE](NOTICE) · [Report a BLD problem](https://github.com/fnaticsam/bld/issues)

- [Running and developing the window](docs/running.md), [settings and project trust](docs/settings.md), and [how conversations are stored](docs/durability.md).
- [How work is organised](extensions/lineage/README.md), [worktrees and landing](docs/worktrees.md), and [subagents](docs/subagents.md).
- [Extension development](extensions/README.md), [surfaces](docs/extensions/surfaces.md), and [BLD command contracts](docs/bld/commands.md).
- [Claude Code provider setup and limits](extensions/claude-code/README.md), [model families and logins](extensions/models/README.md), and [browser tools](extensions/browser/README.md).
