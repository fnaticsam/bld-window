import { ChevronRight, CircleCheck, Clock, ListTodo } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Button } from '@/components/ui/button.solid.tsx'
import { errorMessage, formatDuration, keepLast, ROOT, useAction } from '@/sdk/solid'
import { chatLane } from '../../lib/chat-lane.shared.ts'
import { PlacesAction } from '../cockpit/refs.ts'
import type { Freshness } from '../cockpit/refs.ts'
import { asOf, LeadMark, useOldSince, WorkingDots } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { AsksAction } from '../cockpit-inbox/refs.ts'
import { WorkAction } from '../cockpit-lane/refs.ts'
import type { Doing, Work } from '../cockpit-lane/refs.ts'
import { oldOf, openWork } from '../cockpit-lane/ui.solid.tsx'
import {
  AfterPaint,
  Age,
  dated,
  Fold,
  Folded,
  LinkButton,
  Loading,
  Row,
  shortSha,
  useEveryMinute,
} from './docs-parts.solid.tsx'
import { atOf } from './docs-place.shared.ts'
import { PlanAction } from './docs-refs.shared.ts'
import type {
  Decision,
  Delivery,
  Journey,
  Phase,
  Plan,
  Proof,
  Reading,
  Roadmap,
  Span,
  Walkthrough,
} from './docs-refs.shared.ts'

type Go = (page: Page) => void

const mostWorking = 4
const mostTodos = 2
const mostLanded = 3
const mostShort = 3
const shortestMatch = 12
const count = new Intl.NumberFormat('en-GB')
const heldWords = (held: number | null) =>
  held === null ? 'Held count unclear' : `${count.format(held)} held`
const valueOf = <T,>(reading: Reading<T> | null | undefined) =>
  reading?.state === 'read' ? reading.value : undefined

function DecisionRow(props: { item: Decision; open: Go; children?: JSX.Element }) {
  const many = () => props.item.tasks.length
  return (
    <Fold
      detail={
        <>
          <span class="docs-state">{props.item.state ?? 'Unassigned'}</span> · {many()}{' '}
          {many() === 1 ? 'task' : 'tasks'}
        </>
      }
      title={props.item.title}
    >
      <div class="docs-tasks">
        <For each={props.item.tasks}>
          {(task) => (
            <Button
              aria-label={`P${task.phase}/${task.id} (${props.item.title})`}
              onClick={() =>
                props.open({ page: 'docs', path: task.doc, at: atOf({ task: task.id }) })
              }
              size={null}
              variant={null}
            >
              P{task.phase}/{task.id}
            </Button>
          )}
        </For>
        {props.children}
      </div>
    </Fold>
  )
}

const proofWords = (proof: Proof | null) =>
  proof
    ? [
        proof.passed ? 'Passed' : 'Failed',
        `build ${proof.build}`,
        shortSha(proof.sha),
        dated(proof.checkedAt),
      ].join(' · ')
    : 'Unconfirmed'

function journeyWords({ warnings, phones, preview }: Journey) {
  if (warnings.length) return 'Check the evidence'
  if (phones)
    return `Last two-phone check · ${phones.passed ? 'passed' : 'failed'} on build ${phones.build} · ${dated(phones.checkedAt)}`
  if (!preview) return 'Next · confirm review and landing'
  return preview.passed
    ? 'Two-phone check unconfirmed'
    : `Last Preview check failed · build ${preview.build} · ${dated(preview.checkedAt)}`
}

function WalkthroughCard(props: {
  walkthrough: Walkthrough
  journey: Reading<Journey> | null
  age: Freshness | undefined
  retry: () => void
  open: Go
}) {
  const journey = () => valueOf(props.journey)
  return (
    <section class="docs-group">
      <h2>{props.walkthrough.heading}</h2>
      <div class="docs-card">
        <Age of={props.age} retry={props.retry} what="The evidence" />
        <Fold
          detail={
            props.journey
              ? props.journey.state === 'read' && journeyWords(props.journey.value)
              : 'Not checked yet'
          }
          title={props.walkthrough.title}
        >
          <div class="docs-checks">
            <p>{props.walkthrough.about}</p>
            <Show when={journey()}>
              {(found) => (
                <>
                  <p>
                    <strong>Checkout {shortSha(found().sha)}</strong> ·{' '}
                    {found().rehearsed
                      ? 'Rehearsal test present. Review and landing unconfirmed.'
                      : 'Rehearsal unconfirmed.'}
                  </p>
                  <p>
                    <strong>Preview</strong> · {proofWords(found().preview)}
                  </p>
                  <p>
                    <strong>Two phones</strong> · {proofWords(found().phones)}
                  </p>
                  <Show when={found().preview && found().preview?.sha !== found().sha}>
                    <p>
                      These checks cover an earlier revision. Confirm the installed build with the
                      Preview owner.
                    </p>
                  </Show>
                  <Show when={!found().preview && !found().warnings.length}>
                    <p>Ask the Preview owner for the tested build, revision, time and result.</p>
                  </Show>
                  <For each={found().warnings}>{(issue) => <p role="alert">{issue}</p>}</For>
                </>
              )}
            </Show>
            <LinkButton onClick={() => props.open({ page: 'docs', path: props.walkthrough.path })}>
              {props.walkthrough.earlier}
            </LinkButton>
          </div>
        </Fold>
      </div>
    </section>
  )
}

function PhaseRow(props: { phase: Phase; open: Go }) {
  return (
    <div class={`docs-phase is-${props.phase.state}`}>
      <Button
        class="docs-phase-row"
        disabled={!props.phase.doc}
        onClick={() => props.phase.doc && props.open({ page: 'docs', path: props.phase.doc })}
        size={null}
        variant={null}
      >
        <span aria-hidden="true" class="docs-tick">
          {props.phase.state === 'done' ? '✓' : props.phase.n}
        </span>
        <span class="docs-phase-text">
          <span class="docs-phase-name">
            <span class="sr-only">Phase {props.phase.n} </span>
            {props.phase.name}
          </span>
          <span class="docs-phase-state">
            {!props.phase.approved
              ? 'Planning only'
              : props.phase.state === 'done'
                ? 'Done'
                : heldWords(props.phase.held)}
          </span>
        </span>
        <Show when={props.phase.total > 0}>
          <progress
            aria-hidden="true"
            class="docs-bar"
            max={props.phase.total}
            value={props.phase.landed}
          />
        </Show>
        <span class="docs-phase-count">
          {props.phase.landed} of {props.phase.total}
          <span class="sr-only"> landed</span>
        </span>
        <ChevronRight aria-hidden="true" size={18} />
      </Button>
    </div>
  )
}

function Phases(props: { plan: Roadmap; open: Go }) {
  const list = (approved: boolean) =>
    props.plan.phases.filter((phase) => phase.approved === approved)
  const card = (phases: Phase[]) => (
    <div class="docs-card">
      <For each={phases}>{(phase) => <PhaseRow open={props.open} phase={phase} />}</For>
    </div>
  )
  return (
    <section class="docs-group">
      <h2>Phases</h2>
      <p class="docs-total">
        <strong>
          {count.format(props.plan.landed)} of {count.format(props.plan.total)}
        </strong>{' '}
        landed in approved phases · {heldWords(props.plan.held)}
      </p>
      {card(list(true))}
      <Show when={list(false).length}>
        <Folded summary="Not approved yet" summaryClass="docs-link">
          {card(list(false))}
        </Folded>
      </Show>
      <p class="docs-stamp">
        {props.plan.updated ? `Updated ${dated(props.plan.updated)} · ` : ''}
        {shortSha(props.plan.sha)}
      </p>
    </section>
  )
}

const spanRows: [string, (span: Span) => string | number][] = [
  ['History', ({ complete }) => (complete ? 'Full' : 'Partial')],
  ['Landed', ({ landed }) => landed],
  ['Failed', ({ failed }) => failed],
  ['Median', ({ medianMs }) => (medianMs === null ? 'Unknown' : formatDuration(medianMs))],
  ['90th percentile', ({ p90Ms }) => (p90Ms === null ? 'Unknown' : formatDuration(p90Ms))],
  ['Timed landings', ({ timed }) => timed],
]

function Verification(props: {
  delivery: Delivery
  class: string | undefined
  inspect: (() => void) | undefined
}) {
  return (
    <Folded
      class={props.class}
      summary={
        <>
          <span class="docs-title mr-auto">Verification</span>
          <span class="docs-foot">
            {props.delivery.queue.running} checking · {props.delivery.queue.queued} queued
          </span>
          <ChevronRight aria-hidden="true" size={18} />
        </>
      }
      summaryClass="docs-row"
    >
      <div class="docs-checks">
        <Show when={props.delivery.queue.oldestAt}>
          {(since) => <p>Oldest submission · {dated(since())}</p>}
        </Show>
        <Show fallback={<p>No recent landings recorded.</p>} when={props.delivery.recent.length}>
          <table>
            <thead>
              <tr>
                <th>Submissions</th>
                <th>Last 24h</th>
                <th>Prior 24h</th>
              </tr>
            </thead>
            <tbody>
              <For each={spanRows}>
                {([name, words]) => (
                  <tr>
                    <th>{name}</th>
                    <td>{words(props.delivery.today)}</td>
                    <td>{words(props.delivery.previous)}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
          <Show when={props.delivery.advice}>
            <p>{props.delivery.advice}</p>
          </Show>
        </Show>
        <Show when={props.inspect}>
          {(inspect) => (
            <LinkButton onClick={() => inspect()()}>Open verification history</LinkButton>
          )}
        </Show>
      </div>
    </Folded>
  )
}

function workingIn({ ultimate, lander, flights }: Work, lead: string) {
  const busy = (doing: Doing) => doing.underway !== null
  return [
    ...(lander && (busy(lander) || lander.landing) ? [{ id: lander.id, name: '@lander' }] : []),
    ...(busy(ultimate) ? [{ id: ultimate.id, name: lead }] : []),
    ...flights
      .flatMap(({ helpers, ...flight }) => [
        { ...flight, label: null },
        ...helpers.filter((helper) => helper.underway === 'self'),
      ])
      .filter(busy)
      .map(({ id, title, label }) => ({ id, name: title ?? label ?? `Conversation #${id}` })),
  ]
}

type Item = {
  key: string | number
  title: JSX.Element
  detail?: string
  note?: string
  go: (() => void) | undefined
}

function Group(props: {
  icon: JSX.Element
  label: string
  rows: Item[]
  short: number
  hasMore?: boolean
  children?: JSX.Element
}) {
  const row = (item: () => Item) => (
    <Row detail={item().detail} go={item().go} note={item().note}>
      {item().title}
    </Row>
  )
  return (
    <Show when={props.rows.length || props.hasMore}>
      <div class="docs-now">
        <h3>
          {props.icon}
          {props.label}
        </h3>
        <For each={props.rows.slice(0, props.short)} keyed={(item) => item.key}>
          {row}
        </For>
        <div class={{ 'docs-extra': props.rows.length > 0 }}>
          <For each={props.rows.slice(props.short)} keyed={(item) => item.key}>
            {row}
          </For>
          {props.children}
        </div>
      </div>
    </Show>
  )
}

export function PlanSections(props: { place: string; open: Go }) {
  const plan = useAction(PlanAction, () => ({ place: props.place }), useEveryMinute())
  const oldSince = useOldSince(plan.kept)
  const known = () => ((data) => (data?.state === 'plan' ? data : undefined))(plan.data())
  const failed = () => {
    const error = plan.data() ? undefined : plan.error()
    return error ? { state: 'unavailable' as const, reason: errorMessage(error) } : undefined
  }
  return (
    <>
      <Age of={failed()} retry={() => plan.refetch()} what="The plan" />
      <Show when={!plan.data() && !failed()}>
        <div class="docs-group">
          <Loading label="Loading the plan" />
        </div>
      </Show>
      <Show when={known()}>
        {(shown) => (
          <Sections
            oldSince={oldSince()}
            open={props.open}
            place={props.place}
            plan={shown()}
            retry={() => plan.refetch()}
          />
        )}
      </Show>
    </>
  )
}

function Sections(props: {
  place: string
  plan: Plan
  oldSince: number | undefined
  open: Go
  retry: () => void
}) {
  const work = useAction(WorkAction, () => ({ place: props.place }), useEveryMinute())
  const asks = useAction(AsksAction, null, useEveryMinute())
  const places = useAction(PlacesAction, null, { conversation: ROOT, onError: keepLast })
  const lead = () => places.data()?.leadName ?? 'Ultimate'
  const ultimate = () => `ultimate:${props.place}`

  const ageOf = (reading: Reading<unknown>): Freshness =>
    reading.state === 'read' ? asOf(reading.freshness, props.oldSince) : reading
  const isCurrent = (reading: Reading<unknown>) => ageOf(reading).state === 'fresh'
  const [isAllWork, setIsAllWork] = createSignal(false)
  const roadmap = () => valueOf(props.plan.roadmap)
  const delivery = () => valueOf(props.plan.delivery)
  const todos = () => valueOf(props.plan.todos)

  const decisions = (owner: Decision['owner']) =>
    roadmap()?.decisions.filter((item) => item.owner === owner) ?? []
  const mine = () => todos()?.filter(({ owner }) => owner === 'user') ?? []
  const theirs = () => todos()?.filter(({ owner }) => owner === 'ultimate') ?? []
  const waiting = () => decisions('user').length + mine().length
  const later = () => [...decisions('later'), ...decisions('unassigned')]

  const chat = (id: number) =>
    props.open({
      page: 'agent',
      lane: openWork(work.data())?.ultimate.id === id ? ultimate() : chatLane(ultimate(), id),
    })
  const inspect = () => {
    const lander = delivery()?.lander
    if (lander != null) chat(lander)
  }
  const inspected = () => (delivery()?.lander == null ? undefined : inspect)

  const askAbout = (text: string) => {
    const wanted = text.toLowerCase()
    return asks.data()?.asks.find(
      (ask) =>
        ask.place === props.place &&
        ask.questions.some(({ header, question }) =>
          [header, question].some((part) => {
            const said = part.toLowerCase()
            return (
              Math.min(said.length, wanted.length) >= shortestMatch &&
              (said.includes(wanted) || wanted.includes(said))
            )
          }),
        ),
    )
  }
  const whereOf = (text: string) => (askAbout(text) ? 'Inbox' : lead())
  const answer = (text: string) => {
    const ask = askAbout(text)
    props.open(ask ? { page: 'inbox', question: ask.qid } : { page: 'agent', lane: ultimate() })
  }

  const working = createMemo(() => {
    const found = openWork(work.data())
    return found ? workingIn(found, lead()) : []
  })
  const workAge = (): Freshness | undefined => {
    const data = work.data()
    if (data?.state === 'unavailable') return data
    if (data) return oldOf(data.freshness)
    const error = work.error()
    return error ? { state: 'unavailable', reason: errorMessage(error) } : undefined
  }
  const landed = () =>
    delivery()
      ?.recent.filter((item) => item.landed)
      .slice(0, mostLanded) ?? []
  const landingOf = (sha: string) =>
    openWork(work.data())?.landings?.find((item) => item.sha.startsWith(sha))
  const openLanding = (sha: string) => {
    const landing = landingOf(sha)
    if (landing) props.open({ page: 'landed', landing: landing.sha })
    else inspect()
  }
  const warnedAt = (text: string): Page | undefined => {
    const [, task, n] = /^([\w-]+) · .*\bPhase (\d+)\b/.exec(text) ?? []
    const doc = roadmap()?.phases.find((phase) => phase.n === Number(n))?.doc
    return task && doc ? { page: 'docs', path: doc, at: atOf({ task }) } : undefined
  }
  const room = () => {
    const last = landed().length ? 1 : 0
    const now = Math.min(working().length, mostShort - last - (theirs().length ? 1 : 0))
    const next = Math.min(theirs().length, mostTodos, mostShort - last - now)
    return { working: now, next, finished: mostShort - now - next }
  }
  const nothingRuns = () =>
    !working().length && !theirs().length && !landed().length && !decisions('design').length

  return (
    <>
      <Age of={ageOf(props.plan.roadmap)} retry={props.retry} what="The plan" />
      <Show when={roadmap()?.warnings.length || delivery()?.attention.length}>
        <section class="docs-group">
          <h2>Needs attention</h2>
          <div class="docs-card">
            <For each={delivery()?.attention}>
              {(item) => (
                <Row detail={dated(item.at)} go={inspected()}>
                  <strong class="docs-failed">Failed</strong> · Submission {shortSha(item.sha)}
                </Row>
              )}
            </For>
            <For each={roadmap()?.warnings}>
              {(text) => (
                <Row go={warnedAt(text) && (() => props.open(warnedAt(text)!))}>
                  <span class="docs-warning">
                    <strong>{lead()} to check</strong> · {text}
                  </span>
                </Row>
              )}
            </For>
          </div>
        </section>
      </Show>
      <Show when={props.plan.walkthrough}>
        {(walkthrough) => (
          <WalkthroughCard
            age={props.plan.journey ? ageOf(props.plan.journey) : undefined}
            journey={props.plan.journey}
            open={props.open}
            retry={props.retry}
            walkthrough={walkthrough()}
          />
        )}
      </Show>
      <section class="docs-group">
        <h2>
          Waiting for you
          <Show when={waiting()}>
            <span class="docs-count">{waiting()}</span>
          </Show>
        </h2>
        <Age of={ageOf(props.plan.todos)} retry={props.retry} what="To-dos" />
        <Show
          when={waiting()}
          fallback={
            <Show when={isCurrent(props.plan.roadmap) && isCurrent(props.plan.todos)}>
              Nothing waiting.
            </Show>
          }
        >
          <div class="docs-card">
            <For each={decisions('user')}>
              {(item) => (
                <DecisionRow item={item} open={props.open}>
                  <LinkButton
                    label={`Answer in ${whereOf(item.title)}: ${item.title}`}
                    onClick={() => answer(item.title)}
                  >
                    {`Answer in ${whereOf(item.title)}`}
                  </LinkButton>
                </DecisionRow>
              )}
            </For>
            <For each={mine()}>
              {(item) => (
                <Row detail={`Your to-do · ${whereOf(item.text)}`} go={() => answer(item.text)}>
                  {item.text}
                </Row>
              )}
            </For>
          </div>
        </Show>
      </section>
      <AfterPaint>
        <section class="docs-group">
          <h2>
            <LeadMark class="size-5.5 shrink-0" lead="ultimate" />
            <span>What {lead()} is doing</span>
          </h2>
          <div class={['docs-card', { 'is-short': !isAllWork() }]}>
            <Age of={workAge()} retry={() => work.refetch()} what="Running work" />
            <Group
              icon={workAge() ? <Clock class="text-(--cockpit-resting)" /> : <WorkingDots />}
              label={workAge() ? 'Last known' : 'Working now'}
              rows={working()
                .slice(0, mostWorking)
                .map(({ id, name }) => ({ key: id, title: name, go: () => chat(id) }))}
              short={room().working}
            >
              <Show when={working().length > mostWorking}>
                <Row go={() => props.open({ page: 'lanes' })}>See all {working().length}</Row>
              </Show>
            </Group>
            <Group
              icon={<ListTodo class="text-(--cockpit-blue)" />}
              hasMore={decisions('design').length > 0}
              label="Up next"
              rows={theirs()
                .slice(0, mostTodos)
                .map(({ id, text }) => ({
                  key: id,
                  title: text,
                  go: () => props.open({ page: 'agent', lane: ultimate() }),
                }))}
              short={room().next}
            >
              <Show when={theirs().length > mostTodos}>
                <Fold title={`${theirs().length - mostTodos} more`}>
                  <div class="docs-all">
                    <For each={theirs().slice(mostTodos)}>{(item) => <Row>{item.text}</Row>}</For>
                  </div>
                </Fold>
              </Show>
              <For each={decisions('design')}>
                {(item) => <DecisionRow item={item} open={props.open} />}
              </For>
            </Group>
            <Group
              icon={<CircleCheck class="text-(--cockpit-green)" />}
              label="Just finished"
              rows={landed().map((item) => {
                const landing = landingOf(item.sha)
                const merged = `Merged · ${dated(item.at)}`
                const unpushed = item.pushed ? undefined : 'Push unconfirmed'
                return {
                  key: item.sha,
                  title: <span class="line-clamp-2">{landing?.title ?? merged}</span>,
                  detail: landing?.title
                    ? [merged, unpushed].filter(Boolean).join(' · ')
                    : unpushed,
                  note: shortSha(item.sha),
                  go: landing || inspected() ? () => openLanding(item.sha) : undefined,
                }
              })}
              short={room().finished}
            />
            <Show
              when={
                nothingRuns() &&
                openWork(work.data()) &&
                !workAge() &&
                isCurrent(props.plan.todos) &&
                isCurrent(props.plan.delivery)
              }
            >
              <Row>Nothing running right now</Row>
            </Show>
            <Age of={ageOf(props.plan.delivery)} retry={props.retry} what="Checks" />
            <Show when={delivery()}>
              {(found) => (
                <Verification
                  class={
                    working().length + theirs().length + landed().length >= mostShort
                      ? 'docs-extra'
                      : undefined
                  }
                  delivery={found()}
                  inspect={inspected()}
                />
              )}
            </Show>
          </div>
          <div class="docs-more-work">
            <LinkButton onClick={() => setIsAllWork(true)}>Show more</LinkButton>
          </div>
        </section>
        <Show when={roadmap()}>{(found) => <Phases open={props.open} plan={found()} />}</Show>
        <Show when={later().length}>
          <Folded
            class="docs-group docs-more"
            summary={
              <>
                Later and unassigned
                <ChevronRight aria-hidden="true" size={18} />
              </>
            }
          >
            <div class="docs-card">
              <For each={later()}>{(item) => <DecisionRow item={item} open={props.open} />}</For>
            </div>
          </Folded>
        </Show>
      </AfterPaint>
    </>
  )
}
