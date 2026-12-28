import type { JsonValue } from '@earendil-works/chord/json'
import { implementAction } from '../../lib/actions.ts'
import type { ActionContext } from '../../server/actions.ts'
import { CockpitApi } from '../cockpit/api.ts'
import { CockpitLaneApi } from '../cockpit-lane/api.ts'
import { inScope, scopes } from './docs-place.shared.ts'
import { FindAction, LibraryAction, PlanAction, ReadAction } from './docs-refs.shared.ts'
import type { Hit, LibraryDoc, Plan, Spot } from './docs-refs.shared.ts'
import { shownBody } from './documents.ts'
import type { Documents } from './documents.ts'
import { cleanPath } from './git.ts'
import { findIn, Moved, pageOf, slugOf, textOf } from './library-search.ts'
import type { Text } from './library-search.ts'
import {
  catalogShape,
  deliveryShape,
  hitsShape,
  journeyShape,
  pageShape,
  roadmapShape,
} from './plan-shapes.ts'
import type { Links } from './page-links.ts'
import type { Page } from './plan-shapes.ts'
import { hideInPart, shownText } from './page-text.ts'
import type { Head } from './server.ts'
import { field, planOf } from './settings.ts'
import { sharedReads } from './shared-reads.ts'

type Sources = {
  headOf: (args: unknown, ctx: ActionContext) => Promise<Head | { reason: string }>
  documentsOf: (head: Head) => Promise<Documents | { reason: string }>
}
type PlanRead = 'roadmap' | 'journey' | 'catalog' | 'search' | 'read' | 'delivery'

type Listed = NonNullable<(typeof LibraryAction)['result']>
type Found = NonNullable<(typeof FindAction)['result']>
type Opened = NonNullable<(typeof ReadAction)['result']>

const sharedByPages = new AbortController().signal
const longestQuery = 120
const sentence = (error: unknown) => (error as Error).message.split('\n')[0]
const unavailable = (reason: string) => ({ state: 'unavailable' as const, reason })

function searchOf(args: unknown) {
  const query = field(args, 'query')
  const scope = scopes.find((item) => item === field(args, 'scope'))
  if (typeof query !== 'string' || !query.trim() || query.length > longestQuery || !scope)
    throw new Error(`Search for up to ${longestQuery} characters in ${scopes.join(', ')}.`)
  return { query: query.trim(), scope }
}

function ownOf(args: unknown) {
  const own = field(args, 'own')
  if (own !== undefined && (typeof own !== 'string' || own.length > 255))
    throw new Error('Open the document from the Plans page: its own address is wrong.')
  return own
}

const shownHit = (hit: Hit) => ({ ...hit, excerpt: hideInPart(hit.excerpt) })

function spotOf(args: unknown): Spot {
  const spot: Record<string, string | number> = {}
  const checks: Record<keyof Spot, (value: unknown) => boolean> = {
    path: (value) => typeof value === 'string' && value.length <= 256 && cleanPath(value),
    sha: (value) => typeof value === 'string' && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(value),
    line: (value) => Number.isSafeInteger(value) && Number(value) >= 1,
    offset: (value) => Number.isSafeInteger(value) && Number(value) >= 0,
    task: (value) => typeof value === 'string' && /^[\w-]{1,60}$/.test(value),
    section: (value) => typeof value === 'string' && value !== '' && value.length <= 512,
  }
  for (const [name, fits] of Object.entries(checks)) {
    const value = field(args, name)
    if (value === undefined && name !== 'path') continue
    if (!fits(value))
      throw new Error(`Open the document from the Plans page: its ${name} is wrong.`)
    spot[name] = value as string | number
  }
  return spot as Spot
}

export function withoutTitle(text: string) {
  const start = text.trimStart()
  const title = /^(?:#[ \t].*|.+\n=+[ \t]*)(?:\n|$)/.exec(start)
  return title ? start.slice(title[0].length) : text
}

export function libraryActions({ headOf, documentsOf }: Sources) {
  const shared = sharedReads()
  let kept: { root: string; sha: string; texts: Text[] } | undefined

  async function planSource(ctx: ActionContext, args: unknown) {
    const cockpit = ctx.host.need(CockpitApi)
    await cockpit.admit(ctx, 'read')
    const place = (await cockpit.places()).find((item) => item.id === field(args, 'place'))
    if (!place) throw new Error('Name a place in cockpit.places.')
    const plan = planOf(await cockpit.setting('plans'), place.id)
    const lane = ctx.host.need(CockpitLaneApi)
    const ask = async (
      extension: string,
      read: PlanRead,
      input: JsonValue,
      signal = sharedByPages,
    ) => {
      const answer = await lane.ask(place.id, [extension, read], input, signal)
      if (answer.state === 'unavailable') throw new Error(answer.reason)
      return answer.answer
    }
    return { id: place.id, plan, ask, lane }
  }
  type Source = Awaited<ReturnType<typeof planSource>>

  const catalogOf = ({ id, ask }: Source, extension: string) =>
    shared(`${id} catalog`, async () => {
      const found = catalogShape(await ask(extension, 'catalog', null))
      return { ...found, scoped: true, note: null }
    })

  async function repositoryOf(args: unknown, ctx: ActionContext) {
    const head = await headOf(args, ctx)
    if ('reason' in head) return head
    const found = await documentsOf(head)
    if ('reason' in found) return found
    const docs = found.docs.map((doc): LibraryDoc => ({ ...doc, archived: false }))
    const texts = async () => {
      const { git, sha } = head
      if (kept?.root === git.root && kept.sha === sha) return kept.texts
      const bodies = await git.read(docs.map(({ path }) => found.files.get(path)!.oid))
      const read = docs.map((doc, index) => textOf(doc, shownBody(bodies[index])))
      kept = { root: git.root, sha, texts: read }
      return read
    }
    return { sha: head.sha, docs, note: found.note, texts }
  }

  const shownPage = async (links: Pick<Links, 'place' | 'own'>, docs: LibraryDoc[], page: Page) => {
    const { text, ...rest } = page
    const body = page.line === 1 ? withoutTitle(text) : text
    const paths = docs.map(({ path }) => path)
    const shown = await shownText(hideInPart(body), { ...links, from: page.path, paths })
    return { state: 'read' as const, ...rest, ...shown }
  }

  return {
    plan: implementAction(PlanAction, async (args, ctx): Promise<Plan | { state: 'none' }> => {
      const source = await planSource(ctx, args)
      const { id, plan, ask, lane } = source
      if (!plan) return { state: 'none' }
      const { extension, walkthrough } = plan
      const [roadmap, journey, delivery, todos] = await Promise.all([
        shared(`${id} roadmap`, async () => roadmapShape(await ask(extension, 'roadmap', null))),
        walkthrough &&
          shared(`${id} journey`, async () => journeyShape(await ask(extension, 'journey', null))),
        shared(`${id} delivery`, async () => deliveryShape(await ask(extension, 'delivery', null))),
        shared(`${id} todos`, async () => {
          const found = await lane.todos(id)
          if (found.state === 'unavailable') throw new Error(found.reason)
          return found.todos
        }),
      ])
      return { state: 'plan', walkthrough, roadmap, journey, delivery, todos }
    }),
    library: implementAction(LibraryAction, async (args, ctx): Promise<Listed> => {
      const source = await planSource(ctx, args)
      if (source.plan) return await catalogOf(source, source.plan.extension)
      const found = await repositoryOf(args, ctx)
      if ('reason' in found) return unavailable(found.reason)
      return {
        state: 'read',
        value: { sha: found.sha, scoped: false, docs: found.docs, note: found.note },
        freshness: { state: 'fresh', at: Date.now() },
      }
    }),
    find: implementAction(FindAction, async (args, ctx): Promise<Found> => {
      const { plan, ask } = await planSource(ctx, args)
      const search = searchOf(args)
      try {
        if (plan) {
          const found = hitsShape(await ask(plan.extension, 'search', search, ctx.signal))
          return { state: 'read', sha: found.sha, hits: found.hits.map(shownHit) }
        }
        const found = await repositoryOf(args, ctx)
        if ('reason' in found) return unavailable(found.reason)
        const texts = (await found.texts()).filter(({ doc }) => inScope(doc.path, search.scope))
        const hits = findIn(texts, search.query)
        return {
          state: 'read',
          sha: found.sha,
          hits: hits.map(shownHit),
        }
      } catch (error) {
        return unavailable(sentence(error))
      }
    }),
    read: implementAction(ReadAction, async (args, ctx): Promise<Opened> => {
      const source = await planSource(ctx, args)
      const spot = spotOf(args)
      const links = { place: source.id, own: ownOf(args) }
      try {
        if (source.plan) {
          const { task, section, ...where } = spot
          const [page, library] = await Promise.all([
            source.ask(
              source.plan.extension,
              'read',
              {
                ...where,
                ...(task === undefined ? {} : { packet: task }),
                ...(section === undefined ? {} : { anchor: section }),
              },
              ctx.signal,
            ),
            catalogOf(source, source.plan.extension),
          ])
          return await shownPage(
            links,
            library.state === 'read' ? library.value.docs : [],
            pageShape(page),
          )
        }
        const found = await repositoryOf(args, ctx)
        if ('reason' in found) return unavailable(found.reason)
        const text = (await found.texts()).find(({ doc }) => doc.path === spot.path)
        if (!text) return unavailable(`${spot.path} is not a document of this place.`)
        if (spot.sha !== undefined && spot.sha !== found.sha)
          throw new Moved('This document changed since.')
        const section = spot.section === undefined ? {} : { section: slugOf(spot.section) }
        return await shownPage(links, found.docs, pageOf(text, found.sha, { ...spot, ...section }))
      } catch (error) {
        const reason = sentence(error)
        const moved = error instanceof Moved || /^(?:The plan changed|Reopen )/.test(reason)
        return { ...unavailable(reason), ...(moved ? { moved: true as const } : {}) }
      }
    }),
  }
}
