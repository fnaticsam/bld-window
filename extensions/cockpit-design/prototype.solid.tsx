import { ExternalLink, X } from '@lucide/solid'
import { cn } from 'cn'
import type { JSX } from '@solidjs/web'
import { createEffect, createSignal, flush, For, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { api, errorMessage, useBackCloses } from '@/sdk/solid'
import { viewport } from '../../web/src/sdk/viewport.ts'
import { framed } from './frame.shared.ts'
import { keepPage, openedPage } from './opened.web.ts'
import type { SavedPage } from './opened.web.ts'
import { Bar, dayName, Quiet, selectClass, Status, TextButton, Waiting } from './parts.solid.tsx'
import { PrototypePageAction } from './refs.ts'
import type { Prototype, PrototypeVersion } from './refs.ts'

type Width = 'phone' | 'desktop'
type Loaded = SavedPage | { state: 'missing'; reason: string } | { state: 'failed'; reason: string }

const screens = {
  phone: { width: 390, height: 760 },
  desktop: { width: 1200, height: 760 },
}

function Screen(props: { html: string; title: string; width: Width; full: boolean }) {
  const [box, setBox] = createSignal({ width: 0, height: 0 })
  let stage: HTMLDivElement | undefined
  onSettled(() => {
    const observer = new ResizeObserver(([entry]) =>
      setBox({ width: entry.contentRect.width, height: entry.contentRect.height }),
    )
    if (stage) observer.observe(stage)
    return () => observer.disconnect()
  })
  const shape = () => {
    const { width, height } = screens[props.width]
    const room = box()
    if (!room.width || !room.height) return { width, height, scale: 1 }
    if (!props.full)
      return { width, height, scale: Math.min(1, room.width / width, room.height / height) }
    if (props.width === 'phone')
      return { width: Math.min(width, room.width), height: room.height, scale: 1 }
    const scale = Math.min(1, room.width / width)
    return { width: room.width / scale, height: room.height / scale, scale }
  }
  return (
    <div class="relative size-full overflow-hidden" ref={(element) => (stage = element)}>
      <div
        class={cn(
          'pointer-events-auto absolute top-1/2 left-1/2 overflow-hidden bg-white',
          !props.full && 'shadow-lg ring-1 ring-foreground/15',
          !props.full && (props.width === 'phone' ? 'rounded-[26px]' : 'rounded-xl'),
        )}
        style={{
          width: `${shape().width}px`,
          height: `${shape().height}px`,
          transform: `translate(-50%, -50%) scale(${shape().scale})`,
        }}
      >
        <iframe
          allow=""
          class="block size-full border-0"
          referrerpolicy="no-referrer"
          sandbox="allow-scripts"
          srcdoc={framed(props.html)}
          title={props.title}
        />
      </div>
    </div>
  )
}

const shortName = (version: PrototypeVersion) => /^(v\d+)\s+(.*)$/.exec(version.label)

function Sizes(props: { width: Width; choose: (width: Width) => void; class: string }) {
  return (
    <SegmentedControl<Width>
      aria-label="Size"
      bind={[() => props.width, (width) => props.choose(width)]}
      class={cn('rounded-[11px] bg-muted p-[3px]', props.class)}
    >
      <For
        each={[
          { value: 'phone', name: 'Phone' },
          { value: 'desktop', name: 'Desktop' },
        ]}
      >
        {(item) => (
          <SegmentedControlItem
            class="h-7 flex-1 justify-center rounded-lg font-sans text-[0.75rem] data-checked:bg-popover data-checked:font-semibold max-md:relative max-md:h-10 max-md:after:absolute max-md:after:-inset-y-0.5 max-md:after:inset-x-0"
            value={item.value}
          >
            {item.name}
          </SegmentedControlItem>
        )}
      </For>
    </SegmentedControl>
  )
}

function History(props: {
  prototype: Prototype
  version: number
  choose: (n: number) => void
  sizes: JSX.Element
}) {
  const rounds = () =>
    props.prototype.versions.map((version, index) => ({ version, n: index + 1 })).toReversed()
  return (
    <section
      aria-label="History"
      class="w-[300px] shrink-0 overflow-y-auto border-l border-border/70 px-5 pt-[18px] pb-6 text-[0.8125rem] max-md:w-full max-md:border-l-0 max-md:p-4 max-md:pb-[calc(1rem+var(--cockpit-menu,0px))]"
    >
      {props.sizes}
      <p class="text-muted-foreground">{props.prototype.purpose}</p>
      <h2 class="mt-5 mb-1 text-[0.875rem] font-semibold">Versions</h2>
      <ol class="-mx-2.5">
        <For each={rounds()} keyed={(round) => round.n}>
          {(round) => {
            const name = () => shortName(round().version)
            return (
              <li>
                <Button
                  aria-current={round().n === props.version ? 'true' : undefined}
                  aria-label={`Open round ${round().n}: ${round().version.label}`}
                  class={cn(
                    'flex h-auto w-full items-baseline justify-start gap-2 rounded-[9px] px-2.5 py-2 text-left text-[0.8125rem] font-normal whitespace-normal hover:bg-accent/60 max-md:min-h-11',
                    round().n === props.version && 'bg-popover hover:bg-popover',
                  )}
                  onClick={() => props.choose(round().n)}
                  size={null}
                  variant={null}
                >
                  <Show when={name()}>
                    {(parts) => <b class="w-6 shrink-0 font-semibold">{parts()[1]}</b>}
                  </Show>
                  <span class="min-w-0 flex-1 break-words">
                    {name()?.[2] ?? round().version.label}
                    <Show when={round().version.page === 'missing'}>
                      <small class="block text-[0.75rem] text-muted-foreground">No page</small>
                    </Show>
                  </span>
                  <small class="shrink-0 text-[0.75rem] text-muted-foreground tabular-nums">
                    {dayName(round().version.date)}
                  </small>
                </Button>
              </li>
            )
          }}
        </For>
      </ol>
      <h2 class="mt-5 mb-1 text-[0.875rem] font-semibold">Status</h2>
      <Status status={props.prototype.status} />
      <p class="mt-1 text-muted-foreground">
        {props.prototype.evidence || 'The record gives no reason.'}
      </p>
      <Show when={props.prototype.built}>
        <h2 class="mt-5 mb-1 text-[0.875rem] font-semibold">Built from it</h2>
        <p class="text-muted-foreground">{props.prototype.built}</p>
      </Show>
    </section>
  )
}

function Published(props: { link: string }) {
  return (
    <a
      class="inline-flex items-center gap-1.5 font-semibold text-brand max-md:min-h-11"
      href={props.link}
      rel="noopener noreferrer"
      target="_blank"
    >
      Open on claude.ai <ExternalLink aria-hidden="true" class="size-3.5" />
    </a>
  )
}

export function PrototypePage(props: {
  prototype: Prototype
  version: number
  choose: (version: number) => void
  back: () => void
}) {
  const phone = viewport() === 'phone'
  const [width, setWidth] = createSignal<Width>(phone ? 'phone' : 'desktop')
  const [history, setHistory] = createSignal(!phone)
  const [full, setFull] = createSignal(false)
  const [attempt, setAttempt] = createSignal(0)
  const [loaded, setLoaded] = createSignal<Loaded>()
  const version = (): PrototypeVersion | undefined => props.prototype.versions[props.version - 1]
  const link = () => version()?.link ?? props.prototype.link
  let dialog: HTMLDialogElement | undefined
  let opener: HTMLElement | undefined
  let closer: HTMLElement | undefined

  createEffect(
    () => ({ id: props.prototype.id, version: props.version, attempt: attempt() }),
    ({ id, version: number }) => {
      const stop = new AbortController()
      const key = JSON.stringify([id, number, phone])
      const kept = openedPage(key)
      setLoaded(kept)
      api
        .action(
          PrototypePageAction,
          { id, version: number, phone, known: kept?.tag },
          { signal: stop.signal },
        )
        .then(
          (page) => {
            if (page.state === 'same') return
            if (page.state === 'saved') keepPage(key, page)
            setLoaded(page)
          },
          (error: unknown) => {
            if (stop.signal.aborted) return
            const reason = errorMessage(error)
            setLoaded(
              kept
                ? { ...kept, from: `${kept.from}. Not checked again: ${reason}` }
                : { state: 'failed', reason },
            )
          },
        )
      return () => stop.abort()
    },
  )

  const enter = () => {
    if (phone) setHistory(false)
    flush()
    dialog?.removeAttribute('open')
    dialog?.showModal()
    setFull(true)
    flush()
    closer?.focus()
  }
  const leave = () => {
    if (!full()) return
    setFull(false)
    dialog?.show()
    opener?.focus()
  }
  useBackCloses(full, () => dialog?.close())

  return (
    <>
      <Bar back={() => props.back()} title={props.prototype.title}>
        <span class="flex max-md:pr-2">
          <Status status={props.prototype.status} />
        </span>
      </Bar>
      <div class="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-border/70 px-[18px] py-2.5 max-md:gap-2 max-md:px-4 max-md:py-2">
        <Show when={!phone}>
          <Sizes choose={setWidth} class="w-[180px]" width={width()} />
        </Show>
        <select
          aria-label="Version"
          class={cn(selectClass, 'max-w-60 max-md:hidden')}
          onChange={(event) => props.choose(Number(event.currentTarget.value))}
          value={String(props.version)}
        >
          <For
            each={props.prototype.versions
              .map((item, index) => ({ item, n: index + 1 }))
              .toReversed()}
            keyed={(row) => row.n}
          >
            {(row) => (
              <option selected={row().n === props.version} value={String(row().n)}>
                {row().item.label}
                {row().n === props.prototype.versions.length ? ', latest' : ''}
              </option>
            )}
          </For>
        </select>
        <span class="ml-auto max-md:hidden" />
        <Toggle
          bind={[history, setHistory]}
          class="text-[0.75rem] max-md:h-11 max-md:flex-1"
          variant="outline"
        >
          History
        </Toggle>
        <Button
          class="text-[0.75rem] max-md:h-11 max-md:flex-1"
          disabled={loaded()?.state !== 'saved'}
          onClick={enter}
          ref={(element: HTMLElement) => (opener = element)}
          variant="outline"
        >
          Full screen
        </Button>
      </div>
      <div class="flex min-h-0 flex-1">
        <div
          class={cn(
            'relative isolate flex min-w-0 flex-1 flex-col pb-(--cockpit-menu,0px)',
            history() && 'max-md:hidden',
          )}
        >
          <Show
            when={((page) => (page?.state === 'saved' ? page : undefined))(loaded())}
            fallback={
              <div class="grid flex-1 place-items-center p-6 text-center">
                <Show
                  when={((page) => (page && page.state !== 'saved' ? page : undefined))(loaded())}
                  fallback={
                    <Waiting
                      class="h-full max-h-[560px] w-full max-w-3xl rounded-xl"
                      label="Loading the page"
                    />
                  }
                >
                  {(page) => (
                    <div class="max-w-md text-[0.8125rem]">
                      <Quiet alert={page().state === 'failed'}>{page().reason}</Quiet>
                      <div class="mt-3 flex justify-center gap-4">
                        <Show when={page().state === 'failed'}>
                          <TextButton onClick={() => setAttempt((count) => count + 1)}>
                            Try again
                          </TextButton>
                        </Show>
                        <Show when={link()}>{(address) => <Published link={address()} />}</Show>
                      </div>
                    </div>
                  )}
                </Show>
              </div>
            }
          >
            {(page) => (
              <>
                <dialog
                  aria-label={props.prototype.title}
                  class={cn(
                    'm-0 flex min-h-0 flex-1 flex-col border-0 p-0 text-foreground',
                    full()
                      ? 'fixed inset-0 h-dvh max-h-none w-screen max-w-none bg-background'
                      : 'static w-full bg-transparent max-md:pointer-events-none',
                  )}
                  onClose={leave}
                  onKeyDown={(event) => event.key === 'Escape' && full() && event.stopPropagation()}
                  open
                  ref={(element) => (dialog = element)}
                >
                  <Show when={full()}>
                    <div class="flex min-h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-border/70 bg-sidebar pt-[env(safe-area-inset-top)] pr-2.5 pl-5">
                      <b class="min-w-0 truncate text-[0.8125rem] font-semibold">
                        {props.prototype.title}
                      </b>
                      <span class="min-w-0 truncate text-[0.75rem] text-muted-foreground">
                        {version()?.label}
                      </span>
                      <Button
                        aria-label="Close full screen"
                        class="ml-auto size-11"
                        onClick={() => dialog?.close()}
                        ref={(element: HTMLElement) => (closer = element)}
                        size={null}
                        variant="ghost"
                      >
                        <X />
                      </Button>
                    </div>
                  </Show>
                  <div class={cn('min-h-0 flex-1', !full() && 'p-[18px] max-md:p-3')}>
                    <Screen
                      full={full()}
                      html={page().html}
                      title={`${props.prototype.title}, ${version()?.label}`}
                      width={width()}
                    />
                  </div>
                </dialog>
                <Button
                  aria-hidden="true"
                  class="absolute inset-0 -z-1 rounded-none md:hidden"
                  onClick={enter}
                  size={null}
                  tabindex={-1}
                  variant={null}
                />
                <p class="max-md:pointer-events-none shrink-0 px-4 pb-2.5 text-center text-[0.6875rem] break-words max-md:text-[0.75rem] text-muted-foreground">
                  {page().from}
                  <Show when={props.version < props.prototype.versions.length}>
                    . There is a later round: {props.prototype.versions.at(-1)?.label}
                  </Show>
                </p>
              </>
            )}
          </Show>
        </div>
        <Show when={history()}>
          <History
            choose={(number) => {
              props.choose(number)
              if (phone) setHistory(false)
            }}
            prototype={props.prototype}
            sizes={
              <Show when={phone}>
                <Sizes
                  choose={(chosen) => {
                    setWidth(chosen)
                    setHistory(false)
                  }}
                  class="mb-4"
                  width={width()}
                />
              </Show>
            }
            version={props.version}
          />
        </Show>
      </div>
    </>
  )
}
