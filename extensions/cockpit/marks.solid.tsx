import { CircleHelp } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { Show } from 'solid-js'
import { cn } from '@/sdk/solid'
import type { LeadKind } from './refs.ts'

const mark = (d: string, color: string) =>
  function Mark(props: { class?: string }) {
    return (
      <svg aria-hidden="true" class={cn(color, props.class)} viewBox="0 0 24 24">
        <path d={d} fill="currentColor" />
      </svg>
    )
  }

function BuildMark(props: { class?: string }) {
  return (
    <svg aria-hidden="true" class={props.class} viewBox="0 0 24 24">
      <rect class="fill-(--cockpit-ultimate)" height="10" rx="2.5" width="11.3" x="6.35" y="1.35" />
      <rect class="fill-(--cockpit-build)" height="10" rx="2.5" width="11.3" x="0" y="12.65" />
      <rect class="fill-(--cockpit-build)" height="10" rx="2.5" width="11.3" x="12.7" y="12.65" />
    </svg>
  )
}

const marks = {
  claude: mark(
    'M19.4 7.2A9 9 0 1 0 19.4 16.8L15.7 14.7A4.7 4.7 0 1 1 15.7 9.3Z',
    'text-(--cockpit-claude)',
  ),
  codex: mark('M4 3h5l3 5.4L15 3h5l-5.2 9L20 21h-5l-3-5.4L9 21H4l5.2-9Z', 'text-(--cockpit-codex)'),
  gemini: mark(
    'M21 11v1a9 9 0 1 1-2-5.7l-3.3 2.5a5 5 0 1 0 .7 6.2H12v-4Z',
    'text-(--cockpit-gemini)',
  ),
  ultimate: BuildMark,
}

export const leadNames: Record<LeadKind, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini',
  ultimate: 'Ultimate',
}

export function LeadMark(props: { lead: LeadKind | null; class?: string }) {
  return (
    <Dynamic
      aria-hidden="true"
      class={props.class}
      component={props.lead ? marks[props.lead] : CircleHelp}
    />
  )
}

export function PlaceIcon(props: { color: string; icon: string | undefined; class?: string }) {
  return (
    <Show
      fallback={
        <i
          class={cn('m-0.5 size-4 shrink-0 rounded-[5px]', props.class)}
          style={{ background: props.color }}
        />
      }
      when={props.icon}
    >
      {(icon) => (
        <Show
          fallback={
            <svg
              aria-hidden="true"
              class={cn('size-5 shrink-0', props.class)}
              fill="none"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.8"
              style={{ color: props.color }}
              viewBox="0 0 24 24"
            >
              <path d={icon()} />
            </svg>
          }
          when={icon().startsWith('data:')}
        >
          <img
            alt=""
            class={cn('size-5 shrink-0 rounded-[5px] object-cover', props.class)}
            src={icon()}
          />
        </Show>
      )}
    </Show>
  )
}

export const Badge = (props: { count: number; class?: string }) => (
  <Show when={props.count}>
    <span
      aria-hidden="true"
      class={cn(
        'grid h-[15px] min-w-[15px] place-items-center rounded-full bg-(--cockpit-new) px-[3px] text-[10px] leading-none font-bold text-(--cockpit-new-foreground) tabular-nums shadow-[0_0_0_1.5px_var(--around)] max-md:h-[17px] max-md:min-w-[17px] max-md:text-[12px]',
        props.class,
      )}
      data-badge={props.count}
    >
      {props.count > 99 ? '99+' : props.count}
    </span>
  </Show>
)

export const WaitsDot = (props: { class?: string }) => (
  <i
    aria-hidden="true"
    class={cn('size-2 shrink-0 rounded-full bg-(--cockpit-new)', props.class)}
    data-waits
  />
)

export const WorkingDots = () => (
  <span aria-hidden="true" class="flex gap-[3px] text-(--cockpit-working)">
    <i class="living-dot size-1 rounded-full bg-current" />
    <i class="living-dot living-late size-1 rounded-full bg-current" />
    <i class="living-dot living-later size-1 rounded-full bg-current" />
  </span>
)
