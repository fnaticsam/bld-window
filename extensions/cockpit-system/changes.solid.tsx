import { GitMerge } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, errorMessage, keepLast, ROOT, useAction } from '@/sdk/solid'
import { BarChart } from './chart.solid.tsx'
import { todayWords } from './columns.web.ts'
import type { changeColumns } from './columns.web.ts'
import {
  amountOf,
  clock,
  isFolded,
  lasting,
  litIn,
  MINUTE,
  since,
  sum,
  weekdayText,
  whole,
} from './figures.web.ts'
import type { Parts, PlaceKey } from './figures.web.ts'
import { Box, playOnce, Swatch, Warning } from './parts.solid.tsx'
import { DayAction } from './refs.ts'
import type { ChangesChart, PanelAction, PanelChange } from './refs.ts'
import { useTelemetry } from './view.web.ts'

type Panel = NonNullable<(typeof PanelAction)['result']>

const shownAtFirst = 5
const daysBefore = 3

function Rows(props: { rows: PanelChange[] }) {
  const { look } = useTelemetry()
  return (
    <ul class="tm-latest">
      <For each={props.rows} keyed={(row) => row.id}>
        {(row) => (
          <li>
            <time datetime={new Date(row().at).toISOString()}>{clock(row().at)}</time>
            <Swatch color={look(row().place).color} />
            <Show fallback={<span class="tm-text">{row().text}</span>} when={row().pr}>
              {(pr) => (
                <a class="tm-text" href={pr().url} rel="noreferrer" target="_blank">
                  {row().text}
                </a>
              )}
            </Show>
            <span class="tm-whose">{row().name}</span>
          </li>
        )}
      </For>
    </ul>
  )
}

function Every(props: {
  date: string
  when: string
  count: number
  lit: PlaceKey | undefined
  named: PlaceKey[]
  known?: PanelChange[]
}) {
  const { data, error } = useAction(DayAction, () => ({ date: props.date }), {
    conversation: ROOT,
    every: MINUTE,
    onError: keepLast,
  })
  const { look } = useTelemetry()
  const rows = () => {
    const { lit, named } = props
    const all = data()?.content ?? []
    return lit === undefined
      ? all
      : all.filter(({ place }) => (named.includes(place) ? place : null) === lit)
  }
  const reason = () => {
    const failed = error()
    const freshness = data()?.freshness
    return failed
      ? errorMessage(failed)
      : freshness?.state === 'unavailable'
        ? freshness.reason
        : undefined
  }
  return (
    <Show
      fallback={
        <>
          <Show when={reason()}>
            <output class="tm-none">{reason()}</output>
          </Show>
          <Show when={props.known}>{(known) => <Rows rows={known()} />}</Show>
          <Show when={!reason()}>
            <output class="tm-none">Reading the changes</output>
          </Show>
        </>
      }
      when={data()?.content}
    >
      <Show
        fallback={
          <p class="tm-none">
            {props.count ? 'The words are no longer kept for changes' : 'Nothing merged'}{' '}
            {props.lit === null
              ? 'from the other projects '
              : props.lit === undefined
                ? ''
                : `from ${look(props.lit).name} `}
            {props.when}
          </p>
        }
        when={rows().length}
      >
        <Rows rows={rows()} />
        <Show when={rows().length < props.count}>
          <p class="tm-none">
            The newest {rows().length} of {props.count}. The words of the others are no longer kept.
          </p>
        </Show>
      </Show>
    </Show>
  )
}

function Dots(props: { parts: Parts; lit: PlaceKey | undefined; order: PlaceKey[] }) {
  const { look } = useTelemetry()
  const mixed = createMemo(() => {
    const all = props.order.flatMap((key) =>
      Array.from({ length: props.parts.get(key) ?? 0 }, () => key),
    )
    const step = [7, 5, 3, 1].find((n) => n === 1 || all.length % n)!
    return all.map((_, index) => all[(index * step) % all.length])
  })
  return (
    <span aria-hidden="true" class="tm-dots">
      <For each={mixed()} keyed={false}>
        {(key, index) => (
          <i
            class={cn(props.lit !== undefined && props.lit !== key() && 'is-dim')}
            style={{ '--p': look(key()).color, '--n': index }}
          />
        )}
      </For>
    </span>
  )
}

function Before(props: {
  chart: ChangesChart
  steps: Parts[]
  lit: PlaceKey | undefined
  from: string
}) {
  const view = useTelemetry()
  const [open, setOpen] = createSignal<string>()
  let root!: HTMLUListElement
  playOnce(() => root)
  const order = () =>
    view
      .places()
      .map(({ id }): PlaceKey => id)
      .concat(null)
  return (
    <ul class="tm-days" ref={root}>
      <For
        each={props.chart.dates
          .map((date, index) => ({ date, index }))
          .slice(-1 - daysBefore, -1)
          .toReversed()}
        keyed={(day) => day.date}
      >
        {(day) => (
          <li>
            <Button
              aria-expanded={open() === day().date ? 'true' : 'false'}
              class="tm-day"
              disabled={props.chart.coverage[day().index] === 'missing'}
              onClick={() => {
                setOpen((date) => (date === day().date ? undefined : day().date))
              }}
              size={null}
              variant={null}
            >
              <span class="is-quiet">{weekdayText(day().date)}</span>
              <Show
                fallback={<span class="is-quiet">Not read</span>}
                when={props.chart.coverage[day().index] !== 'missing'}
              >
                <Dots lit={props.lit} order={order()} parts={props.steps[day().index]} />
                <b>
                  {amountOf(props.steps[day().index], props.lit)}
                  <span class="sr-only"> changes{props.from}</span>
                </b>
              </Show>
            </Button>
            <Show when={open() === day().date}>
              <Every
                count={amountOf(props.steps[day().index], props.lit)}
                date={day().date}
                lit={props.lit}
                named={props.chart.shares.map(({ place }) => place)}
                when={`on ${weekdayText(day().date)}`}
              />
            </Show>
          </li>
        )}
      </For>
    </ul>
  )
}

export function ChangesBox(props: {
  section: Panel['changes']
  days: ReturnType<typeof changeColumns> | undefined
}) {
  const view = useTelemetry()
  const [isOpen, setOpen] = createSignal(false)
  const stale = () =>
    props.section.freshness.state === 'stale' ? props.section.freshness : undefined
  const series = () => props.days!.series
  const lit = () => litIn(series(), view.lit())
  const amounts = () => series().steps.map((parts) => amountOf(parts, lit()))
  const isWeek = () => view.period() === 'days'
  const from = () => (lit() === undefined ? '' : ` from ${view.look(lit()!).name}`)
  const isUnread = (chart: ChangesChart) => !chart.today && props.days!.columns.at(-1)!.isNow
  const headline = (chart: ChangesChart) => {
    if (isWeek()) return { count: sum(amounts().slice(-7)), when: 'in 7 days' }
    const until = stale() ? ` until ${since(stale()!.at, view.now())}` : ''
    return props.days!.columns.at(-1)!.isNow
      ? { count: amounts().at(-1)!, when: `${todayWords(view.timeZone(), view.now())}${until}` }
      : { count: amounts().at(-1)!, when: `on ${weekdayText(chart.dates.at(-1)!)}` }
  }
  const trend = (chart: ChangesChart) => {
    if (stale() || view.lit() !== undefined) return ''
    if (isWeek()) {
      const before = sum(amounts().slice(-14, -7))
      if (amounts().length < 14 || !before || chart.coverage.includes('missing')) return ''
      const gap = Math.round((sum(amounts().slice(-7)) / before - 1) * 100)
      return gap
        ? `${Math.abs(gap)}% ${gap > 0 ? 'more' : 'fewer'} than the 7 days before`
        : 'As many as the 7 days before'
    }
    const { count, before } = chart.today ?? { count: 0, before: null }
    if (before === null) return ''
    return count === before
      ? 'As many as by this time yesterday'
      : `${whole(count - before)} ${count > before ? 'more' : 'fewer'} than by this time yesterday`
  }
  return (
    <Box
      freshness={stale() ? undefined : props.section.freshness}
      part="changes"
      sign={GitMerge}
      title="Changes merged"
      tone="blue"
    >
      <Show when={props.section.content}>
        {(chart) => (
          <>
            <div class="tm-line-up">
              <p class="tm-headline">
                <Show fallback="Today not read yet" when={isWeek() || !isUnread(chart())}>
                  <strong>{whole(headline(chart()).count)}</strong>
                  {from()} {headline(chart()).when}
                </Show>
              </p>
              <p class="is-quiet">{trend(chart())}</p>
              <Show when={stale()}>
                {(part) => <Warning>No new reading for {lasting(view.now() - part().at)}</Warning>}
              </Show>
              <Show when={isFolded(series(), view.lit())}>
                <p class="is-quiet">{view.look(view.lit()!).name} is part of Other here</p>
              </Show>
            </div>
            <BarChart
              chart={props.days!}
              class="is-low"
              full={whole}
              heads={['All']}
              id="changes"
              nothing="No changes in this time"
              short={String}
              span={isWeek() ? 7 : 1}
              title="Changes merged per day, two weeks"
              unit="merged"
            />
            <Show
              fallback={
                <Show
                  fallback={
                    <p class="tm-none">
                      {chart().today ? 'Nothing merged yet today' : 'Today not read yet'}
                    </p>
                  }
                  when={chart().latest.length}
                >
                  <Rows rows={chart().latest} />
                </Show>
              }
              when={!isUnread(chart()) && (isOpen() || view.lit() !== undefined)}
            >
              <Every
                count={amounts().at(-1)!}
                date={chart().dates.at(-1)!}
                known={view.lit() === undefined ? chart().latest : undefined}
                lit={view.lit()}
                named={chart().shares.map(({ place }) => place)}
                when={
                  props.days!.columns.at(-1)!.isNow
                    ? 'today'
                    : `on ${weekdayText(chart().dates.at(-1)!)}`
                }
              />
            </Show>
            <Show when={view.lit() === undefined && (chart().today?.count ?? 0) > shownAtFirst}>
              <Button
                aria-expanded={isOpen() ? 'true' : 'false'}
                class="tm-all"
                onClick={() => {
                  setOpen((open) => !open)
                }}
                size={null}
                variant={null}
              >
                {isOpen() ? 'Show fewer' : `Show all ${chart().today!.count} from today`}
              </Button>
            </Show>
            <Before chart={chart()} from={from()} lit={lit()} steps={series().steps} />
          </>
        )}
      </Show>
    </Box>
  )
}
