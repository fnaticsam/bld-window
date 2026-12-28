import { X } from '@lucide/solid'
import {
  createEffect,
  createMemo,
  createSignal,
  mapArray,
  onSettled,
  Show,
  untrack,
} from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Button } from '@/components/ui/button.solid.tsx'
import { Switch } from '@/components/ui/switch.solid.tsx'
import {
  cn,
  errorMessage,
  keepLast,
  ROOT,
  showSurface,
  useAction,
  useConnection,
  useExternal,
  useProvided,
  useSurface,
} from '@/sdk/solid'
import { otherThan } from '../../lib/lane-name.shared.ts'
import { LanesAction, PlacesAction } from '../cockpit/refs.ts'
import { CockpitNavigation, LeadMark, WaitsDot } from '../cockpit/ui.solid.tsx'
import { openSettings } from '../settings/ui.solid.tsx'
import {
  blocked,
  hasPush,
  here,
  launch,
  sendTest,
  showCount,
  trouble,
  turnOff,
  turnOn,
} from './device.web.ts'
import { StateAction } from './refs.ts'
import type { Waits } from './refs.ts'
import { hrefFor, hrefOf, inboxOf, takeWaits } from './target.web.ts'

const OFFERED = 'cockpit-notify.offered'
const HIDDEN = 'cockpit-notify.no-device-hidden'
const useHere = () => useExternal(here.get, here.subscribe)

const useState = (every?: number) => {
  const device = useHere()
  return useAction(StateAction, () => ({ endpoint: device().endpoint }), {
    conversation: ROOT,
    onError: keepLast,
    every,
  })
}

function useOnScreen() {
  const surface = useSurface()
  const nav = useProvided(CockpitNavigation, () => null)
  const page = () => (surface() === 'cockpit' ? nav()?.page() : undefined)
  const isInbox = () => page()?.page === 'inbox'
  const agent = () => {
    const shown = page()
    return shown?.page === 'agent' && !shown.worker ? shown : undefined
  }
  const unnamed = createMemo(
    () => {
      const place = nav()?.place()
      return agent() && !agent()?.lane && place !== undefined ? [place] : []
    },
    { equals: (a, b) => a[0] === b[0] },
  )
  const mains = mapArray(unnamed, (place) =>
    useAction(LanesAction, { place }, { conversation: ROOT, onError: keepLast }),
  )
  const isKnown = () => {
    const [lanes] = mains()
    return !lanes || !!lanes.data() || !!lanes.error()
  }
  const isShown = ({ laneId }: Waits) => {
    if (isInbox()) return true
    const shown = agent()
    if (!shown || laneId === undefined) return false
    const main = mains()[0]?.data()?.main
    return laneId === (shown.lane ?? (main && 'lane' in main ? main.lane : undefined))
  }
  return { isInbox, isKnown, isShown, place: () => nav()?.place() }
}

const does = ({ kind, ranOut }: Waits) => {
  if (kind === 'ended') return 'has ended'
  if (kind === 'error') return ranOut ? 'ran out of Claude' : 'stopped on an error'
  return kind === 'approval' ? 'asks for approval' : 'asks'
}
const verb = ({ kind, lane, question }: Waits) => {
  if (lane) return 'Open'
  return kind === 'answer' && question ? 'Answer' : 'Look'
}

function Box(props: {
  item: Waits
  more: number
  place: string | undefined
  onOpen: () => void
  onMore: () => void
  onDismiss: () => void
}) {
  const project = () =>
    props.item.place === props.place ? '' : otherThan(props.item.name, props.item.project)
  return (
    <output
      data-not-kept
      data-ui="cockpit-notice"
      class="pointer-events-auto fixed top-[calc(env(safe-area-inset-top)+7.25rem)] right-4 z-40 block w-[340px] rounded-[14px] border bg-popover text-[13px] leading-[1.45] shadow-lg transition-[translate,opacity] duration-200 ease-out hover:border-foreground/30 max-md:inset-x-4 max-md:top-[calc(env(safe-area-inset-top)+3.75rem)] max-md:w-auto motion-reduce:transition-none motion-safe:starting:opacity-0 md:motion-safe:starting:translate-x-6 md:motion-safe:starting:-translate-y-2 max-md:motion-safe:starting:translate-y-2 md:[:root:has([data-ui=cockpit-details])_&]:right-[19.75rem] md:[:root:has([data-ui=cockpit-details][data-wide])_&]:right-[26rem] max-md:[:root:has([data-ui=cockpit-menu])_&]:top-auto max-md:[:root:has([data-ui=cockpit-menu])_&]:bottom-[calc(var(--cockpit-menu)+2px)]"
    >
      <div class="flex items-start gap-2.5 pt-3 pr-12 pl-3.5">
        <span class="relative mt-px shrink-0">
          <LeadMark
            class={cn('size-[18px]', !props.item.lead && 'text-muted-foreground')}
            lead={props.item.lead}
          />
          <WaitsDot class="absolute -top-1 -right-1" />
        </span>
        <p class="min-w-0 wrap-anywhere">
          <b class="font-semibold">{props.item.name}</b> {does(props.item)}
          <Show when={project()}>
            {(title) => <span class="text-muted-foreground"> in {title()}</span>}
          </Show>
        </p>
      </div>
      <Show when={props.item.text}>
        {(text) => <p class="mx-3.5 mt-1.5 line-clamp-2 font-[550] wrap-anywhere">{text()}</p>}
      </Show>
      <div class="flex items-center gap-3 px-3.5 pt-2.5 pb-3">
        <Button
          class="px-4 text-[13px] after:absolute after:inset-0 after:rounded-[14px] max-md:h-11"
          onClick={() => props.onOpen()}
        >
          {verb(props.item)}
        </Button>
        <Show when={props.more}>
          <Button
            class="relative h-11 px-2 text-[13px] font-normal text-muted-foreground"
            onClick={() => props.onMore()}
            size={null}
            variant="ghost"
          >
            and {props.more} more
          </Button>
        </Show>
      </div>
      <Button
        aria-label="Dismiss"
        class="absolute top-0 right-0 size-11 text-muted-foreground"
        onClick={() => props.onDismiss()}
        size={null}
        variant="ghost"
      >
        <X class="size-4" />
      </Button>
    </output>
  )
}

const offeredBefore = () => (localStorage.getItem(OFFERED) ?? '').split(' ')
const rememberOffered = (known: Waits[]) =>
  localStorage.setItem(OFFERED, known.map(({ id }) => id).join(' '))

type Request = { id?: string; hasFailed?: boolean }

function Follow() {
  const state = useState(15_000)
  const places = useAction(PlacesAction, null, { conversation: ROOT, onError: keepLast })
  const surface = useSurface()
  const connection = useConnection()
  const onScreen = useOnScreen()
  const [offers, setOffers] = createSignal<string[]>([])
  const waits = createMemo(() => state.data()?.waits ?? undefined)
  const first = () => places.data()?.places[0]?.id
  const go = (href: string) => {
    setOffers([])
    if (untrack(surface) !== 'cockpit') showSurface('cockpit')
    location.hash = href
  }
  let request: Request | undefined
  const [answer, setAnswer] = createSignal<{ to: Request; known: Waits[] }>()
  const ask = async (id = request?.id) => {
    const mine: Request = { id }
    request = mine
    const known = (await untrack(state.refetch))?.waits
    if (known) setAnswer({ to: mine, known })
    else mine.hasFailed = true
  }
  createEffect(
    () => ({ answered: answer(), at: first() }),
    ({ answered, at }) => {
      if (!answered || answered.to !== request || at === undefined) return
      request = undefined
      const { known } = answered
      const { id } = answered.to
      const before = offeredBefore()
      rememberOffered(known)
      if (id !== undefined) go(hrefFor(id, known, at))
      else {
        const fresh = known.flatMap((item) => (before.includes(item.id) ? [] : [item.id]))
        setOffers((still) => [...still, ...fresh])
      }
    },
  )
  createEffect(
    () => ({ status: connection().status, known: waits(), error: state.error() }),
    ({ status, error }) => {
      if (request?.hasFailed && status === 'open' && !error) void ask()
    },
  )
  createEffect(waits, (known) => {
    if (!known) return
    showCount(known.length).catch((error: unknown) =>
      console.warn('The count on the icon was not set', error),
    )
  })
  createEffect(first, (at) => {
    if (at !== undefined && !request && !here.get().isJustOn) void ask()
  })
  onSettled(() => {
    const address = new URL(location.href)
    const id = takeWaits(address)
    if (id) {
      history.replaceState(history.state, '', address)
      void ask(id)
    }
    const seen = () => {
      if (document.visibilityState === 'visible') void ask()
    }
    const opened = ({ data }: MessageEvent<{ type?: string; url?: string }>) => {
      const named = data?.type === 'ultimate:open' && data.url
      const asked = named ? takeWaits(new URL(named, location.href)) : undefined
      if (asked) void ask(asked)
    }
    document.addEventListener('visibilitychange', seen)
    navigator.serviceWorker.addEventListener('message', opened)
    return () => {
      document.removeEventListener('visibilitychange', seen)
      navigator.serviceWorker.removeEventListener('message', opened)
    }
  })
  const offered = createMemo(() => waits()?.filter(({ id }) => offers().includes(id)) ?? [])
  createEffect(
    () => ({ known: onScreen.isInbox() ? waits() : undefined }),
    ({ known }) => {
      if (known) rememberOffered(known)
    },
  )
  createEffect(
    () => offered().flatMap((item) => (onScreen.isShown(item) ? [item.id] : [])),
    (seen) => {
      if (seen.length) setOffers((still) => still.filter((id) => !seen.includes(id)))
    },
  )
  const shown = createMemo(() =>
    onScreen.isKnown() ? offered().filter((item) => !onScreen.isShown(item)) : [],
  )
  return (
    <Show when={shown()[0]}>
      {(item) => (
        <Box
          item={item()}
          more={shown().length - 1}
          onDismiss={() => setOffers([])}
          onMore={() => go(inboxOf(onScreen.place() ?? first() ?? ''))}
          onOpen={() => go(hrefOf(item(), first() ?? ''))}
          place={onScreen.place()}
        />
      )}
    </Show>
  )
}

export function Waiting() {
  const device = useHere()
  onSettled(() => {
    if (hasPush()) void launch()
  })
  return (
    <Show when={device().endpoint}>
      <Follow />
    </Show>
  )
}

export function NoDevice() {
  const state = useState(60_000)
  const [isHidden, setHidden] = createSignal(localStorage.getItem(HIDDEN) !== null)
  const hide = () => {
    localStorage.setItem(HIDDEN, 'yes')
    setHidden(true)
  }
  return (
    <Show when={!isHidden() && !state.error() && state.data()?.anyOn === false}>
      <div class="mt-2 flex items-center pl-2.5 text-[12px] text-muted-foreground">
        <span class="min-w-0">No device gets alerts. {blocked()}</span>
        <Show when={!blocked()}>
          <Button
            class="h-7 px-1.5 text-[12px] text-brand max-md:h-11"
            onClick={() => openSettings('cockpit-notify')}
            size={null}
            variant="ghost"
          >
            Turn on
          </Button>
        </Show>
        <Button
          aria-label="Hide this line"
          class="ml-auto size-7 max-md:size-11"
          onClick={hide}
          size={null}
          variant="ghost"
        >
          <X class="size-3.5" />
        </Button>
      </div>
    </Show>
  )
}

export function WithAlerts(props: { children: JSX.Element }) {
  const state = useState(60_000)
  return <Show when={state.data()?.anyOn}>{props.children}</Show>
}

const words = (on: boolean | null) => {
  if (on === null) return 'Unknown'
  return on ? 'On' : 'Off'
}

export function DeviceSummary() {
  const state = useState()
  return <Show when={state.data()}>{(now) => words(now().on)}</Show>
}

export function DeviceSettings() {
  const state = useState()
  const device = useHere()
  const failed = useExternal(trouble.get, trouble.subscribe)
  const [isBusy, setBusy] = createSignal(false)
  const [isRefused, setRefused] = createSignal(blocked())
  const [test, setTest] = createSignal<{ sent: boolean; words: string }>()
  const on = () => state.data()?.on === true
  const isUnknown = () =>
    state.data() ? state.data()?.on === null : !!state.error() && !!device().endpoint
  const isLost = () => !on() && !!device().endpoint && !!state.data()
  const why = () =>
    isRefused() ??
    failed() ??
    (state.data() ? state.data()?.unread : state.error()?.message) ??
    (isLost() && !isBusy()
      ? 'Notifications stopped on this device. Turn them on again.'
      : undefined)
  const toggle = async (next: boolean) => {
    const key = state.data()?.key
    if (next && !key) return
    trouble.set(undefined)
    setTest(undefined)
    setBusy(true)
    try {
      await (next ? turnOn(key!) : turnOff())
    } catch (error) {
      trouble.set(errorMessage(error))
    }
    setRefused(blocked())
    await state.refetch()
    setBusy(false)
  }
  const tryOut = async () => {
    setTest({ sent: true, words: 'Sending…' })
    try {
      const reason = await sendTest()
      setTest(reason ? { sent: false, words: reason } : { sent: true, words: 'Sent' })
    } catch (error) {
      setTest({ sent: false, words: errorMessage(error) })
    }
  }
  return (
    <div class="px-3 text-[13px] leading-[1.45]">
      <label class="flex min-h-11 items-center justify-between gap-4 font-[550]">
        Notify this device
        <Show
          when={!isUnknown()}
          fallback={<span class="font-normal text-muted-foreground">Unknown</span>}
        >
          <Switch
            checked={on()}
            disabled={
              isBusy() ||
              (!on() &&
                (!!isRefused() ||
                  !device().registration ||
                  !state.data() ||
                  !!state.data()?.unread))
            }
            onCheckedChange={(next) => void toggle(next)}
          />
        </Show>
      </label>
      <Show when={why()}>
        {(reason) => <output class="block text-muted-foreground">{reason()}</output>}
      </Show>
      <Show when={isUnknown()}>
        <Button
          class="mt-2 text-[13px] max-md:h-11"
          disabled={isBusy()}
          onClick={() => void toggle(false)}
          variant="outline"
        >
          Turn off
        </Button>
      </Show>
      <Show when={on()}>
        <div class="mt-2 flex min-h-11 flex-wrap items-center gap-3">
          <Button class="text-[13px] max-md:h-11" onClick={() => void tryOut()} variant="outline">
            Send a test
          </Button>
          <Show when={test()}>
            {(result) => (
              <output class={result().sent ? 'text-muted-foreground' : 'text-error'}>
                {result().words}
              </output>
            )}
          </Show>
        </div>
      </Show>
    </div>
  )
}
