Approving with Face ID or Touch ID in the cockpit. A normal message or answer sends as before. A message marked as approval, an answer to a question open in a Claude Code terminal, and an answer to a question whose lane declared an approval open a box with exactly what will be signed, and one scan approves that one item. Nothing stays unlocked.

## What a scan proves

The scan is a passkey signature with user verification. What it signs is the hash of a statement: what is approved, for which question or session, on which host, the whole text, who approves, a single-use ID and an expiry (`statement.shared.ts`). The message commands make the statement and check the signature against a key only root can change. This extension decides nothing: a page or server that skips the box gets a refusal, not an approval.

A signature proves which text the device signed, not which text the page showed. The page rebuilds the hash from the text on screen and stops when it differs, which catches mistakes. It cannot catch a program that changes the page itself; that program still needs one real scan for each thing it gets approved.

## Setting it up

The checker is not in this repository. See [docs/bld/commands.md](../../docs/bld/commands.md) for its contract; until you have one, approvals work without a scan. With one, Settings, Approvals shows whether scans are on, the keys, and the commands that add or remove one. Run them in your own terminal: they need root, so that no agent can add a key. A copied command must start with exactly `/usr/bin/sudo /usr/local/libexec/fleet-confirm`, because a changed page could show another and a changed shell can hide another `sudo`. The checker serves the enrolment page itself, and you type the code that page shows, so a changed cockpit cannot put another key in place of yours. Until a key exists approvals work as before, without a scan. A key belongs to one site, `cockpit.address` when there is one, and the checker's own list names every page address that may use it. The page asks for the key by that site's name wherever it is open. On another address the browser allows that only when the site publishes the address at `/.well-known/webauthn` and the browser supports related origins (Safari 18 or later); otherwise the box names the address to open, and nothing is sent. Settings shows the command for another key only once scans are on, with the addresses from the checker.

`cockpit.fleetConfirm` names another checker by absolute path, for tests. It changes only what the page offers, never what the commands accept. The one thing it decides is whether an answer to a place's own BLD instance says what it does not approve, and whether a question that plainly asks for that is only linked, since no command checks those answers.

## Using it from another extension

- `ui.solid.tsx`: `ApprovalBox` takes `prepare` and `deliver`, and `expect`, the fields the statement must have. `useScans()` says whether approvals need a scan.
- `api.ts`: `ConfirmApi` reads what a command prepared, checks the shape of a proof before a command gets it, gives the sentence for a refusal, and says whether an approval needs a scan now. Anything but a clear "off" counts as on.

Keep the proof in memory: never in `localStorage`, a draft, a log or a trace. An extension whose actions carry one exports `traceSealed`.

## Files

`flow.web.ts` is the order of one approval: prepare, compare, scan, send. `scan.web.ts` asks the browser, within the tap, because Safari refuses otherwise. `box.solid.tsx` draws it, `keys.solid.tsx` is the Settings section, and `replies.ts` reads the commands. `test/e2e` runs it in Chromium with a virtual authenticator and a stand-in that checks every signature.
