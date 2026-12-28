import type { Hit, LibraryDoc, Spot } from './docs-refs.shared.ts'
import { plainExcerpt } from './plan-shapes.ts'
import type { Page } from './plan-shapes.ts'

type Line = {
  start: number
  raw: string
  heading: string
  title: string | undefined
  fenced: boolean
}
export type Text = { doc: LibraryDoc; text: string; lines: Line[] }

const pageLength = 6000
const mostHits = 10

export function textOf(doc: LibraryDoc, text: string): Text {
  let start = 0
  let heading = doc.title
  let fence: string | undefined
  const lines = text.split('\n').map((raw) => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1]
    if (marker && !fence) fence = marker
    else if (marker && fence && marker.startsWith(fence)) fence = undefined
    const title = fence ? undefined : /^ {0,3}#{1,6}\s+(.+)/.exec(raw)?.[1].trim()
    if (title) heading = title.replaceAll(/[*`]/g, '').slice(0, 160)
    const line = { start, raw, heading, title, fenced: fence !== undefined }
    start += raw.length + 1
    return line
  })
  return { doc, text, lines }
}

export const slugOf = (title: string) =>
  title
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}_\s-]/gu, '')
    .trim()
    .replaceAll(/\s/g, '-')

function sectionLine({ lines }: Text, slug: string) {
  const seen = new Map<string, number>()
  return lines.findIndex(({ title }) => {
    if (!title) return false
    const base = slugOf(title)
    const again = seen.get(base) ?? 0
    seen.set(base, again + 1)
    return slug === (again ? `${base}-${again}` : base)
  })
}

export class Moved extends Error {}

export function pageOf(found: Text, sha: string, { section, line = 1, offset = 0 }: Spot): Page {
  const { doc, text, lines } = found
  const first = section === undefined ? line - 1 : sectionLine(found, section)
  const row = lines[first]
  if (!row || offset > row.raw.length) throw new Moved('That part is no longer in this document.')
  const start = row.start + offset
  const limit = start + pageLength
  const page = { ...doc, sha, line: first + 1, heading: row.heading }
  if (limit >= text.length) return { ...page, text: text.slice(start), next: null }
  const later = lines.findLastIndex((item, index) => index > first && item.start <= limit)
  const blank = lines.findLastIndex(
    (item, index) => index > first && index <= later && !item.fenced && !item.raw.trim(),
  )
  const next = blank > first ? blank : later
  return next > first
    ? { ...page, text: text.slice(start, lines[next].start), next: { line: next + 1, offset: 0 } }
    : {
        ...page,
        text: text.slice(start, limit),
        next: { line: first + 1, offset: offset + pageLength },
      }
}

function excerptOf(raw: string, at: number) {
  const from = at > 70 ? raw.indexOf(' ', at - 70) + 1 : 0
  const clean = plainExcerpt(raw.slice(from, from + 220).toWellFormed())
  return `${from ? '…' : ''}${clean}${from + 220 < raw.length ? '…' : ''}`
}

export function findIn(texts: Text[], query: string): Hit[] {
  const phrase = query.toLowerCase()
  const terms = phrase.split(/\s+/)
  const has = (text: string) => {
    const lower = text.toLowerCase()
    return terms.every((term) => lower.includes(term))
  }
  const scored = texts.flatMap(({ doc, lines }) => {
    const named = has(`${doc.title} ${doc.path}`)
      ? [{ score: 8, hit: { ...doc, heading: doc.title, line: 1, excerpt: doc.about } }]
      : []
    const sections = new Map<string, { score: number; hit: Hit }>()
    for (const [index, { raw, heading, title }] of lines.entries()) {
      if (!has(raw)) continue
      const at = raw.toLowerCase().indexOf(phrase)
      const score = (title ? 6 : 0) + (at < 0 ? 0 : 3)
      if (named.length && title && heading === doc.title) continue
      if (score <= (sections.get(heading)?.score ?? -1)) continue
      const excerpt = excerptOf(raw, at < 0 ? raw.toLowerCase().indexOf(terms[0]) : at)
      sections.set(heading, { score, hit: { ...doc, heading, line: index + 1, excerpt } })
    }
    return [...named, ...[...sections.values()].toSorted((a, b) => b.score - a.score).slice(0, 3)]
  })
  return scored
    .toSorted((a, b) => b.score - a.score)
    .slice(0, mostHits)
    .map(({ hit }) => hit)
}
