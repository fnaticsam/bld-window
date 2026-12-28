import { createEffect, createSignal, Show, untrack } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { api, ROOT } from '@/sdk/solid'
import { whyFailed } from '../cockpit/ui.solid.tsx'
import { StopAction } from './refs.ts'
import type { Session } from './refs.ts'

const words = { stopped: 'Stopped', idle: 'It had already finished', over: 'It has ended' }

export function StopRun(props: {
  place: string
  name: string
  session: Session
  onStopped: () => Promise<unknown>
}) {
  const [asked, setAsked] = createSignal<string>()
  const [stopping, setStopping] = createSignal(false)
  const [failed, setFailed] = createSignal<string>()
  const [ended, setEnded] = createSignal<keyof typeof words>()
  createEffect(
    () => props.session.canStop,
    (runs) => {
      if (runs) setEnded(undefined)
    },
  )
  const isKnownToRest = () =>
    !props.session.canStop &&
    props.session.sending.state === 'ready' &&
    props.session.about !== null
  createEffect(
    () => asked() !== undefined && !stopping() && isKnownToRest(),
    (isOver) => {
      if (!isOver) return
      setEnded(untrack(failed) ? 'over' : 'idle')
      setAsked(undefined)
    },
  )
  const ask = (session: string | undefined) => {
    setFailed(undefined)
    setAsked(session)
  }
  const stop = async (session: string) => {
    setStopping(true)
    try {
      const { place } = props
      const { lane } = props.session
      const answer = await api.action(
        StopAction,
        { place, lane, session },
        { conversationId: ROOT },
      )
      if ('reason' in answer) {
        setFailed(answer.reason)
        return
      }
      await props.onStopped()
      setEnded(answer.state)
      setAsked(undefined)
    } catch (error) {
      setFailed(`It may still be running. ${whyFailed(error)}`)
    } finally {
      setStopping(false)
    }
  }
  return (
    <>
      <output class="shrink-0 px-1.5 text-[0.75rem] text-muted-foreground empty:hidden">
        {props.session.canStop ? undefined : ended() && words[ended()!]}
      </output>
      <Show when={props.session.canStop}>
        <Button
          aria-haspopup="dialog"
          aria-label={`Stop ${props.name}`}
          class="min-h-8 shrink-0 px-1.5 text-[0.75rem] font-normal text-muted-foreground max-md:min-h-11"
          onClick={() => ask(props.session.session)}
          size={null}
          variant="ghost"
        >
          Stop
        </Button>
      </Show>
      <Show when={asked()}>
        {(session) => (
          <Dialog
            onOpenChange={(open) => {
              if (!open && !stopping()) ask(undefined)
            }}
            open
          >
            <DialogContent
              backdropClass="bg-foreground/25"
              class="flex flex-col gap-0 rounded-[16px] bg-card p-6 text-[13px] leading-[1.45] max-md:top-auto max-md:bottom-0 max-md:max-w-full max-md:translate-y-0 max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:p-[18px] max-md:pb-[calc(1.125rem+env(safe-area-inset-bottom))] sm:max-w-[400px]"
              showCloseButton={false}
            >
              <DialogTitle class="text-[16px] leading-[1.3] font-[610] tracking-[-0.3px] text-balance wrap-anywhere">
                Stop “{props.name}”
              </DialogTitle>
              <DialogDescription class="mt-1 text-[13px]">
                What it is doing now ends. Other branches and threads carry on.
              </DialogDescription>
              <Show when={failed()}>
                {(reason) => (
                  <p class="mt-4 wrap-anywhere text-error" role="alert">
                    {reason()}
                  </p>
                )}
              </Show>
              <div class="mt-6 flex justify-end gap-2 max-md:*:h-11 max-md:*:flex-1">
                <Button disabled={stopping()} onClick={() => ask(undefined)} variant="ghost">
                  Cancel
                </Button>
                <Button
                  data-agent-confirm={`Stops ${props.name}`}
                  disabled={stopping()}
                  onClick={() => stop(session())}
                >
                  {stopping() ? 'Stopping…' : 'Stop'}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </Show>
    </>
  )
}
