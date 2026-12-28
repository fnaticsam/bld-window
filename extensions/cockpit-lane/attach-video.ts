import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checked } from './attach-check.ts'
import type { KeptFiles, Look, Seen } from './attach-kept.ts'
import { isObject } from './records.ts'

export type Watch = (video: string, folder: string, signal: AbortSignal) => Promise<string>
type Watched = {
  seconds: number
  stills: { at: number; file: string }[]
  words: { at: number; text: string }[]
  until: number | null
}

const mostStills = 16
const mostAtOnce = 2

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

function watchedIn(output: string): Watched {
  const seen: unknown = JSON.parse(output)
  const { seconds, stills, words, until } = isObject(seen) ? seen : {}
  const isTime = (value: unknown) => typeof value === 'number' && value >= 0
  const isStill = (item: unknown) =>
    isObject(item) && isTime(item.at) && /^\d+\.jpg$/.test(String(item.file))
  const isWord = (item: unknown) =>
    isObject(item) && isTime(item.at) && typeof item.text === 'string'
  if (
    !isTime(seconds) ||
    !Array.isArray(stills) ||
    stills.length > mostStills ||
    !stills.every(isStill) ||
    !Array.isArray(words) ||
    !words.every(isWord) ||
    !(until === null || isTime(until))
  )
    throw new Error('dictation.video did not print what its README describes')
  return seen as Watched
}

const list = (lines: string[], none: string) => (lines.length ? lines.join('\n') : none)

const notesOf = (
  { seconds, words, until }: Watched,
  stills: { at: number; id: string }[],
) => `# Video

You cannot watch the video, which is ${clock(seconds)} long. Look at each still. A name without a folder is in the folder of this file.

## Stills

${list(
  stills.map(({ at, id }) => `- ${clock(at)} \`${id}\``),
  'It has no picture.',
)}

## Spoken words

${list(
  words.map(({ at, text }) => `- ${clock(at)} ${text}`),
  'None were heard.',
)}
${until === null ? '' : `\nThe words after ${clock(until)} are not written down, because the video is long.\n`}`

async function watchIt(
  kept: KeptFiles,
  video: string,
  watch: Watch,
  signal: AbortSignal,
): Promise<Seen> {
  const folder = await mkdtemp(join(tmpdir(), 'cockpit-video-'))
  try {
    const watched = watchedIn(await watch(kept.pathOf(video), folder, signal))
    const stills: { at: number; id: string }[] = []
    for (const { at, file } of watched.stills) {
      const { extension, bytes } = checked(file, await readFile(join(folder, file)))
      stills.push({ at, id: await kept.save(extension, bytes) })
    }
    const notes = await kept.save('md', Buffer.from(notesOf(watched, stills)))
    return { notes, stills: [...new Set(stills.map(({ id }) => id))] }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

export const whyNot = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replaceAll(/[\s)`]+/g, ' ').slice(0, 300)

export function looks() {
  const running = new Map<string, { look: Promise<Look>; stop: AbortController }>()
  const waiting: (() => void)[] = []
  let busy = 0

  async function inTurn(work: () => Promise<Look>) {
    if (busy < mostAtOnce) busy++
    else await new Promise<void>((resolve) => waiting.push(resolve))
    try {
      return await work()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else busy--
    }
  }

  async function lookAt(kept: KeptFiles, video: string, watch: Watch, signal: AbortSignal) {
    const known = await kept.look(video)
    if (known) return known
    signal.throwIfAborted()
    const look: Look = await watchIt(kept, video, watch, signal).catch((error: unknown) => {
      signal.throwIfAborted()
      return { unseen: whyNot(error) }
    })
    await kept.keepLook(video, look)
    return look
  }

  return {
    async of(kept: KeptFiles, video: string, watch: Watch) {
      const same = running.get(video)
      if (same) return await same.look
      const stop = new AbortController()
      const look = inTurn(() => lookAt(kept, video, watch, stop.signal))
      running.set(video, { look, stop })
      try {
        return await look
      } finally {
        running.delete(video)
      }
    },
    stop: (video: string) => running.get(video)?.stop.abort(new Error('they were not waited for')),
  }
}
