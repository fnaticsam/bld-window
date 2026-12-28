import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createSignal, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { ROOT, usePageVisible } from '@/sdk/solid'
import { keepLast } from '../../lib/errors.shared.ts'
import { nextTurn } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import type { Freshness } from '../cockpit/refs.ts'
import { isOld } from '../cockpit/ui.solid.tsx'
import { Waiting } from './parts.solid.tsx'

const dates = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export function useEveryMinute() {
  const visible = usePageVisible()
  return {
    conversation: ROOT,
    onError: keepLast,
    every: () => (visible() ? 60_000 : undefined),
    focus: true,
  }
}

export function AfterPaint(props: { children: JSX.Element }) {
  const [painted, setPainted] = createSignal(false)
  onSettled(() => {
    let cancelTurn: Cancel | undefined
    const frame = requestAnimationFrame(() => (cancelTurn = nextTurn(() => setPainted(true))))
    return () => {
      cancelAnimationFrame(frame)
      cancelTurn?.()
    }
  })
  return <Show when={painted()}>{props.children}</Show>
}

export const dated = (at: number) => dates.format(at)
export const shortSha = (sha: string) => sha.slice(0, 9)

export function Row(props: {
  children: JSX.Element
  detail?: JSX.Element
  note?: string
  go?: () => void
}) {
  const text = () => (
    <>
      <span class="docs-row-text">
        <span class="docs-title">{props.children}</span>
        <Show when={props.detail}>
          <span class="docs-sub">{props.detail}</span>
        </Show>
      </span>
      <Show when={props.note}>
        <span class="docs-sub">{props.note}</span>
      </Show>
    </>
  )
  return (
    <Show when={props.go} fallback={<div class="docs-row">{text()}</div>}>
      {(go) => (
        <Button class="docs-row" onClick={() => go()()} size={null} variant={null}>
          {text()}
          <ChevronRight aria-hidden="true" size={18} />
        </Button>
      )}
    </Show>
  )
}

export function Folded(props: {
  class?: string
  summaryClass?: string
  summary: JSX.Element
  open?: boolean
  children: JSX.Element
}) {
  const [opened, setOpened] = createSignal(false)
  return (
    <details class={props.class} open={props.open}>
      <summary class={props.summaryClass} onClick={() => setOpened(true)}>
        {props.summary}
      </summary>
      <Show when={opened() || props.open}>{props.children}</Show>
    </details>
  )
}

export function Fold(props: { title: JSX.Element; detail?: JSX.Element; children: JSX.Element }) {
  return (
    <Folded
      summary={
        <>
          <span class="docs-row-text">
            <span class="docs-title">{props.title}</span>
            <Show when={props.detail}>
              <span class="docs-sub">{props.detail}</span>
            </Show>
          </span>
          <ChevronRight aria-hidden="true" size={18} />
        </>
      }
      summaryClass="docs-row"
    >
      {props.children}
    </Folded>
  )
}

export function LinkButton(props: { children: JSX.Element; label?: string; onClick: () => void }) {
  return (
    <Button
      aria-label={props.label}
      class="docs-link"
      onClick={() => props.onClick()}
      size={null}
      variant={null}
    >
      {props.children}
    </Button>
  )
}

export function Age(props: { what: string; of: Freshness | undefined; retry: () => void }) {
  const old = () => ((of) => (of?.state === 'stale' && isOld(of) ? of : undefined))(props.of)
  const none = () => ((of) => (of?.state === 'unavailable' ? of : undefined))(props.of)
  return (
    <Show when={none() ?? old()}>
      {(shown) => (
        <div class="docs-problem" role="alert">
          <strong class={{ 'is-old': !none() }}>
            {none() ? `${props.what} unavailable` : `${props.what} from ${dated(old()!.at)}`}
          </strong>{' '}
          · {shown().reason}
          <LinkButton label={`Try again: ${props.what}`} onClick={() => props.retry()}>
            Try again
          </LinkButton>
        </div>
      )}
    </Show>
  )
}

export const Loading = (props: { label: string }) => (
  <div class="docs-card">
    <Waiting class="m-4 h-4 w-3/5" label={props.label} />
  </div>
)
