import { ChartPie } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { cn } from '@/sdk/solid'
import { LeadMark } from '../cockpit/ui.solid.tsx'
import { BarChart } from './chart.solid.tsx'
import { gapText, todayWords, tokenColumns } from './columns.web.ts'
import type { changeColumns, codeColumns, Gap } from './columns.web.ts'
import {
  amountOf,
  isFolded,
  litIn,
  moreLines,
  othersText,
  percents,
  several,
  sum,
  todayIn,
  together,
  tokens,
  total,
} from './figures.web.ts'
import type { Column, PlaceKey, Series } from './figures.web.ts'
import { Box, Choice, Swatch } from './parts.solid.tsx'
import type { PanelAction, TokenChart } from './refs.ts'
import { useTelemetry } from './view.web.ts'

type Panel = NonNullable<(typeof PanelAction)['result']>
type Row = ReturnType<typeof percents>[number]

const NAMES = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' }
const spot = (radius: number, part: number) =>
  [100 + radius * Math.sin(part * 2 * Math.PI), 100 - radius * Math.cos(part * 2 * Math.PI)]
    .map((at) => at.toFixed(2))
    .join(' ')
const TICKS = Array.from({ length: 100 }, (_, index) => ({
  isLong: index % 5 === 0,
  d: `M${spot(index % 25 ? (index % 5 ? 95 : 94) : 92, index / 100)}L${spot(98, index / 100)}`,
}))
const ticks = (isLong: boolean) =>
  TICKS.filter((tick) => tick.isLong === isLong)
    .map(({ d }) => d)
    .join('')

const shareText = (share: number) => (share ? `${share}%` : '<1%')

export function Dial(props: {
  rows: Row[]
  order: PlaceKey[]
  lit: PlaceKey | undefined
  what: string
  span: string
}) {
  const view = useTelemetry()
  const all = () => sum(props.rows.map(({ value }) => value))
  const arcs = createMemo(() => {
    const some = props.order.flatMap((key) => props.rows.find((row) => row.key === key) ?? [])
    let from = 0
    return some.map((row) => {
      const part = row.value / all()
      const gap = some.length > 1 ? Math.min(0.004, part / 4) : 0
      const start = from + gap
      from += part
      const end = some.length > 1 ? from - gap : 0.9999
      const isLarge = end - start > 0.5 ? 1 : 0
      return { ...row, d: `M${spot(84, start)}A84 84 0 ${isLarge} 1 ${spot(84, end)}` }
    })
  })
  const mine = () => props.rows.find(({ key }) => key === props.lit)
  return (
    <div class="tm-dial">
      <svg aria-hidden="true" viewBox="0 0 200 200">
        <path class="tm-ticks" d={ticks(false)} />
        <path class="tm-ticks is-long" d={ticks(true)} />
        <For each={arcs()} keyed={(arc) => arc.key}>
          {(arc) => (
            <path
              class={cn('tm-arc', props.lit !== undefined && props.lit !== arc().key && 'is-dim')}
              d={arc().d}
              onClick={() => view.light(arc().key)}
              pathLength="100"
              stroke={view.look(arc().key).color}
            >
              <title>{`${view.look(arc().key).name}, ${shareText(arc().share)}`}</title>
            </path>
          )}
        </For>
      </svg>
      <p>
        <Show
          fallback={
            <>
              <strong>{tokens(all())}</strong>
              <span>{props.what}</span>
              <span>{props.span}</span>
            </>
          }
          when={props.lit !== undefined}
        >
          <strong>{mine() ? shareText(mine()!.share) : '0%'}</strong>
          <span>{view.look(props.lit!).name}</span>
          <span>
            {tokens(mine()?.value ?? 0)} of {tokens(all())}
          </span>
        </Show>
      </p>
    </div>
  )
}

export function Projects(props: {
  rows: Row[]
  chart: TokenChart
  lit: PlaceKey | undefined
  isWhole: boolean
}) {
  const view = useTelemetry()
  const each = (row: Row) => {
    const merged = props.chart.shares.find(({ place }) => place === row.key)?.merged
    return props.isWhole && merged ? tokens(row.value / merged) : undefined
  }
  const hasEach = () => props.rows.some((row) => each(row) !== undefined)
  return (
    <ul class={cn('tm-rows', hasEach() && 'has-each')}>
      <Show when={hasEach()}>
        <li aria-hidden="true" class="tm-heads">
          <span>Per merge</span>
        </li>
      </Show>
      <For each={props.rows} keyed={(row) => row.key}>
        {(row) => {
          const look = () => view.look(row().key)
          return (
            <li>
              <Toggle
                onPressedChange={() => view.light(row().key)}
                pressed={props.lit === row().key}
                size={null}
                variant={null}
              >
                <Swatch color={look().color} />
                <span class="tm-who" title={look().name}>
                  <b>{look().name}</b>
                  <Show when={row().key === null}>
                    <small>{othersText(props.chart.others)}</small>
                  </Show>
                </span>
                <span class="tm-track">
                  <i
                    class={cn(props.lit !== undefined && props.lit !== row().key && 'is-dim')}
                    style={{
                      '--p': look().color,
                      width: `${(row().value / props.rows[0].value) * 100}%`,
                    }}
                  />
                </span>
                <span class="tm-figure">{tokens(row().value)}</span>
                <span class="tm-figure is-quiet">{shareText(row().share)}</span>
                <Show when={hasEach()}>
                  <span class="tm-figure" title="Tokens per merged change">
                    {each(row()) ?? '–'}
                    <span class="sr-only"> per merged change</span>
                  </span>
                </Show>
              </Toggle>
            </li>
          )
        }}
      </For>
    </ul>
  )
}

export function TokensBox(props: {
  section: Panel['tokens']
  gaps: Gap[]
  merged: ReturnType<typeof changeColumns> | undefined
  code: ReturnType<typeof codeColumns> | undefined
}) {
  const view = useTelemetry()
  const counted = () => props.section.content?.[view.source()] ?? undefined
  const period = () => view.period()
  const chart = () => counted()?.[period()]
  const isDay = () => period() === 'hours'
  const what = () => {
    const source = view.source()
    return source === 'all' ? 'tokens' : `${NAMES[source]} tokens`
  }
  const read = createMemo(() => {
    const shown = chart()
    return shown && tokenColumns(shown, props.gaps, view.now())
  })
  const parts = createMemo(() => together(read()?.series.steps ?? []))
  const rows = createMemo(() => (total(parts()) ? percents(parts()) : []))
  const lit = () => {
    const shown = read()
    return shown && litIn(shown.series, view.lit())
  }
  const order = () =>
    view
      .places()
      .map(({ id }): PlaceKey => id)
      .concat(null)
  const by = (source: 'claude' | 'codex' | 'gemini') => {
    const tokensOf = props.section.content?.[source]?.[period()]
    if (!tokensOf) return undefined
    const steps = tokensOf.shares[0]?.amounts.length ?? 0
    const series = tokenColumns(tokensOf, [], view.now()).series
    const key = view.lit()
    return isFolded(series, key) || !steps ? undefined : amountOf(together(series.steps), key)
  }
  const claudeShare = () => {
    const [claude, all] = [props.section.content?.claude, props.section.content?.all]
    if (!claude || !all || view.source() !== 'all') return undefined
    const [mine, both] = [claude, all].map((one) =>
      sum(one[period()].shares.flatMap(({ amounts }) => amounts)),
    )
    return both ? Math.round((mine / both) * 100) : undefined
  }
  const made = (days: { series: Series; columns: Column[] } | undefined, key: PlaceKey) =>
    !days ||
    isFolded(days.series, key) ||
    (isDay() && !todayIn(days.columns)) ||
    days.columns.slice(isDay() ? -1 : -7).some(({ knows }) => knows && !knows(key))
      ? undefined
      : amountOf(together(days.series.steps.slice(isDay() ? -1 : -7)), key)
  const about = (key: PlaceKey) => {
    const [landed, net] = [made(props.merged, key), made(props.code, key)]
    const did = [
      ...(landed === undefined
        ? []
        : [landed ? `${several(landed, 'change')} merged` : 'Nothing merged']),
      ...(net === undefined ? [] : [moreLines(net)]),
    ].join(' and ')
    const [claude, codex] = view.source() === 'all' ? [by('claude'), by('codex')] : []
    const from =
      view.source() === 'all' && by('gemini')
        ? `Tokens: ${tokens(claude || 0)} from Claude, ${tokens(codex || 0)} from Codex, ${tokens(by('gemini')!)} from Gemini.`
        : claude && codex
          ? `Tokens: ${tokens(claude)} from Claude, ${tokens(codex)} from Codex.`
          : claude !== undefined && codex !== undefined && claude + codex
            ? `All tokens from ${claude ? 'Claude' : 'Codex'}.`
            : ''
    const cut = chart()?.shares.find(({ place }) => place === key)?.compactions
    return [
      did &&
        `${did[0].toUpperCase()}${did.slice(1)} ${isDay() ? todayWords(view.timeZone(), view.now()) : 'in 7 days'}.`,
      from,
      cut && `Long chats were shortened ${several(cut, 'time')}.`,
    ]
      .filter(Boolean)
      .join(' ')
  }
  const caption = () => {
    const shown = chart()
    if (!shown || !total(parts())) return ''
    const key = view.lit()
    if (key !== undefined)
      return lit() === undefined ? `${view.look(key).name} is part of Other here.` : about(key)
    const usual = counted()?.usual
    const again = `${Math.round((shown.reread / total(parts())) * 100)}% of that is earlier text, read again.`
    return isDay() && usual ? `${again} A usual day is ${tokens(usual.tokens)}.` : again
  }
  const unread = () =>
    (['claude', 'codex'] as const).filter((source) => !props.section.content?.[source])
  return (
    <Box
      end={
        <div class="tm-switches">
          <Choice
            choose={view.setSource}
            name="Tokens from"
            options={[
              { id: 'all', label: 'All' },
              { id: 'claude', label: 'Claude' },
              { id: 'codex', label: 'Codex' },
              ...(props.section.content?.gemini
                ? [{ id: 'gemini' as const, label: 'Gemini' }]
                : []),
            ]}
            value={view.source()}
          />
          <Choice
            choose={view.setPeriod}
            name="Time"
            options={[
              { id: 'hours', label: '24 hours' },
              { id: 'days', label: '7 days' },
            ]}
            value={view.period()}
          />
        </div>
      }
      freshness={props.section.freshness}
      part="tokens"
      sign={ChartPie}
      title="Token use by project"
      tone="green"
    >
      <Show when={props.section.content}>
        <Show
          fallback={
            <p class="tm-nothing">
              {unread()
                .map((source) => NAMES[source])
                .join(' and ')}{' '}
              not read
            </p>
          }
          when={read()}
        >
          {(shown) => (
            <>
              <div class="tm-use">
                <Dial
                  lit={lit()}
                  order={order()}
                  rows={rows()}
                  span={isDay() ? '24 hours' : '7 days'}
                  what={what()}
                />
                <Projects
                  chart={chart()!}
                  isWhole={!shown().columns.some(({ isShort }) => isShort)}
                  lit={lit()}
                  rows={rows()}
                />
                <div class="tm-hours">
                  <BarChart
                    chart={shown()}
                    full={tokens}
                    hasPeak
                    heads={['All']}
                    id="tokens"
                    nothing={`No ${what()} in this time`}
                    short={tokens}
                    title={`${what()[0].toUpperCase()}${what().slice(1)} per ${isDay() ? 'hour, last 24 hours' : 'day, last 7 days'}`}
                    unit="tokens"
                  />
                </div>
              </div>
              <div class="tm-under">
                <Show when={claudeShare() !== undefined && !props.section.content?.gemini}>
                  <p class="tm-split">
                    <span>
                      <LeadMark lead="claude" />
                      Claude {claudeShare()}%
                    </span>
                    <i>
                      <i style={{ width: `${claudeShare()}%` }} />
                    </i>
                    <span>
                      <LeadMark lead="codex" />
                      Codex {100 - claudeShare()!}%
                    </span>
                  </p>
                </Show>
                <Show when={view.source() === 'all' && props.section.content?.gemini}>
                  <p class="tm-split">
                    <For each={(['claude', 'codex', 'gemini'] as const).filter((id) => by(id))}>
                      {(id) => (
                        <span>
                          <LeadMark lead={id} /> {NAMES[id]} {tokens(by(id)!)}
                        </span>
                      )}
                    </For>
                  </p>
                </Show>
                <p class="tm-say">{caption()}</p>
                <For each={shown().columns.some(({ isShort }) => isShort) ? props.gaps : []}>
                  {(gap) => (
                    <span class="tm-key">
                      <i class="tm-bar is-short" />
                      {gapText(gap, view.now())}
                    </span>
                  )}
                </For>
                <Show when={chart()!.uncounted}>
                  <span class="tm-key">
                    <i class="tm-bar is-short" />
                    Not everything counted
                  </span>
                </Show>
              </div>
            </>
          )}
        </Show>
      </Show>
    </Box>
  )
}
