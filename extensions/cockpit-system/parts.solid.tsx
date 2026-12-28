import { TriangleAlert } from '@lucide/solid'
import { For, onSettled, Show } from 'solid-js'
import type { Component } from 'solid-js'
import { Dynamic } from '@solidjs/web'
import type { JSX } from '@solidjs/web'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { cn } from '@/sdk/solid'
import { deadline } from '../../lib/timers.shared.ts'
import type { Freshness } from '../cockpit/refs.ts'
import { ago } from './figures.web.ts'
import { useTelemetry } from './view.web.ts'

export type Sign = Component<{ class?: string }>
export type Tone =
  | 'green'
  | 'blue'
  | 'violet'
  | 'teal'
  | 'olive'
  | 'amber'
  | 'slate'
  | 'claude'
  | 'codex'
  | 'bad'
  | 'off'

const playedAfterMs = 1900

export const anchorOf = (part: string) => `telemetry-${part}`
export const isStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function playOnce(element: () => HTMLElement) {
  onSettled(() => {
    if (!('IntersectionObserver' in window)) return undefined
    const box = element()
    const seen = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        seen.disconnect()
        box.classList.add('is-playing')
        deadline(playedAfterMs, () => box.classList.remove('is-playing'))
      },
      { rootMargin: '0px 0px -40px 0px' },
    )
    seen.observe(box)
    return () => seen.disconnect()
  })
}

export const Mark = (props: { sign: Sign; tone?: Tone; title?: string }) => (
  <span class={cn('tm-sign', props.tone && `is-${props.tone}`)} title={props.title}>
    <Dynamic component={props.sign} />
  </span>
)

export const Swatch = (props: { color: string }) => (
  <i aria-hidden="true" class="tm-swatch" style={{ '--p': props.color }} />
)

export const Warning = (props: { children: JSX.Element }) => (
  <p class="tm-warning">
    <TriangleAlert />
    <span>{props.children}</span>
  </p>
)

export function Box(props: {
  part: string
  sign: Sign
  tone: Tone
  title: string
  end?: JSX.Element
  freshness?: Freshness
  children?: JSX.Element
}) {
  let root!: HTMLElement
  playOnce(() => root)
  return (
    <section
      aria-labelledby={anchorOf(props.part)}
      class="tm-box"
      data-part={props.part}
      ref={root}
    >
      <header>
        <Mark sign={props.sign} tone={props.tone} />
        <h2 id={anchorOf(props.part)} tabindex={-1}>
          {props.title}
        </h2>
        {props.end}
      </header>
      <Show when={props.freshness}>{(freshness) => <Reason freshness={freshness()} />}</Show>
      {props.children}
    </section>
  )
}

export function Reason(props: { freshness: Freshness }) {
  const view = useTelemetry()
  const stale = () => (props.freshness.state === 'stale' ? props.freshness : undefined)
  const missing = () =>
    props.freshness.state === 'unavailable' ? props.freshness.reason : undefined
  return (
    <>
      <Show when={missing()}>
        {(reason) => (
          <p class="tm-missing">{view.isSaid(props.freshness) ? 'Not read.' : reason()}</p>
        )}
      </Show>
      <Show when={stale()}>
        {(part) => (
          <Warning>
            {view.isSaid(part()) ? '' : `${part().reason} `}Read {ago(part().at, view.now())}
          </Warning>
        )}
      </Show>
    </>
  )
}

export function Choice<T extends string>(props: {
  name: string
  options: { id: T; label: string }[]
  value: T
  choose: (value: T) => void
}) {
  return (
    <SegmentedControl<T>
      aria-label={props.name}
      class="tm-choice"
      onValueChange={(value) => value && props.choose(value)}
      value={props.value}
    >
      <For each={props.options} keyed={(option) => option.id}>
        {(option) => (
          <SegmentedControlItem value={option().id}>{option().label}</SegmentedControlItem>
        )}
      </For>
    </SegmentedControl>
  )
}

export const Waiting = (props: { count: number; class?: string }) => (
  <div aria-hidden="true" class={cn('tm-waiting', props.class)}>
    <For each={Array.from({ length: props.count }, (_, index) => 28 + ((index * 37) % 55))}>
      {(tall) => <i style={{ height: `${tall}%` }} />}
    </For>
  </div>
)

export const WaitingLines = (props: { count: number }) => (
  <div aria-hidden="true" class="tm-waiting-lines">
    <For each={Array.from({ length: props.count })}>{() => <i />}</For>
  </div>
)
