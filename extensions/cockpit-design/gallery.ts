import type { JsonValue } from '@earendil-works/chord/json'
import { basename } from 'node:path'
import { inProcess, meansNone } from '../../lib/errors.shared.ts'
import { parseCatalogue } from './catalogue.ts'
import type { Entry } from './catalogue.ts'
import { repository } from './git.ts'
import { checkedPage } from './page.ts'
import type { Checked } from './page.ts'
import { absolute, textsBy } from './settings.ts'
import { locate } from './versions.ts'
import type { Repos } from './versions.ts'

const catalogueFile = 'catalog/prototypes.json'
export type Gallery = {
  at: number
  entries: (Entry & { located: Checked[] })[]
  unreadable: string[]
}

async function open(name: string, root: string) {
  const git = repository(root)
  try {
    const [{ sha, at }, shallow] = await Promise.all([
      git.commit('refs/remotes/origin/main', 'refs/remotes/origin/HEAD'),
      git.shallow(),
    ])
    return { name, git, sha, at, shallow }
  } catch (error) {
    return { name, failed: (error as Error).message.split('\n')[0] }
  }
}

function reposOf(catalogue: string, places: { repo?: string }[], extra: Map<string, string>) {
  const own = places.flatMap(({ repo }) => (repo ? [[basename(repo), repo] as const] : []))
  return new Map([...own, ...extra, [basename(catalogue), catalogue]])
}

type Place = { catalogue: string; paths: Map<string, string>; id: string }
type Read = { key: string; gallery: Promise<Gallery> }
type Shown = { id: string; gallery: Gallery; askedAt: number; failure?: string }

const askAgainAfterMs = 15_000
const oldAfterMs = 90_000
const nameIn = ({ page, source }: Entry['versions'][number]) =>
  /^[\w.-]+(?=[:@])/.exec(page ?? source)?.[0] ?? ''

let last: Read | undefined
let shown: Shown | undefined
let refreshing: Promise<void> | undefined
let located = new Map<string, Promise<Checked>>()

async function readCatalogue(repos: Repos, name: string) {
  const own = repos.get(name)
  if (!own || 'failed' in own) throw new Error(own?.failed ?? 'The design record has no clone.')
  const [json] = await own.git.read([`${own.sha}:${catalogueFile}`])
  if (!json) throw new Error(`${own.git.root} has no ${catalogueFile} on origin/main.`)
  const { at } = await own.git.commit(own.sha)
  return { at, ...parseCatalogue(json.toString()) }
}

async function read(repos: Repos, name: string): Promise<Gallery> {
  const { at, entries, unreadable } = await readCatalogue(repos, name)
  const known = located
  const found = new Map<string, Promise<Checked>>()
  const keyOf = (version: Entry['versions'][number]) =>
    JSON.stringify([version, stateOf(repos.get(nameIn(version)))])
  const work = entries.flatMap(({ versions }) => versions).values()
  const lane = async () => {
    for (const version of work) {
      const key = keyOf(version)
      if (!found.has(key))
        found.set(key, known.get(key) ?? locate(repos, version).then(checkedPage))
      await found.get(key)
    }
  }
  await Promise.all(Array.from({ length: 6 }, lane))
  located = found
  return {
    at,
    unreadable,
    entries: await Promise.all(
      entries.map(async (entry) => ({
        ...entry,
        located: await Promise.all(entry.versions.map((version) => found.get(keyOf(version))!)),
      })),
    ),
  }
}

const stateOf = (repo: ReturnType<Repos['get']>) =>
  repo && ('failed' in repo ? repo.failed : [repo.git.root, repo.sha, repo.shallow])

async function newest({ catalogue, paths, id }: Place): Promise<Gallery> {
  const repos: Repos = new Map(
    await Promise.all(
      [...paths].map(async ([name, root]) => [name, await open(name, root)] as const),
    ),
  )
  const key = JSON.stringify([...repos.values()].map((repo) => [repo.name, stateOf(repo)]))
  if (last?.key !== key) last = { key, gallery: read(repos, basename(catalogue)) }
  const current = last
  try {
    const gallery = await current.gallery
    shown = { id, gallery, askedAt: Date.now() }
    return gallery
  } catch (error) {
    if (last === current) last = undefined
    throw error
  }
}

const sentence = (error: unknown) => (error as Error).message.split('\n')[0]

function refresh(place: Place) {
  refreshing ??= newest(place)
    .then(meansNone, (error: unknown) => {
      if (shown?.id === place.id)
        shown = { ...shown, askedAt: Date.now(), failure: sentence(error) }
    })
    .finally(() => (refreshing = undefined))
  inProcess('the next page to ask reads it again', refreshing)
}

function placeOf(
  catalogue: JsonValue | undefined,
  prototypeRepos: JsonValue | undefined,
  places: { repo?: string }[],
): Place | { reason: string } {
  if (typeof catalogue !== 'string' || !catalogue.startsWith('/'))
    return {
      reason:
        'The design record is not connected. Set cockpit.catalogue to the absolute path of its clone.',
    }
  const mapped = textsBy(prototypeRepos, 'cockpit.prototypeRepos')
  for (const [name, path] of mapped) absolute(path, `cockpit.prototypeRepos.${name}`)
  const paths = reposOf(catalogue, places, mapped)
  return { catalogue, paths, id: JSON.stringify([catalogue, ...paths]) }
}

const unreadable = (error: unknown) => ({
  reason: `The design record cannot be read. ${sentence(error)}`,
})

export async function galleryOf(
  ...settings: Parameters<typeof placeOf>
): Promise<Gallery | { reason: string }> {
  const place = placeOf(...settings)
  if ('reason' in place) return place
  try {
    return await newest(place)
  } catch (error) {
    return unreadable(error)
  }
}

export function lastGallery(...settings: Parameters<typeof placeOf>): Gallery | undefined {
  const place = placeOf(...settings)
  return 'id' in place && shown?.id === place.id ? shown.gallery : undefined
}

export type Listed = Omit<Gallery, 'entries'> & {
  entries: (Entry & { located: Checked[] | undefined })[]
  checking: boolean
  old?: string
}

export async function listedGallery(
  ...settings: Parameters<typeof placeOf>
): Promise<Listed | { reason: string }> {
  const place = placeOf(...settings)
  if ('reason' in place) return place
  const known = shown?.id === place.id ? shown : undefined
  if (!known || Date.now() - known.askedAt > askAgainAfterMs) refresh(place)
  if (known) {
    const { gallery, askedAt, failure } = known
    const old = failure
      ? `It could not be read again. ${failure}`
      : Date.now() - askedAt > oldAfterMs
        ? 'It is being read again.'
        : undefined
    return { ...gallery, checking: refreshing !== undefined, old }
  }
  const name = basename(place.catalogue)
  try {
    const repos: Repos = new Map([[name, await open(name, place.catalogue)]])
    const { entries, ...record } = await readCatalogue(repos, name)
    return {
      ...record,
      entries: entries.map((entry) => ({ ...entry, located: undefined })),
      checking: true,
    }
  } catch (error) {
    return unreadable(error)
  }
}
