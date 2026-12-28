import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { CockpitApi } from '../cockpit/api.ts'
import { drawnWith, inventoryOf, readPhoto } from './design-system.ts'
import { listDocuments, readDocument } from './documents.ts'
import type { Documents } from './documents.ts'
import { galleryOf, lastGallery, listedGallery } from './gallery.ts'
import { repository } from './git.ts'
import type { Gallery } from './gallery.ts'
import type { Repository } from './git.ts'
import { openPage } from './page.ts'
import type { Checked } from './page.ts'
import { libraryActions } from './library.ts'
import { drawnPictures, isPictureName, photoCopies, readPicture } from './pictures.ts'
import {
  DocAction,
  DocsAction,
  PhotoAction,
  PictureAction,
  PrototypePageAction,
  PrototypesAction,
  SystemAction,
} from './refs.ts'
import type { SystemRead } from './refs.ts'
import { field, textsBy } from './settings.ts'
import { isTokenFile, tokensOf } from './tokens.ts'

export const traceSealed = true
export const pollActions = [
  'prototypes',
  'page',
  'picture',
  'docs',
  'doc',
  'system',
  'photo',
  'plan',
  'library',
  'find',
  'read',
]

type Listing = NonNullable<(typeof PrototypesAction)['result']>

const tokenCap = 256 * 1024
const weekMs = 7 * 24 * 60 * 60 * 1000
const sentence = (error: unknown) => (error as Error).message.split('\n')[0]
const stillReading = 'Its saved page is still being looked up.'
const missing = (reason: string) => ({ state: 'missing' as const, reason })

async function gallerySettings(ctx: ActionContext) {
  const cockpit = ctx.host.need(CockpitApi)
  const [catalogue, prototypeRepos, places] = await Promise.all([
    cockpit.setting('catalogue'),
    cockpit.setting('prototypeRepos'),
    cockpit.places(),
  ])
  return [catalogue, prototypeRepos, places] as const
}

export type Head = { id: string; git: Repository; sha: string; listed?: string }

async function headOf(args: unknown, ctx: ActionContext): Promise<Head | { reason: string }> {
  const id = field(args, 'place')
  const place = (await ctx.host.need(CockpitApi).places()).find((item) => item.id === id)
  if (!place) throw new Error('Name a place in cockpit.places.')
  if (!place.repo)
    return { reason: `${place.title} has no repository. Set its repo in cockpit.places.` }
  const git = repository(place.repo)
  try {
    const { sha } = await git.commit('HEAD')
    return { id: place.id, git, sha, listed: await settingFor(place, 'documentLists', ctx) }
  } catch (error) {
    return { reason: `The repository of ${place.title} cannot be read. ${sentence(error)}` }
  }
}

const lists = new Map<string, { sha: string; listed?: string; list: Documents }>()

async function documentsOf({ git, sha, listed }: Head): Promise<Documents | { reason: string }> {
  const known = lists.get(git.root)
  if (known?.sha === sha && known.listed === listed) return known.list
  try {
    const list = await listDocuments(git, sha, listed)
    lists.set(git.root, { sha, listed, list })
    return list
  } catch (error) {
    return { reason: `The documents cannot be listed. ${sentence(error)}` }
  }
}

async function settingFor({ id }: Pick<Head, 'id'>, name: string, ctx: ActionContext) {
  return textsBy(await ctx.host.need(CockpitApi).setting(name), `cockpit.${name}`).get(id)
}

async function tokensIn(head: Head, ctx: ActionContext): Promise<Partial<SystemRead>> {
  const { id, git, sha } = head
  const named = await settingFor(head, 'tokenFiles', ctx)
  const files = await git.tree(sha)
  const found = named ? [named] : [...files.keys()].filter(isTokenFile)
  if (!found.length) return {}
  const [file] = found
  const fix = `cockpit.tokenFiles.${id}`
  if (found.length > 1)
    return { problems: [`${found.length} files could hold the design tokens. Name one in ${fix}.`] }
  if (!files.has(file)) return { problems: [`${file} is not in the repository. Correct ${fix}.`] }
  const { oid, size } = files.get(file)!
  if (size > tokenCap)
    return { problems: [`${file} is larger than 256 KB. Name a smaller token file in ${fix}.`] }
  const [css] = await git.read([oid])
  const { groups, left } = tokensOf(css?.toString() ?? '')
  if (!groups.length)
    return named ? { problems: [`${file} defines no design tokens. Correct ${fix}.`] } : {}
  const gallery = await listedGallery(...(await gallerySettings(ctx)))
  return {
    tokens: { file, groups, left },
    prototype: 'reason' in gallery ? null : drawnWith(gallery, git.root, file),
  }
}

async function inventoryIn(head: Head): Promise<Partial<SystemRead>> {
  const list = await documentsOf(head)
  return 'reason' in list
    ? { problems: [list.reason] }
    : { inventory: await inventoryOf(head.git, list) }
}

function pictureOf(located: Checked[], drawn: Set<string>) {
  const opened = located.findLast((page) => page.state === 'saved')
  return opened && drawn.has(opened.picture) ? opened.picture : null
}

export const actions = {
  prototypes: implementAction(PrototypesAction, async (_, ctx): Promise<Listing> => {
    const cockpit = ctx.host.need(CockpitApi)
    await cockpit.admit(ctx, 'read')
    const gallery = await listedGallery(...(await gallerySettings(ctx)))
    if ('reason' in gallery)
      return {
        prototypes: [],
        unreadable: [],
        freshness: { state: 'unavailable', reason: gallery.reason },
      }
    const [places, drawn] = await Promise.all([cockpit.places(), drawnPictures(ctx.host.home)])
    const { at, entries, unreadable, checking, old } = gallery
    return {
      prototypes: entries.map(({ located, versions, folders: _folders, ...entry }) => ({
        ...entry,
        place: places.find((place) => place.prototypes.includes(entry.project))?.id ?? null,
        picture: located ? pictureOf(located, drawn) : null,
        versions: versions.map(({ label, date }, index) => {
          const page = located?.[index]
          if (!page) return { label, date, page: 'missing', reason: stillReading, link: null }
          return page.state === 'saved'
            ? { label, date, page: 'saved', reason: '', link: null }
            : { label, date, page: 'missing', reason: page.reason, link: page.link }
        }),
      })),
      unreadable,
      ...(checking ? { checking: true as const } : {}),
      freshness: old
        ? { state: 'stale', at, reason: old }
        : Date.now() - at > weekMs
          ? { state: 'stale', at, reason: 'This copy of the record is over a week old.' }
          : { state: 'fresh', at },
    }
  }),
  page: implementAction(PrototypePageAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const id = field(args, 'id')
    const version = field(args, 'version')
    if (typeof id !== 'string' || typeof version !== 'number' || !Number.isInteger(version))
      throw new Error('Name the prototype and its version.')
    const settings = await gallerySettings(ctx)
    const locatedIn = ({ entries }: Gallery) =>
      entries.find((entry) => entry.id === id)?.located[version - 1]
    const known = lastGallery(...settings)
    let located = known && locatedIn(known)
    if (!located) {
      const gallery = await galleryOf(...settings)
      if ('reason' in gallery) return missing(gallery.reason)
      located = locatedIn(gallery)
    }
    if (!located) return missing('This version is not in the design record.')
    if (located.state === 'missing') return missing(located.reason)
    const tag = `${located.repo.name}@${located.sha}:${located.path}`
    if (field(args, 'known') === tag) return { state: 'same' as const }
    try {
      const page = await openPage(
        located,
        photoCopies(ctx.host.home, field(args, 'phone') === true ? 'phone' : 'desktop').read,
      )
      return page.state === 'saved' ? { ...page, tag } : page
    } catch (error) {
      return missing(`This page could not be read. ${sentence(error)}`)
    }
  }),
  picture: implementAction(PictureAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const name = field(args, 'name')
    if (!isPictureName(name)) throw new Error('Name a picture from the prototype list.')
    return { data: (await readPicture(ctx.host.home, name)).toString('base64') }
  }),
  docs: implementAction(DocsAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const head = await headOf(args, ctx)
    if ('reason' in head) return missing(head.reason)
    const list = await documentsOf(head)
    if ('reason' in list) return missing(list.reason)
    return { state: 'read' as const, sha: head.sha, docs: list.docs, design: list.design }
  }),
  doc: implementAction(DocAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const path = field(args, 'path')
    if (typeof path !== 'string') throw new Error('Name the document to read.')
    const head = await headOf(args, ctx)
    if ('reason' in head) return missing(head.reason)
    const list = await documentsOf(head)
    if ('reason' in list) return missing(list.reason)
    const doc = await readDocument(head.git, head.sha, list, path)
    if ('reason' in doc) return missing(doc.reason)
    return { state: 'read' as const, sha: head.sha, path, ...doc }
  }),
  system: implementAction(SystemAction, async (args, ctx): Promise<SystemRead> => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const head = await headOf(args, ctx)
    const none: SystemRead = {
      tokens: null,
      inventory: null,
      prototype: null,
      problems: [],
    }
    if ('reason' in head) return { ...none, problems: [head.reason] }
    const [tokens, inventory] = await Promise.all([tokensIn(head, ctx), inventoryIn(head)])
    return {
      ...none,
      ...tokens,
      ...inventory,
      problems: [...(tokens.problems ?? []), ...(inventory.problems ?? [])],
    }
  }),
  photo: implementAction(PhotoAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const head = await headOf(args, ctx)
    if ('reason' in head) return missing(head.reason)
    const path = await settingFor(head, 'designPhotos', ctx)
    if (!path) return { state: 'none' as const }
    const photo = await readPhoto(head.git, head.sha, path, `cockpit.designPhotos.${head.id}`)
    return 'reason' in photo ? missing(photo.reason) : { state: 'read' as const, ...photo }
  }),
  ...libraryActions({ headOf, documentsOf }),
}

export default function design(host: ExtensionHost) {
  host.need(CockpitApi)
  return defineExtension({ name: 'cockpit-design' })
}
