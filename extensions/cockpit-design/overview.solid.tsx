import { ChevronDown } from '@lucide/solid'
import { cn } from 'cn'
import { createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Skeleton } from '@/components/ui/skeleton.solid.tsx'
import { errorMessage, ROOT, useAction } from '@/sdk/solid'
import { keepLast } from '../../lib/errors.shared.ts'
import type { Freshness } from '../cockpit/refs.ts'
import type { DesignSection } from '../cockpit/ui.solid.tsx'
import {
  Bar,
  dayName,
  monthName,
  Quiet,
  selectClass,
  Status,
  StatusDot,
  statusNames,
  TextButton,
} from './parts.solid.tsx'
import { PictureAction } from './refs.ts'
import type { Prototype } from './refs.ts'
import { SystemCards, useSystem } from './system-cards.solid.tsx'

const recentMonths = 2
type Where = 'place' | 'all'
type Listing = { prototypes: Prototype[]; unreadable: string[]; freshness: Freshness }

function Still(props: { name: string; faded: boolean }) {
  const picture = useAction(PictureAction, () => ({ name: props.name }), {
    conversation: ROOT,
    onError: keepLast,
  })
  return (
    <Show when={!picture.error()}>
      <span
        class={cn(
          'mb-2.5 block aspect-[1200/760] overflow-hidden rounded-[14px] border border-border/70 bg-muted transition-colors group-hover:border-muted-foreground/50',
          props.faded && 'opacity-60',
        )}
      >
        <Show when={picture.data()}>
          {(read) => (
            <img
              alt=""
              class="size-full object-cover"
              src={`data:image/jpeg;base64,${read().data}`}
            />
          )}
        </Show>
      </span>
    </Show>
  )
}

function Card(props: { prototype: Prototype; project: boolean; open: () => void }) {
  const rounds = () => props.prototype.versions.length
  return (
    <Button
      aria-label={`${props.prototype.title} (${props.prototype.id})`}
      class="group flex h-auto w-full min-w-0 flex-col items-stretch justify-start gap-0 self-start rounded-[14px] text-left font-normal whitespace-normal"
      onClick={() => props.open()}
      size={null}
      variant={null}
    >
      <Show when={props.prototype.picture}>
        {(name) => <Still faded={props.prototype.status === 'replaced'} name={name()} />}
      </Show>
      <b class="text-[0.8125rem] font-semibold">{props.prototype.title}</b>
      <span class="line-clamp-2 text-[0.75rem] leading-snug text-muted-foreground">
        {props.prototype.purpose}
      </span>
      <span class="mt-1 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-0.5">
        <Show when={props.prototype.status !== 'waiting'}>
          <Status status={props.prototype.status} />
        </Show>
        <span class="text-[0.75rem] text-muted-foreground tabular-nums">
          {rounds()} {rounds() === 1 ? 'round' : 'rounds'}, {dayName(props.prototype.lastDate)}
        </span>
      </span>
      <Show when={props.project}>
        <span class="mt-0.5 text-[0.75rem] text-muted-foreground">
          {props.prototype.project === 'unknown' ? 'Unknown project' : props.prototype.project}
        </span>
      </Show>
    </Button>
  )
}

function Group(props: {
  title: string
  status?: Prototype['status']
  items: Prototype[]
  project: boolean
  open: (id: string) => void
}) {
  const ordered = () => props.items.toSorted((a, b) => Number(!a.picture) - Number(!b.picture))
  return (
    <section aria-label={props.title}>
      <h2 class="mt-7 mb-3.5 flex items-center gap-1.5 text-[0.875rem] font-semibold">
        <Show when={props.status}>{(status) => <StatusDot status={status()} />}</Show>
        {props.title}
      </h2>
      <div class="grid grid-cols-2 gap-x-3.5 gap-y-6 md:grid-cols-[repeat(auto-fill,minmax(220px,1fr))] md:gap-x-5">
        <For each={ordered()} keyed={(item) => item.id}>
          {(item) => (
            <Card open={() => props.open(item().id)} project={props.project} prototype={item()} />
          )}
        </For>
      </div>
    </section>
  )
}

function searched(items: Prototype[], query: string, status: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    if (status && item.status !== status) return false
    const text = [
      item.title,
      item.purpose,
      item.project,
      statusNames[item.status],
      monthName(item.lastDate),
      item.evidence,
      item.built,
      ...item.versions.map(({ label }) => label),
    ]
      .join(' ')
      .toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

function byMonth(items: Prototype[]) {
  const months = new Map<string, Prototype[]>()
  for (const item of items) {
    const month = monthName(item.lastDate)
    months.set(month, [...(months.get(month) ?? []), item])
  }
  return [...months].map(([title, list]) => ({ title, items: list }))
}

export function createFilters() {
  const [query, setQuery] = createSignal('')
  const [status, setStatus] = createSignal('')
  const [where, setWhere] = createSignal<Where>('place')
  const [older, setOlder] = createSignal(false)
  return { query, setQuery, status, setStatus, where, setWhere, older, setOlder, scrolled: 0 }
}

type Filters = ReturnType<typeof createFilters>

function Prototypes(props: {
  place: string
  title: string
  listing: Listing | undefined
  error: unknown
  retry: () => void
  open: (id: string) => void
  filters: Filters
}) {
  const { query, setQuery, status, setStatus, where, setWhere, older, setOlder } = untrack(
    () => props.filters,
  )
  const all = () => props.listing?.prototypes ?? []
  const own = () => all().filter((item) => item.place === props.place)
  const busy = () => query().trim() !== '' || status() !== ''
  const found = createMemo(() => searched(where() === 'all' ? all() : own(), query(), status()))
  const waiting = () => found().filter((item) => item.status === 'waiting')
  const months = createMemo(() => byMonth(found().filter((item) => item.status !== 'waiting')))
  const hidden = () =>
    months()
      .slice(recentMonths)
      .reduce((sum, month) => sum + month.items.length, 0)
  const elsewhere = () =>
    where() === 'place' && !found().length ? searched(all(), query(), status()).length : 0
  const failure = () =>
    props.error
      ? errorMessage(props.error)
      : props.listing?.freshness.state === 'unavailable'
        ? props.listing.freshness.reason
        : undefined
  return (
    <>
      <div class="flex flex-wrap items-center gap-x-5 gap-y-3.5">
        <h1 class="text-[1.4375rem] leading-tight font-semibold tracking-tight max-md:sr-only">
          All designs
        </h1>
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2.5 max-md:flex-[1_0_100%]">
          <Input
            aria-label="Search designs"
            class="h-10 flex-1 rounded-[10px] bg-popover px-3 font-sans text-[0.8125rem] max-md:h-11 max-md:flex-[1_0_100%] max-md:text-base"
            onValueChange={setQuery}
            placeholder="Search designs"
            type="search"
            value={query()}
          />
          <select
            aria-label="Status"
            class={cn(selectClass, 'max-md:w-32')}
            onChange={(event) => setStatus(event.currentTarget.value)}
            value={status()}
          >
            <option value="">Any status</option>
            <For each={Object.entries(statusNames)}>
              {([value, name]) => <option value={value}>{name}</option>}
            </For>
          </select>
          <SegmentedControl<Where>
            aria-label="Where"
            bind={[where, setWhere]}
            class="min-w-52 rounded-[11px] bg-muted p-[3px] max-md:min-w-0 max-md:flex-1"
          >
            <For
              each={[
                { value: 'place', name: props.title },
                { value: 'all', name: 'All projects' },
              ]}
            >
              {(item) => (
                <SegmentedControlItem
                  class="h-8 min-w-0 flex-1 justify-center rounded-lg font-sans text-[0.75rem] data-checked:bg-popover data-checked:font-semibold max-md:relative max-md:h-10 max-md:after:absolute max-md:after:-inset-y-0.5 max-md:after:inset-x-0"
                  value={item.value}
                >
                  <span class="truncate">{item.name}</span>
                </SegmentedControlItem>
              )}
            </For>
          </SegmentedControl>
        </div>
      </div>
      <Show
        when={props.listing && !failure()}
        fallback={
          <Show
            when={failure()}
            fallback={
              <output
                aria-label="Loading designs"
                class="mt-14 grid grid-cols-2 gap-5 md:grid-cols-4"
              >
                <For each={[1, 2, 3, 4]}>
                  {() => <Skeleton class="aspect-[1200/760] rounded-[14px]" />}
                </For>
              </output>
            }
          >
            <Quiet alert>
              {failure()} <TextButton onClick={() => props.retry()}>Try again</TextButton>
            </Quiet>
          </Show>
        }
      >
        <Show when={waiting().length}>
          <Group
            items={waiting()}
            open={props.open}
            project={where() === 'all'}
            status="waiting"
            title={statusNames.waiting}
          />
        </Show>
        <For
          each={busy() || older() ? months() : months().slice(0, recentMonths)}
          keyed={(month) => month.title}
        >
          {(month) => (
            <Group
              items={month().items}
              open={props.open}
              project={where() === 'all'}
              title={month().title}
            />
          )}
        </For>
        <Show when={hidden() && !busy()}>
          <Button
            class="mt-6 text-[0.75rem] max-md:h-11"
            onClick={() => {
              setOlder((shown) => !shown)
            }}
            variant="outline"
          >
            {older() ? 'Show recent only' : `Show older (${hidden()})`}
          </Button>
        </Show>
        <Show when={!found().length}>
          <Quiet>
            {busy()
              ? where() === 'all'
                ? 'Nothing found.'
                : `Nothing found in ${props.title}.`
              : `None for ${where() === 'all' ? 'any project' : props.title} yet.`}{' '}
            <Show
              when={elsewhere()}
              fallback={
                <Show when={busy()}>
                  <TextButton
                    onClick={() => {
                      setQuery('')
                      setStatus('')
                    }}
                  >
                    Clear search
                  </TextButton>
                </Show>
              }
            >
              <TextButton onClick={() => setWhere('all')}>
                {busy() ? `Show ${elsewhere()} from other projects` : 'See all projects'}
              </TextButton>
            </Show>
          </Quiet>
        </Show>
        <Record listing={props.listing!} />
      </Show>
    </>
  )
}

function Record(props: { listing: Listing }) {
  const at = () => {
    const { freshness } = props.listing
    return freshness.state === 'unavailable'
      ? undefined
      : new Date(freshness.at).toLocaleDateString('sv-SE')
  }
  return (
    <div class="mt-6 text-[0.75rem] text-muted-foreground">
      <Show when={at()}>
        {(day) => (
          <p>
            {props.listing.prototypes.length} designs in the record, last saved {dayName(day())}.
            <Show when={props.listing.freshness.state === 'stale' && props.listing.freshness}>
              {(freshness) => <span class="text-warning"> {freshness().reason}</span>}
            </Show>
          </p>
        )}
      </Show>
      <Show when={props.listing.unreadable.length}>
        <div class="mt-1.5 text-warning">
          <p>{props.listing.unreadable.length} more in the record could not be read:</p>
          <ul class="mt-1 list-disc pl-5">
            <For each={props.listing.unreadable}>{(line) => <li>{line}</li>}</For>
          </ul>
        </div>
      </Show>
    </div>
  )
}

export function Overview(props: {
  place: string
  title: string
  listing: Listing | undefined
  error: unknown
  retry: () => void
  open: (id: string) => void
  openSection: (section: DesignSection) => void
  filters: Filters
}) {
  let gallery: HTMLElement | undefined
  let page: HTMLElement | undefined
  onSettled(() => {
    if (page) page.scrollTop = props.filters.scrolled
  })
  const system = useSystem(() => props.place)
  const shown = () => {
    const id = system.data()?.prototype
    const all = props.listing?.prototypes ?? []
    return (
      all.find((item) => item.id === id) ??
      all.find(
        (item) =>
          item.place === props.place && item.versions.some((version) => version.page === 'saved'),
      )
    )
  }
  return (
    <>
      <Bar title="Designs">
        <Button
          aria-label="Jump to all designs"
          class="px-1.5 text-[0.75rem] font-normal text-muted-foreground max-md:hidden"
          onClick={() => {
            gallery?.scrollIntoView({ block: 'start' })
            gallery?.focus({ preventScroll: true })
          }}
          size="sm"
          variant="ghost"
        >
          All designs <ChevronDown />
        </Button>
      </Bar>
      <div
        class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
        onScroll={(event) => (props.filters.scrolled = event.currentTarget.scrollTop)}
        ref={(element) => (page = element)}
      >
        <div class="mx-auto w-[min(1000px,100%-2rem)] pt-7 pb-[calc(2.25rem+var(--cockpit-menu,0px))] max-md:flex max-md:flex-col max-md:gap-10 max-md:pt-5">
          <SystemCards
            open={props.openSection}
            openPrototype={props.open}
            place={props.place}
            prototype={shown()}
          />
          <div
            class="scroll-mt-5 outline-none max-md:order-first"
            ref={(element: HTMLElement) => (gallery = element)}
            tabindex="-1"
          >
            <Prototypes
              error={props.error}
              filters={props.filters}
              listing={props.listing}
              open={props.open}
              place={props.place}
              retry={props.retry}
              title={props.title}
            />
          </div>
        </div>
      </div>
    </>
  )
}
