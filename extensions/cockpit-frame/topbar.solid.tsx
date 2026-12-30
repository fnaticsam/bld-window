import {
  ArrowUpRight,
  ChevronDown,
  Ellipsis,
  Orbit,
  Search,
  SlidersHorizontal,
} from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { createMemo, createSignal, flush, For, Show } from 'solid-js'
import { cn, formatKeys, isMac, plural, runCommand, useEnabled, useViewport } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import type { LastActive, LastLooked, Place } from '../cockpit/refs.ts'
import type { Navigation } from '../cockpit/ui.solid.tsx'
import { openSettings } from '../settings/ui.solid.tsx'
import { hrefOf } from './address.web.ts'
import { itemOf, useItems } from './pages.web.ts'
import type { Item } from './pages.web.ts'
import { menuPlaces } from './places.web.ts'
import { Badge, PlaceIcon, WaitsDot, WorkingDots } from '../cockpit/ui.solid.tsx'
import { NewLaneButton } from '../cockpit-lane/ui.solid.tsx'

const OWN_APP = 'open:own-app'
const MORE = 'show:more'
const ALL = 'show:all'
const TELEMETRY = 'open:telemetry'
const SETTINGS = 'open:settings'
const allColor = '#7341ce'
const shortcut = formatKeys('mod+k').join(isMac ? '' : ' ')

function WorkingNow(props: { count: number; isPartial: boolean }) {
  return (
    <span
      class="flex items-center gap-1.5 text-[11px] leading-3.5 text-muted-foreground max-md:text-[12px]"
      data-working={props.count}
      title={`${props.isPartial ? 'At least ' : ''}${plural(props.count, 'agent')} working in this project now`}
    >
      <WorkingDots />
      <span class="whitespace-nowrap tabular-nums">
        <For each={[props.count]}>
          {(count) => <span class="inline-block animate-tick">{count}</span>}
        </For>
        {props.isPartial ? '+' : ''} working
      </span>
    </span>
  )
}

export function TopBar(props: {
  places: Place[]
  active: LastActive
  looked: LastLooked
  place: Place
  icons: Record<string, string> | undefined
  nav: Navigation
  waiting: (place: string) => number | undefined
  questions: number | undefined
  elsewhere: number
  elsewhereUnread: boolean
  isUnread: boolean
  waits: boolean
  working?: { count: number; isPartial: boolean }
  list?: { count: number | undefined }
  all?: {
    title: string
    isOn: boolean
    count: number | undefined
    isUnread: boolean
    choose: (on: boolean) => void
  }
}) {
  const viewport = useViewport()
  const hasTelemetry = useEnabled('cockpit-system')
  const all = () => (props.all?.isOn ? props.all : undefined)
  const shownTitle = () => all()?.title ?? props.place.title
  const tabs = useItems(
    () => props.place,
    viewport,
    () => !!all(),
  )
  const inboxLabel = () =>
    [
      'Open the Inbox',
      props.questions === undefined
        ? 'questions unknown'
        : props.questions && `${plural(props.questions, 'question')} here`,
      props.elsewhere && `${props.elsewhere} in other projects`,
      props.elsewhereUnread && 'some projects could not be read',
    ]
      .filter(Boolean)
      .join(', ')
  const labelOf = ({ page: to, title }: Item) => {
    if (to === 'inbox') return inboxLabel()
    return to === 'agent' && props.waits ? `${title}, waiting for you` : title
  }
  const page = () => {
    const shown = itemOf(props.nav.page())
    return shown === 'main' || shown === 'lanes' || shown === 'landed' ? 'agent' : shown
  }
  const isNews = ({ id }: Place) => (props.active[id] ?? 0) > (props.looked[id] ?? 0)
  const alwaysShown = () =>
    props.places.filter(({ id }) => id === props.place.id || props.waiting(id))
  const [menu, setMenu] = createSignal<ReturnType<typeof menuPlaces>>({ order: [], hidden: [] })
  const listed = createMemo(() => menu().order.filter((place) => !menu().hidden.includes(place)))
  const rows = new Map<string, HTMLElement>()
  const showAll = () => {
    const [first] = menu().hidden
    setMenu(({ order }) => ({ order, hidden: [] }))
    flush()
    rows.get(first.id)?.focus()
  }
  return (
    <header
      class="flex h-14 shrink-0 items-stretch border-b bg-sidebar max-md:h-[52px]"
      data-list={props.list ? '' : undefined}
      data-ui="cockpit-top"
    >
      <DropdownMenu
        onAction={(value) => {
          if (value === MORE) showAll()
          else if (value === SETTINGS) openSettings()
          else if (value === TELEMETRY) props.nav.open({ page: 'system' })
          else if (value === ALL) props.all?.choose(true)
          else if (value !== OWN_APP) {
            props.all?.choose(false)
            props.nav.switchPlace(value)
          } else if (props.place.app) window.open(props.place.app, '_blank', 'noopener,noreferrer')
        }}
        onOpenChange={(open) => {
          if (open) setMenu(menuPlaces(props.places, props.active, alwaysShown()))
        }}
      >
        <DropdownMenuTrigger
          aria-label={`${shownTitle()}, switch project`}
          class="mx-1 my-1.5 flex w-[280px] min-w-0 shrink-0 items-center gap-[9px] rounded-[10px] pr-2.5 pl-3 hover:bg-foreground/5 max-md:my-[3px] max-md:min-h-11 max-md:w-auto max-md:shrink max-md:pl-2"
        >
          <PlaceIcon
            color={all() ? allColor : props.place.color}
            icon={all() ? undefined : props.icons?.[props.place.id]}
          />
          <span class="min-w-0 text-left">
            <span class="flex min-w-0 items-center gap-[7px]">
              <strong class="truncate text-[15px] leading-5 font-bold tracking-[-0.4px]">
                {shownTitle()}
              </strong>
            </span>
            <Show when={props.list?.count}>
              {(count) => <span data-lane-count>{plural(count(), 'lane')}</span>}
            </Show>
            <Show when={props.working?.count ? props.working : undefined}>
              {(working) => <WorkingNow {...working()} />}
            </Show>
          </span>
          <ChevronDown class="size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          class="flex w-72 flex-col overflow-hidden rounded-xl p-0"
        >
          <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-[5px]">
            <Show when={props.all}>
              {(entry) => (
                <DropdownMenuItem
                  aria-label={[
                    entry().title,
                    entry().count && plural(entry().count!, 'question'),
                    entry().isUnread && 'some questions could not be read',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  class="min-h-11 gap-2.5 rounded-lg px-3 text-[13px]"
                  label={entry().title}
                  value={ALL}
                >
                  <span class="relative grid shrink-0 [--around:var(--popover)]">
                    <PlaceIcon color={allColor} icon={undefined} />
                    <Badge class="absolute -top-1.5 -right-1.5" count={entry().count ?? 0} />
                    <Show when={entry().isUnread && !entry().count}>
                      <span class="absolute -top-1.5 -right-1.5 text-[12px] leading-none font-semibold">
                        ?
                      </span>
                    </Show>
                  </span>
                  <span class={cn('min-w-0 flex-1 truncate', entry().isOn && 'font-semibold')}>
                    {entry().title}
                  </span>
                </DropdownMenuItem>
              )}
            </Show>
            <For each={listed()} keyed={(place) => place.id}>
              {(place) => (
                <DropdownMenuItem
                  ref={(row: HTMLElement) => rows.set(place().id, row)}
                  aria-label={[
                    place().title,
                    props.waiting(place().id) && plural(props.waiting(place().id)!, 'question'),
                    isNews(place()) && 'new activity',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  class="min-h-11 gap-2.5 rounded-lg px-3 text-[13px]"
                  label={place().title}
                  value={place().id}
                >
                  <span class="relative shrink-0 [--around:var(--popover)]">
                    <span
                      class={cn(
                        'grid',
                        !isNews(place()) &&
                          !props.waiting(place().id) &&
                          'opacity-60 brightness-[.88] grayscale',
                      )}
                    >
                      <PlaceIcon color={place().color} icon={props.icons?.[place().id]} />
                    </span>
                    <Badge
                      class="absolute -top-1.5 -right-1.5"
                      count={props.waiting(place().id) ?? 0}
                    />
                  </span>
                  <span
                    class={cn(
                      'min-w-0 flex-1 truncate',
                      !all() && place().id === props.place.id && 'font-semibold',
                    )}
                  >
                    {place().title}
                  </span>
                </DropdownMenuItem>
              )}
            </For>
            <Show when={menu().hidden.length}>
              <DropdownMenuItem
                aria-label="More projects"
                class="min-h-11 gap-2.5 rounded-lg px-3 text-[13px] text-muted-foreground"
                closeOnSelect={false}
                label="More"
                value={MORE}
              >
                <Ellipsis class="size-5 p-px" />
                More
              </DropdownMenuItem>
            </Show>
            <Show when={!all() && props.place.app}>
              <div class="mt-[5px] border-t pt-[5px]">
                <DropdownMenuItem
                  class="min-h-11 gap-2.5 rounded-lg px-3 text-[13px]"
                  label={`Open ${props.place.title}’s own app`}
                  value={OWN_APP}
                >
                  <ArrowUpRight class="size-5 p-px text-muted-foreground" />
                  <span class="min-w-0 flex-1 truncate">Open {props.place.title}’s own app</span>
                </DropdownMenuItem>
              </div>
            </Show>
          </div>
          <div class="flex shrink-0 gap-1 border-t p-[5px]">
            <Show when={hasTelemetry()}>
              <DropdownMenuItem
                class="min-h-11 flex-1 gap-2.5 rounded-lg px-3 text-[13px]"
                label="Telemetry"
                value={TELEMETRY}
              >
                <Orbit class="size-5 p-0.5 text-muted-foreground" />
                Telemetry
              </DropdownMenuItem>
            </Show>
            <DropdownMenuItem
              aria-haspopup="dialog"
              class="min-h-11 flex-1 gap-2.5 rounded-lg px-3 text-[13px]"
              label="Settings"
              value={SETTINGS}
            >
              <SlidersHorizontal class="size-5 p-0.5 text-muted-foreground" />
              Settings
            </DropdownMenuItem>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <Show
        when={viewport() === 'phone'}
        fallback={
          <nav
            aria-label={shownTitle()}
            class="@container flex min-w-0 flex-1 items-center gap-1 pl-3 whitespace-nowrap"
          >
            <For each={tabs()} keyed={(tab) => tab.page}>
              {(tab) => (
                <a
                  aria-current={page() === tab().page ? 'page' : undefined}
                  aria-label={labelOf(tab())}
                  class={cn(
                    'relative flex h-8 shrink-0 items-center gap-2 rounded-lg px-3 font-[550] transition-colors pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1',
                    page() === tab().page
                      ? 'bg-(--cockpit-build)/34 contrast-more:ring-1 contrast-more:ring-foreground'
                      : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
                  )}
                  href={hrefOf(props.place.id, { page: tab().page })}
                >
                  <span
                    aria-hidden="true"
                    class="absolute inset-0 hidden @max-[520px]:block"
                    title={labelOf(tab())}
                  />
                  <span class="pointer-events-none relative shrink-0">
                    <Dynamic class="size-4" component={tab().icon} stroke-width={1.5} />
                    <Show when={tab().page === 'agent' && props.waits}>
                      <WaitsDot class="absolute -top-1 -right-1.5" />
                    </Show>
                  </span>
                  <span class="flex items-baseline gap-[7px] @max-[520px]:contents">
                    <span class="@max-[520px]:sr-only">{tab().title}</span>
                    <Show when={tab().page === 'inbox' && props.elsewhere}>
                      <span class="text-[11px] font-normal tabular-nums">+{props.elsewhere}</span>
                    </Show>
                  </span>
                  <Show when={tab().page === 'inbox'}>
                    <Badge class="[--around:transparent]" count={props.questions ?? 0} />
                    <Show when={props.isUnread && !props.questions}>
                      <span class="text-[12px] font-semibold">?</span>
                    </Show>
                  </Show>
                </a>
              )}
            </For>
            <Button
              aria-label="Find a project, lane or command"
              class="relative mr-3.5 ml-auto h-8 w-52 shrink-0 justify-start gap-2 rounded-lg border bg-card/60 px-2.5 text-[13px] font-normal text-muted-foreground hover:bg-card pointer-coarse:after:absolute pointer-coarse:after:-inset-1 @max-[700px]:w-8 @max-[700px]:justify-center @max-[700px]:px-0"
              onClick={() => runCommand('ultimate.palette')}
              size={null}
              title={`Find (${shortcut})`}
              variant="ghost"
            >
              <Search class="size-4 shrink-0" stroke-width={1.5} />
              <span class="@max-[700px]:hidden">Find</span>
              <span class="ml-auto text-[11px] @max-[700px]:hidden">{shortcut}</span>
            </Button>
          </nav>
        }
      >
        <Button
          aria-label="Find a project, lane or page"
          class="my-[3px] mr-1 ml-auto size-11 shrink-0 rounded-[10px] text-muted-foreground"
          onClick={() => runCommand('ultimate.palette')}
          size={null}
          variant="ghost"
        >
          <Search class="size-[17px]" />
        </Button>
        <Show when={props.list}>
          <NewLaneButton class="mr-2 shrink-0 max-md:size-11 max-md:after:inset-0" />
        </Show>
      </Show>
    </header>
  )
}
