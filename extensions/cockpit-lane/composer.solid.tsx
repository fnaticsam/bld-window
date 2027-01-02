import { ArrowUp, ChevronRight } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from 'solid-js'
import type { ComponentProps } from 'solid-js'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { Button } from '@/components/ui/button.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import {
  api,
  column,
  cn,
  keepLast,
  PromptBox,
  renderEntry,
  ROOT,
  useAction,
  useConnection,
  UserText,
} from '@/sdk/solid'
import { inProcess } from '../../lib/errors.shared.ts'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import type { Lane } from '../cockpit/refs.ts'
import { ageOf, isOld, laneState, whyFailed } from '../cockpit/ui.solid.tsx'
import { useScans } from '../cockpit-confirm/ui.solid.tsx'
import { ApproveMessage, AsApproval } from './approval.solid.tsx'
import { mostFiles } from './attach.shared.ts'
import { dropRemoved, laneFilesUntil, partsOf } from './attach.web.ts'
import { takesMessages, takesNotes, tooLong } from './messages.shared.ts'
import { press, pressed, ReceiptEntry } from './drafts.web.ts'
import type { useDraft, Outgoing } from './drafts.web.ts'
import { countIn, helpers, leadNames } from './names.web.ts'
import { isPush, pushPrompt } from './push.shared.ts'
import { PushButton, Pushed, pushHeld } from './push.solid.tsx'
import { CheckMessageAction, ReceiptsAction, SendAction } from './refs.ts'
import type { Category, Forwarded, Session } from './refs.ts'

type Draft = ReturnType<typeof useDraft>

const waits: Record<Session['lead'], string> = {
  claude: 'Queued until its next step',
  codex: 'Queued until this turn ends',
  gemini: 'Queued until the turn ends or the next prompt',
  ultimate: 'Queued',
}
const receipts: Record<Outgoing['state'], string> = {
  sending: 'Sending…',
  sent: 'Sent',
  read: 'Read',
  queued: 'Queued',
  withdrawn: 'Not delivered.',
  refused: 'Not sent.',
  unknown: 'Not confirmed.',
}
const receiptClass = 'text-[0.75rem] text-muted-foreground'
const bubbleClass =
  'w-fit max-w-[83%] rounded-[17px] border bg-card px-4 py-2.5 text-[0.875rem] [overflow-wrap:anywhere] whitespace-pre-wrap'
const Said = (props: { text: string }) => (
  <div class={bubbleClass}>
    <Show when={partsOf(props.text).files.length} fallback={props.text}>
      <UserText text={props.text} />
    </Show>
  </div>
)
const PassedOn = (props: { text: string; from: NonNullable<Outgoing['forwarded']> }) => (
  <div class={bubbleClass}>
    <span class={cn(receiptClass, 'block')}>From {props.from.name}</span>
    <span class="block border-l-2 border-(--cockpit-build) pl-2.5">{props.text}</span>
    <Show when={props.from.note}>{(note) => <span class="mt-1.5 block">{note()}</span>}</Show>
  </div>
)
const settled = new Set<Outgoing['state']>(['read', 'withdrawn', 'refused'])

export function deliver(
  draft: Draft,
  place: string,
  lane: string,
  item: Outgoing,
  replaces?: string,
) {
  try {
    draft.start({ ...item, at: Date.now(), state: 'sending', reason: undefined }, replaces)
  } catch (error) {
    throw new Error(
      `Not sent. This browser could not store it first, so free some of its storage and try again. ${whyFailed(error)}`,
      { cause: error },
    )
  }
  return sendStarted(draft, place, lane, item)
}

const sourceOf = ({ name: _name, ...source }: NonNullable<Outgoing['forwarded']>): Forwarded =>
  source

async function sendStarted(draft: Draft, place: string, lane: string, item: Outgoing) {
  press(item.key, true)
  const { session, key, forwarded } = item
  const { text, files } = forwarded ? { text: item.text, files: [] } : partsOf(item.text)
  try {
    const receipt = await api.action(
      SendAction,
      {
        place,
        lane,
        session,
        key,
        text,
        ...(files.length ? { files } : {}),
        ...(item.thread ? { thread: true } : {}),
        ...(forwarded ? { forwarded: sourceOf(forwarded) } : {}),
      },
      { conversationId: ROOT, timeoutMs: item.followed ? 45_000 : 5 * 60_000 },
    )
    draft.settle(key, receipt)
    return receipt.thread
  } catch (error) {
    draft.settle(key, { state: 'unknown', reason: whyFailed(error) })
    return undefined
  } finally {
    press(key, false)
  }
}

export const ReceiptLine = renderEntry(ReceiptEntry, (props) => (
  <p class={cn(receiptClass, '-mt-2 text-right')} data-receipt={props.entry.data.words}>
    {props.entry.data.words}
  </p>
))

export function Follow(props: { draft: Draft }) {
  const keys = createMemo(() =>
    props.draft
      .kept()
      .outgoing.filter(
        ({ followed, state, key }) => followed && !settled.has(state) && !pressed().has(key),
      )
      .map(({ key }) => key)
      .slice(-20),
  )
  return (
    <Show when={keys().length > 0}>
      <Following draft={props.draft} keys={keys()} />
    </Show>
  )
}

function Following(props: { draft: Draft; keys: string[] }) {
  const read = useAction(ReceiptsAction, () => ({ keys: props.keys }), {
    conversation: ROOT,
    onError: keepLast,
    every: 4000,
  })
  const news = createMemo(() =>
    props.draft.kept().outgoing.flatMap((item) => {
      const { key, state } = item
      const receipt = read.data()?.receipts[key]
      return receipt && receipt.state !== state && !settled.has(state) && !pressed().has(key)
        ? [{ item, receipt }]
        : []
    }),
  )
  createEffect(news, (changes) => {
    const { draft } = props
    for (const { item, receipt } of changes) draft.settle(item.key, receipt)
  })
  return null
}

export function Outbox(props: {
  draft: Draft
  place: string
  lane: string
  lead: Session['lead']
  session: string
  sending: Session['sending']
  waits: boolean
  onCheck: () => Promise<unknown>
  onThread: (id: number) => void
}) {
  const canWrite = () => props.sending.state !== 'unavailable'
  const whyNot = () => (props.sending.state === 'unavailable' ? props.sending.reason : undefined)
  const isGone = (item: Outgoing) =>
    item.session !== props.session ||
    (props.sending.state === 'unavailable' && !!props.sending.ended)
  const hasEnded = (item: Outgoing) =>
    props.lead !== 'ultimate' && item.state === 'queued' && isGone(item)
  const isOver = (item: Outgoing) =>
    item.state === 'refused' || item.state === 'withdrawn' || hasEnded(item)
  const words = (item: Outgoing) => {
    if (hasEnded(item)) return 'That session ended before it took this.'
    return item.state === 'queued'
      ? `${waits[props.lead]}${item.approved ? ' · Approved' : ''}`
      : [
          item.state !== 'sent'
            ? receipts[item.state]
            : item.thread
              ? 'Thread started'
              : props.waits
                ? 'Not read yet'
                : receipts.sent,
          item.reason === whyNot() ? '' : item.reason,
        ]
          .filter(Boolean)
          .join(' ')
  }
  const again = (item: Outgoing) =>
    deliver(
      props.draft,
      props.place,
      props.lane,
      { ...item, key: crypto.randomUUID(), id: undefined },
      item.key,
    )
  const check = async (item: Outgoing) => {
    const { key, thread, at } = item
    const { draft, onCheck } = props
    const unsure = (reason: string) => draft.settle(key, { state: 'unknown', reason })
    if (!thread) await onCheck()
    try {
      const receipt = await api.action(
        CheckMessageAction,
        { key, age: ageOf(at) },
        { conversationId: ROOT },
      )
      if (receipt.state === 'refused' || receipt.thread !== undefined) draft.settle(key, receipt)
      else if (receipt.state === 'sending')
        unsure('It is still on its way. Check again in a moment.')
      else if (thread)
        unsure('Ultimate never confirmed it. Look for it under @ultimate before sending it again.')
    } catch (error) {
      unsure(`It could not be checked. ${whyFailed(error)}`)
    }
  }
  const connection = useConnection()
  createEffect(
    () => connection().status === 'open',
    (isOpen, wasOpen) => {
      if (!isOpen || wasOpen !== false) return
      for (const item of untrack(waiting))
        if (item.state === 'unknown')
          inProcess('the message on screen says how the check ended', check(item))
    },
  )
  const [blocked, setBlocked] = createSignal<string>()
  const edit = (item: Outgoing) => setBlocked(props.draft.putBack(item) ? undefined : item.key)
  const waiting = () => props.draft.kept().outgoing.filter(({ shown }) => !shown)
  return (
    <>
      <For each={waiting()} keyed={(item) => item.key}>
        {(item) => (
          <div class="mt-3 flex flex-col items-end gap-1" data-receipt={item().state}>
            <Show
              fallback={
                <Show
                  fallback={<Said text={hideSecrets(item().text)} />}
                  when={isPush(item().text)}
                >
                  <Pushed />
                </Show>
              }
              when={item().forwarded}
            >
              {(from) => <PassedOn from={from()} text={hideSecrets(item().text)} />}
            </Show>
            <div
              aria-live="polite"
              class={cn(
                receiptClass,
                'flex max-w-full flex-wrap items-center justify-end gap-x-1.5',
                isOver(item()) && 'text-error',
                item().state === 'unknown' && 'text-warning',
              )}
            >
              <span class="text-right">{words(item())}</span>
              <Show when={item().started}>
                {(id) => (
                  <Button
                    class="min-h-7 px-1.5 text-brand max-md:min-h-11"
                    onClick={() => {
                      props.onThread(id())
                      props.draft.remove(item().key)
                    }}
                    size={null}
                    variant="ghost"
                  >
                    Open
                  </Button>
                )}
              </Show>
              <Show when={canWrite() && isOver(item()) && !item().approved && !isGone(item())}>
                <Button
                  aria-label={`Try sending again: ${hideSecrets(item().text).slice(0, 40)}`}
                  class="min-h-7 px-1.5 text-brand max-md:min-h-11"
                  onClick={() => again(item())}
                  size={null}
                  variant="ghost"
                >
                  Try again
                </Button>
              </Show>
              <Show when={item().state === 'unknown'}>
                <Button
                  aria-label={`${item().thread ? 'Check whether this thread started' : 'Check the chat for'}: ${hideSecrets(item().text).slice(0, 40)}`}
                  class="min-h-7 px-1.5 text-brand max-md:min-h-11"
                  onClick={() => check(item())}
                  size={null}
                  variant="ghost"
                >
                  Check
                </Button>
              </Show>
              <Show
                when={
                  canWrite() && !item().forwarded && (isOver(item()) || item().state === 'unknown')
                }
              >
                <Button
                  aria-label={`Back to the draft: ${hideSecrets(item().text).slice(0, 40)}`}
                  class="min-h-7 px-1.5 text-brand max-md:min-h-11"
                  onClick={() => edit(item())}
                  size={null}
                  variant="ghost"
                >
                  Edit
                </Button>
              </Show>
              <Show
                when={
                  (item().state === 'unknown' && (item().thread || item().forwarded)) ||
                  (isOver(item()) && item().forwarded)
                }
              >
                <Button
                  aria-label={`Dismiss: ${hideSecrets(item().text).slice(0, 40)}`}
                  class="min-h-7 px-1.5 text-muted-foreground max-md:min-h-11"
                  onClick={() => props.draft.remove(item().key)}
                  size={null}
                  variant="ghost"
                >
                  Dismiss
                </Button>
              </Show>
            </div>
            <Show when={blocked() === item().key && !props.draft.fits(item())}>
              <p class={cn(receiptClass, 'text-right')} role="alert">
                {item().thread
                  ? 'Your draft is for this chat, and this was for a new thread.'
                  : 'Your draft is for a new thread, and this was for this chat.'}{' '}
                Send or clear the draft first.
              </p>
            </Show>
          </div>
        )}
      </For>
      <Show when={!canWrite() && props.draft.kept().text}>
        {(text) => (
          <div class="mt-3 flex flex-col items-end gap-1">
            <Said text={text()} />
            <div class={receiptClass}>Draft, not sent</div>
          </div>
        )}
      </Show>
    </>
  )
}

function teamOf(lane: Lane) {
  const count = (amount: number, one: string) => `${amount} ${one}${amount === 1 ? '' : 's'}`
  if (!lane.workers) return undefined
  const workers = helpers(lane.workers)
  const running = countIn(workers, 'working')
  if (running) return `${count(running, 'worker')} running`
  if (workers.length) return count(workers.length, 'worker')
  return lane.prs?.length ? count(lane.prs.length, 'pull request') : undefined
}

function LaneBox(
  props: Omit<ComponentProps<typeof PromptBox>, 'accepts' | 'draft'> & { draft: Draft },
) {
  const { lose } = untrack(() => props.draft)
  const gone = new AbortController()
  onCleanup(() => gone.abort())
  const files = laneFilesUntil(gone.signal, lose)
  return <PromptBox {...props} accepts={{ images: false, files }} draft={undefined} />
}

export function Composer(props: {
  draft: Draft
  place: string
  lane: Lane
  session: Session
  newest: number
  said: EntryRecord | undefined
  inside: boolean | undefined
  saidAbove: string | undefined
  detailsOpen: boolean
  onDetails: () => void
  onThread: (id: number) => void
}) {
  const draft = () => props.draft.kept()
  let isGone = false
  onCleanup(() => {
    isGone = true
  })
  const canThread = () => props.session.lane === `ultimate:${props.place}`
  const asThread = () => canThread() && draft().thread === true
  const isInBar = () => !props.inside && !asThread() && props.session.lead !== 'ultimate'
  const elsewhere = () => {
    const { text, session } = draft()
    return !!text && session !== props.session.session
  }
  const reason = () => {
    const { sending } = props.session
    return sending.state === 'ready' ? undefined : sending.reason
  }
  const news = () => (reason() === props.saidAbove ? undefined : reason()) ?? unread()
  const unread = () =>
    props.session.lead === 'gemini'
      ? props.session.busy
        ? 'Your message arrives when this turn ends.'
        : 'Gemini is idle. Your message arrives with your next prompt in its terminal.'
      : props.session.waits && 'A message still waits here. It goes in with your next one.'
  const canWrite = () => props.session.sending.state !== 'unavailable'
  const mayWaitUnseen = () => {
    const { lead, busy, freshness } = props.session
    const chat = { lane: props.lane.id, busy, old: isOld(freshness) }
    return lead === 'codex' && laneState(props.lane, false, chat) === 'working'
  }
  const [uploading, setUploading] = createSignal(false)
  const [dictating, setDictating] = createSignal(false)
  const held = () => reason() ?? (elsewhere() ? 'Another session runs this chat now.' : undefined)
  const scans = useScans()
  const [approves, setApproves] = createSignal<Category>()
  const [approving, setApproving] = createSignal<{ item: Outgoing; approves: Category }>()
  const canApprove = () =>
    props.session.lead === 'claude' && (scans() === 'on' || approves() !== undefined)
  const outgoing = (text: string): Outgoing => ({
    key: crypto.randomUUID(),
    session: draft().session ?? props.session.session,
    text,
    after: props.newest,
    state: 'sending',
    ...(props.session.lead === 'ultimate' ? {} : { followed: true as const }),
  })
  const [pushFailed, setPushFailed] = createSignal<string>()
  const push = () => {
    setPushFailed(undefined)
    try {
      inProcess(
        'the message on screen says how it ended, also after a reload',
        deliver(props.draft, props.place, props.lane.id, outgoing(pushPrompt)),
      )
    } catch (error) {
      setPushFailed(whyFailed(error))
    }
  }
  const writePush = () => {
    if (!draft().text && !uploading() && !dictating())
      props.draft.write(pushPrompt, props.session.session)
  }
  const submit = async (text: string) => {
    const why = held()
    if (why) throw new Error(why)
    const { text: words, files } = partsOf(text)
    const long = tooLong(words)
    if (long) throw new Error(long)
    if (files.length > mostFiles) throw new Error(`Send at most ${mostFiles} files at once.`)
    if (files.length && approves())
      throw new Error('An approval takes no files. Remove them, or the mark.')
    const item: Outgoing = {
      ...outgoing(text),
      ...(asThread() ? { thread: true as const } : {}),
    }
    const category = approves()
    if (category) {
      setApproving({ item, approves: category })
      return
    }
    inProcess(
      'the message on screen says how it ended, also after a reload',
      deliver(props.draft, props.place, props.lane.id, item).then((started) => {
        if (started === undefined || isGone) return
        props.onThread(started)
        props.draft.remove(item.key)
      }),
    )
  }
  return (
    <div class={cn(column(), 'shrink-0 pt-1 pb-3.5 max-md:px-3')}>
      <div
        class={cn(
          'mb-1 flex min-h-7 items-center justify-between gap-3 pl-1 text-[0.75rem]',
          !news() && 'max-md:hidden',
        )}
      >
        <output class="min-w-0 text-muted-foreground">
          {news()}
          <Show when={mayWaitUnseen()}>
            {' '}
            If it waits for a permission, it can look as if it works.
          </Show>
        </output>
        <Show when={props.lane.state !== 'offline' && teamOf(props.lane)}>
          {(team) => (
            <Button
              aria-expanded={props.detailsOpen ? 'true' : 'false'}
              class="flex min-h-8 shrink-0 items-center gap-1 px-2 text-[0.75rem] font-normal text-muted-foreground max-md:hidden"
              onClick={() => props.onDetails()}
              size={null}
              variant="ghost"
            >
              {team()} <ChevronRight aria-hidden="true" class="size-3" />
            </Button>
          )}
        </Show>
      </div>
      <Show when={!reason() && elsewhere()}>
        <output class="mb-2 flex flex-wrap items-center justify-between gap-2 px-1 text-[0.75rem] text-warning">
          <span>Another session runs this chat now. Your draft was for the last one.</span>
          <Button
            class="max-md:min-h-11"
            onClick={() => props.draft.sendTo(props.session.session)}
            size="xs"
            variant="outline"
          >
            Use it here
          </Button>
        </output>
      </Show>
      <Show when={takesMessages(props.session.lead) && approving()}>
        {(asked) => (
          <ApproveMessage
            approves={asked().approves}
            draft={props.draft}
            item={asked().item}
            lane={props.lane}
            lead={props.session.lead}
            onClose={() => setApproving(undefined)}
            onSent={() => setApproves(undefined)}
            place={props.place}
          />
        )}
      </Show>
      <Show when={takesNotes(props.session.lead) && draft().lost}>
        {(names) => (
          <p class="mb-2 px-1 text-[0.75rem] break-words text-error" role="alert">
            Not attached: {names().join(', ')}. Attach {names().length === 1 ? 'it' : 'them'} again.
          </p>
        )}
      </Show>
      <Show when={pushFailed()}>
        {(why) => (
          <p class="mb-2 px-1 text-[0.75rem] break-words text-error" role="alert">
            {why()}
          </p>
        )}
      </Show>
      <Show when={takesNotes(props.session.lead) && (canWrite() || uploading() || dictating())}>
        <div class={canWrite() || dictating() ? 'contents' : 'hidden'}>
          <LaneBox
            draft={props.draft}
            lateWords={props.draft.lateWords(props.session.session)}
            onDictating={setDictating}
            onUploading={setUploading}
            actions={
              held() ? (
                <Button
                  aria-label={`Send to ${props.lane.name}`}
                  class="size-7 rounded-md pointer-coarse:size-9"
                  disabled
                  size={null}
                  title={held()}
                >
                  <ArrowUp class="size-4" />
                </Button>
              ) : undefined
            }
            name={props.lane.name}
            pageDrop
            onSubmit={({ text }) => submit(text)}
            onValue={(text) => {
              const before = draft().text
              props.draft.write(text, props.session.session)
              dropRemoved(before, text)
            }}
            placeholder={asThread() ? 'Start a thread…' : `Message ${props.lane.name}…`}
            sendButton={held() ? false : undefined}
            toolbar={
              <>
                <PushButton
                  class={approves() && 'max-md:hidden'}
                  held={held() ?? pushHeld(draft().outgoing, props.session, props.said)}
                  name={props.lane.name}
                  onPush={push}
                  onWrite={writePush}
                />
                <span
                  class={cn(
                    'truncate pl-1.5 text-[0.75rem] text-muted-foreground max-md:pl-0',
                    (canApprove() || dictating() || asThread()) && 'max-md:hidden',
                    isInBar() && 'md:hidden',
                  )}
                >
                  <Show when={!asThread()} fallback="Goes to a new thread">
                    Goes to {leadNames[props.session.lead]}
                    <span class="max-md:hidden"> on {props.lane.host}</span>
                  </Show>
                </span>
                <Show when={canThread()}>
                  <Toggle
                    bind={[asThread, (on) => props.draft.asThread(on)]}
                    class="min-h-7 shrink-0 px-1.5 text-[0.75rem] font-normal text-muted-foreground max-md:min-h-11"
                    size={null}
                  >
                    New thread
                  </Toggle>
                </Show>
                <Show when={canApprove()}>
                  <AsApproval onChange={setApproves} value={approves()} />
                </Show>
              </>
            }
            value={draft().text}
            wholeErrors
          />
        </div>
      </Show>
    </div>
  )
}
