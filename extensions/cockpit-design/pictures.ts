import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'

const drawn = '.jpg'
const blank = '.blank'
export const blankExit = 3
const folderOf = (home: string) => join(home, 'cockpit-pictures')

export const isPictureName = (name: unknown): name is string =>
  typeof name === 'string' && /^[a-f0-9]{40}(?:[a-f0-9]{24})?(?:-[a-f0-9]{12})?$/.test(name)

async function namesEnding(home: string, ending: string) {
  const files = (await readdir(folderOf(home)).catch(ignoring(isMissing))) ?? []
  return files.filter((file) => file.endsWith(ending)).map((file) => file.slice(0, -ending.length))
}

export const drawnPictures = async (home: string) => new Set(await namesEnding(home, drawn))

export const finishedPictures = async (home: string) =>
  new Set([...(await namesEnding(home, drawn)), ...(await namesEnding(home, blank))])

export const readPicture = (home: string, name: string) =>
  readFile(join(folderOf(home), name + drawn))

async function save(folder: string, name: string, body: Buffer | '') {
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const temporary = join(folder, `.${randomUUID()}`)
  try {
    await writeFile(temporary, body, { mode: 0o600 })
    await rename(temporary, join(folder, name))
  } finally {
    await rm(temporary, { force: true })
  }
}

export const savePicture = (home: string, name: string, picture: Buffer | 'blank') =>
  picture === 'blank'
    ? save(folderOf(home), name + blank, '')
    : save(folderOf(home), name + drawn, picture)

export type CopySize = 'desktop' | 'phone'
export const copySides: Record<CopySize, number> = { desktop: 1280, phone: 800 }

export function photoCopies(home: string, size: CopySize) {
  const folder = join(home, 'cockpit-photos', size)
  const ending = '.webp'
  return {
    names: async () => {
      const files = (await readdir(folder).catch(ignoring(isMissing))) ?? []
      return new Set(
        files.filter((file) => file.endsWith(ending)).map((file) => file.slice(0, -ending.length)),
      )
    },
    read: async (oid: string) => {
      const copy = await readFile(join(folder, oid + ending)).catch(ignoring(isMissing))
      return copy?.length ? copy : null
    },
    save: (oid: string, copy: Buffer | '') => save(folder, oid + ending, copy),
  }
}
