import { createEffect, createMemo, createSignal, onSettled } from 'solid-js'
import type { Accessor } from 'solid-js'
import { keepLast, ROOT, useAction, useExternal, useViewport } from '@/sdk/solid'
import { cell } from '../../lib/cell.web.ts'
import { PlacesAction } from '../cockpit/refs.ts'
import type { Place } from '../cockpit/refs.ts'
import type { Navigation, Page } from '../cockpit/ui.solid.tsx'
import { hrefOf, resolveTarget } from './address.web.ts'
import { fromLanes, isUnder } from './trail.web.ts'

const LAST_PLACE = 'cockpit.place'
const SIDEBAR = 'cockpit.sidebar'
const LIST = 'cockpit.list'
let openPlace: string | undefined
const hidden = cell(localStorage.getItem(SIDEBAR) === 'hidden')
export const listsAll = cell(localStorage.getItem(LIST) === 'all')

type MenuPage = Extract<Page, { page: 'lanes' | 'inbox' | 'docs' | 'design' }>
const isOfMenu = (page: Page): page is MenuPage =>
  ['lanes', 'inbox', 'docs', 'design'].includes(page.page)

export const isOfOne = (page: Page | undefined) => page?.page === 'docs' || page?.page === 'design'

export function listAll(all: boolean) {
  localStorage.setItem(LIST, all ? 'all' : 'one')
  listsAll.set(all)
}

export function toggleSidebar() {
  const next = !hidden.get()
  localStorage.setItem(SIDEBAR, next ? 'hidden' : 'shown')
  hidden.set(next)
}

export function useNavigation(places: Accessor<readonly Place[] | undefined>): Navigation {
  const [hash, setHash] = createSignal(location.hash, { equals: false })
  onSettled(() => {
    const changed = () => {
      setHash(location.hash)
    }
    changed()
    const clicked = ({ target: at }: MouseEvent) => {
      const link = at instanceof Element ? at.closest('a') : null
      if (link?.getAttribute('href') === location.hash) changed()
    }
    addEventListener('hashchange', changed)
    addEventListener('click', clicked)
    return () => {
      removeEventListener('hashchange', changed)
      removeEventListener('click', clicked)
    }
  })
  const wantsAll = useExternal(listsAll.get, listsAll.subscribe)
  const viewport = useViewport()
  const isPhone = () => viewport() === 'phone'
  const target = createMemo(() =>
    resolveTarget(
      hash(),
      places() ?? [],
      localStorage.getItem(LAST_PLACE),
      { page: isPhone() ? 'lanes' : 'agent' },
      openPlace,
    ),
  )
  const place = createMemo(() => target()?.place)
  createEffect(place, (id) => {
    if (id === undefined) return
    openPlace = id
    localStorage.setItem(LAST_PLACE, id)
  })
  const go = (to: string, page: Page) => {
    const href = hrefOf(to, page)
    const isFirst = isOfMenu(page) && href === hrefOf(to, { page: page.page })
    if (isPhone() && isUnder(href)) history.back()
    else if (isPhone() && isFirst) fromLanes(hrefOf(to, { page: 'lanes' }), href)
    else location.hash = href
  }
  return {
    place,
    page: () => target()?.page ?? { page: 'agent' },
    open: (page, to) => {
      const at = to ?? target()?.place
      if (at !== undefined) go(at, page)
    },
    switchPlace: (to) => {
      const page = target()?.page.page
      const next = places()?.find(({ id }) => id === to)
      const isThere =
        page === 'inbox' ||
        page === 'messages' ||
        page === 'lanes' ||
        (page === 'docs' && next?.docs) ||
        (page === 'design' && next?.design)
      go(to, { page: isThere ? page : isPhone() ? 'lanes' : 'agent' })
    },
    sidebarHidden: useExternal(hidden.get, hidden.subscribe),
    toggleSidebar,
    listsAll: () => wantsAll() && (places()?.length ?? 0) > 1 && !isOfOne(target()?.page),
  }
}

export function navigation() {
  const { data } = useAction(PlacesAction, null, {
    conversation: ROOT,
    onError: keepLast,
  })
  const value = useNavigation(() => data()?.places)
  return () => value
}
