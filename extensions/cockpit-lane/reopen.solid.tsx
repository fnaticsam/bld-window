import { Match, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, useExternal } from '@/sdk/solid'
import { isBusy, reopen, reopenings } from './reopening.web.ts'
import type { Reopening, ToReopen } from './reopening.web.ts'

export function useReopenings() {
  const all = useExternal(reopenings.get, reopenings.subscribe)
  return (record: string) => all()[record] as Reopening | undefined
}

export function ReopenButton(props: {
  lane: ToReopen
  onOpened: (lane: string, place: string) => void
  class?: string
  isMain?: true
}) {
  const reopening = useReopenings()
  const now = () => reopening(props.lane.record)
  const mayRun = () => now()?.state === 'starting' || now()?.state === 'unknown'
  const text = () => {
    if (now()?.state === 'opening') return 'Opening…'
    if (now()?.state === 'checking') return 'Checking…'
    return mayRun() ? 'Check again' : 'Reopen'
  }
  return (
    <Button
      aria-label={`${text()} ${props.lane.name} on ${props.lane.host}`}
      class={cn('max-md:h-11', props.class)}
      data-agent-confirm={`Reopens the lane ${props.lane.name} on ${props.lane.host}`}
      disabled={isBusy(now())}
      onClick={() => void reopen(props.lane, props.onOpened, mayRun() || undefined)}
      variant={props.isMain ? 'default' : 'outline'}
    >
      {text()}
    </Button>
  )
}

export function ReopenNote(props: { record: string; class?: string }) {
  const reopening = useReopenings()
  const now = () => reopening(props.record)
  const reason = () => {
    const at = now()
    return at && 'reason' in at ? at.reason : undefined
  }
  return (
    <Switch>
      <Match when={now()?.state === 'refused'}>
        <p class={cn('wrap-anywhere text-error', props.class)} role="alert">
          Not reopened. {reason()}
        </p>
      </Match>
      <Match when={now()?.state === 'starting'}>
        <output class={cn('block wrap-anywhere', props.class)}>
          It is still starting.<Show when={reason()}> {reason()}</Show>
        </output>
      </Match>
      <Match when={now()?.state === 'unknown'}>
        <output class={cn('block wrap-anywhere', props.class)}>
          It may have reopened.<Show when={reason()}> {reason()}</Show>
        </output>
      </Match>
    </Switch>
  )
}
