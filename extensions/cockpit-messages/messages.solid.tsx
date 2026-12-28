import { ChevronDown, ChevronLeft } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Skeleton } from '@/components/ui/skeleton.solid.tsx'
import {
  cn,
  ConversationScope,
  formatTime,
  keepLast,
  ROOT,
  useAction,
  useProvided,
  useViewport,
} from '@/sdk/solid'
import { foreignConversation } from '../../lib/ids.shared.ts'
import { PlacesAction } from '../cockpit/refs.ts'
import type { Place } from '../cockpit/refs.ts'
import {
  CockpitNavigation,
  CockpitSidebarFoot,
  dayOf,
  InboxTabs,
  whyDeaf,
  wholeTime,
} from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { Answering, Caution, Health, Troubles } from './health.solid.tsx'
import { mostShown } from './limits.shared.ts'
import { MessagesAction } from './refs.ts'
import type { LaneMessage, MessageEnd, ReadMessages } from './refs.ts'
import { OwnerMark } from './speaker.solid.tsx'
import { isLost, laneCalled, markOf, previewOf, speakerOf, whereItIs } from './words.web.ts'
import { OnlyStart, Words } from './whole.solid.tsx'

const elsewhere = ({ from, to }: LaneMessage, place: string) =>
  [...new Set([from.at?.place, to.at?.place])].filter((id) => id !== undefined && id !== place)

function Item(props: {
  message: LaneMessage
  place: string
  places: readonly Place[]
  on: boolean
  onOpen: () => void
}) {
  const words = () => previewOf(props.message.text)
  const to = () => laneCalled(props.message.to.name, 'a lane')
  const others = () =>
    elsewhere(props.message, props.place).flatMap((id) =>
      props.places.filter((place) => place.id === id),
    )
  const lost = () => (isLost(props.message) ? markOf(props.message) : undefined)
  return (
    <li>
      <Button
        aria-current={props.on ? 'true' : undefined}
        aria-label={[
          `${speakerOf(props.message)} to ${to()}, ${wholeTime(props.message.created)}`,
          ...others().map(({ title }) => title),
          lost(),
          words().slice(0, 300),
        ]
          .filter(Boolean)
          .join(', ')}
        class={cn(
          'mb-0.5 grid w-full grid-cols-1 gap-y-0.5 rounded-xl px-3 py-[9px] text-left text-[12px] font-normal whitespace-normal transition-colors duration-150 max-md:py-3 max-md:text-[13px] max-md:active:bg-foreground/8',
          props.on ? 'bg-foreground/6' : 'hover:bg-foreground/4',
        )}
        onClick={() => props.onOpen()}
        size={null}
        variant={null}
      >
        <span class="flex min-w-0 items-baseline gap-1 text-muted-foreground">
          <OwnerMark sender={props.message.sender} />
          <b class="min-w-0 truncate font-[550] text-foreground">{speakerOf(props.message)}</b>
          <span class="shrink-0">to</span>
          <span class="min-w-0 truncate">{to()}</span>
          <time
            class="ml-auto shrink-0 pl-2 tabular-nums"
            datetime={new Date(props.message.created).toISOString()}
          >
            {formatTime(props.message.created)}
          </time>
        </span>
        <span class="line-clamp-3 text-[14px] leading-[1.4] text-pretty wrap-anywhere max-md:text-[15px]">
          {words()}
        </span>
        <Show when={others().length || lost()}>
          <span class="mt-0.5 flex min-w-0 items-center gap-3 text-muted-foreground">
            <For each={others()} keyed={({ id }) => id}>
              {(place) => (
                <span class="flex min-w-0 items-center gap-1.5">
                  <i
                    class="size-2 shrink-0 rounded-[2.5px]"
                    style={{ background: place().color }}
                  />
                  <span class="truncate">{place().title}</span>
                </span>
              )}
            </For>
            <Show when={lost()}>{(mark) => <span class="text-warning">{mark()}</span>}</Show>
          </span>
        </Show>
      </Button>
    </li>
  )
}

function End(props: { end: MessageEnd; name: string }) {
  const nav = useProvided(CockpitNavigation, () => null)
  return (
    <Show fallback={<span class="wrap-anywhere">{props.name}</span>} when={props.end.at}>
      {(at) => (
        <Button
          aria-label={`Open the chat of ${props.end.name}`}
          class="relative inline text-left text-[14px] whitespace-normal wrap-anywhere font-semibold text-inherit underline decoration-foreground/25 underline-offset-2 hover:decoration-current max-md:after:absolute max-md:after:-inset-x-1.5 max-md:after:-inset-y-3"
          onClick={() => nav()?.open({ page: 'agent', lane: at().lane }, at().place)}
          size={null}
          variant={null}
        >
          {props.name}
        </Button>
      )}
    </Show>
  )
}

function Whole(props: { message: LaneMessage; isLoading: boolean; why: string | undefined }) {
  return (
    <li class="max-w-[606px] scroll-mt-5 pb-8 md:max-w-none" data-message={props.message.id}>
      <div class="flex min-w-0 items-baseline gap-2.5">
        <b class="min-w-0 text-[14px] font-semibold">
          <OwnerMark sender={props.message.sender} />
          <End end={props.message.from} name={speakerOf(props.message)} />{' '}
          <span class="font-normal text-muted-foreground">to</span>{' '}
          <End end={props.message.to} name={laneCalled(props.message.to.name, 'a lane')} />
        </b>
        <time
          class="shrink-0 text-muted-foreground tabular-nums"
          datetime={new Date(props.message.created).toISOString()}
        >
          {wholeTime(props.message.created)}
        </time>
      </div>
      <div class="mt-1.5 rounded-xl border bg-card px-4 py-3 text-[0.9375rem] leading-[1.5] wrap-anywhere md:rounded-(--cockpit-box-corner) md:border-0 md:px-5 md:py-4 md:shadow-(--cockpit-box-lift)">
        <Words text={props.message.text} />
      </div>
      <Show when={props.message.isCut}>
        <OnlyStart isLoading={props.isLoading} why={props.why} />
      </Show>
      <Show when={props.message.sender === 'forwarded'}>
        <p class="mt-1.5 text-[12px] wrap-anywhere text-muted-foreground">
          You passed these words on{props.message.note ? ` and added: ${props.message.note}` : '.'}
        </p>
      </Show>
      <Show when={whereItIs(props.message)}>
        {(where) => (
          <p
            class={cn(
              'mt-1.5 text-[12px] text-muted-foreground',
              isLost(props.message) && 'text-warning',
            )}
          >
            {where()}
          </p>
        )}
      </Show>
    </li>
  )
}

function TakesNone(props: { lane: ReadMessages['deaf'][number]; onOpen: () => void }) {
  const since = () => props.lane.deaf.since
  return (
    <Collapsible class="px-3 text-[12px] text-muted-foreground">
      <CollapsibleTrigger class="group/deaf flex min-h-8 w-full items-center gap-1 text-left max-md:min-h-11">
        <span class="min-w-0 truncate">{props.lane.name}</span>
        <span class="shrink-0">takes no messages</span>
        <ChevronDown
          aria-hidden="true"
          class="size-3.5 shrink-0 transition-transform group-data-open/deaf:rotate-180 motion-reduce:transition-none"
          stroke-width={1.5}
        />
      </CollapsibleTrigger>
      <CollapsibleContent class="pb-2">
        <Show when={since()}>{(at) => <>Since {wholeTime(at())}. </>}</Show>
        {whyDeaf(props.lane.deaf)}
        <Button
          class="block min-h-8 text-[12px] font-[550] text-brand max-md:min-h-11"
          onClick={() => props.onOpen()}
          size={null}
          variant={null}
        >
          Open its chat
        </Button>
      </CollapsibleContent>
    </Collapsible>
  )
}

const Unread = (props: { why: string | undefined; has: boolean }) => (
  <Show when={props.why}>
    {(reason) => (
      <div class="px-3 py-1.5 text-[12px] text-warning" role="alert">
        <b class="block font-[550]">
          {props.has ? 'New messages cannot be read' : 'Messages cannot be read'}
        </b>
        {reason()}
      </div>
    )}
  </Show>
)

const Reading = () => (
  <output aria-label="Reading messages" class="grid gap-1.5">
    <For each={[1, 2, 3]}>{() => <Skeleton class="h-20 rounded-xl" />}</For>
  </output>
)

export function MessagesPage(props: { place: string; page: Page }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const Foot = useProvided(CockpitSidebarFoot, () => null)
  const viewport = useViewport()
  const places = useAction(PlacesAction, null, { conversation: ROOT, onError: keepLast })
  const asked = () => (props.page.page === 'messages' ? props.page.thread : undefined)
  const each5s = { conversation: ROOT, onError: keepLast, every: 5000 }
  const read = useAction(MessagesAction, null, each5s)
  const lastRead = createMemo((last?: ReadMessages) => {
    const data = read.data()
    if (data?.state === 'off') return undefined
    return data?.state === 'read' ? data : last
  })
  const messages = () => lastRead()?.messages
  const open = createMemo<string | undefined>((last) => asked() ?? last ?? messages()?.[0]?.thread)
  const whole = useAction(
    MessagesAction,
    () => {
      const thread = open()
      return thread === undefined ? null : { thread }
    },
    each5s,
  )
  const unread = () => {
    const data = read.data()
    if (data?.state === 'off') return 'cockpit.bld is not set.'
    return data?.state === 'unread' ? data.reason : read.error()?.message
  }
  const deaf = () => {
    if (unread()) return []
    const { place } = props
    return (lastRead()?.deaf ?? []).toSorted(
      (a, b) => Number(b.place === place) - Number(a.place === place),
    )
  }
  const isExplained = () => deaf().length > 0 || lastRead()?.unreadLanes !== undefined
  const noted = () => {
    const data = whole.data()
    const shown = [data?.state === 'read' ? data : undefined, lastRead()].filter((one) => !!one)
    return (
      shown.find(({ note }) => note) ?? shown.find(({ note }) => note === undefined) ?? shown[0]
    )
  }
  const whyCut = () => {
    const data = whole.data()
    return data?.state === 'unread' ? data.reason : whole.error()?.message
  }
  const thread = createMemo(() => {
    const isOpen = (message: LaneMessage) => message.thread === open()
    const data = whole.data()
    const found = data?.state === 'read' ? data.messages.filter(isOpen) : []
    return (found.length ? found : messages()?.filter(isOpen))?.toReversed()
  })
  const days = createMemo(() => [
    ...Map.groupBy(messages() ?? [], ({ created }) => new Date(created).toDateString()),
  ])
  let pane: HTMLDivElement | undefined
  const [tapped, setTapped] = createSignal<string>()
  createEffect(
    () => ({ shown: thread(), at: asked(), id: tapped() }),
    ({ shown, at, id }) => {
      if (!id || !shown?.some((message) => message.id === id && message.thread === at)) return
      pane
        ?.querySelector(`[data-message="${CSS.escape(id)}"]`)
        ?.scrollIntoView({ block: 'nearest' })
      setTapped(undefined)
    },
  )
  return (
    <ConversationScope value={foreignConversation}>
      <div class="@container/inbox flex min-h-0 flex-1 text-[13px] leading-[1.45]" data-not-kept>
        <div
          class={cn(
            'flex w-72 shrink-0 flex-col border-r bg-sidebar @max-[704px]/inbox:w-full @max-[704px]/inbox:border-0 @max-[704px]/inbox:bg-transparent',
            asked() && '@max-[704px]/inbox:hidden',
          )}
        >
          <InboxTabs on="messages" />
          <Show when={noted()}>
            {(shown) => (
              <Caution
                class="shrink-0 px-5 pb-2 @max-[704px]/inbox:px-4 @max-[704px]/inbox:pt-2.5"
                note={shown().note}
              />
            )}
          </Show>
          <div class="min-h-0 flex-1 overflow-y-auto [mask-image:linear-gradient(transparent,black_10px)] px-2 pt-0.5 pb-[calc(0.75rem+var(--cockpit-menu,0px))] [scrollbar-width:thin] @max-[704px]/inbox:px-1">
            <Unread has={!!messages()} why={unread()} />
            <For each={deaf()} keyed={({ lane }) => lane}>
              {(item) => (
                <TakesNone
                  lane={item()}
                  onOpen={() => nav()?.open({ page: 'agent', lane: item().lane }, item().place)}
                />
              )}
            </For>
            <Show when={!unread() && (messages()?.length || isExplained())}>
              <Troubles
                alreadyNamed={deaf().map(({ lane }) => lane)}
                unreadLanes={lastRead()?.unreadLanes}
              />
            </Show>
            <Show when={!messages() && !unread()}>
              <Reading />
            </Show>
            <Show when={messages()?.length === 0}>
              <div class="px-3 py-1.5 text-[14px] text-muted-foreground max-md:text-[15px]">
                <Show fallback="No messages yet." when={!isExplained()}>
                  <Health part="messages">No messages yet.</Health>
                </Show>
              </div>
            </Show>
            <For each={days()} keyed={([day]) => day}>
              {(day) => (
                <>
                  <Show when={day()[0] !== new Date().toDateString()}>
                    <h2 class="mt-4 mb-1 px-3 text-[12px] font-semibold text-muted-foreground">
                      {dayOf(day()[1][0].created)}
                    </h2>
                  </Show>
                  <ul>
                    <For each={day()[1]} keyed={({ id }) => id}>
                      {(message) => (
                        <Item
                          message={message()}
                          on={message().thread === (viewport() === 'phone' ? asked() : open())}
                          onOpen={() => {
                            setTapped(message().id)
                            nav()?.open({ page: 'messages', thread: message().thread })
                          }}
                          place={props.place}
                          places={places.data()?.places ?? []}
                        />
                      )}
                    </For>
                  </ul>
                </>
              )}
            </For>
            <Show when={(messages()?.length ?? 0) >= mostShown}>
              <p class="px-3 pt-4 text-[12px] text-muted-foreground">
                Only the newest {mostShown} are shown.
              </p>
            </Show>
            <Answering />
          </div>
          <Show when={viewport() !== 'phone' && Foot()}>
            {(Shown) => <Dynamic component={Shown()} page={props.page} place={props.place} />}
          </Show>
        </div>
        <div class={cn('flex min-w-0 flex-1 flex-col', !asked() && '@max-[704px]/inbox:hidden')}>
          <div class="shrink-0 @min-[704px]/inbox:hidden">
            <div class="flex h-[52px] items-center border-b pr-1.5 pl-0.5 text-[14px] font-semibold">
              <Button
                class="h-11 gap-3 pr-3 pl-3.5 text-[14px] font-semibold"
                aria-label="Back to Agent to agent"
                onClick={() => nav()?.open({ page: 'messages' })}
                size={null}
                variant={null}
              >
                <ChevronLeft class="size-4 text-muted-foreground" />
                Agent to agent
              </Button>
            </div>
            <Show when={noted()}>
              {(shown) => <Caution class="px-4 pt-2.5" note={shown().note} />}
            </Show>
          </div>
          <For each={[open()]}>
            {() => (
              <div
                ref={pane}
                class="@container/pane min-h-0 flex-1 overflow-y-auto overscroll-contain px-7 pt-6 pb-[calc(1.5rem+var(--cockpit-menu,0px))] max-md:px-4 max-md:pt-5"
              >
                <div class="-mx-3 pb-3 empty:hidden @min-[704px]/inbox:hidden">
                  <Unread has={!!messages()} why={unread()} />
                </div>
                <Show when={open() !== undefined && (messages() || thread()?.length)}>
                  <Show
                    fallback={
                      <div class="text-muted-foreground">
                        <Health part="messages">These messages are not in the list.</Health>
                      </div>
                    }
                    when={thread()?.length}
                  >
                    <Show when={(messages()?.length ?? 0) >= mostShown}>
                      <p class="mx-auto max-w-[606px] pb-4 text-[12px] text-muted-foreground md:max-w-[740px]">
                        Older messages of this thread may be missing.
                      </p>
                    </Show>
                    <ol class="mx-auto max-w-[606px] md:max-w-[740px]">
                      <For each={thread()} keyed={({ id }) => id}>
                        {(message) => (
                          <Whole isLoading={whole.loading()} message={message()} why={whyCut()} />
                        )}
                      </For>
                    </ol>
                  </Show>
                </Show>
              </div>
            )}
          </For>
        </div>
      </div>
    </ConversationScope>
  )
}
