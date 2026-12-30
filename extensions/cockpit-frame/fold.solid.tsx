import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn, useViewport } from '@/sdk/solid'
import { useOpened } from './opened.web.ts'

export const tag =
  'shrink-0 font-mono text-[11px] whitespace-nowrap text-muted-foreground max-md:text-[12px]'
export const twist =
  'group/fold flex h-7 w-full items-center gap-1.5 rounded-lg pr-2 pl-1 text-left text-[12px] text-muted-foreground hover:bg-foreground/5 max-md:h-11 max-md:transition-colors max-md:active:bg-foreground/8 max-md:active:duration-0'

export const joined =
  "relative before:absolute before:-top-0.5 before:left-0 before:h-4 before:w-3 before:rounded-bl-[7px] before:border-b before:border-l before:border-(--cockpit-branch) before:content-[''] max-md:before:h-6"

export const through =
  "relative after:absolute after:inset-y-0 after:left-0 after:border-l after:border-(--cockpit-branch) after:content-['']"

export function LaneFold(props: {
  id: string
  of: string
  text: string
  count?: string
  opensFor: boolean
  isInner?: boolean
  children: JSX.Element
}) {
  const [unfolded, setUnfolded] = useOpened(() => props.id)
  const shown = () => unfolded() ?? props.opensFor
  const viewport = useViewport()
  return (
    <Collapsible
      bind={[shown, setUnfolded]}
      data-lane-fold={viewport() === 'phone' && !props.isInner ? '' : undefined}
      class={cn(
        joined,
        'mb-1',
        props.isInner ? 'pl-[13px] before:w-2.5 before:rounded-bl-md' : 'ml-[18px] pl-4',
      )}
    >
      <CollapsibleTrigger
        aria-label={[props.of, props.text, props.count].filter(Boolean).join(', ')}
        class={twist}
      >
        <ChevronRight class="size-[11px] shrink-0 group-data-open/fold:rotate-90" />
        <span class="min-w-0 flex-1 truncate" title={props.text}>
          {props.text}
        </span>
        <Show when={props.count}>
          <span class={tag}>{props.count}</span>
        </Show>
      </CollapsibleTrigger>
      <CollapsibleContent>{props.children}</CollapsibleContent>
    </Collapsible>
  )
}
