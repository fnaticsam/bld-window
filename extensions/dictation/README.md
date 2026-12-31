Dictation: a mic button in every prompt box records speech and puts its transcript into that box at the cursor, unsent.

## How it works

- **Click the mic to start or stop.** On touch or pen, hold the mic or tap to toggle, depending on the Talk mode.
  While recording the button becomes Cancel, an elapsed clock and Stop, and the box's bottom hairline shows the
  live voice level. Stop transcribes and inserts at the cursor with spaces as needed, never sending on its own.
  Escape cancels, ahead of any shortcut (`holdEscape`), and a held Escape cancels nothing more. Recordings stop
  themselves after 5 minutes.
- **Words are not lost with the box or the connection** (`recordings.web.ts`). Leaving the box while recording stops the
  recording and writes it down. The words go to the draft the recording began in, also when its box is gone. The page
  keeps the recording until its words have arrived: it is sent again twice after a lost connection, then the box shows
  why it failed, with Try again and a button that deletes it, also after leaving the box and coming back. Reloading the
  page loses a recording whose words have not arrived.
- **Talk shortcut** (Ctrl/⌘+Shift+Space by default) goes to the focused prompt box. With none focused, it targets
  the main composer unless an extension registered another target with `setFallback`. Dictation registers the shortcut
  with the page and listens for the key's release on `window` for hold-to-talk. The SDK's `DictationShortcut` point
  gives the main composer's placeholder the gesture and keys; a phone names only the gesture. The cog next to any mic
  (the cockpit on a phone leaves it out)
  changes the page-wide shortcut (refusing a chord a command already uses, and naming that command), Hold/Tap mode
  (Tap by default) and **Sound cues** (on by default): a soft rising tone when recording starts and a falling one when
  it stops (`lib/cues.web.ts`). All three live under `dictation` in `~/.ultimate/settings.json` (`talk`, `shortcut`,
  `cues`), so every project on the machine shares them. The `settings` action reads them with the defaults filled in
  and `setSettings` writes a change.
- **Recording** uses `MediaRecorder`: `audio/webm` (Opus) in Chrome and Firefox, `audio/mp4` in Safari, including the
  installed iOS home-screen app. Prompt boxes share one microphone, released after each recording by default.
  The microphone needs a secure page: the tailnet URL or localhost.
- **Transcription** is the `transcribe` action (`{ audio: base64, mimeType }` → `{ text }`), which posts the audio to
  OpenAI's documented `https://api.openai.com/v1/audio/transcriptions` with `gpt-4o-mini-transcribe`
  (`openaiTranscribe` in `lib/openai.ts` is the one place that knows the endpoint). Recordings up to 8 MB are accepted.
  `transcribe` in `lib/transcribe.ts` picks the transcriber for both whole recordings and streaming segments.
- **Local transcriber:** with `"dictation": { "command": "my-transcriber --flag" }` in `~/.ultimate/settings.json`,
  every transcription writes the recording to a temp file and runs `sh -c '<command> "$1"'` with its path as the
  last argument, so the path is quoted and the command can carry flags or quotes of its own. The trimmed stdout is the
  transcript. The file keeps the browser's format (`recording.webm` with Opus, `recording.mp4` from Safari) and is
  never converted: the command reads what it gets. It runs on the machine hosting BLD, not the one with the
  microphone, and its temp folder is removed afterwards. A non-zero exit (with its stderr), empty output or 120 s
  without an answer fails the take with that reason; there is no fallback to OpenAI, and no key is needed. The cog's
  hint points the user at @ultimate to set it up. Errors do not repeat the command.
- **Speech to text on this computer:** `hear.py` is such a command. It runs faster-whisper on the processor: free, no
  key, and the sound stays here. It needs Linux on x86-64, Python 3.14 and about 900 MB of disk. `hear.txt` pins every
  package by its hash, for that Python and processor only:

  ```sh
  python3 -m venv ~/.local/share/ultimate-hear/venv
  ~/.local/share/ultimate-hear/venv/bin/pip install --require-hashes --only-binary=:all: -r extensions/dictation/hear.txt
  ~/.local/share/ultimate-hear/venv/bin/python -I extensions/dictation/hear.py --models ~/.local/share/ultimate-hear/models --fetch
  ```

  Then, with full paths, in `~/.ultimate/settings.json`:

  ```json
  {
    "dictation": {
      "command": "/home/you/.local/share/ultimate-hear/venv/bin/python -I /path/to/ultimate/extensions/dictation/hear.py --models /home/you/.local/share/ultimate-hear/models",
      "video": "/home/you/.local/share/ultimate-hear/venv/bin/python -I /path/to/ultimate/extensions/dictation/hear.py --models /home/you/.local/share/ultimate-hear/models --video"
    }
  }
  ```

  Only `--fetch` uses the network. The model is `small`, which hears the language by itself; `--model base` is about
  three times faster and makes more mistakes (give the same name to `--fetch`). Both are pinned to one revision. Loading a model takes about a second, so the first clip starts a helper that keeps it in
  memory (about 600 MB), uses 8 threads at low priority and ends after 10 minutes without work. It listens on a socket
  in a folder only this user can open and answers no other user. A changed `hear.py` starts a new one.

  Sound is read and written down a minute at a time, cut where it is quietest. It stops after 30 minutes of sound, 110
  seconds of work for a recording or 150 for a video, and says where: in brackets after a recording's words, as `until`
  for a video. The helper can use at most 3 GB of memory and each `--video` process 2 GB, so a bad file ends one of them
  and not the server. Work whose caller has gone is dropped.

- **`dictation.video`** is the command for videos sent to a cockpit lane. It gets the video's path and an empty folder,
  writes up to 16 JPEG stills there (`0.jpg`, `1.jpg`, …, at most 2000 pixels) and prints
  `{ "seconds": 12.5, "stills": [{ "at": 1.2, "file": "0.jpg" }], "words": [{ "at": 0, "text": "…" }], "until": null }`,
  where `until` is the second at which it stopped writing down words, if it did.
- **Stream words:** a switch in the cog, off by default (`"dictation": { "streaming": true }`). While
  recording, an AudioWorklet on the meter's audio graph hands raw samples to a pause detector (`segmenter.web.ts`):
  after `pauseMs` of silence (700 by default, set only in the file) following at least 0.5 s of voice, the samples
  since the last cut become a 16 kHz WAV, sent with the take's id and its index to the `segment` action. The
  `MediaRecorder` keeps recording the whole take as before. The words heard so far show in segment order
  (`stream.web.ts`, a pure reducer, so a slow segment still lands at its spot) as muted text after the draft, with a
  small spinner while a segment or the final pass is out. They are drawn over the box (the Dictation point's
  `preview`) and never enter the draft, so nothing that reads or sends the draft sees them. On stop the whole take is
  transcribed once more and inserted at the cursor exactly as without streaming, and the preview goes. Typing in the
  box during streaming stops the take with the stop cue. With a custom `sink`, typing does not stop the take and the
  preview clears on stop. Switching sinks mid-take drops the preview and segment work.
  Each segment is a durable `dictation.segment` effect keyed by take, index and a hash of its sound in the
  `dictation.segments` document, which only the server reads: a repeat (a retry after a dropped connection, a reload or a host restart) returns the
  stored text or waits for the running one. That is one committed result per key, not one transcriber run: an attempt
  cut off by a restart, or one that failed, runs again. Silence answers `''`. Segment audio waits in
  `<home>/dictation/<take>/` only until its segment settles: settling queues a durable removal task, and opening the
  host removes leftovers except inputs of running segments and files modified less than a minute ago.
  A take that started over an hour ago leaves the document when the next new segment arrives or the host opens, once none of its segments runs. The
  streamed words also stay in the finished task records in the database. It works with a local command or OpenAI (which then bills each segment and the final pass).
- **Key:** the `OPENAI_API_KEY` secret (⌘K → Secrets), else an API key Pi's `openai` provider holds while it points at OpenAI's own endpoint. The key is never
  logged or returned. Without one and without a local command, `status` answers `{ available: false, reason }`, the button is dimmed, and tapping it says how to turn it on and
  opens the secret's row in the Secrets panel.

The ChatGPT login (`openai-codex`) cannot transcribe from a server: `chatgpt.com/backend-api/transcribe` answers every
non-browser request with a Cloudflare challenge (bb hits the same wall), so voice uses the API key instead.

The button is the provider of the SDK's `Dictation` point, which every `PromptBox` renders: the box hands it its
conversation, an `insert` that writes into that same box, a `level` for its hairline, a `place` that names its draft, a line for
problems and an optional `sink` to receive microphone takes instead of transcribing and inserting them. The cockpit's
Inbox renders it beside the field for an own answer.
