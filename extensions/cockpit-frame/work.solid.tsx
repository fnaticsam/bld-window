import { ChevronRight, GitMerge } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, formatAgo, plural, useNow } from '@/sdk/solid'
import { chatLane } from '../../lib/chat-lane.shared.ts'
import type { Flight, Helper, Landing, Submission, Thread, Work } from '../cockpit-lane/refs.ts'
import {
  branchState,
  helperState,
  helperWord,
  landerDoes,
  oldOf,
  openWork,
  submissionOf,
  ultimateDoes,
} from '../cockpit-lane/ui.solid.tsx'
import type { WorkRead } from '../cockpit-lane/ui.solid.tsx'
import type { Lane } from '../cockpit/refs.ts'
import { LeadMark, WaitsDot } from '../cockpit/ui.solid.tsx'
import { FeatureTag } from '../conversations/ui.solid.tsx'
import type { ConversationState } from '../messages/ui.solid.tsx'
import {
  appearance,
  EarlierLine,
  earlierKey,
  foldLines,
  formatCost,
  groupLandings,
  Mark,
  More,
  Section,
  settledState,
  silentTooLong,
} from '../sidebar/ui.solid.tsx'
import { RunLabel } from '../subagents/ui.solid.tsx'
import { CommitCount, Elapsed, stepsInProgress } from '../workspaces/ui.solid.tsx'
import { hrefOf } from './address.web.ts'
import { joined, LaneFold, through } from './fold.solid.tsx'
import { useOpened } from './opened.web.ts'
import { stateText } from './lanes.web.ts'
import type { Wait } from './lanes.web.ts'
import { AgentRow, selected } from './row.solid.tsx'
import { clock } from './times.web.ts'
import { toldBy } from './told.web.ts'

const dim =
  'font-mono text-[0.625rem] leading-4 text-muted-foreground max-md:text-[0.75rem] max-md:leading-4.5'
const toneText = (tone: keyof typeof appearance) =>
  tone === 'quiet' || tone === 'unseen'
    ? 'text-muted-foreground'
    : tone === 'waiting'
      ? 'text-warning'
      : appearance[tone][0]
const firstLandings = 5
const firstThreads = 3

const isAtWork = (state: ConversationState | undefined) =>
  state === 'working' || state === 'awaiting'

const restingFor = (word: string, at: number | null | undefined, now: number) =>
  word === 'idle' ? stateText({ lastActivity: at ?? null }, word, now) : word

export function UltimateRow(props: {
  place: string
  lane: Lane
  open: boolean
  asked: boolean
  questions: number
  count: number
  work: WorkRead
  wait?: Wait
}) {
  const now = useNow(60_000)
  const does = createMemo(() => ultimateDoes(props.work))
  const latestAt = () => openWork(props.work)?.ultimate.latestAt
  const waits = () => (props.asked && !props.questions ? 'Needs a reply' : undefined)
  const told = createMemo(() =>
    props.questions || (does().word === 'idle' && !waits()) ? toldBy(props.lane, now()) : undefined,
  )
  const task = () => (props.questions ? (props.lane.task ?? undefined) : undefined)
  const said = () => {
    const at = told()?.at ?? latestAt()
    return at && (props.questions || waits() || told() || (props.count && does().word === 'idle'))
      ? formatAgo(at, now())
      : restingFor(does().word, at, now())
  }
  const landings = () => openWork(props.work)?.landings ?? []
  const latest = () => {
    const [last] = landings()
    const word = last?.pushed ? 'Merged' : 'Landed, not pushed'
    return last && { at: last.at, word, title: last.title ?? groupLandings([last])[0].label }
  }
  return (
    <AgentRow
      Mark={(mark) => <LeadMark class={mark.class} lead="ultimate" />}
      asks={props.count > 0}
      href={hrefOf(props.place, { page: 'agent', lane: props.lane.id })}
      isWorking={!props.questions && !waits() && isAtWork(does().state)}
      label={[
        props.lane.name,
        waits() ?? does().word,
        props.questions && plural(props.questions, 'question'),
      ]
        .filter(Boolean)
        .join(', ')}
      line={told()?.line ?? task()}
      name={props.lane.name}
      on={props.open}
      phone={{
        lane: props.lane,
        place: props.place,
        wait: props.wait,
        told: told(),
        latest: latest(),
        fold: latest() && {
          id: `${props.place}/landed`,
          text: `${landings().length} ${landings()[0].pushed ? 'merged' : 'landed'}`,
        },
      }}
      said={said()}
      standing="ultimate"
      waits={waits()}
      whole={told()?.whole}
    />
  )
}

export function UltimateThreads(props: {
  place: string
  lane: string
  open?: string
  work: WorkRead
  countOf: (lane: string) => number
}) {
  const [all, setAll] = useOpened(() => `${props.place}/threads`)
  const work = () => openWork(props.work)
  const isOpen = (id: number) => props.open === chatLane(props.lane, id)
  const rows = createMemo(() => {
    const read = work()
    if (!read) return []
    const old = !!oldOf(read.freshness)
    const isShared = ({ id, feature }: Thread) =>
      read.threads.some((other) => other.id !== id && other.feature === feature)
    return read.threads.map((thread) => ({
      thread,
      name: threadName(thread, isShared(thread)),
      state: old ? lastKnown : branchState(thread, read),
    }))
  })
  const first = createMemo(() =>
    rows().filter(
      ({ thread, state }, index) =>
        index < firstThreads || state.tone !== 'quiet' || isOpen(thread.id),
    ),
  )
  return (
    <Show when={rows().length}>
      <div class={cn('ml-[18px] pb-1', work()?.landings?.length && through)}>
        <ul aria-label="Threads" class="flex flex-col" data-threads={props.place}>
          <For each={all() ? rows() : first()} keyed={({ thread }) => thread.id}>
            {(row) => (
              <ThreadRow
                count={props.countOf(chatLane(props.lane, row().thread.id))}
                href={hrefOf(props.place, {
                  page: 'agent',
                  lane: chatLane(props.lane, row().thread.id),
                })}
                name={row().name}
                on={isOpen(row().thread.id)}
                state={row().state}
                thread={row().thread}
              />
            )}
          </For>
        </ul>
        <Show when={rows().length > first().length || all()}>
          <More
            all={all()}
            class="pl-[29px] text-muted-foreground max-md:h-11 max-md:text-[0.75rem]"
            hidden={rows().length - first().length}
            label="threads"
            onToggle={() => setAll(!all())}
          />
        </Show>
      </div>
    </Show>
  )
}

const lastKnown = { label: 'last known', tone: 'quiet' } as const

const threadName = ({ id, title, feature }: Thread, isShared: boolean) => {
  if (!feature) return title ?? `#${id}`
  return isShared && title ? `${feature}: ${title}` : feature
}

function ThreadRow(props: {
  thread: Thread
  name: string
  state: ReturnType<typeof branchState>
  count: number
  href: string
  on: boolean
}) {
  const now = useNow(60_000)
  const looks = () => appearance[props.state.tone]
  const from = () => (props.thread.from ? ` from ${props.thread.from}` : '')
  return (
    <li
      class={cn(
        joined,
        "pl-4 not-last:after:absolute not-last:after:inset-y-0 not-last:after:left-0 not-last:after:border-l not-last:after:border-(--cockpit-branch) not-last:after:content-['']",
      )}
      data-thread={props.thread.id}
    >
      <a
        aria-current={props.on ? 'page' : undefined}
        aria-label={`Open thread ${props.name}${from()}, ${props.state.label}${props.count ? `, ${plural(props.count, 'question')}` : ''}`}
        class={cn(
          'flex h-7 min-w-0 items-center gap-[7px] rounded-md pr-2 pl-1 max-md:h-11',
          props.on ? selected : 'hover:bg-foreground/5',
        )}
        href={props.href}
        title={`${props.thread.title ?? props.name}${from()}`}
      >
        <span class="grid w-2.5 shrink-0 place-items-center">
          <span class={cn('size-1.5 rounded-full', looks()[1])} data-status={looks()[2]} />
        </span>
        <span class="min-w-0 flex-1 truncate text-[0.75rem]">{props.name}</span>
        <Show when={props.thread.from}>
          {(agent) => <span class={cn(dim, 'max-w-[30%] shrink-0 truncate')}>{agent()}</span>}
        </Show>
        <Show when={props.state.label !== 'idle'}>
          <span class={cn(dim, 'max-w-[45%] shrink-0 truncate', toneText(props.state.tone))}>
            {props.state.label}
          </span>
        </Show>
        <Show when={props.count}>
          <WaitsDot />
        </Show>
        <Show when={props.thread.latestAt}>
          {(at) => <span class={cn(dim, 'shrink-0')}>{formatAgo(at(), now())}</span>}
        </Show>
      </a>
    </li>
  )
}

export function UltimateWork(props: {
  place: string
  lane: string
  open?: string
  work: WorkRead
  countOf: (lane: string) => number
}) {
  const work = () => openWork(props.work)
  const chatHref = (id: number) =>
    hrefOf(props.place, { page: 'agent', lane: chatLane(props.lane, id) })
  const isOpen = (id: number) => props.open === chatLane(props.lane, id)
  const flights = createMemo(() => {
    const read = work()
    if (!read) return { going: [], finished: [] }
    const folds = (flight: Flight) => isFinished(flight, read) && !isOpen(flight.id)
    const finished = read.flights.filter(folds)
    const going = read.flights.filter((flight) => !finished.includes(flight))
    return { going, finished }
  })
  const Flights = (list: { flights: Flight[]; read: Work }) => (
    <ul class="flex flex-col gap-0.5">
      <For each={list.flights} keyed={(flight) => flight.id}>
        {(flight) => (
          <FlightRow
            chatHref={chatHref}
            count={props.countOf(chatLane(props.lane, flight().id))}
            flight={flight()}
            isOpen={isOpen}
            old={!!oldOf(list.read.freshness)}
            work={list.read}
          />
        )}
      </For>
    </ul>
  )
  return (
    <div class="mt-2.5 border-t pt-2.5" data-ultimate-work={props.place}>
      <Show when={props.work?.state === 'unavailable' && props.work}>
        {(missing) => (
          <Note>Threads, branches and landed work are unknown. {missing().reason}</Note>
        )}
      </Show>
      <Show when={work()}>
        {(read) => (
          <>
            <Show when={oldOf(read().freshness)}>
              {(freshness) => (
                <Note>
                  Last known at {clock(freshness().at)}. {freshness().reason}
                </Note>
              )}
            </Show>
            <Show when={read().lander} fallback={<Note>No Lander yet</Note>}>
              {(lander) => (
                <LanderRow
                  href={chatHref(lander().id)}
                  lander={lander()}
                  on={isOpen(lander().id)}
                  work={read()}
                />
              )}
            </Show>
            <div class="-mx-2 mt-2 border-t pt-2">
              <Section
                count={flights().going.length}
                id={`cockpit-${props.place}-in-flight`}
                label="In flight"
              >
                <Flights flights={flights().going} read={read()} />
              </Section>
              <Show when={flights().finished.length}>
                <Section
                  count={flights().finished.length}
                  folded
                  id={`cockpit-${props.place}-finished`}
                  label="Finished"
                >
                  <Flights flights={flights().finished} read={read()} />
                </Section>
              </Show>
            </div>
          </>
        )}
      </Show>
    </div>
  )
}

function isFinished(flight: Flight, work: Work) {
  if (flight.notLanded || submissionOf(work, flight.id)) return false
  const { tone, label } = branchState(flight, work)
  return tone === 'quiet' && label !== 'unknown'
}

const Note = (props: { children: JSX.Element }) => (
  <p class="px-2 py-1 text-[11px] text-muted-foreground max-md:text-[12px]">{props.children}</p>
)

const LanderMark = () => (
  <span class="-m-0.5 grid size-6 place-items-center rounded-[7px] border border-(--cockpit-green)/25 bg-(--cockpit-green)/15 text-(--cockpit-green)">
    <GitMerge aria-hidden="true" class="size-3.5" />
  </span>
)

function LanderRow(props: {
  lander: NonNullable<Work['lander']>
  href: string
  on: boolean
  work: Work
}) {
  const now = useNow(60_000)
  const does = createMemo(() => landerDoes(props.work))
  const said = () => {
    const { queued, latestAt } = props.lander
    const word = restingFor(does().word, latestAt, now())
    return does().state && queued ? `${word} · queue ${queued}` : word
  }
  return (
    <AgentRow
      Mark={LanderMark}
      dotAt="-right-0.5 -bottom-[3px]"
      asks={false}
      href={props.href}
      isWorking={isAtWork(does().state)}
      label={`Lander, ${said()}`}
      name="Lander"
      on={props.on}
      said={said()}
      standing="lander"
    />
  )
}

export const runningIn = ({ flights }: Work) =>
  flights
    .flatMap((flight) => [flight, ...flight.helpers])
    .filter(({ underway }) => underway === 'self').length

export function UltimateNews(props: {
  place: string
  name: string
  work: WorkRead
  open?: string
}) {
  const work = () => openWork(props.work)
  const landings = () => work()?.landings ?? undefined
  return (
    <>
      <Show when={landings()?.length ? work() : undefined}>
        {(read) => (
          <Landed
            name={props.name}
            landings={read().landings ?? []}
            old={!!oldOf(read().freshness)}
            open={props.open}
            place={props.place}
            running={runningIn(read())}
          />
        )}
      </Show>
      <Show when={work()?.landings === null}>
        <Note>Landed unknown</Note>
      </Show>
    </>
  )
}

function Landed(props: {
  place: string
  name: string
  landings: Landing[]
  open?: string
  old: boolean
  running: number
}) {
  const [all, setAll] = useOpened(() => `${props.place}/landings`)
  const now = useNow(60_000)
  const groups = createMemo(() => groupLandings(props.landings))
  const text = () => {
    const [latest] = props.landings
    return [
      props.old && 'Last known',
      `${latest.pushed ? 'Merged' : 'Landed, not pushed'} ${formatAgo(latest.at, now())}`,
      latest.title ?? groups()[0].label,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  return (
    <LaneFold
      count={!props.old && props.running ? `${props.running} running` : undefined}
      id={`${props.place}/landed`}
      of={props.name}
      opensFor={props.landings.some(({ sha }) => sha === props.open)}
      text={text()}
    >
      <ul class="-mx-2 flex flex-col">
        <For
          each={all() ? groups() : groups().slice(0, firstLandings)}
          keyed={(group) => group.label}
        >
          {(group) => (
            <LandedRow
              group={group()}
              now={now()}
              on={group().landings.some(({ sha }) => sha === props.open)}
              place={props.place}
            />
          )}
        </For>
      </ul>
      <Show when={groups().length > firstLandings}>
        <More
          all={all()}
          class="text-muted-foreground max-md:h-11 max-md:text-[0.75rem]"
          hidden={groups().length - firstLandings}
          label="landings"
          onToggle={() => setAll(!all())}
        />
      </Show>
    </LaneFold>
  )
}

function LandedRow(props: {
  group: ReturnType<typeof groupLandings<Landing>>[number]
  place: string
  now: number
  on: boolean
}) {
  const latest = () => props.group.landings[0]
  const count = () => props.group.landings.length
  const commits = () => props.group.landings.reduce((sum, landing) => sum + landing.commits, 0)
  return (
    <li
      class={cn(
        'mx-2 flex h-7 min-w-0 items-center gap-1.5 rounded-md pr-2 pl-[21px] font-mono text-[0.625rem] text-muted-foreground max-md:h-11 max-md:text-[0.75rem]',
        props.on ? selected : 'hover:bg-foreground/5',
      )}
      data-landed={latest().sha}
    >
      <a
        aria-current={props.on ? 'page' : undefined}
        aria-label={`Show what landed in ${props.group.label}`}
        class="flex h-full min-w-0 flex-1 items-center gap-1.5"
        href={hrefOf(props.place, { page: 'landed', landing: latest().sha })}
        title={props.group.landings
          .map((landing) => `${landing.sha.slice(0, 7)} ${landing.title ?? props.group.label}`)
          .join('\n')}
      >
        <Show
          when={props.group.feature}
          fallback={
            <span class="truncate font-sans text-[0.7188rem] text-foreground/80">
              {props.group.label}
            </span>
          }
        >
          {(feature) => <FeatureTag class="max-w-full" feature={feature()} />}
        </Show>
        <Show when={count() > 1}>
          <span class="shrink-0">×{count()}</span>
        </Show>
      </a>
      <CommitCount
        class="max-md:inline-flex max-md:h-11 max-md:min-w-11 max-md:items-center max-md:justify-end"
        count={commits()}
        href={count() === 1 ? (latest().compare ?? undefined) : undefined}
        name={`landing ${latest().sha.slice(0, 7)}`}
      />
      <span
        class="min-w-6 shrink-0 text-right whitespace-nowrap"
        title={new Date(latest().at).toLocaleString()}
      >
        {formatAgo(latest().at, props.now)}
      </span>
    </li>
  )
}

function FlightRow(props: {
  flight: Flight
  count: number
  work: Work
  old: boolean
  isOpen: (id: number) => boolean
  chatHref: (id: number) => string
}) {
  const now = useNow(60_000)
  const state = createMemo(() =>
    props.old
      ? ({ label: 'last known', tone: 'quiet' } as const)
      : branchState(props.flight, props.work),
  )
  const looks = () => appearance[state().tone]
  const title = () => props.flight.title ?? `#${props.flight.id}`
  const on = () => props.isOpen(props.flight.id)
  const isUnfolded = () => on() || props.flight.helpers.some(({ id }) => props.isOpen(id))
  const landing = createMemo(() => {
    const submission = submissionOf(props.work, props.flight.id)
    return submission && landingNow(submission, props.old)
  })
  const problem = () =>
    landing()?.failed ? 'check failed' : props.flight.notLanded ? 'not landed' : undefined
  const word = () =>
    problem() ? [props.old && 'last known', problem()].filter(Boolean).join(': ') : state().label
  return (
    <li data-flight={props.flight.id}>
      <a
        aria-current={on() ? 'page' : undefined}
        aria-label={`Open ${title()}, ${word()}${props.count ? `, ${plural(props.count, 'question')}` : ''}`}
        class={cn(
          'mx-2 flex min-w-0 flex-col gap-0.5 rounded-md py-1.5 pr-2 pl-2.5 max-md:py-2.5',
          on() ? selected : 'hover:bg-foreground/5',
        )}
        href={props.chatHref(props.flight.id)}
        title={title()}
      >
        <span class="flex min-w-0 items-center gap-1.5 pr-5">
          <span class={cn('size-1.5 shrink-0 rounded-full', looks()[1])} data-status={looks()[2]} />
          <span class="min-w-0 flex-1 truncate text-[0.75rem]">{title()}</span>
        </span>
        <span class={cn(dim, 'flex min-w-0 items-center gap-1.5 pl-3')}>
          <Show when={props.flight.feature}>
            {(feature) => <FeatureTag class="max-w-[35%] shrink-0" feature={feature()} />}
          </Show>
          <span
            class={cn(
              'mr-auto min-w-0 truncate',
              problem() ? 'text-error' : toneText(state().tone),
            )}
            title={props.flight.notLanded ?? word()}
          >
            {word()}
          </span>
          <Show when={props.count}>
            <WaitsDot />
          </Show>
          <Show
            when={landing()?.since}
            fallback={
              <Show when={props.flight.latestAt}>
                {(at) => <span class="shrink-0">{formatAgo(at(), now())}</span>}
              </Show>
            }
          >
            {(at) => (
              <span class="shrink-0 tabular-nums">
                <Elapsed since={at()} />
              </span>
            )}
          </Show>
        </span>
      </a>
      <Show when={isUnfolded()}>
        <FlightDetails
          chatHref={props.chatHref}
          flight={props.flight}
          isOpen={props.isOpen}
          now={now()}
          old={props.old}
          work={props.work}
        />
      </Show>
    </li>
  )
}

function FlightDetails(props: {
  flight: Flight
  work: Work
  old: boolean
  now: number
  isOpen: (id: number) => boolean
  chatHref: (id: number) => string
}) {
  const counted = () => {
    const { work } = props.flight
    return typeof work === 'object' && work && (work.commits || work.edits) ? work : undefined
  }
  return (
    <>
      <Show when={submissionOf(props.work, props.flight.id)}>
        {(submission) => <LandingLine old={props.old} submission={submission()} />}
      </Show>
      <Show when={props.flight.notLanded}>
        {(reason) => (
          <span class={cn(dim, 'block pb-0.5 pl-[30px] text-error')} title={reason()}>
            not landed
          </span>
        )}
      </Show>
      <Show when={counted()}>
        {(work) => (
          <span class={cn(dim, 'flex min-w-0 items-center gap-2 pr-2 pb-0.5 pl-[30px]')}>
            <Show when={work().commits}>{(commits) => <CommitCount count={commits()} />}</Show>
            <Show when={work().edits}>
              {(edits) => <span class="shrink-0">+ {plural(edits(), 'edit')}</span>}
            </Show>
          </span>
        )}
      </Show>
      <Show when={typeof props.flight.work === 'string' && props.flight.work}>
        {(word) => <span class={cn(dim, 'block pb-0.5 pl-[30px]')}>commits {word()}</span>}
      </Show>
      <Show when={props.flight.activity}>
        {(activity) => (
          <ActivityLine
            activity={activity()}
            now={props.now}
            working={props.flight.underway === 'self'}
          />
        )}
      </Show>
      <Helpers chatHref={props.chatHref} flight={props.flight} isOpen={props.isOpen} />
    </>
  )
}

function landingNow({ steps, state, position }: Submission, old: boolean) {
  const known = steps === 'unknown' ? [] : steps
  const failed = known.findLast((step) => step.check?.result === 'failed')?.check
  const [first, ...others] = stepsInProgress(known)
  const word = () => {
    if (state === 'queued') return `queued #${position}`
    if (steps === 'unknown') return 'steps unknown'
    if (failed) return `failed: ${failed.command}`
    return first && `${first.step}${others.length ? ` +${others.length}` : ''}`
  }
  return {
    failed: !!failed,
    text: word(),
    since: old || failed || state === 'queued' ? undefined : first?.at,
  }
}

function LandingLine(props: { submission: Submission; old: boolean }) {
  const landing = createMemo(() => landingNow(props.submission, props.old))
  return (
    <Show when={landing().text}>
      {(text) => (
        <span
          class={cn(dim, 'flex min-w-0 items-center gap-1.5 pr-4 pb-0.5 pl-[30px]')}
          data-landing-line={props.submission.state}
        >
          <span class={cn('min-w-0 truncate', landing().failed && 'text-error')} title={text()}>
            {text()}
          </span>
          <Show when={landing().since}>
            {(at) => (
              <span class="ml-auto shrink-0 tabular-nums">
                <Elapsed since={at()} />
              </span>
            )}
          </Show>
        </span>
      )}
    </Show>
  )
}

function ActivityLine(props: {
  activity: NonNullable<Flight['activity']>
  working: boolean
  now: number
}) {
  const idle = () => (props.activity.lastAt === null ? 0 : props.now - props.activity.lastAt)
  return (
    <span class={cn(dim, 'flex min-w-0 items-center gap-1.5 pr-4 pb-0.5 pl-[30px]')}>
      <span class="min-w-0 truncate">
        {[
          plural(props.activity.turns, 'turn'),
          plural(props.activity.calls, 'call'),
          formatCost(props.activity.cost),
          props.activity.workers > 0 && `with ${plural(props.activity.workers, 'worker')}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      <Show when={idle() >= 60_000}>
        <span aria-hidden="true" class="shrink-0">
          ·
        </span>
        <span
          class={cn(
            'shrink-0',
            props.working && idle() >= silentTooLong && 'text-amber-700 dark:text-amber-300',
          )}
        >
          quiet {formatAgo(props.activity.lastAt!, props.now)}
        </span>
      </Show>
    </span>
  )
}

function Helpers(props: {
  flight: Flight
  isOpen: (id: number) => boolean
  chatHref: (id: number) => string
}) {
  const [opened, setOpened] = createSignal<ReadonlySet<string>>(new Set())
  const byId = createMemo(() => new Map(props.flight.helpers.map((helper) => [helper.id, helper])))
  const children = createMemo(() => Map.groupBy(props.flight.helpers, ({ parent }) => parent))
  const isQuiet = (id: number) => {
    const helper = byId().get(id)
    return (
      !!helper && helper.runState !== 'error' && !helper.parked && helperState(helper) !== 'working'
    )
  }
  const lines = createMemo(() =>
    foldLines(
      props.flight.id,
      (id) =>
        children()
          .get(id)
          ?.map((helper) => helper.id),
      isQuiet,
      opened(),
    ),
  )
  const toggle = (key: string) =>
    setOpened(
      (keys) => new Set(keys.has(key) ? [...keys].filter((each) => each !== key) : [...keys, key]),
    )
  return (
    <For each={lines()} keyed={(line) => (line.kind === 'row' ? line.id : earlierKey(line.parent))}>
      {(item) => {
        const row = () => {
          const line = item()
          const helper = line.kind === 'row' ? byId().get(line.id) : undefined
          return line.kind === 'row' && helper ? { ...line, helper } : undefined
        }
        const earlier = () => {
          const line = item()
          return line.kind === 'earlier' ? line : undefined
        }
        return (
          <>
            <Show when={row()}>
              {(line) => (
                <HelperRow
                  depth={line().depth}
                  fold={line().fold}
                  helper={line().helper}
                  href={props.chatHref(line().id)}
                  on={props.isOpen(line().id)}
                  onFold={() => toggle(String(line().id))}
                />
              )}
            </Show>
            <Show when={earlier()}>
              {(line) => (
                <EarlierLine
                  count={line().count}
                  onToggle={() => toggle(earlierKey(line().parent))}
                  open={line().open}
                />
              )}
            </Show>
          </>
        )
      }}
    </For>
  )
}

function HelperRow(props: {
  helper: Helper
  depth: number
  fold?: { count: number; open: boolean }
  href: string
  on: boolean
  onFold: () => void
}) {
  const state = createMemo(() => helperState(props.helper))
  const working = () => state() === 'working'
  const known = () => settledState(state())
  const word = () => helperWord(props.helper)
  return (
    <div
      class={cn(
        'mx-2 flex h-7 min-w-0 items-center gap-1.5 rounded-md pr-2 font-mono text-[0.6563rem] max-md:h-11',
        props.on ? selected : 'hover:bg-foreground/5',
      )}
      data-helper={props.helper.id}
      style={{ 'padding-left': `${20 + props.depth * 12}px` }}
    >
      <Show
        when={props.fold}
        fallback={<span class="w-2 shrink-0 text-muted-foreground/40">└</span>}
      >
        {(fold) => (
          <Button
            aria-expanded={fold().open ? 'true' : 'false'}
            aria-label={`${fold().open ? 'Hide' : 'Show'} ${fold().count} subagents of #${props.helper.id}`}
            class="-mx-1 size-4 shrink-0 rounded-sm text-muted-foreground max-md:size-8"
            onClick={() => props.onFold()}
            size={null}
            variant={null}
          >
            <ChevronRight class={cn('size-3', fold().open && 'rotate-90')} />
          </Button>
        )}
      </Show>
      <a
        aria-current={props.on ? 'page' : undefined}
        aria-label={`Open helper ${props.helper.label ?? ''} #${props.helper.id}, ${word()}`}
        class="flex h-full min-w-0 flex-1 items-center gap-1.5"
        href={props.href}
        title={props.helper.title ?? undefined}
      >
        <Mark
          id={props.helper.id as never}
          inert
          state={state()}
          working={working() ? (props.helper.underway ?? undefined) : undefined}
        />
        <span class="min-w-0 flex-1 truncate text-foreground/75">
          <RunLabel
            adhoc={props.helper.adhoc}
            label={props.helper.label ?? 'agent'}
            model={props.helper.model ?? undefined}
          />
          <span class="text-muted-foreground/60"> #{props.helper.id}</span>
        </span>
        <Show when={props.fold && !props.fold.open && props.fold}>
          {(fold) => (
            <span class="shrink-0 text-[0.625rem] text-muted-foreground">+{fold().count}</span>
          )}
        </Show>
        <span
          class={cn(
            'shrink-0 text-[0.625rem]',
            working() ? 'text-brand' : (known()?.tone ?? 'text-muted-foreground'),
          )}
        >
          {word()}
        </span>
      </a>
    </div>
  )
}
