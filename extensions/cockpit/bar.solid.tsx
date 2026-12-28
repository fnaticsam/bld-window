import { ChevronLeft, PanelLeft } from '@lucide/solid'
import { Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, plural, useExternal, useProvided, useViewport } from '@/sdk/solid'
import { WaitsDot } from './marks.solid.tsx'
import { CockpitNavigation } from './points.web.ts'
import type { Navigation } from './points.web.ts'
import { waitsElsewhere } from './state.web.ts'

const look = 'size-8 shrink-0 rounded-[10px] text-muted-foreground max-md:size-11'

function Start(props: { nav: Navigation; nested: boolean }) {
  const viewport = useViewport()
  const isInMenu = () => ['inbox', 'docs', 'design', 'messages'].includes(props.nav.page().page)
  const waits = useExternal(waitsElsewhere.get, waitsElsewhere.subscribe)
  return (
    <Show
      when={viewport() === 'phone'}
      fallback={
        <Button
          aria-label={props.nav.sidebarHidden() ? 'Show sidebar' : 'Hide sidebar'}
          class={look}
          onClick={() => props.nav.toggleSidebar()}
          size={null}
          variant="ghost"
        >
          <PanelLeft class="size-4" />
        </Button>
      }
    >
      <Show when={!props.nested && !isInMenu()}>
        <Button
          aria-label={`Back to the lanes${waits() ? `, ${plural(waits(), 'other question')} waiting` : ''}`}
          class={cn(look, 'relative')}
          onClick={() => props.nav.open({ page: 'lanes' })}
          size={null}
          variant="ghost"
        >
          <ChevronLeft class="size-4" />
          <Show when={waits()}>
            <WaitsDot class="absolute top-1/2 left-[30px] -translate-y-1/2" />
          </Show>
        </Button>
      </Show>
      <Show when={!props.nested && isInMenu()}>
        <i />
      </Show>
    </Show>
  )
}

export function BarStart(props: { nested?: boolean }) {
  const nav = useProvided(CockpitNavigation, () => null)
  return <Show when={nav()}>{(at) => <Start nav={at()} nested={!!props.nested} />}</Show>
}
