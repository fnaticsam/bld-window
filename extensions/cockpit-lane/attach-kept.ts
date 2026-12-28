import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  statfs,
  writeFile,
} from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import { extensionOf, isVideo, keptMs, largestFile, largestVideo } from './attach.shared.ts'
import type { Extension } from './attach.shared.ts'

const gb = 1024 ** 3
export const leastFree = 5 * gb
const mostVideoGb = 6
const mostOtherGb = 2
const unfinishedMs = 60 * 60 * 1000
const unfinished = /^new-[0-9a-f-]{36}$/
const farHost = /^at-([a-z0-9][a-z0-9.-]{0,62})$/
const lookName = /^\d{13}-[0-9a-f]{32}\.look$/

export type Seen = { notes: string; stills: string[] }
export type Look = Seen | { unseen: string }

const shortHash = (hash: ReturnType<typeof createHash>) => hash.digest('hex').slice(0, 32)
const lookOf = (video: string) => video.replace(/\.\w+$/, '.look')
const isLook = (value: unknown): value is Look => {
  const { notes, stills, unseen } = (value ?? {}) as Record<string, unknown>
  if (typeof unseen === 'string') return true
  return Array.isArray(stills) && [notes, ...stills].every((id) => extensionOf(String(id)))
}

async function hashOf(file: FileHandle) {
  const hash = createHash('sha256')
  for await (const part of file.createReadStream({ start: 0, autoClose: false }))
    hash.update(part as Buffer)
  return shortHash(hash)
}

export function keptFiles(home: string, now: () => number) {
  const folder = join(home, 'cockpit-files')
  const names = async () => (await readdir(folder).catch(ignoring(isMissing))) ?? []
  const isOver = (id: string) => now() - Number(id.slice(0, 13)) > keptMs
  const partOf = (upload: string) => join(folder, `new-${upload}`)
  const named = (hash: string, extension: Extension) =>
    `${String(now()).padStart(13, '0')}-${hash}.${extension}`

  async function ready() {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const info = await lstat(folder)
    if (!info.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o077)
      throw new Error(
        `${folder} must be a real folder that only this user can open. Move it away, then attach the file again.`,
      )
  }

  const isLarge = (name: string) => unfinished.test(name) || isVideo(extensionOf(name) ?? 'txt')

  async function refuseWhenFull(adding: number, large = false) {
    const { bavail, bsize } = await statfs(folder)
    if (bavail * bsize - adding < leastFree)
      throw new Error('This machine is low on disk space. Free some, then attach it again.')
    const sizes = await Promise.all(
      (await names())
        .filter((name) => isLarge(name) === large)
        .map(
          async (name) => (await lstat(join(folder, name)).catch(ignoring(isMissing)))?.size ?? 0,
        ),
    )
    const most = large ? mostVideoGb : mostOtherGb
    if (sizes.reduce((sum, size) => sum + size, adding) > most * gb)
      throw new Error(
        `The cockpit keeps ${most} GB of ${large ? 'videos' : 'files'} for 30 days, and that is full. Delete old ones in its folder.`,
      )
  }

  async function put(name: string, bytes: Buffer | string) {
    await ready()
    await refuseWhenFull(bytes.length)
    const fresh = partOf(randomUUID())
    try {
      await writeFile(fresh, bytes, { flag: 'wx', mode: 0o600, flush: true })
      await rename(fresh, join(folder, name))
    } catch (error) {
      await rm(fresh, { force: true })
      throw error
    }
    return name
  }

  async function verified(id: string) {
    const extension = extensionOf(id)
    if (!extension || isOver(id)) return undefined
    const file = await open(
      join(folder, id),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch(ignoring(isMissing))
    if (!file) return undefined
    try {
      const info = await file.stat()
      if (
        !info.isFile() ||
        info.uid !== process.getuid?.() ||
        info.nlink !== 1 ||
        info.size > (isVideo(extension) ? largestVideo : largestFile)
      )
        throw new Error('This is not a file the cockpit stored. Attach it again.')
      if ((await hashOf(file)) !== id.slice(14, 46))
        throw new Error('This file changed after it was stored. Attach it again.')
      return { file, size: info.size }
    } catch (error) {
      await file.close()
      throw error
    }
  }

  return {
    pathOf: (id: string) => join(folder, id),

    save: (extension: Extension, bytes: Buffer) =>
      put(named(shortHash(createHash('sha256').update(bytes)), extension), bytes),

    async addPiece(
      upload: string,
      { offset, bytes, size }: { offset: number; bytes: Buffer; size: number },
    ) {
      await ready()
      await refuseWhenFull(size - offset, size > largestFile)
      const isFirst = offset === 0 ? constants.O_CREAT : 0
      await using file = await open(
        partOf(upload),
        constants.O_RDWR | constants.O_NOFOLLOW | isFirst,
        0o600,
      ).catch(ignoring(isMissing))
      const written = file && (await file.stat()).size
      if (written !== offset && written !== offset + bytes.length) return false
      await file!.write(bytes, 0, bytes.length, offset)
      return true
    },

    async startOf(upload: string) {
      await using file = await open(partOf(upload), constants.O_RDONLY | constants.O_NOFOLLOW)
      const { bytesRead, buffer } = await file.read(Buffer.alloc(12), 0, 12, 0)
      return buffer.subarray(0, bytesRead)
    },

    partIn: (upload: string) => readFile(partOf(upload)),
    dropPart: (upload: string) => rm(partOf(upload), { force: true }),

    async keepPart(upload: string, extension: Extension) {
      await using file = await open(partOf(upload), constants.O_RDWR | constants.O_NOFOLLOW)
      await file.sync()
      const id = named(await hashOf(file), extension)
      await rename(partOf(upload), join(folder, id))
      return id
    },

    async sizeOf(id: string) {
      const found = await verified(id)
      await found?.file.close()
      return found?.size
    },

    async read(id: string) {
      const found = await verified(id)
      if (!found) return undefined
      await using file = found.file
      const { buffer } = await file.read(Buffer.alloc(found.size), 0, found.size, 0)
      return buffer
    },

    async look(video: string): Promise<Look | undefined> {
      const text = await readFile(join(folder, lookOf(video)), 'utf8').catch(ignoring(isMissing))
      if (text === undefined) return undefined
      const look: unknown = JSON.parse(text)
      return isLook(look) ? look : undefined
    },
    keepLook: (video: string, look: Look) => put(lookOf(video), JSON.stringify(look)),

    markSent: (id: string) => chmod(join(folder, id), 0o400),

    async dropUnsent(id: string) {
      const info = await lstat(join(folder, id)).catch(ignoring(isMissing))
      if (!info || !(info.mode & 0o200)) return false
      const look = await this.look(id)
      const made = look && 'stills' in look ? [look.notes, ...look.stills] : []
      for (const name of [id, lookOf(id), ...made]) await rm(join(folder, name), { force: true })
      return true
    },

    async rememberFar(host: string) {
      await ready()
      await writeFile(join(folder, `at-${host}`), '', { mode: 0o600 })
    },

    farHosts: async () => (await names()).flatMap((name) => farHost.exec(name)?.[1] ?? []),

    async sweep() {
      for (const name of await names()) {
        const path = join(folder, name)
        const left =
          unfinished.test(name) &&
          now() - ((await lstat(path).catch(ignoring(isMissing)))?.mtimeMs ?? 0) > unfinishedMs
        if (left || ((extensionOf(name) || lookName.test(name)) && isOver(name)))
          await rm(path, { force: true })
      }
    },
  }
}
export type KeptFiles = ReturnType<typeof keptFiles>
