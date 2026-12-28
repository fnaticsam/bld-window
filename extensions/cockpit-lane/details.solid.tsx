import { ChevronLeft, ChevronRight, X } from '@lucide/solid'
import { createMemo, createSignal, For, Match, onSettled, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  api,
  cn,
  errorMessage,
  formatAgo,
  formatTime,
  keepLast,
  ROOT,
  useAction,
  useBackCloses,
  useViewport,
} from '@/sdk/solid'
import { ChooseMainAction } from '../cockpit/refs.ts'
import type { Lane, MainLead, PullRequest, Worker } from '../cockpit/refs.ts'
import type { Navigation } from '../cockpit/ui.solid.tsx'
import { LandedAction } from '../cockpit-system/refs.ts'
import { Status, workerStatus } from './status.solid.tsx'
import type { Shown } from './status.solid.tsx'
import { closing } from './closing.web.ts'
import { holdPanel } from './panel.web.ts'
import { leadNames, shownWorkers } from './names.web.ts'
import { Jobs, Memories } from './known.solid.tsx'
import { PauseSection } from './pause.solid.tsx'
import { Section } from './section.solid.tsx'
import type { WorkRead } from './doing.web.ts'

type Row = { worker: Worker; depth: number }

export function workerRows(workers: readonly Worker[]): Row[] {
  const ids = new Set(workers.map((worker) => worker.id))
  const under = Map.groupBy(workers, ({ parent }) => (parent && ids.has(parent) ? parent : ''))
  const seen = new Set<string>()
  const rows: Row[] = []
  const add = (worker: Worker, depth: number) => {
    if (seen.has(worker.id)) return
    seen.add(worker.id)
    rows.push({ worker, depth })
    for (const child of under.get(worker.id) ?? []) add(child, depth + 1)
  }
  for (const worker of under.get('') ?? []) add(worker, 0)
  for (const worker of workers) add(worker, 0)
  return rows
}

const DAY = 86_400_000
const when = (at: number) =>
  Date.now() - at < DAY ? formatTime(at) : formatAgo(at, Date.now(), { ago: true })

function PullRequests(props: { prs: PullRequest[] }) {
  const landed = useAction(LandedAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: 60_000,
  })
  return (
    <ul>
      <For each={props.prs} keyed={({ repo, number }) => `${repo}#${number}`}>
        {(pr) => {
          const found = () => landed.data()?.landed[`${pr().repo}/${pr().number}`.toLowerCase()]
          const state = (): Shown | undefined => {
            const known = found()
            if (known)
              return known.live
                ? { word: `Live ${when(known.live)}`, tone: 'done' }
                : { word: `Merged ${when(known.at)}`, tone: 'done' }
            if (pr().action === 'merged') return { word: 'Merged', tone: 'done' }
            return pr().action === 'closed' ? { word: 'Closed', tone: 'quiet' } : undefined
          }
          const name = () => `${pr().repo.split('/').at(-1)} ${pr().number}`
          return (
            <li class="border-t">
              <a
                class={cn(
                  'flex min-h-11 items-center gap-2.5 rounded-md px-1.5 py-2 hover:bg-foreground/5',
                  pressed,
                )}
                href={`https://github.com/${pr().repo}/pull/${pr().number}`}
                rel="noopener noreferrer"
                target="_blank"
              >
                <span class="min-w-0 flex-1">
                  <span class="line-clamp-2 font-[550]">{found()?.title ?? name()}</span>
                  <Show when={found()}>
                    <span class="block text-[0.75rem] text-muted-foreground">{name()}</span>
                  </Show>
                </span>
                <Show
                  fallback={
                    <span class="shrink-0 text-[0.75rem] text-muted-foreground">
                      Last action: {pr().action}
                    </span>
                  }
                  when={state()}
                >
                  {(shown) => <Status class="text-[0.75rem]" {...shown()} />}
                </Show>
                <ChevronRight aria-hidden="true" class="size-3.5 shrink-0 text-muted-foreground" />
              </a>
            </li>
          )
        }}
      </For>
    </ul>
  )
}

const pressed = 'max-md:transition-colors max-md:active:bg-foreground/8 max-md:active:duration-0'

const views = { memory: 'Memory', jobs: 'Scheduled jobs' }

export function Details(props: {
  canClose: boolean
  lane: Lane
  main: MainLead | undefined
  onlyOpen: string | undefined
  nav: Navigation | null | undefined
  onChosen: () => Promise<unknown>
  onClose: () => void
  own: { place: string; work: WorkRead; refetch: () => Promise<unknown> } | undefined
}) {
  let panel!: HTMLElement
  const [view, setView] = createSignal<keyof typeof views>()
  const show = (next: keyof typeof views | undefined) => {
    setView(next)
    panel.focus({ preventScroll: true })
    panel.scrollTop = 0
  }
  onSettled(() => holdPanel(panel, () => (view() ? show(undefined) : props.onClose())))
  const viewport = useViewport()
  const isSheet = () => viewport() === 'phone'
  useBackCloses(isSheet, () => props.onClose())
  useBackCloses(
    () => isSheet() && !!view(),
    () => show(undefined),
  )
  const workers = createMemo(() => shownWorkers(props.lane.workers ?? []))
  const done = createMemo(() => {
    const found = isSheet() ? workers().filter(({ state }) => state === 'finished') : []
    return found.length > 1 ? workerRows(found) : []
  })
  const rows = createMemo(() =>
    workerRows(done().length ? workers().filter(({ state }) => state !== 'finished') : workers()),
  )
  const WorkerList = (list: { rows: Row[] }) => (
    <ul>
      <For each={list.rows} keyed={({ worker }) => worker.id}>
        {(row) => (
          <li style={{ 'padding-left': `${Math.min(row().depth, 4) * 14}px` }}>
            <Button
              aria-label={`Open worker ${row().worker.name} (${row().worker.id})`}
              class={cn(
                'flex min-h-8.5 w-full min-w-0 items-center justify-start gap-2.5 px-1.5 text-left font-normal hover:bg-foreground/5 max-md:min-h-11',
                pressed,
              )}
              onClick={() =>
                props.nav?.open({ page: 'agent', lane: props.lane.id, worker: row().worker.id })
              }
              size={null}
              variant={null}
            >
              <span class="min-w-0 flex-1 truncate">{row().worker.name}</span>
              <Status class="text-[0.75rem]" {...workerStatus(row().worker.state)} />
            </Button>
          </li>
        )}
      </For>
    </ul>
  )
  const isMain = () => {
    const { main } = props
    return !!main && 'lane' in main && main.lane === props.lane.id
  }
  const [failed, setFailed] = createSignal<string>()
  const makeMain = async () => {
    const { place, id } = props.lane
    if (place === null) return
    try {
      await api.action(ChooseMainAction, { place, lane: id }, { conversationId: ROOT })
      setFailed(undefined)
      await props.onChosen()
    } catch (error) {
      setFailed(errorMessage(error))
    }
  }
  return (
    <>
      <div
        aria-hidden="true"
        class="fixed inset-0 z-40 bg-black/25 transition-opacity duration-200 md:hidden starting:opacity-0"
        onClick={() => props.onClose()}
      />
      <aside
        aria-label={`Details of ${props.lane.name}`}
        class={cn(
          view() ? 'w-100 max-md:h-[78dvh]' : 'w-75',
          'shrink-0 overflow-y-auto border-l bg-sidebar px-4.5 pb-6 text-[0.8125rem] leading-[1.45] outline-none max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:max-h-[78dvh] max-md:w-auto max-md:rounded-t-[18px] max-md:border-0 max-md:bg-background max-md:pb-[calc(1.5rem+env(safe-area-inset-bottom))] max-md:shadow-2xl max-md:transition-transform max-md:duration-200 max-md:ease-out max-md:motion-reduce:transition-none max-md:motion-safe:starting:translate-y-full',
        )}
        data-ui="cockpit-details"
        data-wide={view() ? '' : undefined}
        ref={panel}
        tabindex={-1}
      >
        <div class="sticky top-0 z-1 -mr-2 flex min-h-12 items-center justify-between bg-inherit">
          <Show fallback={<b class="font-semibold">Details</b>} when={view()}>
            {(shown) => (
              <Button
                aria-label="Back to details"
                class="-ml-1.5 min-h-8 gap-1 px-1.5 text-[length:inherit] font-semibold max-md:min-h-11"
                onClick={() => show(undefined)}
                size={null}
                variant="ghost"
              >
                <ChevronLeft class="size-3.5 text-muted-foreground" />
                {views[shown()]}
              </Button>
            )}
          </Show>
          <Button
            aria-label="Close details"
            class="size-8 text-muted-foreground max-md:size-11"
            onClick={() => props.onClose()}
            size={null}
            variant="ghost"
          >
            <X class="size-3.5" />
          </Button>
        </div>
        <Switch
          fallback={
            <>
              <Show when={props.own}>
                {(own) => (
                  <>
                    <PauseSection {...own()} name={props.lane.name} />
                    <ul class="mt-5 border-b">
                      <For each={Object.entries(views)}>
                        {([key, title]) => (
                          <li class="border-t">
                            <Button
                              class={cn(
                                'flex min-h-11 w-full items-center justify-between px-1.5 text-left text-[length:inherit] font-normal hover:bg-foreground/5',
                                pressed,
                              )}
                              onClick={() => show(key as keyof typeof views)}
                              size={null}
                              variant={null}
                            >
                              {title}
                              <ChevronRight
                                aria-hidden="true"
                                class="size-3.5 shrink-0 text-muted-foreground"
                              />
                            </Button>
                          </li>
                        )}
                      </For>
                    </ul>
                  </>
                )}
              </Show>
              <Show when={props.lane.lead !== 'ultimate' && props.lane.workers}>
                <Section title="Workers">
                  <Show
                    when={workers().length}
                    fallback={
                      <Show when={props.lane.workersComplete && !props.lane.workersOlder}>
                        <p class="text-muted-foreground">No workers</p>
                      </Show>
                    }
                  >
                    <WorkerList rows={rows()} />
                  </Show>
                  <Show when={done().length}>
                    <Collapsible>
                      <CollapsibleTrigger
                        class={cn(
                          'group/done flex min-h-11 w-full items-center gap-2.5 px-1.5 text-left text-muted-foreground',
                          pressed,
                        )}
                      >
                        <span class="flex-1">{done().length} done</span>
                        <ChevronRight
                          aria-hidden="true"
                          class="size-3.5 shrink-0 transition-transform group-data-open/done:rotate-90 motion-reduce:transition-none"
                        />
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <WorkerList rows={done()} />
                      </CollapsibleContent>
                    </Collapsible>
                  </Show>
                  <Show when={props.lane.workersOlder}>
                    {(older) => (
                      <p class="mt-1 text-muted-foreground">
                        {older()} {workers().length ? 'more ended' : 'ended'} earlier
                      </p>
                    )}
                  </Show>
                  <Show when={!props.lane.workersComplete}>
                    <p class="mt-1 text-muted-foreground">There may be workers this list misses.</p>
                  </Show>
                </Section>
              </Show>
              <Show when={props.lane.lead !== 'ultimate' && props.lane.prs?.length !== 0}>
                <Section title="Pull requests">
                  <Show
                    when={props.lane.prs}
                    fallback={<p class="text-muted-foreground">Pull requests are not known here</p>}
                  >
                    {(prs) => <PullRequests prs={prs()} />}
                  </Show>
                </Section>
              </Show>
              <Section title="Where it runs">
                <p>
                  {props.lane.lead ? leadNames[props.lane.lead] : 'Not known'} on {props.lane.host}
                </p>
              </Section>
              <Section title="Main lane">
                <p class="text-muted-foreground">
                  {isMain()
                    ? 'Agent opens this lane, because you chose it.'
                    : props.onlyOpen === props.lane.id
                      ? 'Agent opens this lane, because no other is open.'
                      : props.onlyOpen || (props.main && 'lane' in props.main)
                        ? 'Agent opens another lane.'
                        : 'Agent has no lane to open yet.'}
                </p>
                <Button
                  class="mt-2 max-md:min-h-11"
                  onClick={() => (isMain() ? props.nav?.open({ page: 'main' }) : makeMain())}
                  size="sm"
                  variant="outline"
                >
                  {isMain() ? 'Choose another' : 'Make main lane'}
                </Button>
                <Show when={failed()}>
                  {(reason) => (
                    <p class="mt-1 text-error" role="alert">
                      {reason()}
                    </p>
                  )}
                </Show>
              </Section>
              <Show when={props.canClose && props.lane.place}>
                {(place) => (
                  <Button
                    aria-haspopup="dialog"
                    class="mt-5 max-md:min-h-11"
                    onClick={() => closing.set({ ...props.lane, place: place() })}
                    size="sm"
                    variant="outline"
                  >
                    Close lane
                  </Button>
                )}
              </Show>
            </>
          }
        >
          <Match when={view() === 'memory' && props.own}>
            {(own) => <Memories place={own().place} />}
          </Match>
          <Match when={view() === 'jobs' && props.own}>
            {(own) => <Jobs place={own().place} work={own().work} />}
          </Match>
        </Switch>
      </aside>
    </>
  )
}
