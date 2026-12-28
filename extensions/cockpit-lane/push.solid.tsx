import { defineEntry } from '@earendil-works/pi-durable'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { ChevronRight } from '@lucide/solid'
import { onCleanup } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn, renderEntry } from '@/sdk/solid'
import { LaneMessageEntry } from '../cockpit-messages/refs.ts'
import type { LaneMessage } from '../cockpit-messages/refs.ts'
import { isLost } from '../cockpit-messages/ui.solid.tsx'
import { deadline } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import { saidBy } from './drafts.web.ts'
import type { Outgoing } from './drafts.web.ts'
import { isPush, pushPrompt } from './push.shared.ts'
import type { Session } from './refs.ts'

const holdMs = 450

function PushIcon(props: { class?: string; ref?: (block: SVGRectElement) => void }) {
  return (
    <svg
      aria-hidden="true"
      class={props.class}
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width="1.5"
      viewBox="0 0 24 24"
    >
      <path d="M2.5 8.5H6M4 12h2M2.5 15.5H6" />
      <rect height="12" ref={props.ref} rx="3.5" width="12" x="9" y="6" />
    </svg>
  )
}

function jump(block: SVGRectElement) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  block.animate(
    [
      { transform: 'none' },
      { transform: 'translateX(-2px) scaleX(0.86)', offset: 0.18 },
      { transform: 'translateX(2px) scaleX(1.1)', offset: 0.45 },
      { transform: 'translateX(-1px)', offset: 0.72 },
      { transform: 'none' },
    ],
    { duration: 460, easing: 'ease-out' },
  )
}

export function pushHeld(
  outgoing: readonly Outgoing[],
  { session, busy, waits }: Pick<Session, 'session' | 'busy' | 'waits'>,
  said: EntryRecord | undefined,
) {
  const waiting = outgoing.filter(
    (item) =>
      item.session === session &&
      !item.shown &&
      item.state !== 'refused' &&
      item.state !== 'withdrawn',
  )
  if (waiting.some(({ state, text }) => state === 'sending' && isPush(text)))
    return 'Your last push is still on its way.'
  const last = waiting.at(-1)
  if (last?.state === 'unknown' && isPush(last.text))
    return 'Your last push is not confirmed. Check it in the chat first.'
  const answering = busy || waits ? said : undefined
  return isPush(last ? last.text : answering && saidBy(answering))
    ? 'Your last push has no answer yet.'
    : undefined
}

export function PushButton(props: {
  class: string | undefined
  name: string
  held: string | undefined
  onPush: () => void
  onWrite: () => void
}) {
  let block!: SVGRectElement
  let cancel: Cancel | undefined
  let wasHeld = false
  const stop = () => {
    cancel?.()
    cancel = undefined
  }
  onCleanup(stop)
  const write = () => {
    if (!props.held) props.onWrite()
  }
  const hold = () => {
    wasHeld = true
    write()
  }
  return (
    <Button
      aria-label={`Give ${props.name} a push`}
      class={cn(
        'size-7 touch-manipulation text-muted-foreground select-none [-webkit-touch-callout:none] hover:text-foreground max-md:-mr-2.5 max-md:size-11',
        props.class,
      )}
      disabled={!!props.held}
      focusableWhenDisabled
      onClick={(event) => {
        if (wasHeld) {
          wasHeld = false
          return
        }
        if (event.shiftKey) {
          write()
          return
        }
        props.onPush()
        jump(block)
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        write()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault()
      }}
      onPointerCancel={stop}
      onPointerDown={(event) => {
        stop()
        wasHeld = false
        if (event.pointerType === 'mouse') return
        cancel = deadline(holdMs, hold)
      }}
      onPointerUp={stop}
      size={null}
      title={
        props.held ?? `Give ${props.name} a push. Right-click or hold to change the words first.`
      }
      type="button"
      variant="ghost"
    >
      <PushIcon class="size-4.5 max-md:size-5" ref={(element) => (block = element)} />
    </Button>
  )
}

export const Pushed = (props: { entry?: EntryRecord }) => (
  <Collapsible class="group/push flex w-full flex-col items-end">
    <CollapsibleTrigger
      aria-label={props.entry && `You gave a push (entry ${props.entry.id})`}
      class="flex min-h-7 items-center gap-1.5 text-[0.75rem] text-muted-foreground hover:text-foreground max-md:min-h-11"
    >
      <PushIcon class="size-4 shrink-0 text-brand" />
      You gave a push
      <ChevronRight
        aria-hidden="true"
        class="size-3 shrink-0 transition-transform group-data-open/push:rotate-90 motion-reduce:transition-none"
      />
    </CollapsibleTrigger>
    <CollapsibleContent class="mt-1 max-w-[83%] text-[0.8125rem] [overflow-wrap:anywhere] whitespace-pre-wrap text-muted-foreground">
      {pushPrompt}
    </CollapsibleContent>
  </Collapsible>
)

export const PushEntry = defineEntry<Record<string, never>>('cockpit-lane.push')

export const PushLine = renderEntry(PushEntry, Pushed)

function broughtByBld({ kind, data }: EntryRecord) {
  if (kind !== LaneMessageEntry.kind) return undefined
  const { sender, text, state } = data as Pick<LaneMessage, 'sender' | 'text'> &
    Partial<Pick<LaneMessage, 'state'>>
  return sender === 'owner' && !(state && isLost({ state })) ? text : undefined
}

export const withPushes = (entries: readonly EntryRecord[], worker: string | undefined) =>
  entries.map((entry) =>
    worker === undefined && isPush(saidBy(entry) ?? broughtByBld(entry))
      ? { ...entry, kind: PushEntry.kind, data: {} }
      : entry,
  )
