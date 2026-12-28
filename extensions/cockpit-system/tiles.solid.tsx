import { CodeXml, Gauge, GitMerge, Server } from '@lucide/solid'
import { For, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn } from '@/sdk/solid'
import { LeadMark } from '../cockpit/ui.solid.tsx'
import type { Freshness } from '../cockpit/refs.ts'
import type { changeColumns, codeColumns } from './columns.web.ts'
import { todayWords } from './columns.web.ts'
import {
  ago,
  amountOf,
  isFolded,
  isLate,
  lasting,
  LOW,
  othersText,
  roughly,
  runsOf,
  signed,
  sum,
  todayIn,
  total,
  when,
  whole,
} from './figures.web.ts'
import type { Series } from './figures.web.ts'
import { kindOf } from './machines.solid.tsx'
import { anchorOf, isStill, Mark, playOnce } from './parts.solid.tsx'
import type { Sign, Tone } from './parts.solid.tsx'
import type { AccountQuota, ChangesChart, Machine, PanelAction } from './refs.ts'
import { fullness } from './ui.solid.tsx'
import { useTelemetry } from './view.web.ts'

type Panel = NonNullable<(typeof PanelAction)['result']>

export function showPart(part: string) {
  const heading = document.getElementById(anchorOf(part))
  const box = heading?.closest('[data-part]') ?? heading
  box?.scrollIntoView({ block: 'start', behavior: isStill() ? 'auto' : 'smooth' })
  heading?.focus({ preventScroll: true })
}

function Tile(props: {
  part: string
  tone: Tone
  sign: Sign
  title: string
  isRead: boolean
  children: JSX.Element
}) {
  let root!: HTMLButtonElement
  playOnce(() => root)
  return (
    <Button
      class={cn('tm-tile', `is-${props.tone}`)}
      onClick={() => showPart(props.part)}
      ref={root}
      size={null}
      variant={null}
    >
      <span class="tm-top">
        <Mark sign={props.sign} tone={props.tone} />
        <span>{props.title}</span>
      </span>
      <Show fallback={<span class="tm-sub">Not read</span>} when={props.isRead}>
        {props.children}
      </Show>
    </Button>
  )
}

function useSeries(series: () => Series) {
  const view = useTelemetry()
  const lit = () => (isFolded(series(), view.lit()) ? undefined : view.lit())
  return {
    lit,
    color: () => (lit() === undefined ? undefined : view.look(lit()!).color),
    who: () => {
      const key = view.lit()
      if (key === undefined) return ''
      return isFolded(series(), key)
        ? `${view.look(key).name} is in Other. `
        : `${view.look(key).name}: `
    },
    amounts: () => series().steps.map((parts) => amountOf(parts, lit())),
  }
}

function CodeTile(props: {
  days: ReturnType<typeof codeColumns>
  coverage: string[]
  at: number
  written: number | null
}) {
  const view = useTelemetry()
  const { amounts, color, lit, who } = useSeries(() => props.days.series)
  const known = () => amounts().map((net, day) => (props.coverage[day] === 'missing' ? null : net))
  const counted = () =>
    known()
      .slice(-7)
      .filter((net) => net !== null).length
  const drawn = () => {
    const all = amounts()
    const max = Math.max(1, ...all)
    const min = Math.min(0, ...all)
    const y = (value: number) => 3 + ((max - value) / (max - min)) * 30
    return runsOf(known(), (day) => (day * 120) / (all.length - 1), y, y(0))
  }
  return (
    <>
      <span class="tm-big">
        <b>{roughly(sum(amounts().slice(-7))) || '0'}</b> lines
        {counted() < 7 ? ` in ${counted()} days` : ''}
      </span>
      <svg
        aria-hidden="true"
        class="tm-mini"
        preserveAspectRatio="none"
        style={{ '--p': color() }}
        viewBox="0 0 120 36"
      >
        <For each={drawn()} keyed={false}>
          {(run) => (
            <>
              <path class="tm-hill" d={run().area} />
              <path class="tm-ridge" d={run().line} />
            </>
          )}
        </For>
      </svg>
      <span class="tm-sub">
        <span>
          {who()}
          {todayIn(props.days.columns)
            ? `${signed(amounts().at(-1)!) || '0'} ${todayWords(view.timeZone(), view.now())}`
            : 'Today not counted yet'}
        </span>
        <Show when={lit() === undefined && isLate(props.at, props.written)}>
          <span class="tm-late">{ago(props.at, view.now())}</span>
        </Show>
      </span>
    </>
  )
}

function growth(chart: ChangesChart, amounts: number[]) {
  const before = sum(amounts.slice(-14, -7))
  if (amounts.length < 14 || !before || chart.coverage.includes('missing')) return undefined
  return Math.round((sum(amounts.slice(-7)) / before - 1) * 100)
}

function ChangesTile(props: {
  days: ReturnType<typeof changeColumns>
  chart: ChangesChart
  freshness: Freshness
}) {
  const view = useTelemetry()
  const { amounts, color, lit, who } = useSeries(() => props.days.series)
  const stale = () => (props.freshness.state === 'stale' ? props.freshness : undefined)
  const change = () => (stale() ? undefined : growth(props.chart, amounts()))
  const today = () => {
    const parts = props.days.series.steps.at(-1)!
    if (!props.chart.today || !todayIn(props.days.columns)) return 'Today not read yet'
    const words = `${whole(amountOf(parts, lit()))} ${todayWords(view.timeZone(), view.now())}`
    if (view.lit() !== undefined || !total(parts)) return words
    return `${words} in ${othersText({ projects: parts.size, more: parts.has(null) })}`
  }
  const tall = () => {
    const max = Math.max(1, ...amounts())
    return amounts().map((amount) => Math.max(1, (amount / max) * 33))
  }
  const slot = () => 120 / amounts().length
  return (
    <>
      <span class="tm-big">
        <b>{whole(sum(amounts().slice(-7)))}</b> in 7 days
      </span>
      <span class="tm-pair">
        <Show when={change()}>
          {(percent) => (
            <span class={cn('tm-pill', percent() < 0 && 'is-down')}>
              <span aria-hidden="true">{percent() < 0 ? '▼' : '▲'}</span> {Math.abs(percent())}%
              <span class="sr-only">
                {percent() < 0 ? ' fewer' : ' more'} than the 7 days before
              </span>
            </span>
          )}
        </Show>
        <svg
          aria-hidden="true"
          class="tm-mini"
          preserveAspectRatio="none"
          style={{ '--p': color() }}
          viewBox="0 0 120 36"
        >
          <For each={tall()} keyed={false}>
            {(height, index) => (
              <rect
                class={cn(index < amounts().length - 7 && 'is-past')}
                height={height()}
                rx="1.2"
                style={{ '--n': index }}
                width={slot() - 1.8}
                x={index * slot() + 0.9}
                y={35 - height()}
              />
            )}
          </For>
        </svg>
      </span>
      <Show
        fallback={
          <span class="tm-sub">
            {who()}
            {today()}
          </span>
        }
        when={stale()}
      >
        {(part) => <span class="tm-sub is-warning">Last read {ago(part().at, view.now())}</span>}
      </Show>
    </>
  )
}

function Ring(props: { accounts: AccountQuota[]; provider: 'claude' | 'codex' }) {
  const third = () => 100 / props.accounts.length
  const gap = () => (props.accounts.length > 1 ? 4 : 0)
  return (
    <svg aria-hidden="true" viewBox="0 0 36 36">
      <g fill="none" stroke-width="5" transform="rotate(-90 18 18)">
        <For each={props.accounts} keyed={(account) => account.id}>
          {(account, index) => (
            <For each={[100, account().left ?? 0]} keyed={false}>
              {(part, layer) => (
                <Show when={part()}>
                  <circle
                    cx="18"
                    cy="18"
                    pathLength="100"
                    r="14.5"
                    stroke={
                      layer
                        ? `var(--cockpit-${props.provider}-${(index() % 3) + 1})`
                        : 'var(--rail)'
                    }
                    stroke-dasharray={`${((third() - gap()) * part()) / 100} 100`}
                    stroke-dashoffset={-(index() * third() + gap() / 2)}
                  />
                </Show>
              )}
            </For>
          )}
        </For>
      </g>
    </svg>
  )
}

function Provider(props: { provider: 'claude' | 'codex'; name: string; accounts: AccountQuota[] }) {
  const view = useTelemetry()
  const known = () => props.accounts.flatMap(({ left }) => (left === null ? [] : [left]))
  const out = () => props.accounts.filter(({ left }) => left !== null && Math.round(left) === 0)
  const next = () =>
    props.accounts
      .filter(({ resetsAt }) => resetsAt !== null)
      .toSorted((a, b) => a.resetsAt! - b.resetsAt!)[0] as AccountQuota | undefined
  const unread = () => props.accounts.length - known().length
  const below = () => {
    const used = out()
      .map(({ label }) => label)
      .join(' and ')
    if (used) return `${used} used up${unread() ? `, ${unread()} not read` : ''}`
    if (unread()) return `${unread()} of ${props.accounts.length} not read`
    const first = next()
    return first ? `${first.label} resets ${when(first.resetsAt!, view.now())}` : 'No known reset'
  }
  const left = () => Math.round(sum(known()) / known().length)
  return (
    <span class="tm-ring">
      <Ring accounts={props.accounts} provider={props.provider} />
      <span>
        <span>
          <LeadMark lead={props.provider} />
          {props.name}{' '}
          <b class={cn(known().length > 0 && left() < LOW && 'is-warning')}>
            {known().length ? `${left()}%` : 'unknown'}
          </b>
        </span>
        <span class={cn((out().length || unread()) && 'is-warning')}>{below()}</span>
      </span>
    </span>
  )
}

const staleAt = (freshness: Freshness) => (freshness.state === 'stale' ? freshness.at : undefined)

function MachinesTile(props: { machines: Machine[] }) {
  const isUp = ({ state }: Machine) => state === 'healthy' || state === 'busy'
  const up = () => props.machines.filter(isUp).length
  const wrong = () =>
    props.machines.flatMap((machine) => [
      ...(machine.state === 'silent' ? [`${machine.host} not answering`] : []),
      ...(fullness(machine.disk) === 'full' ? [`${machine.host}: disk nearly full`] : []),
    ])
  const asleep = () => props.machines.filter(({ state }) => state === 'asleep')
  return (
    <>
      <span class="tm-big">
        <b>{up()}</b> of {props.machines.length} up
      </span>
      <span class="tm-kinds">
        <For each={props.machines} keyed={(machine) => machine.host}>
          {(machine) => {
            const kind = () => kindOf(machine().kind)
            const tone = () =>
              machine().state === 'silent'
                ? 'bad'
                : machine().state === 'asleep'
                  ? 'off'
                  : kind().tone
            return <Mark sign={kind().sign} title={machine().host} tone={tone()} />
          }}
        </For>
      </span>
      <span class={cn('tm-sub', wrong().length && 'is-warning')}>
        <For
          each={wrong()}
          fallback={
            asleep().length
              ? `${asleep()
                  .map(({ host }) => host)
                  .join(' and ')} asleep`
              : 'All well'
          }
        >
          {(text) => <span>{text}</span>}
        </For>
      </span>
    </>
  )
}

export function Tiles(props: {
  panel: Panel
  code: ReturnType<typeof codeColumns> | undefined
  changes: ReturnType<typeof changeColumns> | undefined
}) {
  const view = useTelemetry()
  const codeAt = () => {
    const { freshness } = props.panel.code
    return freshness.state === 'unavailable' ? 0 : freshness.at
  }
  const accounts = (provider: 'claude' | 'codex') =>
    (props.panel.quota.content ?? []).filter((account) => account.provider === provider)
  return (
    <div class="tm-tiles">
      <Tile isRead={!!props.code} part="code" sign={CodeXml} title="Net code, 7 days" tone="green">
        <CodeTile
          at={codeAt()}
          coverage={props.panel.code.content!.days.coverage}
          days={props.code!}
          written={props.panel.at}
        />
      </Tile>
      <Tile
        isRead={!!props.changes}
        part="changes"
        sign={GitMerge}
        title="Changes merged"
        tone="blue"
      >
        <ChangesTile
          chart={props.panel.changes.content!}
          days={props.changes!}
          freshness={props.panel.changes.freshness}
        />
      </Tile>
      <Tile
        isRead={!!props.panel.quota.content?.length}
        part="quota"
        sign={Gauge}
        title="Weekly quota left"
        tone="teal"
      >
        <span class="tm-rings">
          <For each={[['codex', 'Codex'] as const, ['claude', 'Claude'] as const]}>
            {([provider, name]) => (
              <Show when={accounts(provider).length}>
                <Provider accounts={accounts(provider)} name={name} provider={provider} />
              </Show>
            )}
          </For>
        </span>
      </Tile>
      <Tile
        isRead={props.panel.machines.items.length > 0}
        part="machines"
        sign={Server}
        title="Machines"
        tone="violet"
      >
        <Show
          fallback={<MachinesTile machines={props.panel.machines.items} />}
          when={staleAt(props.panel.machines.freshness)}
        >
          {(at) => <span class="tm-sub is-warning">Not read for {lasting(view.now() - at())}</span>}
        </Show>
      </Tile>
    </div>
  )
}
