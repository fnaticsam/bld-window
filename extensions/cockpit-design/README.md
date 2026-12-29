The Designs page: a card for the tokens and one for the documents of a place's design system, then all designs (the prototypes of the record) with their full history, on one overview; on a phone the prototypes come first. The Plans page shows a place's plan, its documents, a search and a reader.

Everything but the plan comes from committed Git objects: no checkout, no fetch and no request to another site.

## Settings

Under `cockpit` in the project's `.ultimate/settings.json`:

- `catalogue`: the absolute path of the clone that holds `catalog/prototypes.json` on `origin/main`. Without it the page says so.
- `prototypeRepos`: the clones that hold prototype pages, by the name the catalogue gives them, such as `{ "my-app": "/home/you/projects/my-app" }`. The catalogue's own clone and each place's `repo` are known by their folder name.
- `tokenFiles`: the CSS file with a place's design tokens, by place, such as `{ "my-app": "design/tokens.css" }`. Needed only when several files could be it.
- `plans`: the extension of a place's own BLD instance that reads its plan, by place, such as `{ "my-app": { "extension": "my-plan" } }`. An optional `walkthrough` adds a card at the top: `heading`, `title`, `about`, and `earlier`, the name of a link to the document at `path`. A place without one shows the documents of its `repo`.
- `documentLists`: the JSON file in a place's `repo` that lists its documents, by place, such as `{ "my-app": "docs/groups.json" }`: `groups`, each with a `name` and the ids of its `docs`, and `docs`, the `name` and `about` of each id. An id is a document's path under `docs/`, without its `.md`. Only listed documents show then.
- `designPhotos`: a committed JPEG of up to 512 KB for the Design card and the glass samples, by place, such as `{ "my-app": "docs/photos/home.jpg" }`. A `CREDITS.md` in its folder or one above must have a table row with its file name in backticks, then title, author, licence and source; the page shows that credit. Without a photo the card shows the prototype's own picture.

## The Plans page

Its address, settings and files keep the name `docs`, so old links still open.

- With `plans`, the page asks that extension's read-only actions `roadmap`, `journey`, `catalog`, `search`, `read` and `delivery` through `cockpit-lane`. The cockpit never runs the extension's code, and checks the shape of each answer. All open pages share one read, for just under a minute. When a read fails, the last answer stays with its time and the reason.
- "What … is doing" has up to three groups: Working now, Up next (the lead's own to-dos and open design decisions) and Just finished. On a phone it shows three rows until Show more.
- Running work and to-dos come over the connection `cockpit-lane` already keeps. A to-do or decision opens the Inbox when a question there names it, and otherwise the place's `@ultimate`.
- Without `plans`, the page lists what `documentLists` names, or `README.md` and `docs/`, at the committed HEAD. There are no phases and no progress.
- A document is untrusted: its HTML and pictures become text, links to other listed documents open here, and any other relative link, or one to this machine or the cockpit's own address, is only text. This runs in a worker that is stopped after 2 seconds; a part it cannot finish shows as plain text, with the reason.
- Secrets are hidden across the whole document before it is listed, searched or cut into parts.
- A document over 1 MB is left out, and so is what does not fit in 8 MB, 2,000 documents or 200,000 lines. The page names what it left out.

## The cards

A card shows only what the project really has; one with nothing behind it is left out. What could not be read is said under the cards, with its fix.

- **Tokens**: the custom properties the token file defines on its root, under the headings of its own comments, or by kind without them. `tokens.ts` lets a value through only when it is one plain CSS value: known functions, no address, nothing that loads or ends the declaration. The names of the others are listed. In the page every token gets the prefix `--ds-`, so none replaces a colour of the cockpit.
- **Documents**: the project's design document, and its other design documents, which open in Plans.
- **Design**: the newest prototype the record keeps in the folder that holds the token file, or else the place's newest one with a saved page. It opens in the frame below.

## Which page is a version's own

- `… (first commit)` is read at the commit that added its path, `… (last change)` at the last one that touched it, and only when that commit's day is the day in the catalogue.
- A version listed in `versions.json` is the page file it names, or else `index.html` at the commit that first listed it as the newest.
- A version with a `page` in the catalogue, `<repo>@<full commit>:<path>`, is that file at that commit and nothing else. The clone must have the commit. Without the commit, `<repo>:<path>`, it is a copy kept on that repository's `origin/main`.
- Anything else has no page, and the page says why. A newer page is never shown in its place.

## Reading the record

Looking up the page of every version takes seconds, so nobody waits for it: the list comes from the catalogue at once, and the pages follow. After that the last list is shown while a newer one is read, at most every 15 seconds and only while a page asks. Versions in a repository that did not change are not looked up again.

## Pictures

Each card shows a still picture of the page it opens at. A command draws them in advance; the page never waits for it, and a card without a picture has only its words:

```sh
ULTIMATE_CHROMIUM=/path/to/chrome node extensions/cockpit-design/draw.ts /path/to/cockpit/project
```

Run it after the clones are fetched, from the job that fetches them or a timer, as the user the cockpit runs as:

```ini
[Service]
Type=oneshot
WorkingDirectory=%h/ultimate
Environment=ULTIMATE_CHROMIUM=/path/to/chrome
ExecStart=/path/to/node extensions/cockpit-design/draw.ts %h/projects/cockpit
```

- It reads the same trusted project settings as the cockpit. `ULTIMATE_HOME` and `ULTIMATE_USER_HOME` must be set as they are for the cockpit, or for neither.
- It also makes smaller copies of the large photos the pages use, 1280 px for a desktop and 800 px for a phone, in `cockpit-photos` beside the pictures. A page opens with the copies there are and the saved photos otherwise.
- Pictures are JPEGs of 600 by 380 px in `cockpit-pictures` in the cockpit's state folder, readable by its user only. The page gets them through the `picture` action, which admits only the owner.
- A picture is named by the Git object of its page, with a hash of the other saved files the page uses. A page that changes gets a new picture, and one that does not is never drawn again. Delete a file to have it drawn again.
- A page that draws nothing leaves a `.blank` file, so it is not tried again. One that fails is named in the output, the command ends with 1, and the next run tries it again.
- Every page has its own Chromium, with its sandbox on, in its own transient systemd unit: no network, 2 GB of memory and 30 seconds, after which the unit is killed. Inside it the page is framed as below. It needs Linux with a systemd user manager, and a Chromium that may use its sandbox.

## The frame

A prototype page is untrusted. It runs in a sandboxed frame with scripts only, inside a second frame whose policy lets it load nothing, so it has no access to this page, no network, and nowhere to navigate to. `page-runtime.ts` serves it the files saved with the page. A page that needs scripts from the web, or `eval`, does not run here; a script that only counts visits (`data-website-id`) is left out.

No content security policy covers WebRTC, which could still reach the network. `page-confine.ts` runs before anything of the page and removes it. A frame the page makes would have it again, so Trusted Types send all markup and script addresses through `confine`: a frame written in markup is made inert, one made in a script starts with `confine` too, and `javascript:` addresses are refused. In a browser without Trusted Types only the page itself loses WebRTC, not a frame it makes.
