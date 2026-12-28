import { createHash } from 'node:crypto'
import { constants, open } from 'node:fs/promises'
import { errnoCode } from '../../lib/errors.shared.ts'
import { readAll } from './files.ts'
import type { Range } from './files.ts'
import { sizeOf, typeOf } from './image-size.ts'
import {
  isObject,
  objectsOf,
  parseLine,
  picturesAmong,
  picturesIn,
  sentIn,
  stringOf,
} from './records.ts'
import type { Json, SentPath } from './records.ts'
import type { PictureFrom } from './refs.ts'
import { readRemoteFile } from './remote.ts'
import type { FileRead, RemoteRead } from './remote.ts'
import { unavailable } from './sessions.ts'
import { readJson } from './stream.ts'
import type { UltimateLead } from './ultimate.ts'

const largestPicture = 6 * 1024 * 1024
const usualRecord = 1024 * 1024
const longestFarRecord = 8 * 1024 * 1024
const longestRecord = 24 * 1024 * 1024
const longestEntry = 64 * 1024 * 1024
const readTimeoutMs = 15_000

const refused = (reason: string) => ({ state: 'refused' as const, reason })
const tooLarge = refused('It is too large to show here.')
const notPicture = refused('Only JPEG, PNG, WebP and GIF pictures show here.')
const missing = refused('Its chat no longer has it.')

function dataOf({ source, image_url: address, data }: Json) {
  if (typeof address === 'string')
    return address.startsWith('data:') ? address.slice(address.indexOf(',') + 1) : undefined
  return stringOf(isObject(source) ? source.data : data)
}

export function pictureShown(block: Json | undefined) {
  if (!block) return missing
  const data = dataOf(block)
  if (!data) return refused('The chat holds only a link to it.')
  if (data.length > (largestPicture / 3) * 4 + 4) return tooLarge
  return bytesShown(Buffer.from(data, 'base64'))
}

function bytesShown(bytes: Buffer) {
  if (!typeOf(bytes)) return notPicture
  const size = sizeOf(bytes)
  return size
    ? { state: 'shown' as const, mimeType: size.mimeType, data: bytes.toString('base64') }
    : refused('It is damaged, or its sides are too long to show here.')
}

export async function pictureInFile(
  read: (range: Range) => Promise<RemoteRead>,
  { at, index }: PictureFrom,
  { isFar = false } = {},
) {
  const longest = isFar ? longestFarRecord : longestRecord
  for (const length of [usualRecord, longest]) {
    const got = await read({ before: at + length, length })
    if (got.state !== 'read') return got
    const { start, size, bytes } = got.slice
    const from = at - start
    const end = from < 0 || from >= bytes.length ? -1 : bytes.indexOf(10, from)
    const isAll = size <= at + length
    if (end < 0 && !isAll && length < longest) continue
    const record = end < 0 ? undefined : parseLine({ at, text: bytes.toString('utf8', from, end) })
    const block = record && picturesIn(record)[index]
    const file = record && !block ? sentIn(record)[index] : undefined
    const picture = end < 0 && !isAll ? tooLarge : pictureShown(block)
    return { state: 'read' as const, identity: got.identity, picture, file }
  }
  throw new Error('This picture could not be read. Try again.')
}

async function readFileHere(path: string): Promise<FileRead> {
  try {
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants
    await using file = await open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    const info = await file.stat()
    if (!info.isFile()) return { why: 'EISDIR' }
    if (info.size > largestPicture) return { why: 'EFBIG' }
    return { bytes: await readAll(file, 0, info.size) }
  } catch (error) {
    const why = errnoCode(error)
    if (why === undefined) throw error
    return { why }
  }
}

const notFile = refused('It is not an ordinary file.')
const unreadable: Record<string, ReturnType<typeof refused | typeof unavailable>> = {
  ENOENT: unavailable('Its file is gone.'),
  ENOTDIR: unavailable('Its file is gone.'),
  ELOOP: notFile,
  EISDIR: notFile,
  EFBIG: tooLarge,
  EFTYPE: notPicture,
}

export async function pictureSent({ path, sha256 }: SentPath, farHost?: string) {
  const read = farHost
    ? await readRemoteFile(farHost, { path, most: largestPicture })
    : await readFileHere(path)
  if ('why' in read) return unreadable[read.why] ?? unavailable('Its file cannot be read.')
  return sha256 && createHash('sha256').update(read.bytes).digest('hex') !== sha256
    ? refused('Its file has changed since it was sent.')
    : bytesShown(read.bytes)
}

export async function pictureInUltimate(
  { port, conversation }: Pick<UltimateLead, 'port' | 'conversation'>,
  { at, index }: PictureFrom,
  signal: AbortSignal,
) {
  const response = await fetch(
    `http://127.0.0.1:${port}/api/conversations/${conversation}/history?before=${at + 1}&after=${at}`,
    { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(readTimeoutMs)]) },
  )
  if (!response.ok) throw new Error(`This Ultimate answered ${response.status}.`)
  const page = await readJson(response, { most: longestEntry })
  const entry = objectsOf(isObject(page) ? page.entries : []).find(
    ({ id, conversationId }) => id === at && conversationId === conversation,
  )
  const [message] = objectsOf(entry?.model)
  return picturesAmong(message?.content)[index]
}
