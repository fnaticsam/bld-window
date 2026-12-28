import type { Place } from '../cockpit/refs.ts'
import type { DesignSection, Page } from '../cockpit/ui.solid.tsx'

export type Target = { place: string; page: Page }

const partsOf = (page: Page): (string | number | undefined)[] => {
  switch (page.page) {
    case 'agent':
      return [page.lane, page.worker]
    case 'landed':
      return [page.landing]
    case 'inbox':
      return [page.question]
    case 'docs':
      return [page.path, page.at]
    case 'design':
      return page.section ? ['system', page.section] : [page.prototype, page.version]
    case 'messages':
      return [page.thread]
    case 'main':
    case 'lanes':
      return []
    case 'system':
      return [page.part]
    default:
      return page satisfies never
  }
}

export function hrefOf(place: string, page: Page) {
  const parts = partsOf(page).filter((part) => part !== undefined)
  return `#/${[place, page.page, ...parts].map(encodeURIComponent).join('/')}`
}

const isSection = (name: string | undefined): name is DesignSection =>
  name === 'tokens' || name === 'inventory'

function pageOf(name: string, first?: string, second?: string): Page | undefined {
  switch (name) {
    case 'agent':
      return {
        page: 'agent',
        ...(first ? { lane: first } : {}),
        ...(first && second ? { worker: second } : {}),
      }
    case 'landed':
      return first ? { page: 'landed', landing: first } : { page: 'agent' }
    case 'inbox':
      return { page: 'inbox', ...(first ? { question: first } : {}) }
    case 'docs':
      return {
        page: 'docs',
        ...(first ? { path: first } : {}),
        ...(first && second ? { at: second } : {}),
      }
    case 'design':
      if (first === 'system' && isSection(second)) return { page: 'design', section: second }
      return {
        page: 'design',
        ...(first ? { prototype: first } : {}),
        ...(first && second && /^[1-9]\d{0,8}$/.test(second) ? { version: Number(second) } : {}),
      }
    case 'messages':
      return { page: 'messages', ...(first ? { thread: first } : {}) }
    case 'main':
      return { page: 'main' }
    case 'lanes':
      return { page: 'lanes' }
    case 'system':
      return {
        page: 'system',
        ...(first === 'usage' || first === 'storage' ? { part: first } : {}),
      }
    default:
      return undefined
  }
}

const decode = (part: string) =>
  new URLSearchParams(`part=${part.replaceAll('+', '%2B')}`).get('part') ?? ''

export function targetOf(hash: string): Target | undefined {
  if (!hash.startsWith('#/')) return undefined
  const [place, name, first, second] = hash.slice(2).split('/').map(decode)
  const page = name ? pageOf(name, first, second) : undefined
  return place && page ? { place, page } : undefined
}

export function resolveTarget(
  hash: string,
  places: readonly Place[],
  last: string | null,
  start: Page = { page: 'agent' },
  open?: string,
): Target | undefined {
  const target = targetOf(hash)
  if (target) return target
  const isKnown = hash.length <= 2 && places.some(({ id }) => id === last)
  const place = open ?? (isKnown && last !== null ? last : places[0]?.id)
  return place === undefined ? undefined : { place, page: start }
}
