import { hideSecretsInLines, hideSecrets } from '../../lib/hide-secrets.shared.ts'
import { yieldToIO } from '../../lib/timers.shared.ts'
import type { DocInfo } from './refs.ts'
import { cleanPath } from './git.ts'
import type { Repository, TreeFile } from './git.ts'

const restricted =
  /(?:^|[-/])(?:production|prod|legacy|backup|custody|import|ingress|feature-gap)(?:[-/]|$)/i
const documentCap = 1024 * 1024
const totalCap = 8 * 1024 * 1024
const mostDocs = 2000
const mostLines = 200_000
const longestAbout = 160

type Groups = {
  groups: { name: string; docs: string[] }[]
  docs: Record<string, { name: string; about?: string } | undefined>
}

const isDesign = ({ path }: DocInfo) =>
  /(?:^|\/)design(?:[-_/.]|$)/i.test(path.replace(/^docs\//, ''))

const nameOf = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
  return name.replaceAll(/[-_]+/g, ' ')
}

export const shownBody = (body: Buffer | null) =>
  hideSecretsInLines(String(body ?? '').split('\n')).join('\n')

function headingOf(text: string) {
  const line = text.slice(0, 4096).match(/^#\s+(.+)$/m)?.[1]
  return line?.replaceAll(/[*`]/g, '').trim().slice(0, 160)
}

function aboutOf(body: string) {
  const text = body.slice(0, 4096).replace(/^---\n[^]*?\n---\n/, '')
  const [paragraph = ''] = text
    .split(/\n\s*\n/)
    .map((part) => part.replaceAll(/\s+/g, ' ').trim())
    .filter((part) => /^[\p{L}\p{N}*`]/u.test(part) && !/^(?:\*|\d+\.) /.test(part))
  const plain = paragraph.replaceAll(/\[([^\][]*)\]\([^()]*\)/g, '$1').replaceAll(/[*`]/g, '')
  const [sentence] = /^.{30,}?[.!?](?= |$)/.exec(plain) ?? [plain]
  return sentence.length > longestAbout ? `${sentence.slice(0, longestAbout - 1)}…` : sentence
}

type Named = { path: string; title?: string; about?: string; group: string | null }

async function fromGroups(
  git: Repository,
  files: Map<string, TreeFile>,
  listed: string,
): Promise<Named[]> {
  const list = files.get(listed)
  if (!list) throw new Error(`${listed} is not in the repository. Correct cockpit.documentLists.`)
  if (list.size > documentCap) throw new Error(`${listed} is larger than 1 MB. Make it smaller.`)
  const [body] = await git.read([list.oid])
  const { groups, docs }: Groups = JSON.parse(String(body))
  const found = new Map<string, Named>()
  for (const group of groups) {
    const groupName = hideSecrets(group.name.slice(0, 1000)).slice(0, 80)
    for (const id of group.docs) {
      const path = `docs/${id}.md`
      if (!cleanPath(id) || restricted.test(id) || !files.has(path) || found.has(path)) continue
      found.set(path, {
        path,
        title: hideSecrets(docs[id]?.name ?? nameOf(path)),
        about: hideSecrets(docs[id]?.about ?? ''),
        group: groupName,
      })
    }
  }
  return [...found.values()]
}

const fromFolder = (files: Map<string, TreeFile>): Named[] =>
  [...files.keys()]
    .filter(
      (path) =>
        (path === 'README.md' || /^docs\/.+\.md$/.test(path)) &&
        !restricted.test(path.replace(/^docs\//, '').replace(/\.md$/, '')),
    )
    .toSorted((a, b) => Number(b === 'README.md') - Number(a === 'README.md') || a.localeCompare(b))
    .map((path) => ({ path, group: path.split('/').slice(1, -1).join('/') || null }))

function linesIn(body: Buffer) {
  let lines = 1
  for (let at = body.indexOf(10); at >= 0; at = body.indexOf(10, at + 1)) lines++
  return lines
}

function noteOf(left: string[]) {
  if (!left.length) return null
  const more = left.length > 3 ? ` and ${left.length - 3} more` : ''
  return `Left out, because they are too large or too many to show here: ${left.slice(0, 3).join(', ')}${more}.`
}

export async function listDocuments(git: Repository, sha: string, listed?: string) {
  if (listed !== undefined && !cleanPath(listed))
    throw new Error('Set cockpit.documentLists to paths inside each repository.')
  const files = await git.tree(sha, 'README.md', 'docs', ...(listed ? [listed] : []))
  const named = listed ? await fromGroups(git, files, listed) : fromFolder(files)
  const left: string[] = []
  let [total, lines] = [0, 0]
  const fitting = named.filter(({ path }, index) => {
    const { size } = files.get(path)!
    const fits = index < mostDocs && size <= documentCap && total + size <= totalCap
    if (fits) total += size
    else left.push(path)
    return fits
  })
  const bodies = await git.read(fitting.map(({ path }) => files.get(path)!.oid))
  const docs: DocInfo[] = []
  for (const [index, { path, group, title, about }] of fitting.entries()) {
    const body = bodies[index]
    const more = body ? linesIn(body) : 0
    if (lines + more > mostLines) {
      left.push(path)
      continue
    }
    lines += more
    await yieldToIO()
    const text = shownBody(body)
    docs.push({
      path,
      title: (title ?? headingOf(text) ?? nameOf(path)).slice(0, 160),
      about: (about ?? aboutOf(text)).slice(0, longestAbout),
      group,
    })
  }
  return { docs, design: docs.filter(isDesign), files, note: noteOf(left) }
}

export type Documents = Awaited<ReturnType<typeof listDocuments>>

export async function readDocument(
  git: Repository,
  sha: string,
  list: Documents,
  path: string,
): Promise<{ markdown: string; updated: string } | { reason: string }> {
  const info = list.docs.find((doc) => doc.path === path)
  const file = list.files.get(path)
  if (!info || !file) return { reason: 'This document is not on the list any more.' }
  const [[body], history] = await Promise.all([git.read([file.oid]), git.history(sha, path)])
  if (!body || !history.length)
    return { reason: 'This document cannot be read from the repository.' }
  return { markdown: shownBody(body), updated: history[0].committed }
}
