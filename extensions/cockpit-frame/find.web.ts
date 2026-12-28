import { createMemo } from 'solid-js'
import {
  keepLast,
  ROOT,
  showSurface,
  useAction,
  useEnabled,
  useProvided,
  useSurface,
  useViewport,
} from '@/sdk/solid'
import type { PaletteItem } from '@/sdk/solid'
import { EveryLaneAction, PlacesAction } from '../cockpit/refs.ts'
import { CockpitNavigation } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { openSettings } from '../settings/ui.solid.tsx'
import { hrefOf } from './address.web.ts'
import { useItems } from './pages.web.ts'

export function findable() {
  const quiet = { conversation: ROOT, onError: keepLast }
  const places = useAction(PlacesAction, null, quiet)
  const lanes = useAction(EveryLaneAction, null, quiet)
  const surface = useSurface()
  const hasTelemetry = useEnabled('cockpit-system')
  const viewport = useViewport()
  const nav = useProvided(CockpitNavigation, () => null)
  const open = (place: string, page: Page) => () => {
    if (surface() !== 'cockpit') showSurface('cockpit')
    location.hash = hrefOf(place, page)
  }
  const here = () => places.data()?.places.find(({ id }) => id === nav()?.place())
  const items = useItems(here, () => 'phone')
  const pages = (): PaletteItem[] => {
    const at = here()
    if (!at || surface() !== 'cockpit' || viewport() !== 'phone') return []
    return [
      ...[
        ...items(),
        ...(hasTelemetry() ? [{ page: 'system' as const, title: 'Telemetry' }] : []),
      ].map(({ page, title }) => ({
        id: `cockpit.page.${page}`,
        title,
        group: 'Pages',
        run: open(at.id, { page }),
      })),
      { id: 'cockpit.settings', title: 'Settings', group: 'Pages', run: () => openSettings() },
    ]
  }
  return createMemo((): readonly PaletteItem[] => {
    const known = places.data()?.places ?? []
    const place = ({ id, title, tool }: (typeof known)[number]) => ({
      id: `cockpit.place.${id}`,
      title,
      group: tool ? 'Tools' : 'Projects',
      run: open(id, { page: 'agent' }),
    })
    return [
      ...known.filter(({ tool }) => !tool).map(place),
      ...known.filter(({ tool }) => tool).map(place),
      ...(lanes.data()?.lanes ?? []).map((lane) => ({
        id: `cockpit.lane.${lane.id}`,
        title: lane.name,
        group: 'Lanes',
        detail: `${known.find(({ id }) => id === lane.place)?.title ?? lane.place} on ${lane.host}`,
        run: open(lane.place, { page: 'agent', lane: lane.id }),
      })),
      ...pages(),
    ]
  })
}
