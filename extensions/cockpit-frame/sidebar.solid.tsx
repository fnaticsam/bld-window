import { ChevronRight, X } from '@lucide/solid'
import { createEffect, createMemo, For, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { cn, formatAgo, plural, useNow, useViewport } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { otherThan } from '../../lib/lane-name.shared.ts'
import type { Freshness, Lane, MainLead, Worker } from '../cockpit/refs.ts'
import type { Page } from '../cockpit/ui.solid.tsx'
import type { LaneState } from '../cockpit/ui.solid.tsx'
import {
  grouped,
  helpers,
  holds,
  isQuiet,
  limitsOf,
  newsOf,
  notClosed,
  running,
  shownWorkers,
  splitEnded,
  stateText,
  waitsForOwner,
  workerTree,
} from './lanes.web.ts'
import type { Branch, News, Wait } from './lanes.web.ts'
import { isOld, LeadMark, leadNames, OrHealth } from '../cockpit/ui.solid.tsx'
import { hrefOf } from './address.web.ts'
import { clock, hostNote } from './times.web.ts'
import { UltimateNews, UltimateRow, UltimateThreads, UltimateWork } from './work.solid.tsx'
import {
  canClose,
  closing,
  NewLaneButton,
  NewLaneLine,
  useCloses,
} from '../cockpit-lane/ui.solid.tsx'
import type { WorkRead } from '../cockpit-lane/ui.solid.tsx'
import type { LandedAction } from '../cockpit-system/refs.ts'
import { ClosedLanes } from './closed.solid.tsx'
import { LaneFold, tag, through, twist } from './fold.solid.tsx'
import { Foot, useUsage } from './foot.solid.tsx'
import { useOpened } from './opened.web.ts'
import { toldBy } from './told.web.ts'
import { AgentRow, LaneBox, row, selected } from './row.solid.tsx'

const scrolled = new Map<string, number>()

export type LandedRead = (typeof LandedAction)['result'] | undefined

const branch =
  "relative pl-[13px] before:absolute before:top-0 before:left-0 before:h-3.5 before:w-2.5 before:rounded-bl-md before:border-b before:border-l before:border-(--cockpit-branch) before:content-[''] not-last:after:absolute not-last:after:inset-y-0 not-last:after:left-0 not-last:after:border-l not-last:after:border-(--cockpit-branch) not-last:after:content-[''] max-md:before:h-[22px]"

const besideX =
  'pointer-fine:md:group-hover/lane:pr-6 pointer-fine:md:group-has-focus-visible/lane:pr-6'

const workerWords: Record<Worker['state'], string> = {
  working: 'running',
  finished: 'done',
  failed: 'failed',
  stopped: 'stopped',
  lost: 'lost',
  unknown: 'unknown',
}
const workerDots: Record<Worker['state'], string> = {
  working: 'bg-(--cockpit-working)',
  finished: 'bg-success',
  failed: 'bg-destructive',
  stopped: 'bg-(--cockpit-resting)',
  lost: 'ring-1 ring-(--cockpit-resting) ring-inset',
  unknown: 'ring-1 ring-(--cockpit-resting) ring-inset',
}

function Workers(props: { branches: Branch[]; place: string; lane: string; open?: string }) {
  return (
    <For each={props.branches} keyed={({ worker }) => worker.id}>
      {(item) => (
        <li class={branch}>
          <a
            aria-current={props.open === item().worker.id ? 'page' : undefined}
            class={cn(
              'flex min-h-7 items-center gap-[7px] rounded-lg pr-[9px] pl-1 text-[12px] hover:bg-foreground/5 max-md:min-h-11',
              props.open === item().worker.id && [selected, 'font-semibold'],
            )}
            href={hrefOf(props.place, {
              page: 'agent',
              lane: props.lane,
              worker: item().worker.id,
            })}
          >
            <i class={cn('size-1.5 shrink-0 rounded-full', workerDots[item().worker.state])} />
            <span class="min-w-0 flex-1 truncate">{item().worker.name}</span>
            <span class={tag}>{workerWords[item().worker.state]}</span>
          </a>
          <Show when={item().children.length}>
            <ul class="ml-[7px]">
              <Workers
                branches={item().children}
                lane={props.lane}
                open={props.open}
                place={props.place}
              />
            </ul>
          </Show>
        </li>
      )}
    </For>
  )
}

function Behind(props: {
  lane: Lane
  place: string
  open?: string
  checking: boolean
  old: boolean
  news: News[]
  workers: Worker[] | null
  landed: LandedRead
  limits: string[]
}) {
  const now = useNow(60_000)
  const split = createMemo(() => splitEnded(workerTree(props.workers ?? [])))
  const List = (item: { branches: Branch[]; leadsOn?: boolean }) => (
    <ul class={item.leadsOn ? through : undefined}>
      <Workers
        branches={item.branches}
        lane={props.lane.id}
        open={props.open}
        place={props.place}
      />
    </ul>
  )
  const newsOld = () => {
    const freshness = props.landed?.freshness
    return freshness?.state === 'stale' ? freshness : undefined
  }
  const count = (some: string) =>
    props.lane.workersComplete || props.checking ? some : `At least ${some.toLowerCase()}`
  const runs = () => (props.old ? 0 : running(props.workers ?? []))
  const text = () => {
    const [latest] = props.news
    if (latest)
      return [
        newsOld() && 'Last known',
        `${latest.word} ${formatAgo(latest.at, now())}`,
        latest.title,
      ]
        .filter(Boolean)
        .join(' · ')
    return runs()
      ? count(`${plural(runs(), 'worker')} running`)
      : count(plural(helpers(props.workers ?? []), 'worker'))
  }
  return (
    <LaneFold
      count={props.news.length && runs() ? count(`${runs()} running`) : undefined}
      id={props.lane.id}
      of={`${props.lane.name} on ${props.lane.host}`}
      opensFor={!!props.workers?.some((worker) => worker.id === props.open)}
      text={text()}
    >
      <ul>
        <For each={props.news} keyed={(item) => item.href}>
          {(item) => (
            <li>
              <a
                class="flex min-h-7 items-baseline gap-2 rounded-lg py-1 pr-2 pl-[21px] text-[12px] hover:bg-foreground/5 max-md:min-h-11 max-md:py-2.5"
                href={item().href}
                rel="noopener noreferrer"
                target="_blank"
              >
                <span class="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {item().title}
                </span>
                <span class={tag}>
                  {item().word} {clock(item().at, now())}
                </span>
              </a>
            </li>
          )}
        </For>
      </ul>
      <Show when={props.news.length ? newsOld() : undefined}>
        {(freshness) => (
          <p class="py-1 pr-2 pl-[21px] text-[11px] text-muted-foreground max-md:text-[12px]">
            Last known at {clock(freshness().at, now())}. {freshness().reason}
          </p>
        )}
      </Show>
      <For each={props.limits}>
        {(limit) => (
          <p class="py-1 pr-2 pl-[21px] text-[11px] text-muted-foreground max-md:text-[12px]">
            {limit}
          </p>
        )}
      </For>
      <Show fallback={<List branches={split().ended} />} when={split().going.length}>
        <List branches={split().going} leadsOn={split().ended.length > 0} />
        <Show when={split().ended.length}>
          <LaneFold
            count={split().failed ? `${split().failed} failed` : undefined}
            id={`${props.lane.id}/finished`}
            isInner
            of={props.lane.name}
            opensFor={holds(split().ended, props.open)}
            text={`Finished (${split().ended.length})`}
          >
            <List branches={split().ended} />
          </LaneFold>
        </Show>
      </Show>
    </LaneFold>
  )
}

type Selection = { lane?: string; worker?: string }

function LaneRow(props: {
  lane: Lane
  place: string
  selection: Selection
  state: LaneState
  checking: boolean
  twin: boolean
  questions: number
  count: number
  main?: boolean
  project?: string
  of?: string
  old: boolean
  off: boolean
  wait?: Wait
  landed: LandedRead
  limits: string[]
}) {
  const now = useNow(60_000)
  const viewport = useViewport()
  const on = () => props.selection.lane === props.lane.id && !props.selection.worker
  const asks = () => props.state === 'asks' || props.state === 'needs a reply'
  const isResting = () => isQuiet(props.lane, props.state)
  const news = createMemo(() => newsOf(props.lane, props.landed?.landed ?? {}))
  const workers = createMemo(() => shownWorkers(props.lane, props.old && viewport() === 'phone'))
  const folds = () => news().length > 0 || !!workers()?.length
  const waits = () => {
    if (props.state === 'needs a reply') return 'Needs a reply'
    return props.state === 'asks' && !props.count ? 'Waiting for you' : undefined
  }
  const told = createMemo(() =>
    !waits() && (asks() || props.state === 'idle' || props.state === 'out of Claude')
      ? toldBy(props.lane, now())
      : undefined,
  )
  const about = () => {
    const { task, host } = props.lane
    return (props.main ? 'Main lane' : task) ?? (props.twin ? undefined : host)
  }
  const said = () => {
    if (props.off) return 'no answer'
    const line = told()
    if (line) return formatAgo(line.at, now())
    const { lastActivity } = props.lane
    if (asks()) return lastActivity === null ? '' : formatAgo(lastActivity, now())
    return isResting() && props.count && lastActivity !== null
      ? formatAgo(lastActivity, now())
      : stateText(props.lane, props.state, now())
  }
  const label = () => {
    const { name, host, lead } = props.lane
    const led = lead ? leadNames[lead] : 'an unknown agent'
    const state = `${props.off ? 'computer does not answer, ' : ''}${stateText(props.lane, props.state, now())}`
    return [
      `${name}${props.project ? ` in ${props.project}` : ''} on ${host}, led by ${led}, ${state}`,
      props.questions && plural(props.questions, 'question'),
    ]
      .filter(Boolean)
      .join(', ')
  }
  const fold = () => {
    const all = workers() ?? []
    if (!all.length) return `${news().length} merged`
    const count = running(all) || helpers(all)
    if (props.lane.workersComplete || props.checking) return plural(count, 'worker')
    return `${count}+ workers`
  }
  const saysMain = () => props.main && (told() || viewport() === 'phone')
  const isOffered = useCloses()
  const closes = () => isOffered() && canClose(props.lane, props.state)
  return (
    <LaneBox isCard={!!props.wait}>
      <div class="group/lane relative">
        <AgentRow
          Mark={(mark) => <LeadMark class={mark.class} lead={props.lane.lead} />}
          asks={props.count > 0}
          href={hrefOf(props.place, { page: 'agent', lane: props.lane.id })}
          isWorking={props.state === 'working'}
          label={label()}
          line={told()?.line ?? (folds() && !asks() && !props.count ? undefined : about())}
          name={props.lane.name}
          on={on()}
          phone={{
            lane: props.lane,
            place: props.place,
            wait: props.wait,
            off: props.off,
            told: told(),
            latest: props.landed?.freshness.state === 'fresh' ? news()[0] : undefined,
            fold: folds() ? { id: props.lane.id, text: fold() } : undefined,
          }}
          said={said()}
          tag={props.project ?? (props.twin ? props.lane.host : saysMain() ? 'main' : undefined)}
          waits={waits()}
          whole={told()?.whole}
          yields={closes() ? besideX : undefined}
        />
        <Show when={closes()}>
          <Button
            aria-haspopup="dialog"
            aria-label={`Close ${props.lane.name}${props.of ? ` in ${props.of}` : ''} on ${props.lane.host}`}
            class={cn(
              'absolute right-2 size-5 text-muted-foreground opacity-0 group-hover/lane:opacity-100 group-has-focus-visible/lane:opacity-100 pointer-coarse:hidden max-md:hidden',
              folds() || told() ? 'top-1.5' : 'top-1',
            )}
            onClick={() => closing.set({ ...props.lane, place: props.place, project: props.of })}
            size={null}
            title="Close lane"
            variant="ghost"
          >
            <X class="size-3.5" />
          </Button>
        </Show>
      </div>
      <Show when={folds()}>
        <Behind
          checking={props.checking}
          landed={props.landed}
          lane={props.lane}
          limits={props.limits}
          news={news()}
          old={props.old}
          open={props.selection.worker}
          place={props.place}
          workers={workers()}
        />
      </Show>
    </LaneBox>
  )
}

const Note = (props: { children: JSX.Element }) => (
  <p class="px-2 py-1 text-[11px] text-muted-foreground max-md:text-[12px]">{props.children}</p>
)

const besideName = (name: string, note: string | undefined) =>
  note?.startsWith(name) ? note.slice(name.length).replace(/^:? /, '') : note

export function Sidebar(props: {
  place: string
  page: Page
  lanes?: Lane[]
  hosts: { host: string; freshness: Freshness }[]
  main?: MainLead
  stateOf: (lane: Lane) => LaneState
  error?: string
  work: WorkRead
  asksOf: (lane: string) => number
  countOf: (lane: string) => number
  landed: LandedRead
  ended: (lane: Lane) => boolean
  waited: (lane: Lane) => boolean
  waitOf: (lane: Lane) => Wait
  onReopened: (lane: string) => void
  all?: { titleOf: (place: string | null) => string | undefined }
}) {
  const listId = () => (props.all ? 'show:all' : props.place)
  const { usage } = useUsage()
  const [quietOpen, setQuietOpen] = useOpened(() => `${listId()}/quiet`)
  let list: HTMLElement | undefined
  createEffect(listId, (id) => {
    if (list) list.scrollTop = scrolled.get(id) ?? 0
  })
  const chosenMain = createMemo(() => {
    const main = props.main
    return main && 'lane' in main ? props.lanes?.find((lane) => lane.id === main.lane) : undefined
  })
  const mainLane = () => (props.all ? undefined : chosenMain())
  const selection = createMemo((): Selection =>
    props.page.page === 'agent'
      ? { lane: props.page.lane ?? chosenMain()?.id, worker: props.page.worker }
      : {},
  )
  const ultimate = createMemo(() =>
    props.all ? undefined : props.lanes?.find((lane) => lane.lead === 'ultimate'),
  )
  const others = createMemo(() =>
    (props.lanes ?? []).filter(
      (lane) =>
        lane.id !== mainLane()?.id &&
        lane.id !== ultimate()?.id &&
        (!props.ended(lane) || lane.id === selection().lane),
    ),
  )
  const mainRow = () => (mainLane()?.id === ultimate()?.id ? undefined : mainLane())
  const laneCount = () =>
    [ultimate(), mainRow(), ...others()].filter((lane) => lane !== undefined).length
  const viewport = useViewport()
  const isPhone = () => viewport() === 'phone'
  const waits = (lane: Lane) =>
    isPhone() && (waitsForOwner(props.stateOf(lane), props.countOf(lane.id)) || props.waited(lane))
  const isNew = (lane: Lane) => props.countOf(lane.id) > 0 || !!lane.unseen || waits(lane)
  const stays = createMemo((last?: string) => {
    const { lane: id } = selection()
    const open = others().find((lane) => lane.id === id)
    return open && (isNew(open) || last === id) ? id : undefined
  })
  const groups = createMemo(() => {
    const { awake, quiet } = grouped(
      others(),
      props.stateOf,
      (lane) => isNew(lane) || lane.id === stays(),
    )
    return awake.length || ultimate() || mainRow() ? { awake, quiet } : { awake: quiet, quiet: [] }
  })
  const showsQuiet = () =>
    quietOpen() ?? groups().quiet.some((lane) => lane.id === selection().lane)
  const checking = (lane: Lane) =>
    props.hosts.some(
      ({ host, freshness }) =>
        host === lane.host && freshness.state !== 'fresh' && !isOld(freshness),
    )
  const old = (lane: Lane) =>
    props.hosts.some(({ host, freshness }) => host === lane.host && isOld(freshness))
  const off = (lane: Lane) =>
    props.hosts.some(
      ({ host, freshness }) =>
        host === lane.host && isOld(freshness) && freshness.state === 'stale' && !!freshness.off,
    )
  const limits = (lane: Lane) => {
    const read = usage()
    return read?.freshness.state === 'fresh' ? limitsOf(lane, read) : []
  }
  const isNoted = (host: string) => !sections().some(({ id, note }) => id === host && note)
  const landedUnknown = () => {
    const freshness = props.landed?.freshness
    return freshness?.state === 'unavailable' && props.lanes?.some((lane) => lane.prs?.length)
      ? freshness
      : undefined
  }
  const twin = (lane: Lane) =>
    (props.lanes ?? []).some((other) => other.id !== lane.id && other.name === lane.name)
  const waitIn = (lane: Lane) => (waits(lane) ? props.waitOf(lane) : undefined)
  const cardsFirst = (lanes: Lane[]) =>
    [true, false].flatMap((isCard) => lanes.filter((lane) => !!waitIn(lane) === isCard))
  const first = createMemo(() => {
    if (!isPhone() || props.all) return []
    const all = [ultimate(), mainRow(), ...groups().awake].filter((lane) => lane !== undefined)
    const waiting = all.filter(waits)
    const working = all.filter(
      (lane) => !waiting.includes(lane) && props.stateOf(lane) === 'working',
    )
    return [...waiting, ...working]
  })
  const unlessFirst = (lane: Lane | undefined) =>
    first().some(({ id }) => id === lane?.id) ? undefined : lane
  const sections = createMemo(() => {
    const { all } = props
    if (!all) return []
    const isByHost = props.hosts.length > 1
    const of = (lane: Lane) => (isByHost ? lane.host : (lane.place ?? ''))
    return [...Map.groupBy(others(), of)]
      .map(([id, lanes]) => {
        const freshness = props.hosts.find(({ host }) => host === id)?.freshness
        const hasProjects = isByHost && new Set(lanes.map((lane) => lane.place)).size > 1
        return {
          id,
          title: isByHost ? id : (all.titleOf(id) ?? id),
          note: isByHost && freshness ? besideName(id, hostNote(id, freshness)) : undefined,
          projectOf: (lane: Lane) =>
            hasProjects ? otherThan(lane.name, all.titleOf(lane.place)) || undefined : undefined,
          ...grouped(
            lanes,
            props.stateOf,
            (lane) => isNew(lane) || lane.id === stays() || lane.lead === 'ultimate',
          ),
        }
      })
      .toSorted((a, b) => (isByHost ? a.id.localeCompare(b.id) : 0))
  })
  const OwnUltimate = (item: { lane: Lane }) => (
    <LaneBox isCard={!!waitIn(item.lane)}>
      <UltimateRow
        asked={props.stateOf(item.lane) === 'needs a reply'}
        count={props.countOf(item.lane.id)}
        lane={item.lane}
        open={selection().lane === item.lane.id}
        place={props.place}
        questions={props.asksOf(item.lane.id)}
        wait={waitIn(item.lane)}
        work={props.work}
      />
      <UltimateThreads
        countOf={props.countOf}
        lane={item.lane.id}
        open={selection().lane}
        place={props.place}
        work={props.work}
      />
      <UltimateNews
        name={item.lane.name}
        open={props.page.page === 'landed' ? props.page.landing : undefined}
        place={props.place}
        work={props.work}
      />
    </LaneBox>
  )
  const Row = (item: { lane: Lane; main?: boolean; project?: string }) => (
    <LaneRow
      checking={checking(item.lane)}
      count={props.countOf(item.lane.id)}
      landed={props.landed}
      lane={item.lane}
      limits={limits(item.lane)}
      main={item.main}
      off={off(item.lane)}
      old={old(item.lane)}
      place={props.all ? (item.lane.place ?? props.place) : props.place}
      of={props.all?.titleOf(item.lane.place)}
      project={item.project}
      questions={props.asksOf(item.lane.id)}
      selection={selection()}
      state={props.stateOf(item.lane)}
      twin={twin(item.lane)}
      wait={waitIn(item.lane)}
    />
  )
  const Section = (item: { of: ReturnType<typeof sections>[number] }) => {
    const [isOpen, setIsOpen] = useOpened(() => `show:all/${item.of.id}/quiet`)
    const showsRest = () => isOpen() ?? item.of.quiet.some((lane) => lane.id === selection().lane)
    return (
      <section aria-label={item.of.title}>
        <h3 class="mx-2 mt-3 mb-1 flex items-baseline gap-2 text-[12px] font-semibold text-muted-foreground">
          <span class="min-w-0 truncate">{item.of.title}</span>
          <Show when={item.of.note}>
            {(note) => <span class={cn(tag, 'ml-auto')}>{note()}</span>}
          </Show>
        </h3>
        <For each={cardsFirst(item.of.awake)} keyed={(lane) => lane.id}>
          {(lane) => <Row lane={lane()} project={item.of.projectOf(lane())} />}
        </For>
        <Show when={item.of.quiet.length}>
          <Collapsible bind={[showsRest, setIsOpen]}>
            <CollapsibleTrigger class={cn(twist, 'h-8 gap-[7px] pr-2 pl-3')}>
              <ChevronRight class="size-3 group-data-open/fold:rotate-90" />
              Quiet ({item.of.quiet.length})
            </CollapsibleTrigger>
            <CollapsibleContent>
              <For each={item.of.quiet} keyed={(lane) => lane.id}>
                {(lane) => <Row lane={lane()} project={item.of.projectOf(lane())} />}
              </For>
            </CollapsibleContent>
          </Collapsible>
        </Show>
      </section>
    )
  }
  return (
    <>
      <div
        class="min-h-0 flex-1 overflow-y-auto px-2 pt-2 [scrollbar-width:thin] pb-[calc(0.625rem+var(--cockpit-menu))]"
        data-lane-list={isPhone() ? 'phone' : undefined}
        onScroll={(event) => scrolled.set(listId(), event.currentTarget.scrollTop)}
        ref={(element) => (list = element)}
      >
        <Show when={!ultimate() || props.work} fallback={<Note>Reading the lanes</Note>}>
          <div class="mx-2 mt-2 mb-0.5 flex items-center gap-2 pb-1" hidden={isPhone()}>
            <h2 class="font-mono text-[11px] tracking-wider text-muted-foreground max-md:text-[12px] uppercase">
              Lanes
            </h2>
            <span class={tag}>{laneCount() || ''}</span>
            <NewLaneButton class="-my-1.5 -mr-1 ml-auto max-md:-mt-1 max-md:mb-0.5" />
          </div>
          <NewLaneLine />
          <For each={sections()} keyed={(section) => section.id}>
            {(section) => <Section of={section()} />}
          </For>
          <For each={first()} keyed={(lane) => lane.id}>
            {(item) => (
              <Show
                fallback={<Row lane={item()} main={item().id === mainLane()?.id} />}
                when={item().id === ultimate()?.id}
              >
                <OwnUltimate lane={item()} />
              </Show>
            )}
          </For>
          <Show when={unlessFirst(ultimate())}>{(item) => <OwnUltimate lane={item()} />}</Show>
          <Show when={unlessFirst(mainRow())}>{(item) => <Row lane={item()} main />}</Show>
          <Show
            when={!props.all && props.main?.state === 'choose' && notClosed(props.lanes).length > 1}
          >
            <a
              aria-current={props.page.page === 'main' ? 'page' : undefined}
              class={cn(
                row,
                'min-h-11 pl-[38px] font-[550]',
                props.page.page === 'main' && selected,
              )}
              href={hrefOf(props.place, { page: 'main' })}
            >
              Choose your main lane
            </a>
          </Show>
          <Show when={props.error}>
            {(reason) => (
              <output class="block px-2 py-1 text-[11px] text-error max-md:text-[12px]">
                {reason()}
              </output>
            )}
          </Show>
          <For each={props.hosts} keyed={(item) => item.host}>
            {(item) => (
              <Show when={isNoted(item().host) && hostNote(item().host, item().freshness)}>
                {(text) => <Note>{text()}</Note>}
              </Show>
            )}
          </For>
          <Show when={landedUnknown()}>
            {(missing) => <Note>What is live is unknown. {missing().reason}</Note>}
          </Show>
          <For
            each={props.all ? [] : groups().awake.filter((lane) => unlessFirst(lane))}
            keyed={(item) => item.id}
          >
            {(item) => <Row lane={item()} />}
          </For>
          <Show when={props.lanes && !others().length}>
            <div class="px-2 py-1.5 text-[12px] text-muted-foreground">
              <Show
                fallback={(mainLane() ?? ultimate()) ? 'No other lanes' : 'No lanes'}
                when={viewport() === 'phone' && !mainLane()}
              >
                <OrHealth part="lanes">{ultimate() ? 'No other lanes' : 'No lanes'}</OrHealth>
              </Show>
            </div>
          </Show>
          <Show when={!props.lanes && !props.error}>
            <p class="px-2 py-1.5 text-[12px] text-muted-foreground">Reading the lanes</p>
          </Show>
          <Show when={!props.all && groups().quiet.length}>
            <Collapsible bind={[showsQuiet, setQuietOpen]}>
              <CollapsibleTrigger class={cn(twist, 'h-8 gap-[7px] pr-2 pl-3')}>
                <ChevronRight class="size-3 group-data-open/fold:rotate-90" />
                Quiet ({groups().quiet.length})
              </CollapsibleTrigger>
              <CollapsibleContent>
                <For each={groups().quiet} keyed={(item) => item.id}>
                  {(item) => <Row lane={item()} />}
                </For>
              </CollapsibleContent>
            </Collapsible>
          </Show>
          <Show when={props.all ? undefined : props.lanes}>
            {(lanes) => (
              <ClosedLanes
                onReopened={props.onReopened}
                open={lanes()
                  .map(({ id, state }) => `${id} ${state === 'offline'}`)
                  .toSorted()
                  .join()}
                place={props.place}
              />
            )}
          </Show>
          <Show when={ultimate()}>
            {(item) => (
              <UltimateWork
                countOf={props.countOf}
                lane={item().id}
                open={selection().lane}
                place={props.place}
                work={props.work}
              />
            )}
          </Show>
        </Show>
        <Show when={isPhone()}>
          <div class="-mx-2 mt-2">
            <Foot page={props.page} place={props.place} />
          </div>
        </Show>
      </div>
      <Show when={!isPhone()}>
        <Foot page={props.page} place={props.place} />
      </Show>
    </>
  )
}
