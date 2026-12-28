import { createEffect, createMemo, createSignal, For, Match, Show, Switch, untrack } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { api, ROOT, useBackCloses, useExternal } from '@/sdk/solid'
import { whyFailed } from '../cockpit/ui.solid.tsx'
import { closing, idleFor } from './closing.web.ts'
import type { ToClose } from './closing.web.ts'
import { CloseLaneAction, LookToCloseAction } from './refs.ts'
import type { Closed, Closing } from './refs.ts'
import { ReopenButton, ReopenNote, useReopenings } from './reopen.solid.tsx'

type Open = Extract<Closing, { state: 'open' }>
type Step =
  | { step: 'looking' | 'closing' | 'checking' | 'unknown' }
  | { step: 'kept open'; reason: string }
  | { step: 'over'; how: 'closed' | 'gone'; at: number; record: string | null }

const files = 'Files stay on disk, uncommitted changes too.'
function whatStays(seen: Open) {
  if (seen.agentEnded) return `Its agent has already ended. ${files}`
  const kept = seen.reopens ?? 'Its conversation is kept and can be reopened.'
  return `${kept} ${files} Text typed but not sent is lost.`
}

const doIn = { conversationId: ROOT }

type Told = {
  onClosed: (lane: ToClose, at: number) => void
  onReopened: (lane: string, place: string) => void
}

function CloseLane(props: Told & { lane: ToClose }) {
  const lane = untrack(() => props.lane)
  const [now, setNow] = createSignal<Step>({ step: 'looking' })
  const [seen, setSeen] = createSignal<Open>()
  const isBusy = () => now().step === 'closing' || now().step === 'checking'
  const over = () => {
    const at = now()
    return at.step === 'over' ? at.how : undefined
  }
  const kept = createMemo(() => {
    const at = now()
    if (at.step !== 'over' || !at.record) return undefined
    const { id, host, name, place } = lane
    return { lane: id, host, name, place, record: at.record, at: at.at }
  })
  const reopening = useReopenings()
  const isReopening = () => {
    const state = reopening(kept()?.record ?? '')?.state
    return !!state && state !== 'refused'
  }
  const title = () => {
    if (isReopening()) return `Reopening “${lane.name}”`
    if (!over()) return `Close “${lane.name}”`
    return `“${lane.name}” ${over() === 'closed' ? 'is closed' : 'had already ended'}`
  }
  const settle = (result: Closed | Exclude<Closing, Open>) => {
    if (result.state === 'refused') setNow({ step: 'kept open', reason: result.reason })
    else if (result.state === 'unknown') setNow({ step: 'unknown' })
    else {
      const record = result.state === 'closed' ? result.record : null
      setNow({ step: 'over', how: result.state, at: result.at, record })
      props.onClosed(lane, result.at)
    }
  }
  const look = async () => {
    setNow({ step: 'looking' })
    try {
      const found = await api.action(LookToCloseAction, { place: lane.place, lane: lane.id }, doIn)
      if (found.state === 'open') setSeen(found)
      else settle(found)
    } catch (error) {
      setNow({ step: 'kept open', reason: whyFailed(error) })
    }
  }
  const target = ({ session }: Open) => ({
    place: lane.place,
    lane: lane.id,
    host: lane.host,
    session,
  })
  const check = async (open: Open) => {
    setNow({ step: 'checking' })
    try {
      settle(await api.action(CloseLaneAction, { ...target(open), check: true }, doIn))
    } catch {
      setNow({ step: 'unknown' })
    }
  }
  const close = async (open: Open) => {
    if (isBusy()) return
    setNow({ step: 'closing' })
    let result: Closed
    try {
      result = await api.action(CloseLaneAction, target(open), doIn)
    } catch {
      result = { state: 'unknown' }
    }
    if (result.state === 'unknown') await check(open)
    else settle(result)
  }
  createEffect(
    () => undefined,
    () => void look(),
  )
  createEffect(
    () => reopening(kept()?.record ?? '')?.state === 'opened',
    (opened) => {
      if (opened) closing.set(undefined)
    },
  )
  const on = lane.project ? `In ${lane.project}, on` : 'On'
  const where = () => {
    const quiet = seen() && idleFor(seen()!.since ?? lane.lastActivity, Date.now())
    return `${on} ${lane.host}${quiet ? `, idle for ${quiet}` : ''}.`
  }
  const leave = () => {
    if (!isBusy()) closing.set(undefined)
  }
  useBackCloses(() => true, leave)
  const Said = (said: { children: JSX.Element }) => (
    <output class="mt-4 block wrap-anywhere">{said.children}</output>
  )
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) leave()
      }}
      open
    >
      <DialogContent
        backdropClass="bg-foreground/25"
        class="flex flex-col gap-0 rounded-[16px] bg-card p-6 text-[13px] leading-[1.45] max-md:top-auto max-md:bottom-0 max-md:max-w-full max-md:translate-y-0 max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:p-[18px] max-md:pb-[calc(1.125rem+env(safe-area-inset-bottom))] sm:max-w-[400px]"
        showCloseButton={false}
      >
        <DialogTitle class="text-[16px] leading-[1.3] font-[610] tracking-[-0.3px] text-balance wrap-anywhere">
          {title()}
        </DialogTitle>
        <Show
          when={over()}
          fallback={
            <DialogDescription class="mt-1 text-[13px]">
              {where()}
              <Show when={now().step !== 'kept open' && seen()}>
                {(open) => <span class="block">{whatStays(open())}</span>}
              </Show>
            </DialogDescription>
          }
        >
          <Show when={!isReopening()}>
            <DialogDescription class="mt-1 text-[13px]">
              <Switch fallback="If it can be reopened, it is under Closed in the sidebar.">
                <Match when={kept()}>Its conversation is kept.</Match>
                <Match when={seen()?.reopens}>{(reason) => reason()}</Match>
              </Switch>
            </DialogDescription>
          </Show>
          <Show when={kept()}>{(it) => <ReopenNote class="mt-4" record={it().record} />}</Show>
        </Show>
        <Switch>
          <Match when={now().step === 'looking' && !seen()}>
            <Said>Checking that nothing needs it</Said>
          </Match>
          <Match when={now().step === 'checking'}>
            <Said>The reply was lost. Checking whether it closed</Said>
          </Match>
          <Match when={now().step === 'unknown'}>
            <Said>It may have closed. {lane.host} did not say.</Said>
          </Match>
          <Match when={now().step === 'kept open' && (now() as { reason: string }).reason}>
            {(reason) => (
              <p class="mt-4 wrap-anywhere text-error" role="alert">
                Not closed. {reason()}
              </p>
            )}
          </Match>
        </Switch>
        <div class="mt-6 flex justify-end gap-2 max-md:*:h-11 max-md:*:flex-1">
          <Show
            when={over()}
            fallback={
              <>
                <Button disabled={isBusy()} onClick={leave} variant="ghost">
                  {now().step === 'looking' || now().step === 'closing' ? 'Cancel' : 'Leave it'}
                </Button>
                <Switch>
                  <Match when={now().step === 'unknown' && seen()}>
                    {(open) => <Button onClick={() => check(open())}>Check again</Button>}
                  </Match>
                  <Match when={now().step === 'kept open'}>
                    <Button
                      onClick={() => {
                        setSeen(undefined)
                        void look()
                      }}
                    >
                      Look again
                    </Button>
                  </Match>
                  <Match when={true}>
                    <Button
                      data-agent-confirm={`Closes the lane ${lane.name} on ${lane.host}`}
                      disabled={!seen() || isBusy()}
                      onClick={() => close(seen()!)}
                    >
                      {isBusy() ? 'Closing…' : 'Close lane'}
                    </Button>
                  </Match>
                </Switch>
              </>
            }
          >
            <Show when={kept()}>
              {(it) => (
                <ReopenButton lane={it()} onOpened={(id) => props.onReopened(id, lane.place)} />
              )}
            </Show>
            <Button onClick={leave}>Done</Button>
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function LaneCloser(props: Told) {
  const asked = useExternal(closing.get, closing.subscribe)
  return (
    <For each={asked() ? [asked()!] : []} keyed={({ id }) => id}>
      {(lane) => (
        <CloseLane lane={lane()} onClosed={props.onClosed} onReopened={props.onReopened} />
      )}
    </For>
  )
}
