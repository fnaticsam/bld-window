import { CodeXml, Trophy, X } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { cn } from '@/sdk/solid'
import { BarChart } from './chart.solid.tsx'
import { codeColumns, spanWords } from './columns.web.ts'
import type { changeColumns } from './columns.web.ts'
import {
  ago,
  amountOf,
  isFolded,
  isLate,
  litIn,
  several,
  short,
  signed,
  sum,
  todayIn,
  together,
  whole,
} from './figures.web.ts'
import type { PlaceKey } from './figures.web.ts'
import { Box, Choice, playOnce, Swatch } from './parts.solid.tsx'
import type { PanelAction } from './refs.ts'
import { useTelemetry } from './view.web.ts'

type Panel = NonNullable<(typeof PanelAction)['result']>
type Days = ReturnType<typeof codeColumns>

const leading = 4

function Face(props: { place: string }) {
  const view = useTelemetry()
  const icon = () => view.icons()[props.place] as string | undefined
  const { look } = view
  return (
    <span aria-hidden="true" class="tm-face" style={{ color: look(props.place).color }}>
      <Show fallback={<Swatch color={look(props.place).color} />} when={icon()}>
        {(shown) => (
          <Show
            fallback={
              <svg viewBox="0 0 24 24">
                <path d={shown()} />
              </svg>
            }
            when={shown().startsWith('data:')}
          >
            <img alt="" src={shown()} />
          </Show>
        )}
      </Show>
    </span>
  )
}

function Leaders(props: {
  days: Days
  rival: number
  merged: ReturnType<typeof changeColumns> | undefined
}) {
  const view = useTelemetry()
  let root!: HTMLDivElement
  playOnce(() => root)
  const lines = () => props.days.series.steps.at(-1)!
  const merged = () => todayIn(props.merged?.columns ?? [])?.parts ?? new Map<PlaceKey, number>()
  const list = createMemo(() => {
    const moved = lines()
    return props.days.series.keys
      .filter((key) => key !== null)
      .filter((key) => moved.get(key) || merged().get(key))
      .toSorted((a, b) => Math.abs(moved.get(b) ?? 0) - Math.abs(moved.get(a) ?? 0))
      .slice(0, leading)
  })
  const most = () => Math.max(1, ...list().map((key) => Math.abs(lines().get(key) ?? 0)))
  const isMost = (key: PlaceKey) => Math.abs(lines().get(key) ?? 0) >= Math.max(1, props.rival)
  return (
    <div class="tm-leaders" ref={root}>
      <h3>
        Projects today
        <Show when={lines().get(null)}>
          {(rest) => <span class="is-quiet">other {signed(rest())}</span>}
        </Show>
      </h3>
      <ul>
        <For
          each={list()}
          fallback={<li class="is-quiet">No project has moved a line yet today</li>}
        >
          {(key, index) => (
            <li>
              <Toggle
                onPressedChange={() => view.light(key)}
                pressed={view.lit() === key}
                size={null}
                variant={null}
              >
                <Face place={key} />
                <span class="tm-moved" title={view.look(key).name}>
                  <b>{view.look(key).name}</b>
                  <Show when={index() === 0 && isMost(key)}>
                    <span class="tm-cup">
                      <Trophy />
                      <span class="sr-only">moved the most lines today</span>
                    </span>
                  </Show>
                  <Show when={merged().get(key)}>
                    {(count) => <small>{several(count(), 'change')}</small>}
                  </Show>
                </span>
                <span class="tm-track">
                  <i
                    class={cn(view.lit() !== undefined && view.lit() !== key && 'is-dim')}
                    style={{
                      '--p': view.look(key).color,
                      width: `${(Math.abs(lines().get(key) ?? 0) / most()) * 100}%`,
                    }}
                  />
                </span>
                <span class="tm-figure">{signed(lines().get(key) ?? 0) || '0'}</span>
              </Toggle>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}

export function CodeBox(props: {
  panel: Panel
  days: Days | undefined
  merged: ReturnType<typeof changeColumns> | undefined
}) {
  const view = useTelemetry()
  const charts = () => props.panel.code.content
  const chart = () => charts()?.[view.range()]
  const read = createMemo(() => {
    const shown = chart()
    return shown && codeColumns(shown, view.range(), props.panel.today, view.now())
  })
  const lit = () => litIn(read()!.series, view.lit())
  const span = () => (view.range() === 'days' && view.period() === 'days' ? 7 : 1)
  const counted = () =>
    read()!
      .columns.slice(-span())
      .filter(({ isUnknown }) => !isUnknown).length
  const net = () => amountOf(together(read()!.series.steps.slice(-span())), lit())
  const side = (key: 'added' | 'removed') =>
    sum(
      chart()!
        .shares.filter(({ place }) => lit() === undefined || place === lit())
        .flatMap((share) => share[key].slice(-span())),
    )
  const chips = () => {
    const shown = read()!.series.keys
    const key = view.lit()
    const all = key === undefined || shown.includes(key) ? shown : [...shown, key]
    const order = view.places().map(({ id }) => id)
    return all.toSorted((a, b) =>
      a === null ? 1 : b === null ? -1 : order.indexOf(a) - order.indexOf(b),
    )
  }
  const age = () => {
    const { freshness } = props.panel.code
    return freshness.state === 'fresh' && isLate(freshness.at, props.panel.at)
      ? ago(freshness.at, view.now())
      : ''
  }
  const when = () =>
    span() === 7
      ? `in ${counted() || 7} days`
      : spanWords(view.range(), chart()!.dates.at(-1)!, props.panel.today, view.now())
  return (
    <Box
      end={
        <>
          <span class="tm-age">{age()}</span>
          <Choice
            choose={view.setRange}
            name="Code lines per"
            options={[
              { id: 'days', label: 'Day' },
              { id: 'weeks', label: 'Week' },
              { id: 'months', label: 'Month' },
            ]}
            value={view.range()}
          />
        </>
      }
      freshness={props.panel.code.freshness}
      part="code"
      sign={CodeXml}
      title="Net code lines"
      tone="green"
    >
      <Show when={read()}>
        {(shown) => (
          <>
            <div class="tm-line-up">
              <Show fallback={<p class="tm-headline">Not counted {when()}</p>} when={counted()}>
                <p class="tm-headline">
                  <strong>{signed(net()) || '0'}</strong> lines
                  {lit() === undefined ? '' : ` from ${view.look(lit()!).name}`} {when()}
                </p>
                <p class="is-quiet">
                  {whole(side('added'))} added, {whole(side('removed'))} removed
                </p>
              </Show>
              <Show when={isFolded(shown().series, view.lit())}>
                <p class="is-quiet">{view.look(view.lit()!).name} is part of Other here</p>
              </Show>
            </div>
            <BarChart
              chart={shown()}
              class="is-tall"
              full={(value) => signed(value) || '0'}
              heads={['Net', 'Added', 'Removed']}
              id="code"
              nothing="No code in this time"
              short={short}
              span={span()}
              title={`Lines of code added minus removed, per ${{ days: 'day', weeks: 'week', months: 'month' }[view.range()]}`}
              unit="lines"
            />
            <fieldset aria-label="Show one project" class="tm-chips">
              <For each={chips()}>
                {(key) => (
                  <Toggle
                    onPressedChange={() => view.light(key)}
                    pressed={view.lit() === key}
                    size={null}
                    variant={null}
                  >
                    <Swatch color={view.look(key).color} />
                    {view.look(key).name}
                    <Show when={view.lit() === key}>
                      <X />
                    </Show>
                  </Toggle>
                )}
              </For>
              <Show when={shown().columns.some(({ isPartial }) => isPartial)}>
                <span class="tm-key">
                  <i class="tm-dash" />
                  Not every project counted
                </span>
              </Show>
            </fieldset>
            <Show when={todayIn(props.days?.columns ?? []) && props.days}>
              {(days) => (
                <Leaders days={days()} merged={props.merged} rival={charts()!.days.rival} />
              )}
            </Show>
          </>
        )}
      </Show>
    </Box>
  )
}
