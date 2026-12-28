import { Activity, HardDrive, Wallet } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { cn } from '@/sdk/solid'
import { ago, dayText, HOUR, several, short, since, sum, whole } from './figures.web.ts'
import { Box, Choice } from './parts.solid.tsx'
import type { ActivityPart, Cleanup, Cost, FleetAction, MachineDisks } from './refs.ts'
import { diskUsed, fullness } from './ui.solid.tsx'
import { useTelemetry } from './view.web.ts'

type Fleet = NonNullable<(typeof FleetAction)['result']>

const oldAfterMs = HOUR / 2
const gigabytes = (bytes: number) => (bytes >= 1e10 ? whole(bytes / 1e9) : (bytes / 1e9).toFixed(1))
const dollars = (value: number) =>
  `$${value.toLocaleString('en-GB', { maximumFractionDigits: value < 10 ? 2 : 0 })}`

function Disks(props: { machine: MachineDisks }) {
  const view = useTelemetry()
  const age = () => {
    const { at } = props.machine
    return at !== null && view.now() - at > oldAfterMs ? ` at ${since(at, view.now())}` : ''
  }
  return (
    <For
      each={props.machine.disks ?? []}
      fallback={
        <li>
          <span>
            <b>{props.machine.host}</b>
            <span class="is-quiet">Free space unknown</span>
          </span>
        </li>
      }
      keyed={(disk) => disk.name}
    >
      {(disk, index) => {
        const level = () => fullness(diskUsed(disk()))!
        return (
          <li>
            <span>
              <b>
                {props.machine.host}
                <Show when={index()}>
                  <span class="is-quiet"> {disk().name}</span>
                </Show>
              </b>
              <span class={level() === 'full' ? 'is-warning' : 'is-quiet'}>
                {gigabytes(disk().free)} GB free{level() === 'full' ? ', low' : ''}{' '}
                <span class="is-quiet">
                  of {gigabytes(disk().total)}
                  {age()}
                </span>
              </span>
            </span>
            <i class={cn('tm-thin', `is-${level()}`)}>
              <i style={{ width: `${diskUsed(disk())}%` }} />
            </i>
          </li>
        )
      }}
    </For>
  )
}

function Tidy(props: { cleanup: Cleanup }) {
  const view = useTelemetry()
  const size = (items: Cleanup['items']) =>
    `${gigabytes(sum(items.map(({ bytes }) => bytes)))}\u00a0GB`
  const safe = () => props.cleanup.items.filter((item) => item.safe)
  const check = () => props.cleanup.items.filter((item) => !item.safe)
  const parts = () =>
    [
      safe()
        .map((item, index) => `${index ? item.what.toLowerCase() : item.what} ${size([item])}`)
        .join(', '),
      check().length && `Another ${size(check())} needs a look first`,
      props.cleanup.at !== null &&
        `Scanned ${ago(props.cleanup.at, view.now()).replaceAll(' ', '\u00a0')}`,
    ]
      .filter(Boolean)
      .join('. ')
  return (
    <div class="tm-tidy">
      <b>
        {safe().length
          ? `${props.cleanup.partial ? 'At least ' : ''}${size(safe())} could go from ${props.cleanup.host}`
          : `Nothing can simply go from ${props.cleanup.host}`}
      </b>
      <p class="is-quiet">{parts()}.</p>
    </div>
  )
}

export function StorageBox(props: { disks: Fleet['disks']; cleanup: Fleet['cleanup'] }) {
  return (
    <Box
      freshness={props.disks.freshness}
      part="storage"
      sign={HardDrive}
      title="Storage"
      tone="olive"
    >
      <ul class="tm-list">
        <For each={props.disks.items} keyed={(machine) => machine.host}>
          {(machine) => <Disks machine={machine()} />}
        </For>
      </ul>
      <div class="tm-last">
        <For
          each={props.cleanup.items}
          fallback={<p class="is-quiet">No storage scan yet.</p>}
          keyed={(cleanup) => cleanup.host}
        >
          {(cleanup) => <Tidy cleanup={cleanup()} />}
        </For>
      </div>
    </Box>
  )
}

function CostRow(props: { cost: Cost; isAlone: boolean; period: string | undefined }) {
  return (
    <li>
      <span>
        <b>{props.cost.name}</b>
        <Show when={!props.isAlone}>
          <span class="is-quiet">
            <b class="is-ink">{dollars(props.cost.usd)}</b>
            {props.cost.cap === null ? '' : ` of ${dollars(props.cost.cap)}`}
          </span>
        </Show>
      </span>
      <Show when={props.cost.cap}>
        {(cap) => (
          <i class="tm-thin is-cost">
            <i style={{ width: `${Math.min(100, (props.cost.usd / cap()) * 100)}%` }} />
          </i>
        )}
      </Show>
      <Show when={!props.period}>
        <small class="is-quiet">{props.cost.period}</small>
      </Show>
      <Show when={props.cost.paused}>
        {(reason) => <small class="is-warning">Paused: {reason()}</small>}
      </Show>
    </li>
  )
}

export function CostsBox(props: { costs: Fleet['costs'] }) {
  const items = () => props.costs.items
  const period = () => {
    const [only, ...others] = new Set(items().map((cost) => cost.period))
    return others.length ? undefined : only
  }
  const cap = () => {
    const caps = items().flatMap((cost) => cost.cap ?? [])
    return caps.length === items().length ? sum(caps) : undefined
  }
  return (
    <Box
      end={<span class="tm-age">{period()}</span>}
      freshness={props.costs.freshness}
      part="costs"
      sign={Wallet}
      title="Costs"
      tone="amber"
    >
      <Show when={items().length}>
        <Show when={period()}>
          <p class="tm-headline">
            <strong>{dollars(sum(items().map(({ usd }) => usd)))}</strong>
            {cap() === undefined ? '' : ` of ${dollars(cap()!)}`}
          </p>
        </Show>
        <ul class="tm-list">
          <For each={items()} keyed={false}>
            {(cost) => (
              <CostRow
                cost={cost()}
                isAlone={items().length === 1 && period() !== undefined}
                period={period()}
              />
            )}
          </For>
        </ul>
        <p class="tm-last is-quiet">Without websites, databases, disks and plans.</p>
      </Show>
    </Box>
  )
}

function Commits(props: { days: ActivityPart['days']; within: number }) {
  const top = () => Math.max(1, ...props.days.map(({ commits }) => commits ?? 0))
  const text = ({ date, commits }: ActivityPart['days'][number]) =>
    `${dayText(date)}: ${commits === null ? 'not counted' : several(commits, 'commit')}`
  return (
    <>
      <ul aria-label="Commits per day" class="tm-commits">
        <For each={props.days} keyed={(day) => day.date}>
          {(day, index) => (
            <li title={text(day())}>
              <i
                class={cn(
                  day().commits === null && 'is-unknown',
                  index() >= props.days.length - props.within && 'is-in',
                )}
                style={{
                  '--n': index(),
                  height: `${day().commits === null ? 100 : (day().commits! / top()) * 100}%`,
                }}
              />
              <span class="sr-only">{text(day())}</span>
            </li>
          )}
        </For>
      </ul>
      <p aria-hidden="true" class="tm-ends">
        <span>{dayText(props.days[0].date)}</span>
        <span>commits per day</span>
        <span>{dayText(props.days.at(-1)!.date)}</span>
      </p>
    </>
  )
}

export function ActivityBox(props: { activity: ActivityPart }) {
  const [chosen, choose] = createSignal<string | undefined>(undefined)
  const activity = () => props.activity
  const period = () =>
    activity().periods.find(({ id }) => id === chosen()) ?? activity().periods.at(0)
  const within = () => Number(/(\d+) days$/.exec(period()?.label ?? '')?.[1] ?? 14)
  const figure = (value: number | null) => (value === null ? 'unknown' : short(value))
  return (
    <Box
      end={
        <Show when={period()}>
          {(shown) => (
            <Choice
              choose={choose}
              name="Activity over"
              options={activity().periods.map(({ id, label }) => ({
                id,
                label: label.replace(/^Last /, ''),
              }))}
              value={shown().id}
            />
          )}
        </Show>
      }
      freshness={props.activity.freshness}
      part="activity"
      sign={Activity}
      title="Activity"
      tone="blue"
    >
      <Show when={period()}>
        {(shown) => (
          <dl class="tm-figures">
            <For
              each={[
                [figure(shown().commits), 'commits'],
                [figure(shown().merged), shown().complete ? 'merged' : 'merged, at least'],
                [figure(shown().added), 'lines written'],
              ]}
              keyed={false}
            >
              {(item) => (
                <div>
                  <dt>{item()[1]}</dt>
                  <dd>{item()[0]}</dd>
                </div>
              )}
            </For>
          </dl>
        )}
      </Show>
      <Show when={props.activity.days.length > 1}>
        <Commits days={props.activity.days} within={within()} />
      </Show>
      <Show when={props.activity.coverage}>
        <p class="tm-last is-quiet">{props.activity.coverage}</p>
      </Show>
    </Box>
  )
}
