import { Dynamic } from '@solidjs/web'
import type { Component } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { For, Show } from 'solid-js'
import { cn, useViewport } from '@/sdk/solid'
import { WaitsDot } from '../cockpit/ui.solid.tsx'
import { tag } from './fold.solid.tsx'
import { PhoneRow } from './phone.solid.tsx'
import type { OnPhone } from './phone.solid.tsx'

export const selected = 'bg-card shadow-(--cockpit-selected)'
export const row =
  'flex min-w-0 items-center gap-2.5 rounded-[10px] px-2 hover:bg-foreground/5 max-md:transition-colors max-md:active:bg-foreground/8 max-md:active:duration-0 [--around:var(--sidebar)]'
const chosen = [selected, '[--around:var(--card)]']

const softHyphen = '\u00AD'
const joinedSpace = '\u00A0'

function CutAtWord(props: { text: string; class: string }) {
  return (
    <span
      class={cn("block h-lh truncate whitespace-normal [hyphenate-character:'…']", props.class)}
    >
      <For each={props.text.split(/\s+/)}>
        {(word, index) => (
          <>
            {index() > 0 && softHyphen + joinedSpace}
            <span class="whitespace-nowrap">{word}</span>
          </>
        )}
      </For>
    </span>
  )
}

export type Row = {
  Mark: Component<{ class?: string }>
  name: string
  label: string
  href: string
  on: boolean
  asks: boolean
  isWorking: boolean
  waits?: string
  line?: string
  whole?: string
  tag?: string
  said: string
  standing?: string
  yields?: string
  dotAt?: string
  phone?: OnPhone
}

export function LaneBox(props: { isCard: boolean; children: JSX.Element }) {
  const viewport = useViewport()
  const card = 'mb-2 bg-card shadow-(--cockpit-card)'
  return (
    <Show when={viewport() === 'phone'} fallback={props.children}>
      <div class={cn('mx-0.5 rounded-[18px]', props.isCard && card)}>{props.children}</div>
    </Show>
  )
}

export function AgentRow(props: Row) {
  const viewport = useViewport()
  return (
    <Show when={viewport() === 'phone'} fallback={<WideRow {...props} />}>
      <PhoneRow {...props} />
    </Show>
  )
}

function WideRow(props: Row) {
  const isLit = () => props.asks || !!props.waits
  const under = () => props.waits ?? props.line ?? (isLit() ? '' : undefined)
  return (
    <a
      aria-current={props.on ? 'page' : undefined}
      aria-label={props.label}
      class={cn(
        row,
        under() === undefined
          ? 'mt-px min-h-8 max-md:min-h-11'
          : 'my-px min-h-[46px] py-[5px] max-md:min-h-[52px]',
        props.on && chosen,
      )}
      data-standing={props.standing}
      href={props.href}
      title={[props.label, props.whole].filter(Boolean).join('\n\n')}
    >
      <span class="relative grid size-5 shrink-0 place-items-center">
        <Dynamic class="size-4.5" component={props.Mark} />
        <Show when={props.isWorking}>
          <i
            class={cn(
              'absolute right-0 -bottom-px size-1.5 rounded-full bg-(--cockpit-working) shadow-[0_0_0_1.5px_var(--around)]',
              props.dotAt,
            )}
          />
        </Show>
      </span>
      <span class="min-w-0 flex-1">
        <span class="flex items-center gap-2.5">
          <b class="min-w-0 truncate font-[550]">{props.name}</b>
          <Show when={props.tag}>
            <span class={tag}>{props.tag}</span>
          </Show>
          <span class={cn(tag, 'ml-auto', props.yields)}>{props.said}</span>
        </span>
        <Show when={under() !== undefined}>
          <span class="mt-px flex items-center gap-2">
            <CutAtWord
              class={cn(
                'min-w-0 flex-1 text-[11px] text-muted-foreground max-md:text-[12px]',
                props.waits && 'text-warning',
              )}
              text={under()!}
            />
            <Show when={isLit()}>
              <WaitsDot />
            </Show>
          </span>
        </Show>
      </span>
    </a>
  )
}
