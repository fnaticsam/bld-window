import { GitMerge, LoaderCircle } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { cn } from '@/sdk/solid'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { Steps } from '../workspaces/ui.solid.tsx'
import type { Submission } from './refs.ts'

export function LandingProgress(props: { submission: Submission; old: boolean }) {
  const [open, setOpen] = createSignal(true)
  const isLanding = () => props.submission.state === 'landing' && !props.old
  const steps = () =>
    props.submission.steps === 'unknown' ? undefined : { rows: props.submission.steps }
  const lander = () =>
    props.submission.lander === null ? undefined : parseConversationId(props.submission.lander)
  const word = () => {
    if (props.old) return 'last known'
    return isLanding() ? 'landing' : `queued #${props.submission.position}`
  }
  return (
    <section
      aria-label="Landing"
      class={cn(
        'min-w-0 rounded-md border border-l-2 border-border bg-muted/20 font-mono text-[0.75rem]',
        isLanding() && 'border-l-brand/70',
      )}
      data-landing-progress={props.submission.state}
    >
      <header class="flex min-w-0 items-center gap-2 border-b border-border/60 px-3 py-2">
        <GitMerge
          aria-hidden="true"
          class={cn('size-3.5 shrink-0', isLanding() ? 'text-brand' : 'text-muted-foreground')}
        />
        <span class="min-w-0 flex-1 truncate text-muted-foreground">
          {props.submission.tip.slice(0, 7)} → {props.submission.target}
        </span>
        <span
          class={cn(
            'flex shrink-0 items-center gap-1.5',
            isLanding() ? 'text-brand' : 'text-muted-foreground',
          )}
        >
          <Show when={isLanding()}>
            <LoaderCircle aria-hidden="true" class="size-3 animate-spin" />
          </Show>
          {word()}
        </span>
      </header>
      <div class="px-3 py-2">
        <Show
          fallback={
            <p class="text-[0.6875rem] max-md:text-[0.75rem] text-muted-foreground">
              Steps unknown
            </p>
          }
          when={steps()}
        >
          {(known) => (
            <Steps
              context={`landing of #${props.submission.from}`}
              lander={lander()}
              onOpenChange={setOpen}
              open={open()}
              running={isLanding()}
              steps={known().rows}
            />
          )}
        </Show>
      </div>
    </section>
  )
}
