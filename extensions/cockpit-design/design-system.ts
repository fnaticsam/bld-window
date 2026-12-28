import { basename, posix } from 'node:path'
import { shownBody } from './documents.ts'
import type { Documents } from './documents.ts'
import type { Listed } from './gallery.ts'
import type { Repository } from './git.ts'
import type { Inventory, PhotoCredit } from './refs.ts'

const photoCap = 512 * 1024
export async function inventoryOf(git: Repository, list: Documents): Promise<Inventory | null> {
  if (!list.design.length) return null
  const main = list.design
    .filter(({ path }, _, all) => all.length === 1 || /design[-_ ]?system/i.test(basename(path)))
    .toSorted((a, b) => a.path.length - b.path.length)
    .at(0)
  if (!main) return { main: null, headings: [], docs: list.design }
  const [body] = await git.read([list.files.get(main.path)!.oid])
  const headings = [...shownBody(body).matchAll(/^## +(.+)$/gm)]
    .slice(0, 4)
    .map(([, heading]) => heading.replaceAll(/[*`]/g, '').trim().slice(0, 80))
  return { main, headings, docs: list.design.filter((doc) => doc !== main) }
}

export function drawnWith(gallery: Listed, repo: string, tokenPath: string): string | null {
  const own = `${basename(repo)}:`
  const holds = (folder: string) =>
    folder.startsWith(own) && tokenPath.startsWith(`${folder.slice(own.length)}/`)
  return gallery.entries.find(({ folders }) => folders.some(holds))?.id ?? null
}

function creditIn(credits: string, path: string): PhotoCredit | undefined {
  const { base, name } = posix.parse(path)
  const row = credits
    .split('\n')
    .find((line) => line.includes(`\`${base}\``) || line.includes(`\`${name}\``))
  const [, title, author, licence, source] =
    row
      ?.split('|')
      .map((cell) => cell.trim())
      .filter(Boolean) ?? []
  if (!title || !author || !licence) return undefined
  const url = source && URL.canParse(source) ? new URL(source) : undefined
  const known = url?.protocol === 'https:' && url.host === 'commons.wikimedia.org'
  return { title, author, licence, link: known ? url.href : null }
}

export async function readPhoto(
  git: Repository,
  sha: string,
  path: string,
  setting: string,
): Promise<{ data: string; credit: PhotoCredit } | { reason: string }> {
  const files = await git.tree(sha)
  const file = files.get(path)
  if (!file || !/\.jpe?g$/i.test(path))
    return { reason: `${path} is not a committed JPEG. Correct ${setting}.` }
  if (file.size > photoCap)
    return { reason: `${path} is larger than 512 KB. Name a smaller copy in ${setting}.` }
  let folder = posix.dirname(path)
  while (folder !== '.' && !files.has(`${folder}/CREDITS.md`)) folder = posix.dirname(folder)
  const credits = files.get(posix.join(folder, 'CREDITS.md'))
  const [photo, text] = await git.read([file.oid, ...(credits ? [credits.oid] : [])])
  const credit = text && creditIn(text.toString(), path)
  if (!photo || !credit)
    return { reason: `${path} has no credit. Add its row to the CREDITS.md above it.` }
  return { data: photo.toString('base64'), credit }
}
