import { ArrowUpRight, ChevronLeft } from '@lucide/solid'
import type { EntryRecord } from '@/sdk/solid'
import type { JSX } from '@solidjs/web'
import type { ComponentProps } from 'solid-js'
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  mapArray,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
} from 'solid-js'
import { Button, buttonVariants } from '@/components/ui/button.solid.tsx'
import { Skeleton } from '@/components/ui/skeleton.solid.tsx'
import {
  api,
  cn,
  column,
  EntriesTranscript,
  errorMessage,
  formatTime,
  keepLast,
  ROOT,
  useAction,
  useNow,
  useProvided,
  usePageVisible,
} from '@/sdk/solid'
import { LanesAction, PlacesAction } from '../cockpit/refs.ts'
import type { Lane } from '../cockpit/refs.ts'
import {
  BarStart,
  CockpitLaneQuestions,
  CockpitNavigation,
  isOld,
  lanesEvery,
  laneState,
  LeadMark,
  markSeen,
  openChat,
  readingAgain,
  useOldSince,
} from '../cockpit/ui.solid.tsx'
import { MessagesAction } from '../cockpit-messages/refs.ts'
import type { ReadMessages } from '../cockpit-messages/refs.ts'
import { FeatureTag } from '../conversations/ui.solid.tsx'
import type { LaneState, OpenChat as Live, Page } from '../cockpit/ui.solid.tsx'
import { Changes } from './changes.solid.tsx'
import { ChatPicture } from './chat-picture.solid.tsx'
import { Composer, Follow, Outbox } from './composer.solid.tsx'
import { Details } from './details.solid.tsx'
import { arrived, finished, useDraft, withReceipts } from './drafts.web.ts'
import { withOwnerMessages } from './lane-messages.web.ts'
import { fromLastMessage, hasMessage, withEarlier, withLatest } from './loaded.web.ts'
import type { Loaded } from './loaded.web.ts'
import { answersIn, isMessage, takesMessages, takesNotes } from './messages.shared.ts'
import { newLine, saidIn, useSeen } from './seen.solid.tsx'
import { TeamLine } from './team.solid.tsx'
import { leadNames } from './names.web.ts'
import { LandingProgress } from './progress.solid.tsx'
import { chatLane, chatNamed } from '../../lib/chat-lane.shared.ts'
import { LandingProject } from '../workspaces/ui.solid.tsx'
import { chatDoes, oldOf, openWork, submissionOf } from './doing.web.ts'
import type { WorkRead } from './doing.web.ts'
import { EarlierAction, SessionAction, WorkAction } from './refs.ts'
import type { Paused, PictureFrom, Session } from './refs.ts'
import { askedLast } from './asked.shared.ts'
import { canClose, useCloses } from './closing.web.ts'
import { withPushes } from './push.solid.tsx'
import { MessageButtons, SendOn } from './send-on.solid.tsx'
import type { SendingOn } from './send-on.solid.tsx'
import { laneStatus, lastKnown, Status, workerStatus } from './status.solid.tsx'
import type { Shown } from './status.solid.tsx'
import { StopRun } from './stop.solid.tsx'
import './chat.css'
import { finishingWords, PausePress, whyPaused } from './pause.solid.tsx'

const mostPagesUnasked = 8

type Target = { place: string; lane?: string; worker?: string }

export const LaneChat = (props: { place: string; lane: string }) => (
  <LanePage inside page={{ page: 'agent', lane: props.lane }} place={props.place} />
)

export function LanePage(props: { place: string; page: Page; inside?: boolean }) {
  const shown = createMemo((): Target => ({
    place: props.place,
    ...(props.page.page === 'agent' ? { lane: props.page.lane, worker: props.page.worker } : {}),
  }))
  const feed = useAction(LanesAction, () => ({ place: props.place }), {
    conversation: ROOT,
    onError: keepLast,
    every: lanesEvery,
  })
  const chats = createMemo(() => {
    const main = feed.data()?.main
    return [{ ...shown(), read: shown().lane ?? (main && 'lane' in main ? main.lane : undefined) }]
  })
  const [sendingOn, setSendingOn] = createSignal<SendingOn>()
  return (
    <>
      <For each={chats()} keyed={(chat) => JSON.stringify(chat)}>
        {(chat) => <Chat {...chat()} inside={props.inside} onSendOn={setSendingOn} />}
      </For>
      <Show when={sendingOn()}>
        {(message) => <SendOn {...message()} onClose={() => setSendingOn(undefined)} />}
      </Show>
    </>
  )
}

const Message = (props: { children: JSX.Element }) => (
  <div class="m-auto max-w-110 px-4 py-10 text-center text-[0.875rem] text-muted-foreground">
    {props.children}
  </div>
)

const Opening = () => (
  <>
    <div class="m-auto max-md:hidden">
      <Message>Opening the chat</Message>
    </div>
    <output
      aria-label="Opening the chat"
      class={cn(
        column(),
        'mt-auto flex flex-col gap-4 pb-24 transition-opacity delay-300 duration-150 md:hidden starting:opacity-0',
      )}
    >
      <Skeleton class="h-16 w-4/5" />
      <Skeleton class="ml-auto h-11 w-3/5" />
      <Skeleton class="h-24 w-full" />
    </output>
  </>
)

const lastKnownOf = (last: Session, reason: string): Session => ({
  ...last,
  asking: undefined,
  picker: undefined,
  busy: false,
  canStop: undefined,
  waits: undefined,
  asksPermission: undefined,
  freshness: {
    state: 'stale',
    at: last.freshness.state === 'unavailable' ? 0 : last.freshness.at,
    reason,
  },
  sending:
    last.sending.state === 'unavailable'
      ? last.sending
      : { state: 'paused', reason: 'Your draft is kept until this chat answers again.' },
})

function Chat(
  props: Target & {
    read: string | undefined
    inside: boolean | undefined
    onSendOn: (message: SendingOn) => void
  },
) {
  const nav = useProvided(CockpitNavigation, () => null)
  const quiet = { conversation: ROOT, onError: keepLast }
  const isVisible = usePageVisible()
  const chat = useAction(
    SessionAction,
    () => ({ place: props.place, lane: props.read, worker: props.worker }),
    {
      ...quiet,
      every: (read) => (!isVisible() ? 6000 : read?.state === 'open' && read.busy ? 1000 : 2000),
    },
  )
  const oldSince = useOldSince(chat.kept)
  const feed = useAction(LanesAction, () => ({ place: props.place }), {
    ...quiet,
    every: lanesEvery,
  })
  const places = useAction(PlacesAction, null, quiet)
  const [details, setDetails] = createSignal(false)
  const open = createMemo((last?: Session): Session | undefined => {
    const data = chat.data()
    const at = oldSince()
    if (data?.state === 'open' && at !== undefined)
      return lastKnownOf({ ...data, freshness: { state: 'fresh', at } }, readingAgain)
    if (data?.state !== 'unavailable') return data ?? last
    if (last && !takesMessages(last.lead)) return undefined
    return last && lastKnownOf(last, data.reason)
  })
  const laneId = () => {
    const main = feed.data()?.main
    return open()?.lane ?? props.lane ?? (main && 'lane' in main ? main.lane : undefined)
  }
  const named = createMemo(() => (props.lane === undefined ? undefined : chatNamed(props.lane)))
  const lane = createMemo((last?: ShownLane): ShownLane | undefined => {
    const chosen = named()
    const id = chosen?.lane ?? laneId()
    const found = feed.data()?.lanes.find((item) => item.id === id)
    if (!found && last && last.id === (chosen ? props.lane : id))
      return { ...last, state: 'offline', questions: null, isGone: true }
    if (!chosen && found?.lead === 'ultimate') return { ...found, workers: found.workers ?? [] }
    return chosen && found
      ? {
          ...found,
          id: props.lane!,
          name: open()?.about?.title ?? `#${chosen.id}`,
          workers: [],
          prs: [],
        }
      : found
  })
  const live = createMemo(
    (): Live | undefined => {
      const session = open()
      return session && !props.worker
        ? {
            lane: session.lane,
            busy: session.busy,
            old: isOld(session.freshness),
            ...(session.asksPermission ? { asks: true as const } : {}),
          }
        : undefined
    },
    { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  )
  createEffect(live, (now) => {
    openChat.set(now)
    return () => {
      if (openChat.get() === now) openChat.set(undefined)
    }
  })
  const isUltimate = createMemo(() => {
    const id = props.lane ?? laneId()
    return !!id?.startsWith('ultimate:') && !props.worker
  })
  const works = mapArray(
    () => (isUltimate() ? [props.place] : []),
    (place) => useAction(WorkAction, { place }, { ...quiet, every: 3000 }),
  )
  const [changes, setChanges] = createSignal(false)
  const branch = createMemo(
    (last?: { id: number; moved: string }) => {
      const id = named()?.id
      const latest = openWork(works()[0]?.data())
      const flight = latest?.flights.find((each) => each.id === id)
      const landing = latest?.landings?.find((each) => each.from === id)
      if (id === undefined || (!flight?.work && !landing)) return last
      const counted = typeof flight?.work === 'object' ? flight.work : null
      return { id, moved: JSON.stringify([counted, flight?.underway === 'self', landing?.sha]) }
    },
    { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  )
  const work = (): WorkRead => {
    const [read] = works()
    const failed = read?.data() ? undefined : read?.error()
    return failed ? { state: 'unavailable', reason: failed.message } : read?.data()
  }
  const refetchWork = async () => await works()[0]?.refetch()
  const does = () => (isUltimate() ? chatDoes(work(), named()?.id) : undefined)
  const ownApp = () => {
    const place = places.data()?.places.find(({ id }) => id === props.place)
    const chosen = named()
    const id = chosen ? open() && chosen.id : openWork(work())?.ultimate.id
    return place?.app && id && isUltimate()
      ? { title: place.title, href: `${place.app}/?conversation=${id}` }
      : undefined
  }
  const state = () => {
    const shown = lane()
    if (!shown) return undefined
    const read = feed.data()?.hosts.find(({ host }) => host === shown.host)
    return laneState(shown, !!read && isOld(read.freshness), live())
  }
  const isElsewhere = () => {
    const hosts = feed.data()?.hosts ?? []
    const own = hosts.find(({ isOwn }) => isOwn)
    return !!own && !!lane() && lane()!.host !== own.host
  }
  const away = () => {
    const read = feed.data()?.hosts.find(({ host }) => host === lane()?.host)
    return read?.freshness.state === 'stale' && read.freshness.off ? read.freshness : undefined
  }
  const closes = useCloses()
  const mayClose = () => {
    const shown = lane()
    const session = open()
    return (
      !!shown &&
      !props.worker &&
      closes() &&
      canClose(shown, state()) &&
      !askedLast(session?.entries ?? [])
    )
  }
  const worker = () => lane()?.workers?.find((item) => item.id === props.worker)
  const onlyOpen = () => {
    const read = feed.data()
    const [only, ...others] = read?.lanes.filter((each) => each.state !== 'offline') ?? []
    return read?.main.state === 'choose' && !others.length ? only?.id : undefined
  }
  const isNoLane = () => {
    const read = feed.data()
    return (
      props.lane !== undefined &&
      chat.data()?.state === 'unavailable' &&
      !!read &&
      !lane() &&
      read.hosts.every(({ freshness }) => freshness.state === 'fresh')
    )
  }
  const reason = () => {
    const data = chat.data()
    return data?.state === 'unavailable' ? data.reason : chat.error()?.message
  }
  return (
    <div class="flex min-h-0 flex-1 text-foreground">
      <div class="flex min-w-0 flex-1 flex-col">
        <Show when={!props.inside}>
          <ChatBar
            back={props.worker ? () => nav()?.open({ page: 'agent', lane: laneId() }) : undefined}
            chat={named()?.id}
            changesOpen={changes()}
            detailsOpen={details()}
            does={does()}
            feature={open()?.about?.feature ?? undefined}
            isElsewhere={isElsewhere()}
            lane={lane()}
            onChanges={branch() && (() => setChanges((shown) => !shown))}
            onDetails={() => setDetails((shown) => !shown)}
            old={!!open() && isOld(open()!.freshness)}
            ownApp={ownApp()}
            readOnly={open()?.sending.state === 'unavailable'}
            state={state()}
            stop={
              <Show when={isUltimate() && open()}>
                {(session) => (
                  <StopRun
                    name={lane()?.name ?? 'this chat'}
                    onStopped={chat.refetch}
                    place={props.place}
                    session={session()}
                  />
                )}
              </Show>
            }
            title={(props.worker ? worker()?.name : lane()?.name) ?? 'Chat'}
            worker={props.worker ? (worker()?.state ?? 'unknown') : undefined}
          />
        </Show>
        <Switch fallback={<Opening />}>
          <Match when={open()}>
            {(session) => (
              <OpenChat
                away={away()}
                detailsOpen={details()}
                inside={props.inside}
                lane={lane()}
                name={(props.worker ? worker()?.name : lane()?.name) ?? 'a chat'}
                onDetails={() => setDetails(true)}
                onSendOn={props.onSendOn}
                onSeen={() => {
                  void feed.refetch()
                  void works()[0]?.refetch()
                }}
                place={props.place}
                refetch={chat.refetch}
                refetchWork={refetchWork}
                session={session()}
                work={work()}
                worker={props.worker}
              />
            )}
          </Match>
          <Match when={isNoLane()}>
            <Message>
              <b class="block text-foreground">There is no such lane</b>
              <p class="mt-1">It was closed, or the address is wrong.</p>
            </Message>
          </Match>
          <Match when={reason()}>
            {(text) => (
              <NotShown
                lane={props.worker || named() ? undefined : lane()}
                onDetails={details() || !lane() || named() ? undefined : () => setDetails(true)}
                reason={text()}
              />
            )}
          </Match>
        </Switch>
      </div>
      <Show when={changes() && branch()}>
        {(shown) => (
          <Changes
            branch={{ place: props.place, conversation: shown().id }}
            moved={shown().moved}
            name={lane()?.name ?? 'this branch'}
            onClose={() => setChanges(false)}
          />
        )}
      </Show>
      <Show when={details() && lane()}>
        {(shown) => (
          <Details
            canClose={mayClose()}
            lane={shown()}
            main={feed.data()?.main}
            nav={nav()}
            onlyOpen={onlyOpen()}
            onChosen={feed.refetch}
            onClose={() => setDetails(false)}
            own={
              shown().id === `ultimate:${props.place}`
                ? { place: props.place, work: work(), refetch: refetchWork }
                : undefined
            }
          />
        )}
      </Show>
    </div>
  )
}

type ShownLane = Lane & { isGone?: true }
const goneWords = 'This lane is no longer in the list'

function NotShown(props: {
  lane: ShownLane | undefined
  reason: string
  onDetails: (() => void) | undefined
}) {
  const where = () => {
    const { lane } = props
    if (!lane?.lead || lane.isGone) return undefined
    if (lane.lead === 'gemini' && lane.state === 'waiting')
      return 'Gemini is waiting for permission. Answer in Gemini itself.'
    const over = lane.state === 'offline'
    return `${over ? 'It ran' : 'It is running'} in ${leadNames[lane.lead]} on ${lane.host}.`
  }
  return (
    <Message>
      <b class="block text-foreground">
        {props.lane?.isGone
          ? goneWords
          : props.lane?.state === 'offline'
            ? 'This lane has ended'
            : 'This chat can’t be shown yet'}
      </b>
      <Show when={where()}>{(text) => <p class="mt-1">{text()}</p>}</Show>
      <p class="mt-1">{props.reason}</p>
      <Show when={props.onDetails}>
        {(show) => (
          <Button class="mt-4 max-md:min-h-11" onClick={() => show()()} size="sm" variant="outline">
            Open Details
          </Button>
        )}
      </Show>
    </Message>
  )
}

function ChatBar(props: {
  title: string
  chat: number | undefined
  feature: string | undefined
  lane: Lane | undefined
  old: boolean
  readOnly: boolean
  isElsewhere: boolean
  does: Shown | undefined
  state: LaneState | undefined
  worker: 'working' | 'finished' | 'failed' | 'stopped' | 'lost' | 'unknown' | undefined
  back: (() => void) | undefined
  changesOpen: boolean
  onChanges: (() => void) | undefined
  detailsOpen: boolean
  onDetails: () => void
  ownApp: { title: string; href: string } | undefined
  stop: JSX.Element
}) {
  const status = () => {
    if (props.worker) return props.old ? lastKnown : workerStatus(props.worker)
    if (props.lane?.lead === 'gemini' && props.state === 'asks')
      return { ...laneStatus('asks'), word: 'Permission in Gemini' }
    return props.does ?? (props.state && laneStatus(props.state))
  }
  const runs = () => {
    const { lane } = props
    if (props.worker || !lane?.lead || lane.lead === 'ultimate') return undefined
    const where = `${leadNames[lane.lead]} on ${lane.host}`
    if (lane.state === 'offline') return { how: `Ran in ${where}` }
    const name = props.isElsewhere ? lane.host : undefined
    return props.readOnly
      ? { how: name ? 'Watching ' : 'Watching', where: ` · running in ${where}`, name }
      : { where, name }
  }
  return (
    <header class="flex h-12 shrink-0 items-center gap-2.5 border-b px-4.5 max-md:h-13 max-md:px-2">
      <BarStart nested={!!props.back} />
      <Show when={props.back}>
        {(back) => (
          <Button
            aria-label="Back"
            class="size-8 shrink-0 text-muted-foreground max-md:size-11"
            onClick={() => back()()}
            size={null}
            variant="ghost"
          >
            <ChevronLeft class="size-4" />
          </Button>
        )}
      </Show>
      <Show when={!props.worker && props.lane?.lead}>
        {(lead) => <LeadMark class="size-5 shrink-0" lead={lead()} />}
      </Show>
      <div class="@container flex min-w-0 flex-1 items-center gap-3 max-md:flex-col max-md:items-start max-md:gap-0">
        <h1 class="max-w-full truncate text-[0.8125rem] font-semibold">{props.title}</h1>
        <div class="flex max-w-full min-w-0 items-center gap-3 overflow-hidden text-[0.75rem] max-md:gap-2">
          <Show when={props.feature}>
            {(feature) => <FeatureTag class="max-w-40 @max-[10rem]:hidden" feature={feature()} />}
          </Show>
          <Show when={props.chat}>
            {(id) => <span class="font-mono text-muted-foreground max-md:hidden">#{id()}</span>}
          </Show>
          <Show when={status()}>{(shown) => <Status {...shown()} />}</Show>
          <Show when={runs()}>
            {(shown) => (
              <span class="min-w-0 truncate text-muted-foreground">
                {shown().how}
                <span class="max-md:hidden">{shown().where}</span>
                <Show when={shown().name}>
                  {(name) => <span class="md:hidden">on {name()}</span>}
                </Show>
              </span>
            )}
          </Show>
        </div>
      </div>
      {props.stop}
      <Show when={props.onChanges}>
        {(toggle) => (
          <Button
            aria-expanded={props.changesOpen ? 'true' : 'false'}
            class="min-h-8 shrink-0 px-1.5 text-[0.75rem] font-normal text-muted-foreground max-md:min-h-11"
            onClick={() => toggle()()}
            size={null}
            variant="ghost"
          >
            Changes
          </Button>
        )}
      </Show>
      <Show when={props.lane && props.chat === undefined}>
        <Button
          aria-expanded={props.detailsOpen ? 'true' : 'false'}
          aria-label="Details"
          class="min-h-8 shrink-0 px-1.5 text-[0.75rem] font-normal text-muted-foreground max-md:min-h-11"
          onClick={() => props.onDetails()}
          size={null}
          variant="ghost"
        >
          Details
        </Button>
      </Show>
      <Show when={props.ownApp}>
        {(app) => (
          <a
            aria-label={`Open this chat in ${app().title}’s own app`}
            class={cn(
              buttonVariants({ variant: 'ghost', size: null }),
              'min-h-8 shrink-0 gap-1 px-1.5 text-[0.75rem] font-normal text-muted-foreground max-md:size-11',
            )}
            href={app().href}
            rel="noopener noreferrer"
            target="_blank"
          >
            <span class="max-md:hidden">Own app</span>
            <ArrowUpRight class="size-3.5 max-md:size-4" />
          </a>
        )}
      </Show>
    </header>
  )
}

function PausedLine(props: {
  paused: Paused
  place: string
  name: string
  refetch: () => Promise<unknown>
}) {
  return (
    <div
      class={cn(
        column(),
        'flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 pt-2 text-[0.75rem] text-muted-foreground',
      )}
    >
      <output class="min-w-0 grow basis-60">
        {whyPaused(props.paused)} {finishingWords(props.paused)}
      </output>
      <PausePress {...props} />
    </div>
  )
}

function OpenChat(props: {
  away: { at: number; reason: string } | undefined
  place: string
  session: Session
  lane: ShownLane | undefined
  name: string
  work: WorkRead
  worker: string | undefined
  inside: boolean | undefined
  detailsOpen: boolean
  onDetails: () => void
  onSeen: () => void
  onSendOn: (message: SendingOn) => void
  refetch: () => Promise<unknown>
  refetchWork: () => Promise<unknown>
}) {
  const nav = useProvided(CockpitNavigation, () => null)
  const places = useAction(PlacesAction, null, { conversation: ROOT, onError: keepLast })
  const leadName = () =>
    places.data()?.places.find(({ id }) => id === props.place)?.leadName ??
    places.data()?.leadName ??
    '@ultimate'
  const work = () => openWork(props.work)
  const isWorkOld = () => !!oldOf(work()?.freshness)
  const submission = () => submissionOf(work(), chatNamed(props.session.lane)?.id)
  const openConversation = (id: number) => {
    const main = `ultimate:${props.place}`
    const lane = work()?.ultimate.id === id ? main : chatLane(main, id)
    nav()?.open({ page: 'agent', lane })
  }
  const landings = {
    open: openConversation,
    standing: (id: number) => (work()?.ultimate.id === id ? leadName() : undefined),
    isBusy: (id: number) =>
      !isWorkOld() &&
      [...(work()?.flights ?? []), ...(work()?.threads ?? [])].some(
        (each) => each.id === id && each.underway !== null,
      ),
    isLanding: (id: string) =>
      !isWorkOld() &&
      !!work()?.submissions.some((item) => item.id === id && item.state === 'landing'),
  }
  const Questions = useProvided(CockpitLaneQuestions, () => null)
  const [loaded, setLoaded] = createSignal<Loaded>(
    withLatest(
      undefined,
      untrack(() => props.session),
    ),
  )
  const [changedAt, setChangedAt] = createSignal<number>()
  const [earlier, setEarlier] = createSignal<{ loading?: true; error?: string; start?: true }>({})
  const chat = createMemo(() => `${props.place}/${props.session.lane}`)
  const draft = useDraft(chat)
  const outgoing = createMemo(() => draft.kept().outgoing, {
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  })
  createEffect(
    () => props.session,
    (latest) => {
      setLoaded((known) => {
        if (latest.lead !== 'gemini' && known.session !== latest.session) setChangedAt(Date.now())
        return withLatest(known, latest)
      })
    },
  )
  const messages = useAction(
    MessagesAction,
    () => ({ place: props.place, lane: props.session.lane }),
    {
      conversation: ROOT,
      onError: keepLast,
      every: (read) => (read?.state === 'off' || props.worker ? 60_000 : 5000),
    },
  )
  const lastMessages = createMemo<{ of: string; read?: ReadMessages }>((last) => {
    const data = messages.data()
    if (data?.state === 'read') return { of: chat(), read: data }
    return last?.of === chat() && data?.state !== 'off' ? last : { of: chat() }
  })
  const withMessages = (shown: EntryRecord[]) => {
    const { read } = lastMessages()
    return read && !props.worker
      ? withOwnerMessages(shown, read.messages, {
          lane: props.session.lane,
          isWhole: !loaded().before,
        })
      : shown
  }
  createEffect(
    () => arrived(outgoing(), { ...loaded(), entries: withMessages(loaded().entries) }),
    (items) => {
      for (const { key, followed } of items)
        if (followed) draft.show(key)
        else draft.remove(key)
    },
  )
  const isResting = () => {
    const { busy, waits, freshness } = props.session
    return busy === false && !waits && freshness.state === 'fresh'
  }
  createEffect(
    () => finished(outgoing(), loaded(), isResting()).map((item) => item.key),
    (keys) => {
      for (const key of keys) draft.remove(key)
    },
  )
  const seen = useSeen({
    entries: () => loaded().entries,
    said: (read) => (chatNamed(props.session.lane) ? saidIn(read) : answersIn(read)),
    seenAt: () => props.session.seenAt,
    refetch: () => props.refetch(),
    mark: async (at) => {
      const noted = await markSeen({ place: props.place, lane: props.session.lane, at })
      if (noted) props.onSeen()
      return noted
    },
  })
  const entries = createMemo(() =>
    withPushes(
      withReceipts(
        withMessages(
          newLine(loaded().entries, {
            after: seen.newAfter(),
            isWhole: !loaded().before,
          }),
        ),
        outgoing(),
      ),
      props.worker,
    ),
  )
  let isClosed = false
  onCleanup(() => {
    isClosed = true
  })
  const loadEarlier = async (mostPages: number) => {
    const { session } = loaded()
    let { before } = loaded()
    if (!before || earlier().loading) return
    setEarlier({ loading: true })
    try {
      for (let pages = 0; before && pages < mostPages; pages++) {
        const from: string = before
        const page = await api.action(
          EarlierAction,
          {
            place: props.place,
            lane: props.session.lane,
            worker: props.worker,
            session,
            before: from,
          },
          { conversationId: ROOT },
        )
        if (page.state === 'refused') {
          setEarlier({ error: page.reason })
          return
        }
        if (isClosed || loaded().session !== session || loaded().before !== from) break
        setLoaded((known) => withEarlier(known, page))
        if (page.entries.some(isMessage)) break
        before = page.before
      }
      setEarlier(before ? {} : { start: true })
    } catch (error) {
      setEarlier({ error: errorMessage(error) })
    }
  }
  let hasSearched = false
  createEffect(
    () =>
      !!loaded().before &&
      !hasMessage(loaded()) &&
      !props.session.lastMessage &&
      !earlier().loading &&
      !earlier().error,
    (onlySteps) => {
      if (!onlySteps || hasSearched) return
      hasSearched = true
      void loadEarlier(mostPagesUnasked)
    },
  )
  const lastMessage = createMemo(
    () => (hasMessage(loaded()) ? undefined : props.session.lastMessage),
    { equals: (a, b) => a?.id === b?.id },
  )
  const leading = createMemo(() => {
    const said = lastMessage()
    return said ? withPushes(fromLastMessage(said), props.worker) : []
  })
  const from = () => ({ place: props.place, lane: props.session.lane, worker: props.worker })
  const place = untrack(() => JSON.stringify([from(), props.session.session]))
  const older = () => {
    const [first] = loaded().entries
    if (!first || !loaded().before) return undefined
    const { loading, error } = earlier()
    return {
      from: first.id,
      load: loading || error ? undefined : () => void loadEarlier(mostPagesUnasked),
    }
  }
  const now = useNow(30_000)
  const parts: ComponentProps<typeof EntriesTranscript>['parts'] = {
    picture: (own) => (
      <ChatPicture chat={{ ...from(), session: loaded().session }} from={own.from as PictureFrom} />
    ),
    actions: (own) => (
      <MessageButtons
        class={own.class}
        entry={own.entry}
        here={{
          ...from(),
          name: props.name,
          session: loaded().session,
          takesForwards: props.session.takesForwards,
        }}
        now={now()}
        onSendOn={props.session.lead === 'gemini' ? undefined : props.onSendOn}
        text={own.text}
      />
    ),
  }
  const skipped = () => loaded().skipped + loaded().skippedEarlier
  const hasEnded = () => !props.worker && props.lane?.state === 'offline'
  const isHeld = () =>
    !!props.session.asksPermission || !!props.session.asking || hasEnded() || !!stale()
  const sending = (): Session['sending'] =>
    hasEnded()
      ? {
          state: 'unavailable',
          reason: props.lane?.isGone
            ? `${goneWords}. It ended, or it moved to another project.`
            : props.session.freshness.state === 'stale'
              ? 'This lane has ended.'
              : 'This lane has ended. Its conversation stays here.',
        }
      : props.session.sending
  const stale = () => {
    const { freshness } = props.session
    return freshness.state === 'stale' && isOld(freshness) && !hasEnded() ? freshness : undefined
  }
  const isSaidOnCard = () =>
    !props.worker &&
    !!props.away &&
    stale()?.reason === props.away.reason &&
    (!!props.session.asking || !!props.session.asksPermission || !!props.lane?.questions)
  const oldWords = ({ at, reason }: { at: number; reason: string }) => {
    if (!isSaidOnCard()) return `Last known, ${formatTime(at)}. ${reason}`
    const isOlderThanCard = props.away!.at - at > 60_000
    return isOlderThanCard ? `This chat was last read at ${formatTime(at)}.` : undefined
  }
  const start = () => (
    <div class="flex flex-col items-center gap-1 text-[0.75rem] text-muted-foreground empty:hidden">
      <Show when={loaded().before}>
        <Button
          class="font-normal text-muted-foreground max-md:min-h-11"
          disabled={!!earlier().loading}
          onClick={() => void loadEarlier(Infinity)}
          size="sm"
          variant="ghost"
        >
          {earlier().loading ? 'Loading…' : 'Load earlier'}
        </Button>
      </Show>
      <Show when={earlier().error}>{(text) => <p role="alert">{text()}</p>}</Show>
      <Show when={earlier().start && !loaded().before}>
        <p>This chat starts here</p>
      </Show>
      <Show when={skipped()}>
        {(count) => (
          <p>
            {count()} {count() === 1 ? 'record' : 'records'} here could not be read
          </p>
        )}
      </Show>
      <Show when={changedAt()}>
        {(at) => <p>A new session took over this chat at {formatTime(at())}</p>}
      </Show>
    </div>
  )
  const foldsQuestions = () => props.session.lane.startsWith('ultimate:')
  const questions = () => (
    <Show when={!props.worker && takesMessages(props.session.lead) && Questions()}>
      {(Open) => {
        const OpenQuestions = Open()
        return (
          <OpenQuestions
            asking={props.session.asking}
            picker={
              props.session.picker && {
                ...props.session.picker,
                session: props.session.session,
              }
            }
            lane={props.session.lane}
            folded={foldsQuestions()}
            place={props.place}
          />
        )
      }}
    </Show>
  )
  const end = () => (
    <>
      <div class="-mb-3 h-0" data-chat-end ref={seen.end} />
      <Show when={!entries().length && !loaded().before && !outgoing().length}>
        <Message>Nothing has been said here yet</Message>
      </Show>
      <Show when={submission()}>
        {(item) => <LandingProgress old={isWorkOld()} submission={item()} />}
      </Show>
      <Show when={!foldsQuestions()}>{questions()}</Show>
      <Show when={!props.worker && takesNotes(props.session.lead)}>
        <Outbox
          draft={draft}
          lane={props.session.lane}
          lead={props.session.lead}
          onCheck={props.refetch}
          onThread={openConversation}
          place={props.place}
          sending={sending()}
          session={loaded().session}
          waits={props.session.waits === true}
        />
        <Follow draft={draft} />
      </Show>
    </>
  )
  return (
    <div class="flex min-h-0 flex-1 flex-col max-md:transition-opacity max-md:duration-150 max-md:starting:opacity-0">
      <LandingProject value={landings}>
        <EntriesTranscript
          after={end()}
          before={start()}
          busy={props.session.busy === true}
          isHeld={isHeld()}
          earlier={older()}
          entries={[...leading(), ...entries()]}
          parts={parts}
          place={place}
          workers={
            <Show when={!props.worker && props.session.lead !== 'ultimate' && props.lane}>
              {(lane) => (
                <TeamLine lane={lane()} lead={props.session.lead} onOpen={props.onDetails} />
              )}
            </Show>
          }
        />
      </LandingProject>
      <Show when={foldsQuestions()}>{questions()}</Show>
      <Show when={!isWorkOld() && work()?.paused}>
        {(paused) => (
          <PausedLine
            name={leadName()}
            paused={paused()}
            place={props.place}
            refetch={props.refetchWork}
          />
        )}
      </Show>
      <Show when={stale() && oldWords(stale()!)}>
        {(words) => (
          <output class={cn(column(), 'block shrink-0 pt-2 text-[0.75rem] text-muted-foreground')}>
            {words()}
          </output>
        )}
      </Show>
      <Show
        when={!props.worker || !takesMessages(props.session.lead)}
        fallback={
          <div class={cn(column(), 'shrink-0 pt-2 pb-3.5 text-[0.75rem] text-muted-foreground')}>
            <p class="mb-2">This worker takes messages through its lane.</p>
            <Button
              class="w-full max-md:min-h-11"
              onClick={() => nav()?.open({ page: 'agent', lane: props.session.lane })}
              size="sm"
              variant="outline"
            >
              Message {props.lane?.name ?? 'its lane'}
            </Button>
          </div>
        }
      >
        <Show when={props.lane}>
          {(lane) => (
            <Composer
              detailsOpen={props.detailsOpen}
              draft={draft}
              inside={props.inside}
              lane={lane()}
              said={loaded().entries.findLast(isMessage) ?? props.session.lastMessage}
              newest={loaded().entries.at(-1)?.id ?? 0}
              onDetails={props.onDetails}
              onThread={openConversation}
              place={props.place}
              saidAbove={stale()?.reason}
              session={{ ...props.session, sending: sending() }}
            />
          )}
        </Show>
      </Show>
    </div>
  )
}
