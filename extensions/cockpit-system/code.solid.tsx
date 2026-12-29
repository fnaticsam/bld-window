import { CodeXml, Trophy, X } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { cn } from '@/sdk/solid'
import { BarChart } from './chart.solid.tsx'
import { codeColumns, hourColumns, partlyCounted, spanWords } from './columns.web.ts'
import type { changeColumns } from './columns.web.ts'
import {
  ago,
  amountOf,
  both,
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
import type { Parts, PlaceKey } from './figures.web.ts'
import { Box, Choice, playOnce, Swatch } from './parts.solid.tsx'
import type { HourChart, PanelAction } from './refs.ts'
import { useTelemetry } from './view.web.ts'

type Panel = NonNullable<(typeof PanelAction)['result']>
type Days = ReturnType<typeof codeColumns>

const leading = 4

function Face(props: { place: string }) {
  const view = useTelemetry()
  const icon = () => view.icons().get(props.place)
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
  hours?: HourChart['shares']
}) {
  const view = useTelemetry()
  let root!: HTMLDivElement
  playOnce(() => root)
  const hourly = createMemo(
    () =>
      props.hours &&
      new Map(
        props.hours.map(({ place, added, removed }) => [
          place,
          [sum(added), sum(removed)] as const,
        ]),
      ),
  )
  const lines = createMemo((): Parts => {
    const hours = hourly()
    return hours
      ? new Map([...hours].map(([key, [added, removed]]) => [key, added + removed]))
      : props.days.series.steps.at(-1)!
  })
  const waiting = () => props.days.waiting?.steps.at(-1)
  const figure = (key: PlaceKey) => {
    const moved = hourly()?.get(key)
    if (moved) return both(...moved)
    return props.days.columns.at(-1)?.knows?.(key) ? signed(lines().get(key) ?? 0) : '—'
  }
  const other = () => {
    const landed = lines().get(null)
    const unmerged = waiting()?.get(null)
    return [landed ? figure(null) : '', unmerged ? `${signed(unmerged)} not merged yet` : '']
      .filter(Boolean)
      .join(' · ')
  }
  const merged = () => todayIn(props.merged?.columns ?? [])?.parts ?? new Map<PlaceKey, number>()
  const list = createMemo(() => {
    const moved = lines()
    const leadingProjects = props.days.series.keys
      .filter((key) => key !== null)
      .filter((key) => moved.get(key) || merged().get(key))
      .toSorted((a, b) => Math.abs(moved.get(b) ?? 0) - Math.abs(moved.get(a) ?? 0))
      .slice(0, leading)
    return [
      ...leadingProjects,
      ...[...(waiting()?.keys() ?? [])]
        .filter((key) => key !== null)
        .filter((key) => !moved.get(key) && !leadingProjects.includes(key)),
    ]
  })
  const most = () => Math.max(1, ...list().map((key) => Math.abs(lines().get(key) ?? 0)))
  const isMost = (key: PlaceKey) =>
    !props.hours && Math.abs(lines().get(key) ?? 0) >= Math.max(1, props.rival)
  return (
    <div class={cn('tm-leaders', props.hours && 'is-hours')} ref={root}>
      <h3>
        {props.hours ? 'Projects, last 24 hours' : 'Projects today'}
        <Show when={other()}>{(rest) => <span class="is-quiet">other {rest()}</span>}</Show>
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
                <span class="tm-figure">
                  {figure(key)}
                  <Show when={waiting()?.get(key)}>
                    {(value) => <small class="is-quiet">{signed(value())} not merged yet</small>}
                  </Show>
                </span>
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
  const range = () => {
    const chosen = view.range() ?? (view.period() === 'hours' ? 'hours' : 'days')
    return chosen === 'hours' && !charts()?.hours ? 'days' : chosen
  }
  const dated = () => {
    const shown = range()
    return shown === 'hours' ? 'days' : shown
  }
  const hours = () => (range() === 'hours' ? (charts()?.hours ?? undefined) : undefined)
  const chart = () => hours() ?? charts()?.[dated()]
  const read = createMemo((): Days | undefined => {
    const [hourly, shown] = [hours(), charts()?.[dated()]]
    if (hourly) return { ...hourColumns(hourly, view.now()), waiting: undefined }
    return shown && codeColumns(shown, dated(), props.panel.today, view.now())
  })
  const lit = () => litIn(read()!.series, view.lit())
  const span = () => (hours() ? 24 : dated() === 'days' && view.period() === 'days' ? 7 : 1)
  const counted = () =>
    read()!
      .columns.slice(-span())
      .filter(({ knows }) => knows?.(lit())).length
  const net = () => amountOf(together(read()!.series.steps.slice(-span())), lit())
  const waiting = () => amountOf(together(read()!.waiting?.steps.slice(-span()) ?? []), view.lit())
  const side = (key: 'added' | 'removed') =>
    sum(
      chart()!
        .shares.filter(({ place }) => lit() === undefined || place === lit())
        .flatMap((share) => share[key].slice(-span())),
    )
  const isWhole = () => !read()!.columns.some(({ isPartial }) => isPartial)
  const isKnown = (all = side('added') + side('removed')) => (hours()?.isWhole && isWhole()) || all
  const documents = () => [hours()?.documents].find((it) => it && isKnown(it.added + it.removed))
  const who = () => (lit() === undefined ? '' : ` from ${view.look(lit()!).name}`)
  const chips = () => {
    const shown = [...new Set([...read()!.series.keys, ...(read()!.waiting?.keys ?? [])])]
    const key = view.lit()
    const all = key === undefined || shown.includes(key) ? shown : [...shown, key]
    const order = view.places().map(({ id }) => id)
    return all.toSorted((a, b) =>
      a === null ? 1 : b === null ? -1 : order.indexOf(a) - order.indexOf(b),
    )
  }
  const leaders = () => {
    const days = props.days
    const latest = days?.columns.at(-1)
    return latest?.isNow && (!latest.isUnknown || [...(latest.waiting?.keys() ?? [])].some(Boolean))
      ? days
      : undefined
  }
  const age = () => {
    const { freshness } = props.panel.code
    if (freshness.state !== 'fresh') return ''
    const at = hours()?.countedAt ?? freshness.at
    return isLate(at, props.panel.at) ? ago(at, view.now()) : ''
  }
  const when = () =>
    span() === 7
      ? `in ${counted() || 7} days`
      : spanWords(dated(), charts()![dated()].dates.at(-1)!, props.panel.today, view.now())
  return (
    <Box
      end={
        <>
          <span class="tm-age">{age()}</span>
          <Choice
            choose={view.setRange}
            name="Code lines per"
            options={[
              ...(charts()?.hours ? [{ id: 'hours' as const, label: '24 hours' }] : []),
              { id: 'days', label: 'Day' },
              { id: 'weeks', label: 'Week' },
              { id: 'months', label: 'Month' },
            ]}
            value={range()}
          />
        </>
      }
      freshness={props.panel.code.freshness}
      part="code"
      sign={CodeXml}
      title={hours() ? 'Lines of code' : 'Net code lines'}
      tone="green"
    >
      <Show when={read()}>
        {(shown) => (
          <>
            <div class="tm-line-up">
              <Show when={hours()}>
                {(hourly) => (
                  <>
                    <p class="tm-headline">
                      <Show fallback={`Lines${who()} not known in 24 hours`} when={isKnown()}>
                        {hourly().isWhole ? '' : 'About '}
                        <strong>{signed(side('added')) || '0'}</strong> added{' '}
                        <strong>{signed(-side('removed')) || '0'}</strong> removed{who()} in 24
                        hours
                      </Show>
                    </p>
                    <p class="is-quiet">
                      Code and tests, merged or not{hourly().isWhole ? '' : `. ${partlyCounted}`}
                    </p>
                  </>
                )}
              </Show>
              <Show
                fallback={
                  hours() ? null : (
                    <p class="tm-headline">
                      Lines{who()} not counted {when()}
                    </p>
                  )
                }
                when={!hours() && counted()}
              >
                <p class="tm-headline">
                  <strong>{signed(net()) || '0'}</strong> lines
                  {who()} {when()}
                </p>
                <p class="is-quiet">
                  {whole(side('added'))} added, {whole(side('removed'))} removed
                </p>
              </Show>
              <Show when={waiting()}>
                {(value) => (
                  <p class="tm-unmerged is-quiet">
                    {signed(value())} {value() > 0 ? 'more ' : 'net lines '}written, not merged yet
                  </p>
                )}
              </Show>
              <Show when={isFolded(shown().series, view.lit())}>
                <p class="is-quiet">{view.look(view.lit()!).name} is part of Other here</p>
              </Show>
            </div>
            <BarChart
              chart={shown()}
              class="is-tall"
              full={(value) => signed(value) || '0'}
              heads={hours() ? ['All'] : ['Net', 'Added', 'Removed']}
              id="code"
              nothing={isWhole() ? 'No code in this time' : 'No lines known in this time'}
              short={short}
              span={hours() ? undefined : span()}
              title={
                hours()
                  ? 'Lines of code and tests added and removed per hour, last 24 hours'
                  : `Lines of code added minus removed, per ${{ days: 'day', weeks: 'week', months: 'month' }[dated()]}`
              }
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
              <Show when={!isWhole()}>
                <span class="tm-key">
                  <i class="tm-dash" />
                  {hours() ? 'Not known' : 'Not every project counted'}
                </span>
              </Show>
            </fieldset>
            <Show when={view.lit() === undefined && documents()}>
              {(lines) => (
                <p class="tm-documents is-quiet">
                  Documents: {both(lines().added, lines().removed)}
                </p>
              )}
            </Show>
            <Show when={hours()?.shares.some(({ place }) => place !== null)}>
              <Leaders days={shown()} hours={hours()?.shares} merged={undefined} rival={0} />
            </Show>
            <Show when={!hours() && leaders()}>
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
