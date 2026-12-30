import { Check, ChevronRight, X } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { createMemo, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn } from '@/sdk/solid'
import type { Lane, LeadKind } from '../cockpit/refs.ts'
import { LeadMark } from '../cockpit/ui.solid.tsx'
import { countIn, helpers } from './names.web.ts'

const looks = {
  working: { class: 'text-white', icon: LeadMark },
  failed: { class: 'bg-error/15! text-error', icon: X },
  finished: { class: 'bg-success/15! text-success', icon: Check },
}
const shown = ['working', 'failed', 'finished'] as const

export function TeamLine(props: { lane: Lane; lead: LeadKind; onOpen: () => void }) {
  const found = createMemo(() => helpers(props.lane.workers ?? []))
  const words = () => {
    const [working, failed, done] = shown.map((state) => countIn(found(), state))
    const first = working ? `${working} working` : done && `${done} done`
    const counts = [first, failed && `${failed} failed`].filter(Boolean).join(', ')
    const all = `${found().length} worker${found().length === 1 ? '' : 's'}`
    return `${props.lane.workersComplete ? '' : 'at least '}${counts || all}`
  }
  const marks = createMemo(() =>
    shown
      .flatMap((state) =>
        found().flatMap(({ id, state: own }) => (own === state ? { id, state } : [])),
      )
      .slice(0, 3),
  )
  return (
    <Show when={found().length}>
      <Button
        aria-label={`Open the workers: ${words()}`}
        class="h-[44px] w-full justify-start gap-2.5 text-xs font-normal text-muted-foreground"
        data-ui="team-line"
        onClick={() => props.onOpen()}
        size={null}
        variant={null}
      >
        <span aria-hidden="true" class="flex gap-1 empty:hidden">
          <For each={marks()} keyed={({ id }) => id}>
            {(worker, index) => (
              <span
                class={cn('rounded-full p-[5px]', looks[worker().state].class)}
                style={{ background: `var(--cockpit-${props.lead}-${index() + 1})` }}
              >
                <Dynamic
                  class="size-[12px] stroke-3 text-inherit"
                  component={looks[worker().state].icon}
                  lead={props.lead}
                />
              </span>
            )}
          </For>
        </span>
        {words()}
        <ChevronRight aria-hidden="true" class="size-3.5" />
      </Button>
    </Show>
  )
}
