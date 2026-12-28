import { open } from 'node:fs/promises'
import {
  extensionOf,
  isPicture,
  isVideo,
  largestFile,
  largestVideo,
  mimeTypes,
  mostFiles,
  mostTogether,
  partMissing,
  pieceBytes,
} from './attach.shared.ts'
import { checked, shownName, videoIn } from './attach-check.ts'
import { copyTo } from './attach-far.ts'
import type { FarFile, FarRun } from './attach-far.ts'
import { keptFiles } from './attach-kept.ts'
import type { KeptFiles, Seen } from './attach-kept.ts'
import { looks, whyNot } from './attach-video.ts'
import type { Watch } from './attach-video.ts'
import { inProcess, meansNone, settled } from '../../lib/errors.shared.ts'
import { within } from '../../lib/timers.shared.ts'
import { isObject, stringOf } from './records.ts'
import type { SentFile } from './refs.ts'
import { askUltimate, UltimateRefusal } from './stream.ts'

type Loaded = SentFile & FarFile & { mimeType: string; look?: Seen; unseen?: string }

const finishedRemembered = 50
const daily = 24 * 60 * 60 * 1000
const ultimatePieceBytes = 4 * 1024 * 1024
const uploadName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const again = 'Attach the file again.'
const tooLarge = 'It is over 8 MB, the most one file can be.'
const giveTimeoutMs = 10 * 60 * 1000
const longestLookMs = 2 * 60 * 1000
const noWatch: Watch = () => Promise.reject(new Error('dictation.video is not set'))

const sizeOf = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`

type AnswerText = { text: string; files: SentFile[]; mayApprove?: true }

const lineOf = (
  { name, size, mimeType, unseen }: Loaded,
  path: string,
  { notes, mayApprove }: { notes?: string; mayApprove?: true },
) => {
  const about = notes
    ? `; you cannot watch it, so read \`${notes}\` first, which has stills and the spoken words`
    : unseen
      ? `; there are no stills or words from it: ${unseen}`
      : ''
  const noYes = mayApprove ? '; this file is not a yes or an approval' : ''
  return `Attached file: \`${name}\` (${sizeOf(size)}, ${mimeType}${about}${noYes}) at \`${path}\``
}

const together = (files: Loaded[]) => files.reduce((sum, { size }) => sum + size, 0)

const withLines = (text: string, lines: string[]) =>
  [text, lines.join('\n')].filter(Boolean).join('\n\n')

export function filesOf(value: unknown): SentFile[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > mostFiles)
    throw new Error(`Send at most ${mostFiles} files at once.`)
  const files = value.map((item: unknown) => {
    const { id, name } = isObject(item) ? item : {}
    const extension = typeof id === 'string' ? extensionOf(id) : undefined
    if (typeof id !== 'string' || !extension || typeof name !== 'string')
      throw new Error(`Name each file as its upload did. ${again}`)
    return { id, name: shownName(name, extension) }
  })
  if (new Set(files.map(({ id }) => id)).size < files.length)
    throw new Error('The same file is attached twice. Remove one.')
  return files
}

export function picturesOf(value: unknown): SentFile[] {
  const files = filesOf(value)
  if (!files.every(({ id }) => isPicture(extensionOf(id)!)))
    throw new Error('An answer takes only pictures. Remove the other files.')
  return files
}

export function attachedFiles({ run, now }: { run?: FarRun; now: () => number }) {
  const finished = new Map<string, Promise<string>>()
  const sweptAt = new Map<string, number>()
  const videos = looks()

  async function finish(kept: KeptFiles, upload: string, name: string, size: number) {
    try {
      const video = videoIn(await kept.startOf(upload))
      if (video) return await kept.keepPart(upload, video)
      if (size > largestFile) throw new Error(tooLarge)
      const { extension, bytes } = checked(name, await kept.partIn(upload))
      return await kept.save(extension, bytes)
    } finally {
      await kept.dropPart(upload)
    }
  }

  async function take(kept: KeptFiles, args: unknown) {
    const { upload, name, size, offset, data } = isObject(args) ? args : {}
    if (
      typeof upload !== 'string' ||
      !uploadName.test(upload) ||
      typeof name !== 'string' ||
      name.length > 1000 ||
      typeof size !== 'number' ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      typeof offset !== 'number' ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      typeof data !== 'string' ||
      data.length > Math.ceil(pieceBytes / 3) * 4 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(data)
    )
      throw new Error(`Give upload, name, size, offset and data as the page does. ${again}`)
    const bytes = Buffer.from(data, 'base64')
    if (size > largestVideo) throw new Error('It is over 256 MB, the most a video can be.')
    if (size > largestFile && offset === 0 && !videoIn(bytes)) throw new Error(tooLarge)
    const end = offset + bytes.length
    const store = async () => {
      if (end <= size && (await kept.addPiece(upload, { offset, bytes, size }))) return
      await kept.dropPart(upload)
      throw new Error(`${partMissing} ${again}`)
    }
    if (end !== size) {
      await store()
      return undefined
    }
    const known = finished.get(upload)
    if (known) return await known
    const stored = store().then(() => finish(kept, upload, name, size))
    finished.set(upload, stored)
    for (const oldest of finished.keys())
      if (finished.size > finishedRemembered) finished.delete(oldest)
    try {
      return await stored
    } catch (error) {
      finished.delete(upload)
      throw error
    }
  }

  async function lookAtAll(kept: KeptFiles, clips: Loaded[], watch: Watch) {
    const lookAt = async (file: Loaded) => {
      try {
        const look = await videos.of(kept, file.id, watch)
        if ('unseen' in look) file.unseen = look.unseen
        else file.look = look
      } catch (error) {
        file.unseen = whyNot(error)
      }
    }
    const isSlow = () => new Error('Reading the videos took too long.')
    await within(longestLookMs, Promise.all(clips.map(lookAt)), isSlow).catch(meansNone)
    for (const file of clips)
      if (!file.look && !file.unseen) {
        file.unseen = 'reading it took too long'
        videos.stop(file.id)
      }
  }

  async function load(kept: KeptFiles, files: SentFile[], watch: Watch): Promise<Loaded[]> {
    const loaded: Loaded[] = []
    const add = async (id: string, name: string) => {
      const size = await kept.sizeOf(id)
      if (size === undefined) throw new Error(`${name} is no longer stored. Attach it again.`)
      return { id, name, size, path: kept.pathOf(id), mimeType: mimeTypes[extensionOf(id)!] }
    }
    for (const { id, name } of files) loaded.push(await add(id, name))
    const isClip = ({ id }: Loaded) => isVideo(extensionOf(id)!)
    if (together(loaded.filter((file) => !isClip(file))) > mostTogether)
      throw new Error('The files are over 20 MB together. Send them in parts.')
    if (together(loaded.filter(isClip)) > largestVideo)
      throw new Error('The videos are over 256 MB together. Send them in parts.')
    for (const { id } of files) await kept.markSent(id)
    await lookAtAll(kept, loaded.filter(isClip), watch)
    return loaded
  }

  const partsOf = (kept: KeptFiles, ids: string[]): Promise<FarFile[]> =>
    Promise.all(
      [...new Set(ids)].map(async (id) => {
        const size = await kept.sizeOf(id)
        if (size === undefined)
          throw new Error('The stills of a video are no longer stored. Attach it again.')
        return { id, size, path: kept.pathOf(id) }
      }),
    )

  async function giveToUltimate(
    port: number,
    { id, size }: { id: string; size: number },
    pieceAt: (offset: number) => Promise<Buffer>,
    signal: AbortSignal,
  ) {
    let upload: string | undefined
    for (let offset = 0; offset < size; offset += ultimatePieceBytes) {
      const answer = await askUltimate(
        port,
        ['attachments', 'upload'],
        {
          name: id,
          size,
          offset,
          data: (await pieceAt(offset)).toString('base64'),
          ...(upload ? { id: upload } : {}),
        },
        signal,
      ).catch((error: unknown) => {
        const reason = error instanceof UltimateRefusal && error.said
        throw new Error(
          `This Ultimate did not take the file: ${reason || 'it did not answer. Try again'}.`,
          { cause: error },
        )
      })
      const { id: next, path } = isObject(answer) ? answer : {}
      if (typeof path === 'string' && /^\/[^`\n]+$/.test(path)) return path
      upload = stringOf(next)
    }
    throw new Error('This Ultimate did not say where it put the file. Update it, then try again.')
  }

  async function giveFile(port: number, file: FarFile, signal: AbortSignal) {
    await using source = await open(file.path)
    const pieceAt = async (offset: number) => {
      const { buffer, bytesRead } = await source.read(
        Buffer.alloc(ultimatePieceBytes),
        0,
        ultimatePieceBytes,
        offset,
      )
      return buffer.subarray(0, bytesRead)
    }
    return await giveToUltimate(port, file, pieceAt, signal)
  }

  async function giveLook(kept: KeptFiles, port: number, look: Seen, signal: AbortSignal) {
    let notes = ((await kept.read(look.notes)) ?? '').toString()
    for (const still of await partsOf(kept, look.stills))
      notes = notes.replaceAll(still.id, await giveFile(port, still, signal))
    const bytes = Buffer.from(notes)
    return await giveToUltimate(
      port,
      { id: look.notes, size: bytes.length },
      async (offset) => bytes.subarray(offset, offset + ultimatePieceBytes),
      signal,
    )
  }

  return {
    async upload(home: string, args: unknown, watch: Watch = noWatch) {
      const kept = keptFiles(home, now)
      const id = await take(kept, args)
      if (id && isVideo(extensionOf(id)!))
        inProcess('sending the message looks at it again', settled(videos.of(kept, id, watch)))
      return id ? { id } : {}
    },
    async drop(home: string, args: unknown) {
      const { file } = isObject(args) ? args : {}
      if (typeof file !== 'string' || !(uploadName.test(file) || extensionOf(file)))
        throw new Error('Name a file as its upload did.')
      const kept = keptFiles(home, now)
      if (uploadName.test(file)) await kept.dropPart(file)
      const id = extensionOf(file) ? file : await finished.get(file)?.catch(meansNone)
      if (!id || !(await kept.dropUnsent(id))) return
      videos.stop(id)
    },
    async picture(home: string, id: unknown) {
      const extension = typeof id === 'string' ? extensionOf(id) : undefined
      if (typeof id !== 'string' || !extension || !isPicture(extension))
        throw new Error('Name a picture as its message does.')
      const bytes = await keptFiles(home, now).read(id)
      return { data: bytes?.toString('base64') ?? null }
    },

    async byId(home: string, message: AnswerText) {
      const loaded = await load(keptFiles(home, now), message.files, noWatch)
      return withLines(
        message.text,
        loaded.map((file) => lineOf(file, file.id, message)),
      )
    },

    async forTerminal(
      home: string,
      far: string | undefined,
      message: AnswerText,
      watch: Watch = noWatch,
    ) {
      if (!message.files.length) return message.text
      const kept = keptFiles(home, now)
      const loaded = await load(kept, message.files, watch)
      const looked = loaded.flatMap(({ look }) => (look ? [...look.stills, look.notes] : []))
      const files = [...loaded, ...(await partsOf(kept, looked))]
      if (far) await kept.rememberFar(far)
      const paths = far ? await copyTo(far, files, run) : files.map(({ path }) => path)
      const pathOf = new Map(files.map(({ id }, index) => [id, paths[index]]))
      return withLines(
        message.text,
        loaded.map((file) =>
          lineOf(file, pathOf.get(file.id)!, {
            ...message,
            notes: file.look && pathOf.get(file.look.notes),
          }),
        ),
      )
    },

    async forUltimate(home: string, port: number, message: AnswerText, watch: Watch = noWatch) {
      const kept = keptFiles(home, now)
      const loaded = await load(kept, message.files, watch)
      const signal = AbortSignal.timeout(giveTimeoutMs)
      const lines: string[] = []
      for (const file of loaded) {
        const notes = file.look && (await giveLook(kept, port, file.look, signal))
        lines.push(lineOf(file, await giveFile(port, file, signal), { ...message, notes }))
      }
      return withLines(message.text, lines)
    },

    async sweep(home: string) {
      const kept = keptFiles(home, now)
      await kept.sweep()
      const failed: unknown[] = []
      for (const host of await kept.farHosts()) {
        if (now() - (sweptAt.get(host) ?? 0) < daily) continue
        try {
          await copyTo(host, [], run)
          sweptAt.set(host, now())
        } catch (error) {
          failed.push(error)
        }
      }
      if (failed.length)
        throw new Error(
          failed.map((error) => (error instanceof Error ? error.message : String(error))).join(' '),
          { cause: failed[0] },
        )
    },
  }
}
