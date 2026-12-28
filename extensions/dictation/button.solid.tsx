import type { ConversationId } from '@earendil-works/pi-durable'
import { LoaderCircle, Mic, Square, X } from '@lucide/solid'
import { Portal } from '@solidjs/web'
import { createEffect, createSignal, createUniqueId, onCleanup, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, errorMessage, events, ROOT, useAction, useEvent, useNow } from '@/sdk/solid'
import type { Dictation } from '@/sdk/solid'
import { inProcess } from '../../lib/errors.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import { base64, capture, MIN_SPOKEN_SECONDS, unsupported } from './capture.web.ts'
import { startCue, stopCue } from '../../lib/cues.web.ts'
import type { Sink, Take } from './capture.web.ts'
import { SegmentAction, StatusAction } from './refs.ts'
import { discard, recordingAt, showsAt, writeDown } from './recordings.web.ts'
import type { Insert } from './recordings.web.ts'
import { boxFor, pauseMs, registerBox, soundCues, streamingOn, talkMode } from './routing.solid.tsx'
import { DictationSettings } from './settings.solid.tsx'
import { createStreaming } from './streaming.web.ts'
import { createTalk } from './talk.web.ts'

const tapArea =
  'pointer-coarse:relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1'
const buttonSize = `size-6 rounded-md pointer-coarse:size-9 ${tapArea}`
const stopSize = `size-6 rounded-md pointer-coarse:size-9 ${tapArea} pointer-fine:group-data-minimal/keel:size-5`
const keepEditorFocus = (event: PointerEvent) => event.preventDefault()

type DictationProps = NonNullable<typeof Dictation.input>

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function VoiceButton(props: DictationProps) {
  const id = () => props.conversation
  const status = useAction(StatusAction, null, { conversation: ROOT })
  useEvent('secrets:changed', () => void status.refetch())
  const unavailable = unsupported()
  const missingKey = () => {
    const data = status.data()
    return data?.available === false ? data.reason : undefined
  }
  const blocked = () => unavailable ?? (props.sink ? undefined : missingKey())
  const ownPlace = createUniqueId()
  const place = () => props.place ?? ownPlace
  const recorded = () => recordingAt(place())
  const transcribing = () => recorded()?.failed === false
  const [error, setError] = createSignal<string>()
  const busy = () => !!recorded() || (!props.sink && status.loading())
  let row!: HTMLDivElement
  let box: Element | undefined
  let lifetime = new AbortController()
  let pending:
    | { conversation: ConversationId; insert: Insert; place: string; source: string }
    | undefined
  const defaultSink: Sink = {
    get signal() {
      return lifetime.signal
    },
    start() {
      pending = { conversation: id() ?? ROOT, insert: props.insert, place: place(), source: 'app' }
      setError(undefined)
    },
    recording() {
      if (soundCues()) startCue()
    },
    cancel() {
      pending = undefined
      streaming.end()
    },
    error: setError,
    async finish({ blob, seconds }) {
      const take = pending
      pending = undefined
      if (soundCues()) stopCue()
      if (!take) return streaming.end()
      if (seconds < MIN_SPOKEN_SECONDS) {
        streaming.end()
        setError('Too short to transcribe')
      } else if (blob.size) {
        const heard = await writeDown(take.place, { ...take, blob })
        streaming.end()
        if (heard === '') setError('No speech heard')
      } else streaming.end()
    },
  }
  const sink = () => props.sink ?? defaultSink
  const streaming = createStreaming(capture, {
    sink,
    on: streamingOn,
    pauseMs,
    mine: () => !box || boxFor(sink())?.root === box,
    preview: (words) => props.preview(words),
    endsOnStop: () => !!props.sink,
    failed: (failure) => setError(errorMessage(failure)),
    segment: async (take, index, audio) => {
      const args = { take, index, audio: await base64(audio) }
      return (await api.action(SegmentAction, args, { conversationId: id() ?? ROOT })).text
    },
  })
  onCleanup(() => streaming.dispose())
  createEffect(sink, (current) => {
    const owner = streaming.owner()
    if (owner && owner !== current) streaming.end()
  })
  const take = () => capture.take(sink())
  const recording = () => capture.capturing(sink())
  const now = useNow(250, recording)

  createEffect(
    () => [id(), sink()] as const,
    ([, owner]) => {
      if (lifetime.signal.aborted) lifetime = new AbortController()
      return () => {
        const held = capture.take(owner)
        if (owner === defaultSink && !held) return
        if (owner === defaultSink && capture.capturing(owner))
          return inProcess('the recording lives and ends with this page', held!.release())
        lifetime.abort()
        pending = undefined
      }
    },
  )
  createEffect(place, (shown) => showsAt(shown, (text) => props.insert(text)))
  createEffect(
    () => [recording() || transcribing(), props.busy] as const,
    ([isBusy, tell]) => {
      tell?.(isBusy)
    },
  )
  createEffect(
    () => [recording(), props.level, sink()] as const,
    ([active, level, owner]) => {
      if (!active) return undefined
      level(0)
      const unsubscribe = capture.onLevel(() => {
        if (capture.capturing(owner)) level(capture.levels().at(-1) ?? 0)
      })
      return () => {
        unsubscribe()
        level(undefined)
      }
    },
  )
  createEffect(error, (message) =>
    message ? deadline(8000, () => setError(undefined)) : undefined,
  )

  function ready() {
    if (busy() || pending) return false
    if (unavailable) setError(unavailable)
    else if (!props.sink && missingKey()) {
      setError(missingKey())
      events.emit('secrets:open', { name: 'OPENAI_API_KEY' })
    } else return true
    return false
  }

  onSettled(() => {
    const root = row.closest('[data-ui="prompt-box"]')
    if (!root) return undefined
    box = root
    const typed = (event: Event) => {
      if (event.target instanceof HTMLTextAreaElement && !props.sink && streaming.streaming())
        void take()?.release()
    }
    root.addEventListener('input', typed)
    const unregister = registerBox({
      root,
      get sink() {
        return sink()
      },
      ready,
    })
    return () => {
      root.removeEventListener('input', typed)
      unregister()
    }
  })

  function pressMic() {
    return !capture.talking() && ready() ? capture.press(sink()) : undefined
  }

  async function release(owner: Take | undefined, source: string) {
    if (!owner?.active()) return
    if (pending) pending.source = source
    await owner.release()
  }

  let pointer: number | undefined
  let pointerTake: Take | undefined
  const touch = createTalk({
    tap: () => talkMode() === 'tap',
    talking: () => pointerTake?.active() ?? false,
    press: async () => {
      pointerTake = pressMic()
      await pointerTake?.started
    },
    release: () => release(pointerTake, 'person'),
    cancel: async () => pointerTake?.cancel(),
    overCancel: (event) =>
      row.contains(
        document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest('[data-dictation-cancel]') ?? null,
      ),
  })
  const startTouch = (event: PointerEvent) => {
    keepEditorFocus(event)
    if (
      (event.pointerType !== 'touch' && event.pointerType !== 'pen') ||
      pointer !== undefined ||
      busy()
    )
      return
    pointer = event.pointerId
    row.setPointerCapture(pointer)
    touch.pointer.onPointerDown(event)
  }
  const stopTouch = (event: PointerEvent) => {
    if (event.pointerId !== pointer) return
    pointer = undefined
    if (event.type === 'pointerup') touch.pointer.onPointerUp(event)
    else touch.pointer.onPointerCancel(event)
  }

  const problem = () => recorded()?.failed || error()
  const again = () => writeDown(place(), recorded()!)
  const notice = () => (
    <div class="flex min-w-0 flex-1 items-center gap-1 pt-1 text-[0.75rem] leading-tight">
      <span class="min-w-0 flex-1 wrap-anywhere text-error" role="alert">
        {problem()}
      </span>
      <Show when={recorded()?.failed}>
        <Button
          aria-label={`Try again: write down what you said into ${props.name}`}
          class="min-h-7 px-1.5 text-[0.75rem] text-brand pointer-coarse:min-h-11"
          onClick={again}
          onPointerDown={keepEditorFocus}
          size={null}
          variant="ghost"
        >
          Try again
        </Button>
        <Button
          aria-label={`Delete the recording for ${props.name}`}
          class={`${buttonSize} text-muted-foreground`}
          onClick={() => discard(place())}
          onPointerDown={keepEditorFocus}
          size={null}
          title="Delete the recording"
          variant="ghost"
        >
          <X class="size-3.5" />
        </Button>
      </Show>
    </div>
  )

  return (
    <div
      class="flex min-w-0 shrink items-center gap-1"
      onLostPointerCapture={stopTouch}
      onPointerCancel={stopTouch}
      onPointerUp={stopTouch}
      ref={row}
    >
      <Show when={problem()}>
        <Show when={props.notices} fallback={notice()}>
          {(mount) => <Portal mount={mount()}>{notice()}</Portal>}
        </Show>
      </Show>
      <Show
        when={recording()}
        fallback={
          <>
            <Show when={transcribing()}>
              <span class="shrink-0 font-mono text-[0.75rem] text-muted-foreground">
                transcribing…
              </span>
            </Show>
            <Button
              aria-label={`Dictate into ${props.name}${blocked() ? `: ${blocked()}` : ''}`}
              class={`${buttonSize} touch-none text-muted-foreground data-[voice=blocked]:opacity-50 data-[voice=blocked]:hover:bg-transparent data-[voice=blocked]:hover:text-muted-foreground`}
              data-voice={blocked() ? 'blocked' : transcribing() ? 'transcribing' : 'idle'}
              disabled={busy()}
              focusableWhenDisabled
              onClick={(event, details) => {
                if (
                  event instanceof PointerEvent &&
                  (event.pointerType === 'touch' || event.pointerType === 'pen')
                )
                  return undefined
                const owner = take()
                return owner ? release(owner, details.source) : pressMic()?.started
              }}
              onPointerDown={startTouch}
              size={null}
              title={
                blocked() ??
                (talkMode() === 'hold'
                  ? 'Voice input: click to toggle, or touch and hold'
                  : 'Voice input: click or tap to toggle')
              }
              variant="ghost"
            >
              <Show when={transcribing()} fallback={<Mic class="size-3.5" />}>
                <LoaderCircle class="size-3.5 motion-safe:animate-spin" />
              </Show>
            </Button>
            <DictationSettings name={props.name} />
          </>
        }
      >
        <>
          <Button
            aria-label={`Cancel dictation into ${props.name}`}
            class={`${buttonSize} text-muted-foreground`}
            data-dictation-cancel
            onClick={() => take()?.cancel()}
            onPointerDown={keepEditorFocus}
            size={null}
            title="Cancel"
            variant="ghost"
          >
            <X class="size-3.5" />
          </Button>
          <span class="flex h-6 items-center gap-1.5 rounded-md bg-error/10 px-2 font-mono text-[0.75rem] text-error tabular-nums pointer-coarse:h-9 pointer-fine:group-data-minimal/keel:h-5">
            <span class="size-1.5 rounded-full bg-error motion-safe:animate-pulse" />
            {clock(now() - (capture.since() ?? now()))}
          </span>
          <Button
            aria-label={
              props.sink
                ? `Stop recording for ${props.name}`
                : `Stop and transcribe into ${props.name}`
            }
            class={`${stopSize} bg-error text-white hover:bg-error/90`}
            onClick={(_event, details) => release(take(), details.source)}
            onPointerDown={keepEditorFocus}
            size={null}
            title={props.sink ? 'Stop recording' : 'Stop and transcribe'}
            variant={null}
          >
            <Square class="size-2.5 fill-current" />
          </Button>
        </>
      </Show>
    </div>
  )
}
