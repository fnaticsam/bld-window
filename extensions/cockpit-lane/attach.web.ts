import { oneDecodeAtATime } from '@/components/image-resize.ts'
import { ActionError, api, ROOT, splitTrailingAttachments, withAttachments } from '@/sdk/solid'
import { inProcess, isConnectionLost, settled } from '../../lib/errors.shared.ts'
import { answerTimeMs, sendPatiently } from '../../lib/patient-send.web.ts'
import {
  extensionOf,
  isPicture,
  keptMs,
  largestFile,
  largestPicture,
  largestVideo,
  longestSide,
  mimeTypes,
  partMissing,
  pieceBytes,
} from './attach.shared.ts'
import { AttachedPictureAction, DropFileAction, UploadFileAction } from './refs.ts'
import type { SentFile } from './refs.ts'

const largestOriginal = 60 * 1024 * 1024
const picturesRemembered = 40
export const isPictureFile = (file: File) =>
  (file.type.startsWith('image/') && file.type !== 'image/svg+xml') ||
  /\.(?:heic|heif)$/i.test(file.name)
const looksLikeVideo = (file: File) =>
  file.type.startsWith('video/') || /\.(?:mp4|mov|m4v|webm)$/i.test(file.name)
const mostOf = (file: File) => {
  if (looksLikeVideo(file)) return largestVideo
  return isPictureFile(file) ? largestOriginal : largestFile
}

async function smaller(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(
    (cause: unknown) => {
      throw new Error('This browser cannot read it. Attach it as JPEG or PNG.', { cause })
    },
  )
  try {
    const { width, height } = bitmap
    let scale = Math.min(1, longestSide / Math.max(width, height))
    const mayBeSharp = file.type !== 'image/jpeg' && !/hei[cf]/i.test(file.type + file.name)
    for (;;) {
      const canvas = new OffscreenCanvas(
        Math.max(1, Math.round(width * scale)),
        Math.max(1, Math.round(height * scale)),
      )
      const drawing = canvas.getContext('2d')!
      drawing.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      if (mayBeSharp) {
        const png = await canvas.convertToBlob({ type: 'image/png' })
        if (png.size <= largestPicture) return png
      }
      drawing.globalCompositeOperation = 'destination-over'
      drawing.fillStyle = '#fff'
      drawing.fillRect(0, 0, canvas.width, canvas.height)
      for (const quality of [0.9, 0.8, 0.7]) {
        const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality })
        if (jpeg.size <= largestPicture) return jpeg
      }
      scale *= 0.75
    }
  } finally {
    bitmap.close()
  }
}

async function base64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

type UploadOptions = { signal: AbortSignal; progress?: (sent: number) => void }
type Started = { upload: string; blob: Blob; offset: number }

const started = new WeakMap<File, Started>()

async function startedWith(file: File) {
  const known = started.get(file)
  if (known) return known
  const blob = isPictureFile(file) ? await oneDecodeAtATime(() => smaller(file)) : file
  const start = { upload: crypto.randomUUID(), blob, offset: 0 }
  started.set(file, start)
  return start
}

const dropFile = (file: string) =>
  inProcess(
    'it is deleted after 30 days',
    api.action(DropFileAction, { file }, { conversationId: ROOT }),
  )

export function dropRemoved(before: string, after: string) {
  const left = new Set(partsOf(after).files.map(({ id }) => id))
  for (const { id } of partsOf(before).files) if (!left.has(id)) dropFile(id)
}

async function storePieces(file: File, start: Started, { signal, progress }: UploadOptions) {
  const { upload, blob } = start
  for (;;) {
    const data = await base64(blob.slice(start.offset, start.offset + pieceBytes))
    signal.throwIfAborted()
    const piece = { upload, name: file.name, size: blob.size, offset: start.offset, data }
    const { id } = await sendPatiently(
      () =>
        api.action(UploadFileAction, piece, {
          conversationId: ROOT,
          signal,
          timeoutMs: answerTimeMs(data),
        }),
      signal,
    )
    if (id) {
      started.delete(file)
      return { path: id }
    }
    start.offset += pieceBytes
    progress?.((start.offset / blob.size) * file.size)
  }
}

async function store(file: File, options: UploadOptions) {
  options.signal.throwIfAborted()
  const start = await startedWith(file)
  try {
    return await storePieces(file, start, options)
  } catch (failure) {
    const startOver = failure instanceof ActionError && failure.message.startsWith(partMissing)
    if (!startOver) throw failure
    Object.assign(start, { upload: crypto.randomUUID(), offset: 0 })
    return await storePieces(file, start, options)
  }
}

const turns = new Map<boolean, Promise<unknown>>()

export const laneFiles = {
  upload: (...request: Parameters<typeof store>) => {
    const isLong = looksLikeVideo(request[0])
    const stored = (turns.get(isLong) ?? Promise.resolve()).then(() => store(...request))
    turns.set(isLong, settled(stored))
    return stored
  },
  maxBytes: mostOf,
  limits: 'up to 8 MB, pictures up to 60 MB, videos up to 256 MB',
  keptMs,
}

export function laneFilesUntil(gone: AbortSignal, lost: (name: string) => void): typeof laneFiles {
  const waiting = new Set<File>()
  const lose = (file: File) => {
    if (waiting.delete(file)) lost(file.name)
  }
  addEventListener(
    'pagehide',
    ({ persisted }) => {
      if (!persisted) for (const file of waiting) lose(file)
    },
    { signal: gone },
  )
  return {
    ...laneFiles,
    upload: async (file, options) => {
      waiting.add(file)
      const removed = () => {
        const start = started.get(file)
        if (start) dropFile(start.upload)
        queueMicrotask(() => {
          if (gone.aborted) lose(file)
          else waiting.delete(file)
        })
      }
      options.signal.addEventListener('abort', removed, { once: true })
      try {
        const stored = await laneFiles.upload(file, options)
        if (gone.aborted) lose(file)
        waiting.delete(file)
        return stored
      } catch (failure) {
        if (!options.signal.aborted && !isConnectionLost(failure)) waiting.delete(file)
        throw failure
      }
    },
  }
}

export function partsOf(message: string): { text: string; files: SentFile[] } {
  const { text, files } = splitTrailingAttachments(message)
  const isOurs = ({ path }: { path: string }) => !!extensionOf(path)
  return {
    text: withAttachments(
      text,
      files.filter((file) => !isOurs(file)),
    ),
    files: files.filter(isOurs).map(({ name, path }) => ({ id: path, name })),
  }
}

const pictures = new Map<string, Promise<Blob | undefined>>()

async function readPicture(id: string, type: string) {
  const { data } = await api.action(AttachedPictureAction, { id }, { conversationId: ROOT })
  if (data === null) return undefined
  return new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type })
}

export function pictureAt(path: string) {
  const id = path.slice(path.lastIndexOf('/') + 1)
  const extension = extensionOf(id)
  if (!extension || !isPicture(extension)) return undefined
  const known = pictures.get(id)
  if (known) return known
  const read = readPicture(id, mimeTypes[extension]).catch((error: unknown) => {
    pictures.delete(id)
    console.warn('Cockpit: a picture could not be shown:', error)
    return undefined
  })
  pictures.set(id, read)
  for (const oldest of pictures.keys())
    if (pictures.size > picturesRemembered) pictures.delete(oldest)
  return read
}
