import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { cn } from '@/sdk/solid'
import { litIn, runsOf, sum, total } from './figures.web.ts'
import type { Column, Parts, PlaceKey, Series } from './figures.web.ts'
import { useTelemetry } from './view.web.ts'

type Readout = {
  name: string
  all: string
  notes: string[]
  rows: { key: PlaceKey; value: string }[]
  level?: number
}
type Size = { width: number; height: number }

const beforeMeasured: Size = { width: 600, height: 200 }
const pc = (value: number) => `${Number(value.toFixed(3))}%`
const between = (at: number, size: number) =>
  `clamp(0px, calc(${pc(at)} - ${(size / 2).toFixed(1)}px), calc(100% - ${size.toFixed(1)}px))`
const isPhone = (width: number) => width < 500

function Plot(props: {
  id: string
  title: string
  count: number
  edges: { top: number; bottom: number; right: number }
  readAt: (index: number) => Readout
  onSize?: (size: Size) => void
  isLine?: boolean
  isSmall?: boolean
  class?: string
  children: JSX.Element
}) {
  const view = useTelemetry()
  let root!: HTMLDivElement
  const [width, setWidth] = createSignal(beforeMeasured.width)
  const [tip, setTip] = createSignal<HTMLDivElement | undefined>(undefined)
  onSettled(() => {
    const measure = () => {
      const { clientWidth, clientHeight } = root
      if (!clientWidth || !clientHeight) return
      setWidth(clientWidth)
      props.onSize?.({ width: clientWidth, height: clientHeight })
    }
    measure()
    if (!('ResizeObserver' in window)) return undefined
    const resized = new ResizeObserver(measure)
    resized.observe(root)
    return () => resized.disconnect()
  })
  const at = createMemo(() => {
    const touched = view.touched()
    return touched?.chart === props.id && touched.at < props.count ? touched.at : undefined
  })
  const shown = createMemo(() => {
    const index = at()
    return index === undefined ? undefined : props.readAt(index)
  })
  const slot = () => (width() - props.edges.right) / props.count
  const middle = () => ((at() ?? 0) + 0.5) * slot()
  createEffect(
    () => ({ element: tip(), readout: shown(), slot: slot(), middle: middle(), width: width() }),
    (now) => {
      if (!now.element || !now.readout) return
      const isRight = now.middle > (now.slot * props.count) / 2
      const beside = now.middle + (isRight ? -1 : 1) * (now.slot / 2 + 8)
      const left = isRight ? beside - now.element.offsetWidth : beside
      const most = now.width - now.element.offsetWidth + 8
      now.element.style.left = `${Math.max(-8, Math.min(most, left))}px`
      now.element.style.top = `${props.isSmall ? -now.element.offsetHeight - 4 : 0}px`
    },
  )
  const touch = (event: PointerEvent) => {
    const index = Math.floor((event.clientX - root.getBoundingClientRect().left) / slot())
    view.touch({ chart: props.id, at: Math.max(0, Math.min(props.count - 1, index)) })
  }
  const spoken = () => {
    const { name, all, notes, rows } = props.readAt(at() ?? props.count - 1)
    const parts = rows.map(({ key, value }) => `${view.look(key).name} ${value}`)
    return [`${name}: ${all}`, ...notes, ...parts].join('. ')
  }
  return (
    <div
      class={cn('tm-plot', props.class)}
      onPointerDown={touch}
      onPointerLeave={(event) => event.pointerType === 'mouse' && view.touch(undefined)}
      onPointerMove={touch}
      ref={root}
    >
      <input
        aria-label={props.title}
        aria-valuetext={spoken()}
        max={props.count - 1}
        min="0"
        onBlur={() => view.touch(undefined)}
        onFocus={() => view.touch({ chart: props.id, at: props.count - 1 })}
        onInput={(event) => view.touch({ chart: props.id, at: event.currentTarget.valueAsNumber })}
        onKeyDown={(event) => event.key === 'Escape' && view.touch(undefined)}
        type="range"
        value={at() ?? props.count - 1}
      />
      <Show when={shown() && !props.isLine}>
        <i
          class="tm-wash"
          style={{
            left: `${at()! * slot()}px`,
            width: `${slot()}px`,
            bottom: `${props.edges.bottom}px`,
          }}
        />
      </Show>
      <div
        class="tm-field"
        style={{
          top: `${props.edges.top}px`,
          right: `${props.edges.right}px`,
          bottom: `${props.edges.bottom}px`,
          '--foot': `${-props.edges.bottom}px`,
          '--gutter': `${-props.edges.right}px`,
        }}
      >
        {props.children}
        <Show when={shown() && props.isLine}>
          <i class="tm-cross" style={{ left: `${middle()}px` }} />
        </Show>
        <Show when={shown()?.level !== undefined}>
          <i class="tm-spot" style={{ left: `${middle()}px`, bottom: `${shown()!.level}%` }} />
        </Show>
      </div>
      <Show when={shown()}>
        {(readout) => (
          <div aria-hidden="true" class="tm-tip" ref={setTip}>
            <span>{readout().name}</span>
            <b>{readout().all}</b>
            <For each={readout().notes}>{(note) => <span>{note}</span>}</For>
            <Show when={readout().rows.length}>
              <ul>
                <For each={readout().rows} keyed={(row) => row.key}>
                  {(row) => (
                    <li class={{ 'is-lit': row().key === view.lit() }}>
                      <i style={{ background: view.look(row().key).color }} />
                      <b>{row().value}</b>
                      {view.look(row().key).name}
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        )}
      </Show>
    </div>
  )
}

function ticksOf(min: number, max: number, most: number) {
  const reach = Math.max(max, -min)
  if (!reach) return { step: 1, ticks: [0] }
  const raw = reach / most
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(
    1,
    [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= raw)!,
  )
  const from = -Math.floor(-min / step)
  const to = Math.ceil(max / step - 1e-9)
  return { step, ticks: Array.from({ length: to - from + 1 }, (_, index) => (from + index) * step) }
}

const spread = (parts: Parts, isUp: boolean) =>
  sum([...parts.values()].filter((value) => value > 0 === isUp))

function Table(props: {
  title: string
  heads: string[]
  columns: Column[]
  keys: PlaceKey[]
  full: (value: number) => string
}) {
  const { look } = useTelemetry()
  return (
    <table>
      <caption>{props.title}</caption>
      <thead>
        <tr>
          <th scope="col">When</th>
          <For each={props.heads}>{(head) => <th scope="col">{head}</th>}</For>
          <Show when={props.columns.some(({ waiting }) => waiting?.size)}>
            <th scope="col">Not merged yet</th>
          </Show>
          <For each={props.keys}>{(key) => <th scope="col">{look(key).name}</th>}</For>
        </tr>
      </thead>
      <tbody>
        <For each={props.columns} keyed={false}>
          {(column) => (
            <tr>
              <th scope="row">
                {column().name}
                {column().isShort || column().isPartial ? ', not complete' : ''}
              </th>
              <td>{column().says?.all ?? props.full(total(column().parts))}</td>
              <For each={column().cells ?? []} keyed={false}>
                {(cell) => <td>{cell()}</td>}
              </For>
              <Show when={props.columns.some(({ waiting }) => waiting?.size)}>
                <td>{column().waiting?.size ? props.full(total(column().waiting!)) : '—'}</td>
              </Show>
              <For each={props.keys}>
                {(key) => (
                  <td>{column().says?.of(key) ?? props.full(column().parts.get(key) ?? 0)}</td>
                )}
              </For>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  )
}

export function BarChart(props: {
  id: string
  title: string
  chart: { series: Series; columns: Column[] }
  heads: string[]
  nothing: string
  full: (value: number) => string
  short: (value: number) => string
  unit: string
  hasPeak?: boolean
  span?: number
  class?: string
}) {
  const view = useTelemetry()
  const [size, setSize] = createSignal(beforeMeasured, {
    equals: (a, b) => a.width === b.width && a.height === b.height,
  })
  const columns = () => props.chart.columns
  const hasWaiting = () => columns().some(({ waiting }) => waiting?.size)
  const lit = () => litIn(props.chart.series, view.lit())
  const keys = createMemo(() => {
    const order = view.places().map(({ id }) => id)
    return props.chart.series.keys.toSorted((a, b) =>
      a === null ? 1 : b === null ? -1 : order.indexOf(a) - order.indexOf(b),
    )
  })
  const stacked = () => {
    const first = lit()
    return first === undefined ? keys() : [first, ...keys().filter((key) => key !== first)]
  }
  const drawn = createMemo(() => {
    const { width, height } = size()
    const count = columns().length
    const edge = (column: Column, up: boolean) =>
      sum(
        [column.parts, column.waiting, column.removed].map((parts) =>
          parts ? spread(parts, up) : 0,
        ),
      )
    const ups = columns().map((column) => edge(column, true))
    const max = Math.max(0, ...ups)
    const min = Math.min(0, ...columns().map((column) => edge(column, false)))
    const edges = { top: props.hasPeak ? 22 : 10, bottom: 24, right: 0 }
    const room = Math.max(40, height - edges.top - edges.bottom)
    const { ticks } = ticksOf(min, max, room < 110 ? 2 : 3)
    const letter = isPhone(width) ? 7.6 : 7
    edges.right = Math.max(...ticks.map((tick) => props.short(tick).length)) * letter + 10
    const top = Math.max(0, ticks.at(-1)!)
    const scale = 100 / (top - min || 1)
    const zero = -min * scale
    const slot = 100 / count
    const slotWidth = (width - edges.right) / count
    const bar =
      slotWidth < 15 ? `(${pc(slot)} - 2px)` : `min(${count < 8 ? 36 : 24}px, ${pc(slot * 0.74)})`
    const left = (index: number) => `calc(${pc((index + 0.5) * slot)} - ${bar} / 2)`
    const bars = columns().flatMap(({ parts, waiting, removed, isShort }, index) => {
      const order = [
        ...stacked().flatMap((key) =>
          [parts, removed].flatMap((side) =>
            side?.has(key) ? [{ key, value: side.get(key)!, waiting: false }] : [],
          ),
        ),
        ...[...(waiting ?? [])].map(([key, value]) => ({ key, value, waiting: true })),
      ]
      const lastUp = order.findLastIndex(({ value }) => value > 0)
      const lastDown = order.findLastIndex(({ value }) => value < 0)
      let up = zero
      let down = zero
      return order.map(({ key, value, waiting: isWaiting }, layer) => {
        const tall = Math.abs(value) * scale
        const bottom = value > 0 ? up : down - tall
        if (value > 0) up += tall
        else down -= tall
        const isEnd = layer === (value > 0 ? lastUp : lastDown)
        const isTall = (tall * room) / 100 > 4
        return {
          id: `${index} ${key ?? ''}${isWaiting ? ' waiting' : ''}${removed && value < 0 ? ' removed' : ''}`,
          key,
          isWaiting,
          isShort: isShort && !isWaiting,
          look: isTall && (isEnd ? (value > 0 ? 'is-top' : 'is-foot') : 'has-gap'),
          style: { left: left(index), bottom: pc(bottom), height: pc(tall) },
        }
      })
    })
    let last = Number.POSITIVE_INFINITY
    const labels = columns()
      .map((column, index) => ({ ...column, index }))
      .toReversed()
      .flatMap(({ tick, isNow, index }) => {
        if (!tick) return []
        const wide = tick.length * (isPhone(width) ? 6.9 : 6.4)
        const across = width - edges.right
        const start = Math.max(0, Math.min(across - wide, (index + 0.5) * slotWidth - wide / 2))
        if (start + wide + (isNow ? 8 : 16) > last) return []
        last = start
        return [{ tick, isNow, left: between((index + 0.5) * slot, wide) }]
      })
    return {
      edges,
      zero,
      bars,
      labels,
      width: `calc(${bar})`,
      lines: ticks.map((tick) => ({ tick, bottom: pc(zero + tick * scale) })),
      dashes: columns().flatMap(({ isPartial }, index) => (isPartial ? [left(index)] : [])),
      peak: { max, at: pc((ups.indexOf(max) + 0.5) * slot), bottom: pc(zero + max * scale) },
      span: props.span
        ? {
            left: left(count - props.span),
            width: `calc(${pc((props.span - 1) * slot)} + ${bar})`,
          }
        : undefined,
      isEmpty: !max && !min,
    }
  })
  const readAt = (index: number): Readout => {
    const { name, notes, parts, waiting, removed, says, isUnknown } = columns()[index]
    const first = lit()
    const moved = (key: PlaceKey) =>
      Math.abs(parts.get(key) ?? 0) + Math.abs(removed?.get(key) ?? 0)
    const rows = [...new Set([...parts.keys(), ...(removed?.keys() ?? [])])].toSorted(
      (a, b) => Number(b === first) - Number(a === first) || moved(b) - moved(a),
    )
    return {
      name,
      all:
        hasWaiting() && isUnknown
          ? 'Merged lines not counted'
          : (says?.all ??
            `${props.full(total(parts))} ${hasWaiting() ? 'merged ' : ''}${props.unit}`),
      notes: waiting?.size
        ? [`${props.full(total(waiting))} ${props.unit} not merged yet`, ...notes]
        : notes,
      rows: rows.map((key) => ({ key, value: says?.of(key) ?? props.full(parts.get(key)!) })),
    }
  }
  const table = () => (
    <Table
      columns={columns()}
      full={props.full}
      heads={props.heads}
      keys={keys()}
      title={props.title}
    />
  )
  return (
    <Show
      fallback={
        <section aria-label={props.title} class="tm-tablebox">
          {table()}
        </section>
      }
      when={!view.asTables()}
    >
      <Show
        fallback={<p class={cn('tm-nothing', props.class)}>{props.nothing}</p>}
        when={!drawn().isEmpty}
      >
        <Plot
          class={props.class}
          count={columns().length}
          edges={drawn().edges}
          id={props.id}
          onSize={setSize}
          readAt={readAt}
          title={props.title}
        >
          <For each={drawn().lines} keyed={(line) => line.tick}>
            {(line) => (
              <>
                <i
                  class={cn('tm-line', !line().tick && 'is-base')}
                  style={{ bottom: line().bottom }}
                />
                <span class="tm-y" style={{ bottom: line().bottom }}>
                  {props.short(line().tick)}
                </span>
              </>
            )}
          </For>
          <For each={drawn().bars} keyed={(bar) => bar.id}>
            {(bar) => (
              <i
                class={cn(
                  'tm-bar',
                  bar().look,
                  bar().isShort && 'is-short',
                  bar().isWaiting && 'is-waiting',
                  (bar().isWaiting ? view.lit() : lit()) !== undefined &&
                    (bar().isWaiting ? view.lit() : lit()) !== bar().key &&
                    'is-dim',
                )}
                style={{
                  ...bar().style,
                  width: drawn().width,
                  '--p': view.look(bar().key).color,
                  '--zero': pc(drawn().zero),
                }}
              />
            )}
          </For>
          <For each={drawn().dashes}>
            {(left) => <i class="tm-dash" style={{ left, width: drawn().width }} />}
          </For>
          <Show when={drawn().span}>{(span) => <i class="tm-span" style={span()} />}</Show>
          <Show when={props.hasPeak}>
            <span
              class="tm-peak"
              style={{
                left: `clamp(22px, ${drawn().peak.at}, calc(100% - 22px))`,
                bottom: `calc(${drawn().peak.bottom} + 3px)`,
              }}
            >
              {props.full(drawn().peak.max)}
            </span>
          </Show>
          <For each={drawn().labels} keyed={(label) => label.tick}>
            {(label) => (
              <span class={cn('tm-x', label().isNow && 'is-now')} style={{ left: label().left }}>
                {label().tick}
              </span>
            )}
          </For>
        </Plot>
        <div class="sr-only">{table()}</div>
      </Show>
    </Show>
  )
}

export function LineChart(props: {
  id: string
  title: string
  unit: string
  points: { name: string; value: number | null; tick?: string }[]
  top?: number
  hasAxis?: boolean
  class?: string
}) {
  const top = () => props.top ?? 100
  const slot = () => 100 / props.points.length
  const x = (index: number) => (index + 0.5) * slot()
  const runs = createMemo(() =>
    runsOf(
      props.points.map(({ value }) => value),
      x,
      (value) => 100 - (value / top()) * 100,
      100,
    ),
  )
  const end = () => props.points.findLastIndex(({ value }) => value !== null)
  const level = (value: number) => (value / top()) * 100
  const text = (value: number | null) =>
    value === null ? 'No reading' : `${Math.round(value)}% ${props.unit}`
  const readAt = (index: number): Readout => {
    const { name, value } = props.points[index]
    return {
      name,
      all: text(value),
      notes: [],
      rows: [],
      level: value === null ? undefined : level(value),
    }
  }
  return (
    <>
      <Plot
        class={props.class}
        count={props.points.length}
        edges={{ top: 4, bottom: props.hasAxis ? 22 : 1, right: props.hasAxis ? 38 : 0 }}
        id={props.id}
        isLine
        isSmall={!props.hasAxis}
        readAt={readAt}
        title={props.title}
      >
        <Show when={props.hasAxis}>
          <For each={[0, 50, 100]}>
            {(mark) => (
              <>
                <i class={cn('tm-line', !mark && 'is-base')} style={{ bottom: `${mark}%` }} />
                <span class="tm-y" style={{ bottom: `${mark}%` }}>
                  {mark}%
                </span>
              </>
            )}
          </For>
        </Show>
        <svg aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 100 100">
          <defs>
            <linearGradient id={`fade-${props.id}`} x1="0" x2="0" y1="0" y2="1">
              <stop class="tm-fade" offset="0" />
              <stop class="tm-fade is-out" offset="1" />
            </linearGradient>
          </defs>
          <For each={runs()} keyed={false}>
            {(run) => (
              <>
                <path d={run().area} fill={`url(#fade-${props.id})`} />
                <path class="tm-trace" d={run().line} />
              </>
            )}
          </For>
        </svg>
        <Show when={end() >= 0}>
          <i
            class="tm-spot is-end"
            style={{ left: pc(x(end())), bottom: pc(level(props.points[end()].value!)) }}
          />
        </Show>
        <For each={props.points} keyed={false}>
          {(point, index) => (
            <Show when={point().tick}>
              {(tick) => (
                <span
                  class={cn('tm-x', index === props.points.length - 1 && 'is-now')}
                  style={{ left: between(x(index), tick().length * 6.4) }}
                >
                  {tick()}
                </span>
              )}
            </Show>
          )}
        </For>
      </Plot>
      <table class="sr-only">
        <caption>{props.title}</caption>
        <tbody>
          <For each={props.points} keyed={false}>
            {(point) => (
              <tr>
                <th scope="row">{point().name}</th>
                <td>{text(point().value)}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </>
  )
}
