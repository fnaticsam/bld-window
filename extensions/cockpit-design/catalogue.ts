import type { Prototype } from './refs.ts'

export type SourcedVersion = { label: string; date: string; source: string; page?: string }
export type Entry = Omit<Prototype, 'place' | 'picture' | 'versions'> & {
  versions: SourcedVersion[]
  folders: string[]
}

const statuses = ['waiting', 'approved', 'built', 'replaced', 'unknown'] as const
const isStatus = (value: string): value is Prototype['status'] =>
  statuses.some((status) => status === value)

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function text(entry: Record<string, unknown>, key: string, most = 2000) {
  const value = entry[key]
  if (typeof value !== 'string') throw new Error(`${key} is not a text`)
  if (value.length > most) throw new Error(`${key} is too long`)
  return value
}

function date(entry: Record<string, unknown>, key: string) {
  const value = text(entry, key)
  const time = Date.parse(`${value}T00:00:00Z`)
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value)
    throw new Error(`${key} is not a date`)
  return value
}

function list(entry: Record<string, unknown>, key: string) {
  const value = entry[key]
  if (!Array.isArray(value) || !value.every(isObject)) throw new Error(`${key} is not a list`)
  return value
}

export function claudeLink(address: string): string | null {
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  const plain =
    url.protocol === 'https:' && url.host === 'claude.ai' && !url.username && !url.password
  return plain ? url.href : null
}

function entryOf(entry: unknown): Entry {
  if (!isObject(entry)) throw new Error('it is not an entry')
  const status = text(entry, 'status')
  if (!isStatus(status)) throw new Error('status is not one the record uses')
  const versions = list(entry, 'versions').map((version) => ({
    label: text(version, 'label'),
    date: date(version, 'date'),
    source: text(version, 'source'),
    ...(version.page === undefined ? {} : { page: text(version, 'page') }),
  }))
  if (!versions.length) throw new Error('versions is empty')
  const id = text(entry, 'id', 200)
  if (!id) throw new Error('id is empty')
  const folders = list(entry, 'sources').map((source) => text(source, 'where'))
  const links = folders.map(claudeLink)
  return {
    id,
    title: text(entry, 'title'),
    project: text(entry, 'project'),
    purpose: text(entry, 'purpose'),
    status,
    evidence: text(entry, 'status_evidence'),
    built: entry.built_as === undefined ? null : text(entry, 'built_as'),
    firstDate: date(entry, 'first_date'),
    lastDate: date(entry, 'last_date'),
    versions,
    folders,
    link: links.find((link) => link !== null) ?? null,
  }
}

export function parseCatalogue(json: string): { entries: Entry[]; unreadable: string[] } {
  const all: unknown = JSON.parse(json)
  if (!Array.isArray(all)) throw new Error('The prototype catalogue is not a list.')
  const entries = new Map<string, Entry>()
  const unreadable: string[] = []
  for (const [index, value] of all.entries()) {
    const name =
      isObject(value) && typeof value.id === 'string' && value.id
        ? value.id.slice(0, 200)
        : `Entry ${index + 1}`
    try {
      const entry = entryOf(value)
      if (entries.has(entry.id)) throw new Error('another entry has the same id')
      entries.set(entry.id, entry)
    } catch (error) {
      unreadable.push(`${name}: ${(error as Error).message}`)
    }
  }
  return {
    entries: [...entries.values()].toSorted((a, b) => b.lastDate.localeCompare(a.lastDate)),
    unreadable,
  }
}
