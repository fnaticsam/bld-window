import { ChevronLeft } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { cn } from 'cn'
import { Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Skeleton } from '@/components/ui/skeleton.solid.tsx'
import { BarStart } from '../cockpit/ui.solid.tsx'
import type { Prototype } from './refs.ts'

export function Bar(props: { title: string; back?: () => void; children?: JSX.Element }) {
  return (
    <header
      class={cn(
        'flex h-12 shrink-0 items-center gap-2 border-b border-border/70 px-4',
        props.back ? 'max-md:h-13 max-md:px-2' : 'max-md:sr-only',
      )}
    >
      <BarStart nested={!!props.back} />
      <Show when={props.back}>
        {(back) => (
          <Button
            aria-label="Back"
            class="-ml-2 max-md:ml-0 max-md:size-11"
            onClick={() => back()()}
            size="icon-sm"
            variant="ghost"
          >
            <ChevronLeft />
          </Button>
        )}
      </Show>
      <b class="min-w-0 truncate text-[0.8125rem] font-semibold">{props.title}</b>
      <span class="ml-auto flex shrink-0 items-center gap-2 pl-2">{props.children}</span>
    </header>
  )
}

export const statusNames: Record<Prototype['status'], string> = {
  waiting: 'Waiting for you',
  approved: 'Approved',
  built: 'Built',
  replaced: 'Replaced',
  unknown: 'Unknown',
}

const dots: Record<Prototype['status'], string> = {
  waiting: 'bg-warning',
  approved: 'bg-brand',
  built: 'bg-success',
  replaced: 'bg-muted-foreground/50',
  unknown: 'border border-muted-foreground/60',
}

export const StatusDot = (props: { status: Prototype['status'] }) => (
  <span aria-hidden="true" class={cn('size-[7px] shrink-0 rounded-full', dots[props.status])} />
)

export function Status(props: { status: Prototype['status'] }) {
  return (
    <span
      class={cn(
        'inline-flex items-center gap-1.5 text-[0.75rem] whitespace-nowrap',
        props.status === 'waiting' ? 'font-medium text-warning' : 'text-muted-foreground',
      )}
    >
      <StatusDot status={props.status} />
      {statusNames[props.status]}
    </span>
  )
}

export function Quiet(props: { children: JSX.Element; alert?: boolean }) {
  return (
    <p
      class="mt-3.5 text-[0.8125rem] text-muted-foreground"
      role={props.alert ? 'alert' : undefined}
    >
      {props.children}
    </p>
  )
}

export const Waiting = (props: { label: string; class?: string }) => (
  <output aria-label={props.label} class={cn('block', props.class)}>
    <Skeleton class="size-full" />
  </output>
)

export function TextButton(props: { onClick: () => void; children: JSX.Element }) {
  return (
    <Button
      class="inline h-auto p-0 text-[0.8125rem] font-semibold whitespace-normal text-brand max-md:min-h-11"
      onClick={() => props.onClick()}
      size={null}
      variant={null}
    >
      {props.children}
    </Button>
  )
}

export const selectClass =
  'h-9 min-w-0 truncate rounded-lg border border-input bg-popover px-2.5 text-[0.75rem] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-11 max-md:text-base'

export function dayName(date: string, now = new Date()) {
  const day = new Date(`${date}T00:00:00Z`)
  return day.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    ...(day.getUTCFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

export const monthName = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
