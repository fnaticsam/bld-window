import { Check, Copy, Forward } from '@lucide/solid'
import { createMemo, createSignal, For, Match, Show, Switch, untrack } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog.solid.tsx'
import {
  api,
  cn,
  formatAgo,
  keepLast,
  plural,
  ROOT,
  useAction,
  useBackCloses,
  useCopy,
  useKeyboardHeight,
  useProvided,
} from '@/sdk/solid'
import type { EntryRecord } from '@/sdk/solid'
import { LanesAction, PlacesAction } from '../cockpit/refs.ts'
import { CockpitNavigation, lanesEvery, whyFailed } from '../cockpit/ui.solid.tsx'
import { deliver } from './composer.solid.tsx'
import { useDraft } from './drafts.web.ts'
import type { Outgoing } from './drafts.web.ts'
import { isMessage, takesMessages, tooLongToForward } from './messages.shared.ts'
import { leadNames } from './names.web.ts'
import { SessionAction } from './refs.ts'
import type { Session } from './refs.ts'
import { sentOn } from './send-on.web.ts'

type Here = {
  place: string
  lane: string
  worker: string | undefined
  name: string
  session: string
  takesForwards: true | undefined
}
export type SendingOn = { here: Here; text: string; mine: boolean; pictures: number }

const quiet = { conversation: ROOT, onError: keepLast }
const choice =
  'h-9 w-full min-w-0 truncate rounded-lg border border-input bg-popover px-2.5 text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-11 max-md:text-base'
const box =
  'w-full shrink-0 resize-y rounded-lg border border-input bg-popover px-3 py-2 text-[0.8125rem] leading-[1.5] outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:text-base'
const icon =
  'relative size-6 -mx-[5px] text-muted-foreground/70 max-md:text-muted-foreground after:absolute after:-inset-1 hover:text-foreground pointer-coarse:-mx-[7px] pointer-coarse:size-7 pointer-coarse:after:-inset-2 [&_svg]:size-3.5'

const picturesOf = ({ model }: EntryRecord) => {
  const content = model?.[0]?.content
  return Array.isArray(content) ? content.filter(({ type }) => type === 'image').length : 0
}

export function MessageButtons(props: {
  entry: EntryRecord
  text: string
  class?: string
  here: Here
  now: number
  onSendOn?: (message: SendingOn) => void
}) {
  const { copied, copy } = useCopy()
  const isMine = () => props.entry.kind === 'pi.user'
  const at = () => props.entry.model?.[0]?.timestamp
  return (
    <Show when={props.text.trim()}>
      <div
        class={cn('flex items-center gap-4 pointer-coarse:gap-6', props.class)}
        data-message-actions={props.entry.id}
      >
        <Show when={at()}>
          {(sent) => (
            <time
              class={cn(
                'text-[0.6875rem] max-md:text-[0.75rem] whitespace-nowrap text-muted-foreground tabular-nums',
                isMine() && 'order-last',
              )}
              datetime={new Date(sent()).toISOString()}
              title={new Date(sent()).toLocaleString()}
            >
              {formatAgo(sent(), props.now, { ago: true })}
            </time>
          )}
        </Show>
        <div class="flex items-center gap-4 opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 pointer-coarse:gap-8 pointer-coarse:opacity-100">
          <Button
            aria-label={`Copy message #${props.entry.id}`}
            class={icon}
            onClick={() => copy(props.text)}
            size={null}
            title="Copy"
            variant={null}
          >
            <Show when={copied()} fallback={<Copy />}>
              <Check class="text-success" />
            </Show>
          </Button>
          <Show when={props.onSendOn}>
            <Button
              aria-label={`Send message #${props.entry.id} to another lane`}
              class={icon}
              onClick={() =>
                props.onSendOn?.({
                  here: props.here,
                  text: props.text,
                  mine: isMine(),
                  pictures: picturesOf(props.entry),
                })
              }
              size={null}
              title="Send to another lane"
              variant={null}
            >
              <Forward />
            </Button>
          </Show>
        </div>
      </div>
    </Show>
  )
}

function lastSaid({ entries, lastMessage }: Session) {
  const [message] = (entries.findLast(isMessage) ?? lastMessage)?.model ?? []
  if (message?.role !== 'user' && message?.role !== 'assistant') return undefined
  const { content } = message
  const words =
    typeof content === 'string'
      ? content
      : content.map((block) => (block.type === 'text' ? block.text : '')).join(' ')
  return words.trim().slice(0, 300) || undefined
}

export function SendOn(props: SendingOn & { onClose: () => void }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const places = useAction(PlacesAction, null, quiet)
  const [place, setPlace] = createSignal(untrack(() => props.here.place))
  const lanes = useAction(LanesAction, () => ({ place: place() }), { ...quiet, every: lanesEvery })
  const offered = createMemo(() =>
    lanes
      .data()
      ?.lanes.filter(
        ({ id, state, lead }) =>
          lead &&
          takesMessages(lead) &&
          state !== 'offline' &&
          !(place() === props.here.place && id === props.here.lane),
      ),
  )
  const [edited, setEdited] = createSignal<string>()
  const suggested = createMemo(() => {
    const { name, place: from, worker } = props.here
    const title = places.data()?.places.find(({ id }) => id === from)?.title ?? from
    return sentOn(props.text, { name, place: title, mine: props.mine, worker })
  })
  const [note, setNote] = createSignal('')
  const isForward = () =>
    edited() === undefined && !!props.here.takesForwards && (!target() || !!target()!.takesForwards)
  const long = () => (isForward() ? tooLongToForward(props.text.trim(), note().trim()) : undefined)
  const text = () => edited() ?? `${suggested()}${note()}`
  const [lane, setLane] = createSignal('')
  const [target, setTarget] = createSignal<Session>()
  const [problem, setProblem] = createSignal<string>()
  const [sent, setSent] = createSignal<{ key: string; state: Outgoing['state'] }>()
  const chosen = () => offered()?.find(({ id }) => id === lane())
  const read = async (to: { place: string; lane: string }) => {
    setLane(to.lane)
    setTarget(undefined)
    setProblem(undefined)
    if (!to.lane) return
    const isCurrent = () => untrack(() => place() === to.place && lane() === to.lane)
    try {
      const chat = await api.action(SessionAction, to, { conversationId: ROOT })
      if (!isCurrent()) return
      if (chat.state === 'unavailable') setProblem(chat.reason)
      else if (chat.sending.state === 'ready') setTarget(chat)
      else setProblem(chat.sending.reason)
    } catch (error) {
      if (isCurrent()) setProblem(whyFailed(error))
    }
  }
  let isPressed = false
  const send = async (to: Session) => {
    if (isPressed) return
    isPressed = true
    const [toPlace, words] = [place(), (isForward() ? props.text : text()).trim()]
    const { place: fromPlace, lane: from, worker, session, name } = props.here
    const forwarded = isForward()
      ? {
          name,
          place: fromPlace,
          lane: from,
          ...(worker === undefined ? {} : { worker }),
          session,
          writer:
            props.mine && worker === undefined ? ('owner' as const) : ('another agent' as const),
          ...(note().trim() ? { note: note().trim() } : {}),
        }
      : undefined
    const draft = useDraft(() => `${toPlace}/${to.lane}`)
    const before = sent()
    const key = crypto.randomUUID()
    const kept = () => untrack(draft.kept).outgoing.find((item) => item.key === key)
    setSent({ key, state: 'sending' })
    try {
      if (before) draft.remove(before.key)
      await deliver(draft, toPlace, to.lane, {
        key,
        session: to.session,
        text: words,
        after: to.entries.at(-1)?.id ?? 0,
        state: 'sending',
        ...(to.lead === 'ultimate' && !forwarded ? {} : { followed: true as const }),
        ...(forwarded ? { forwarded } : {}),
      })
    } catch (error) {
      if (kept()) setSent({ key, state: 'unknown' })
      else {
        setSent(undefined)
        setTarget(undefined)
        setProblem(whyFailed(error))
      }
      return
    } finally {
      isPressed = false
    }
    const now = kept()
    setSent({ key, state: now?.state ?? 'sent' })
    if (now?.state !== 'refused' && now?.state !== 'withdrawn') return
    setTarget(undefined)
    setProblem(`Not sent. ${now.reason ?? ''}`.trim())
  }
  const isSending = () => sent()?.state === 'sending'
  const hasEdits = () => !!note().trim() || (edited() !== undefined && edited() !== suggested())
  const over = () => {
    const state = sent()?.state
    if (state === 'unknown') return `Not confirmed. Look in ${chosen()?.name ?? 'its chat'}.`
    return state === 'sent' || state === 'queued' || state === 'read'
      ? `Sent to ${chosen()?.name ?? 'the lane'}.`
      : undefined
  }
  const lanesNote = () => {
    if (!offered()) return lanes.error()?.message ?? 'Reading the lanes…'
    return offered()!.length ? 'Choose a lane' : 'No other lane here'
  }
  const keyboard = useKeyboardHeight()
  const leave = () => {
    if (!isSending() && (over() || !hasEdits())) props.onClose()
  }
  useBackCloses(() => true, leave)
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) leave()
      }}
      open
    >
      <DialogContent
        backdropClass="bg-foreground/25"
        class="flex max-h-[85dvh] flex-col gap-3 overflow-y-auto overscroll-contain rounded-[16px] bg-card p-6 text-[13px] leading-[1.45] max-md:top-auto max-md:bottom-(--keyboard) max-md:max-h-[calc(92dvh-var(--keyboard))] max-md:max-w-full max-md:translate-y-0 max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:p-[18px] max-md:pb-[calc(1.125rem+env(safe-area-inset-bottom))] sm:max-w-[480px]"
        initialFocus="content"
        showCloseButton={false}
        style={{ '--keyboard': `${keyboard()}px` }}
      >
        <DialogTitle class="text-[16px] leading-[1.3] font-[610] tracking-[-0.3px]">
          {over() ?? 'Send to another lane'}
        </DialogTitle>
        <Show
          fallback={
            <div class="mt-3 flex justify-end gap-2 max-md:*:h-11 max-md:*:flex-1">
              <Button onClick={() => props.onClose()} variant="ghost">
                Close
              </Button>
              <Button
                onClick={() => {
                  props.onClose()
                  nav()?.open({ page: 'agent', lane: lane() }, place())
                }}
              >
                Open its chat
              </Button>
            </div>
          }
          when={!over()}
        >
          <div class="grid grid-cols-2 gap-2">
            <select
              aria-label="Project"
              class={choice}
              disabled={isSending()}
              onChange={(event) => {
                setPlace(event.currentTarget.value)
                void read({ place: event.currentTarget.value, lane: '' })
              }}
            >
              <For each={places.data()?.places ?? []} keyed={({ id }) => id}>
                {(item) => (
                  <option selected={item().id === place()} value={item().id}>
                    {item().title}
                  </option>
                )}
              </For>
            </select>
            <select
              aria-label="Lane"
              class={choice}
              disabled={isSending() || !offered()?.length}
              onChange={(event) => void read({ place: place(), lane: event.currentTarget.value })}
            >
              <option selected={!lane()} value="">
                {lanesNote()}
              </option>
              <For each={offered() ?? []} keyed={({ id }) => id}>
                {(item) => (
                  <option selected={item().id === lane()} value={item().id}>
                    {item().name}
                  </option>
                )}
              </For>
            </select>
          </div>
          <Show when={lane()}>
            <div class="min-h-5 text-[12px] text-muted-foreground">
              <Switch fallback="Reading its chat…">
                <Match when={problem()}>
                  {(reason) => (
                    <div class="flex items-center justify-between gap-3">
                      <p class="min-w-0 wrap-anywhere text-error" role="alert">
                        {reason()}
                      </p>
                      <Button
                        class="shrink-0 max-md:min-h-11"
                        onClick={() => void read({ place: place(), lane: lane() })}
                        size="sm"
                        variant="outline"
                      >
                        Check again
                      </Button>
                    </div>
                  )}
                </Match>
                <Match when={target()}>
                  {(session) => (
                    <p class="line-clamp-2 wrap-anywhere">
                      {leadNames[session().lead]} on {chosen()?.host}.{' '}
                      {lastSaid(session())
                        ? `Last there: ${lastSaid(session())}`
                        : 'Nothing has been said there yet.'}
                    </p>
                  )}
                </Match>
              </Switch>
            </div>
          </Show>
          <Show
            fallback={
              <textarea
                aria-label="Message"
                class={cn(box, 'h-56 min-h-24 max-md:h-30')}
                disabled={isSending()}
                onInput={(event) => setEdited(event.currentTarget.value)}
                value={text()}
              />
            }
            when={isForward()}
          >
            <blockquote class="max-h-40 shrink-0 overflow-y-auto border-l-2 border-(--cockpit-build) pl-3 text-[0.8125rem] leading-[1.5] wrap-anywhere whitespace-pre-wrap">
              {props.text.trim()}
            </blockquote>
            <textarea
              aria-label="Your note"
              class={cn(box, 'h-20 min-h-16')}
              disabled={isSending()}
              onInput={(event) => setNote(event.currentTarget.value)}
              placeholder="Add a note (optional)"
              value={note()}
            />
            <Show when={long()}>
              {(reason) => (
                <p class="text-[12px] text-error" role="alert">
                  {reason()}
                </p>
              )}
            </Show>
          </Show>
          <Show when={props.pictures}>
            {(count) => (
              <p class="text-[12px] text-muted-foreground">
                {plural(count(), 'picture')} won’t be sent.
              </p>
            )}
          </Show>
          <div class="mt-1 flex justify-end gap-2 max-md:*:h-11 max-md:*:flex-1">
            <Button disabled={isSending()} onClick={() => props.onClose()} variant="ghost">
              Cancel
            </Button>
            <Button
              disabled={isSending() || !target() || !text().trim() || !!long()}
              onClick={() => {
                const to = target()
                if (to) void send(to)
              }}
            >
              {isSending() ? 'Sending…' : 'Send'}
            </Button>
          </div>
        </Show>
      </DialogContent>
    </Dialog>
  )
}
