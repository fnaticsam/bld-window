import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import { readJson } from '../../lib/json-file.ts'
import { sides, sizes } from './pictures-job.ts'
import type { Side, Size } from './pictures-job.ts'
import type { Drawn } from './pictures-said.ts'
import type { PicturedEntry } from './refs.ts'

const branchesKept = 10
const listing = 'pictures.json'
const folderName = /^(?:[a-f0-9]{32}|new-[a-f0-9-]{36})$/

export type Kept = {
  commit: string
  at: number
  uncommitted: number | null
  noBefore: string | null
  more: number
  entries: PicturedEntry[]
}
export type Branch = { place: string; conversation: number }

export function keptPictures(home: string) {
  const all = join(home, 'cockpit-branch-pictures')
  const folderOf = ({ place, conversation }: Branch) =>
    join(
      all,
      createHash('sha256')
        .update(JSON.stringify([place, conversation]))
        .digest('hex')
        .slice(0, 32),
    )
  const fileOf = (entry: number, side: Side, size: Size) => `${entry}-${side}-${size}.png`

  async function removeOld() {
    const names = (await readdir(all)).filter((name) => folderName.test(name))
    const aged = await Promise.all(
      names.map(async (name) => ({
        name,
        at: name.startsWith('new-') ? 0 : (await stat(join(all, name))).mtimeMs,
      })),
    )
    const old = aged
      .toSorted((a, b) => b.at - a.at)
      .filter(({ at }, index) => !at || index >= branchesKept)
    await Promise.all(old.map(({ name }) => rm(join(all, name), { recursive: true })))
  }

  return {
    read: async (branch: Branch) =>
      await readJson<Kept | null>(join(folderOf(branch), listing), null),

    async save(branch: Branch, kept: Kept, drawn: Drawn[]) {
      const fresh = join(all, `new-${randomUUID()}`)
      await mkdir(fresh, { recursive: true, mode: 0o700 })
      for (const { id, side, size, png } of drawn) {
        const entry = kept.entries.findIndex((each) => each.id === id)
        await writeFile(join(fresh, fileOf(entry, side, size)), png, { mode: 0o600 })
      }
      await writeFile(join(fresh, listing), JSON.stringify(kept), { mode: 0o600 })
      const replaced = join(all, `new-${randomUUID()}`)
      await rename(folderOf(branch), replaced).catch(ignoring(isMissing))
      await rename(fresh, folderOf(branch))
      await removeOld()
    },

    async picture(branch: Branch, commit: string, at: { entry: number; side: Side; size: Size }) {
      const kept = await this.read(branch)
      if (kept?.commit !== commit || !kept.entries[at.entry]) return undefined
      if (!sides.includes(at.side) || !sizes.includes(at.size)) return undefined
      return await readFile(join(folderOf(branch), fileOf(at.entry, at.side, at.size))).catch(
        ignoring(isMissing),
      )
    },
  }
}
export type KeptPictures = ReturnType<typeof keptPictures>
