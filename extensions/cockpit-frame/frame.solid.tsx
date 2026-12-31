import { Dynamic } from '@solidjs/web'
import {
  createEffect,
  createMemo,
  createSignal,
  Errored,
  For,
  mapArray,
  Match,
  Show,
  Switch,
} from 'solid-js'
import type { JSX } from '@solidjs/web'
import {
  api,
  cn,
  errorMessage,
  ExtensionName,
  keepLast,
  prefetch,
  ROOT,
  useAction,
  useAllProvidedEntries,
  useConnection,
  useEnabled,
  useExternal,
  useNow,
  usePageVisible,
  useStore,
  useViewport,
} from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import { AllLanesAction, ChooseMainAction, LanesAction, PlacesAction } from '../cockpit/refs.ts'
import type { LastActive, LastLooked, Lane, MainLead, Place } from '../cockpit/refs.ts'
import {
  asOf,
  BarStart,
  CockpitPages,
  isOld,
  LeadMark,
  leadNames,
  lanesEvery,
  laneState,
  OrHealth,
  markSeen,
  waitsElsewhere,
  openChat,
  soonerWhileChecking,
  useOldSince,
} from '../cockpit/ui.solid.tsx'
import type { LaneState, Page } from '../cockpit/ui.solid.tsx'
import { AsksAction } from '../cockpit-inbox/refs.ts'
import { wasSent } from '../cockpit-inbox/ui.solid.tsx'
import { PhotoAction, PrototypesAction, SystemAction } from '../cockpit-design/refs.ts'
import { readDocsAhead } from '../cockpit-design/ui.solid.tsx'
import { SessionAction, WorkAction } from '../cockpit-lane/refs.ts'
import { LaneCloser, openWork, ultimateLaneState } from '../cockpit-lane/ui.solid.tsx'
import { FleetAction, IconsAction, LandedAction, PanelAction } from '../cockpit-system/refs.ts'
import { chatNamed } from '../../lib/chat-lane.shared.ts'
import { isQuiet, lastWaited, notClosed, waitOf, waitsForOwner, workingNow } from './lanes.web.ts'
import { hasMenu, Menu, useKeyboardUp } from './menu.solid.tsx'
import { itemOf } from './pages.web.ts'
import { runningIn } from './work.solid.tsx'
import { isOfOne, listAll, useNavigation } from './navigation.web.ts'
import { unlisted } from './places.web.ts'
import { Sidebar } from './sidebar.solid.tsx'
import { TopBar } from './topbar.solid.tsx'

const shownInline = { conversation: ROOT, onError: keepLast }
const workEvery = 3000
const landedEvery = 5 * 60_000
const placesEvery = 60_000
type OpenPage = Exclude<Page, { page: 'main' | 'lanes' }>
const providers: Record<OpenPage['page'], string> = {
  agent: 'cockpit-lane',
  landed: 'cockpit-lane',
  inbox: 'cockpit-inbox',
  docs: 'cockpit-design',
  design: 'cockpit-design',
  messages: 'cockpit-messages',
  system: 'cockpit-system',
}

const titles: Record<OpenPage['page'], string> = {
  agent: 'Agent',
  landed: 'Landed',
  inbox: 'Inbox',
  docs: 'Plans',
  design: 'Designs',
  messages: 'Agent to agent',
  system: 'Telemetry',
}

const Barred = (props: { title: string; children: JSX.Element }) => (
  <>
    <header class="flex h-12 shrink-0 items-center gap-2.5 border-b px-4.5 max-md:h-13 max-md:px-2">
      <BarStart />
      <b class="truncate font-semibold">{props.title}</b>
    </header>
    {props.children}
  </>
)

const State = (props: { title: string; children?: JSX.Element }) => (
  <div class="m-auto w-[min(440px,100%-32px)] py-10">
    <h1 class="text-[19px] font-[610] tracking-[-0.5px]">{props.title}</h1>
    <div class="mt-2 text-muted-foreground">{props.children}</div>
  </div>
)

function MainLane(props: {
  place: Place
  lanes: Lane[]
  main: MainLead
  stateOf: (lane: Lane) => LaneState
  onChosen: () => void
}) {
  const [failed, setFailed] = createSignal<string>()
  const chosen = () => ('lane' in props.main ? props.main.lane : undefined)
  const lanes = () => props.lanes.filter((lane) => lane.state !== 'offline' || lane.id === chosen())
  const choose = async (lane: string) => {
    try {
      await api.action(ChooseMainAction, { place: props.place.id, lane }, { conversationId: ROOT })
      props.onChosen()
    } catch (error) {
      setFailed(errorMessage(error))
    }
  }
  return (
    <State title={chosen() ? 'Your main lane' : 'Choose your main lane'}>
      <p>The Agents page opens the chat of this lane first. You can choose another one later.</p>
      <Show when={failed()}>
        {(reason) => (
          <p class="mt-2 text-error" role="alert">
            {reason()}
          </p>
        )}
      </Show>
      <ul class="mt-5 border-t text-foreground">
        <For each={lanes()} keyed={(lane) => lane.id}>
          {(lane) => (
            <li class="border-b">
              <Button
                aria-current={lane().id === chosen() ? 'true' : undefined}
                aria-label={`Make ${lane().name} on ${lane().host} the main lane`}
                class="flex min-h-14 w-full items-center justify-start gap-3 px-1 text-left font-normal hover:bg-foreground/5"
                onClick={() => choose(lane().id)}
                size={null}
                variant={null}
              >
                <LeadMark class="size-[17px] shrink-0" lead={lane().lead} />
                <span class="min-w-0 flex-1">
                  <b class="block truncate font-[550]">{lane().name}</b>
                  <span class="block truncate text-[12px] text-muted-foreground">
                    {lane().lead ? leadNames[lane().lead!] : 'Unknown agent'} on {lane().host},{' '}
                    {props.stateOf(lane())}
                  </span>
                </span>
                <span class="text-muted-foreground">
                  {lane().id === chosen() ? 'Main lane' : 'Choose'}
                </span>
              </Button>
            </li>
          )}
        </For>
      </ul>
    </State>
  )
}

function PageHost(props: { place: Place; page: OpenPage }) {
  const pages = useAllProvidedEntries(CockpitPages, () => null)
  const shown = createMemo(() => {
    const { page } = props.page
    return pages()
      .flatMap(({ extension, value }) => (value?.page === page ? [{ extension, value }] : []))
      .at(-1)
  })
  const noDesign = () => props.page.page === 'design' && props.place.tool
  const noRepository = () =>
    (props.page.page === 'docs' && !props.place.docs) ||
    (props.page.page === 'design' && !props.place.design)
  return (
    <Switch
      fallback={
        <Barred title={titles[props.page.page]}>
          <State title="This page is not here">
            {props.page.page === 'messages'
              ? 'Set cockpit.bld to the bld program'
              : `Turn on ${providers[props.page.page]}`}{' '}
            in the project settings of this Ultimate.
          </State>
        </Barred>
      }
    >
      <Match when={noDesign()}>
        <Barred title={titles.design}>
          <State title={`${props.place.title} is a tool, so it has no designs`} />
        </Barred>
      </Match>
      <Match when={noRepository()}>
        <Barred title={titles[props.page.page]}>
          <State title={`${props.place.title} has no repository to read`}>
            Set its repo under cockpit.places in the project settings of this Ultimate.
          </State>
        </Barred>
      </Match>
      <Match when={shown()}>
        {(page) => (
          <Errored
            fallback={(error) => (
              <Barred title={titles[props.page.page]}>
                <State title="This page failed">{errorMessage(error())}</State>
              </Barred>
            )}
          >
            <For each={[`${props.place.id}/${props.page.page}`]}>
              {() => (
                <ExtensionName value={page().extension}>
                  <Dynamic
                    component={page().value.component}
                    page={props.page}
                    place={props.place.id}
                  />
                </ExtensionName>
              )}
            </For>
          </Errored>
        )}
      </Match>
    </Switch>
  )
}

async function readAhead({
  place,
  design,
  docs,
  telemetry,
  chats,
}: {
  place: string
  design: boolean
  docs: boolean
  telemetry: boolean
  chats: string[]
}) {
  for (const lane of chats) await prefetch(SessionAction, { place, lane })
  if (docs) await readDocsAhead(place)
  if (telemetry) {
    await prefetch(PanelAction, null)
    await prefetch(FleetAction, null)
  }
  if (!design) return
  await prefetch(PrototypesAction, null)
  await prefetch(SystemAction, { place })
  await prefetch(PhotoAction, { place })
}

const offlineAfterMs = 3000

function ConnectionLine() {
  const connection = useConnection()
  const signInEnded = useStore((state) => state.signInEnded)
  const now = useNow(1000, () => connection().status !== 'open')
  const isOffline = () =>
    connection().status !== 'open' && now() - connection().since >= offlineAfterMs
  return (
    <output class="block shrink-0">
      <Show when={signInEnded() || isOffline()}>
        <span class="flex min-h-9 items-center justify-center gap-3 border-b bg-muted px-4 py-1">
          <Show fallback="No connection. Trying again." when={signInEnded()}>
            <span>Your sign-in ended.</span>
            <Button class="max-md:min-h-11" onClick={() => location.reload()} size="sm">
              Sign in again
            </Button>
          </Show>
        </span>
      </Show>
    </output>
  )
}

function Window(props: {
  places: Place[]
  active: LastActive
  looked: LastLooked
  onRead: () => void
}) {
  const viewport = useViewport()
  const nav = useNavigation(() => props.places)
  const place = createMemo((last?: Place) => {
    const open = nav.place() ?? props.places[0].id
    return props.places.find(({ id }) => id === open) ?? (last?.id === open ? last : unlisted(open))
  })
  const places = () => (props.places.includes(place()) ? props.places : [...props.places, place()])
  const appName = useStore(
    ({ system }) => (system?.project.settings.app as { name?: string } | undefined)?.name,
  )
  const lanes = useAction(LanesAction, () => ({ place: place().id }), {
    ...shownInline,
    every: lanesEvery,
  })
  createEffect(
    () => !!(lanes.data() ?? lanes.error()),
    (isRead) => {
      if (isRead) props.onRead()
    },
  )
  const lanesOld = useOldSince(lanes.kept)
  const [closed, setClosed] = createSignal<Record<string, number>>({})
  const isClosed = ({ id, host }: Lane, on = lanes.data()?.hosts) => {
    const freshness = on?.find((item) => item.host === host)?.freshness
    const readAt = freshness && freshness.state !== 'unavailable' ? freshness.at : 0
    return readAt < (closed()[id] ?? 0)
  }
  const listed = createMemo(() => lanes.data()?.lanes.filter((lane) => !isClosed(lane)))
  const hosts = createMemo(() =>
    (lanes.data()?.hosts ?? []).map(({ host, freshness }) => ({
      host,
      freshness: asOf(freshness, lanesOld()),
    })),
  )
  const isAll = createMemo(() => !!nav.listsAll?.())
  const allTitle = () => (hostsInView().length > 1 ? 'All computers' : 'All projects')
  const allRead = mapArray(
    () => (isAll() ? ['all'] : []),
    () => {
      const read = useAction(AllLanesAction, null, { ...shownInline, every: lanesEvery })
      return { read, oldSince: useOldSince(read.kept) }
    },
  )
  const all = createMemo(() => {
    const [shown] = allRead()
    const data = shown?.read.data()
    return {
      error: shown?.read.error()?.message,
      lanes: data?.lanes.filter((lane) => !isClosed(lane, data.hosts)),
      hosts: (data?.hosts ?? []).map(({ host, freshness }) => ({
        host,
        freshness: asOf(freshness, shown?.oldSince()),
      })),
    }
  })
  const inView = () => (isAll() ? all().lanes : listed())
  const hostsInView = () => (isAll() && all().lanes ? all().hosts : hosts())
  const ownUltimate = createMemo(() => {
    const { id } = place()
    return lanes.data()?.lanes.some((lane) => lane.lead === 'ultimate' && lane.place === id)
      ? [id]
      : []
  })
  const ultimates = createMemo(() => {
    const others = (isAll() ? all().lanes : undefined)?.flatMap(({ lead, place: of }) =>
      lead === 'ultimate' && of !== null ? [of] : [],
    )
    return [...new Set([...ownUltimate(), ...(others ?? [])])]
  })
  const works = mapArray(ultimates, (id) => {
    const read = useAction(WorkAction, { place: id }, { ...shownInline, every: workEvery })
    const oldSince = useOldSince(read.kept)
    const work = createMemo(() => {
      const failed = read.error()
      const data = read.data()
      if (data?.state === 'open') return { ...data, freshness: asOf(data.freshness, oldSince()) }
      return failed && !data ? { state: 'unavailable' as const, reason: failed.message } : data
    })
    return { id, work }
  })
  const workIn = (id: string | null) =>
    works()
      .find((item) => item.id === id)
      ?.work()
  const work = createMemo(() => workIn(ownUltimate()[0] ?? null))
  const asks = useAction(AsksAction, null, { ...shownInline, every: soonerWhileChecking(15_000) })
  const hasTelemetry = useEnabled('cockpit-system')
  const whileOn = (ms: number) => () => (hasTelemetry() ? ms : undefined)
  const landed = useAction(LandedAction, null, { ...shownInline, every: whileOn(landedEvery) })
  const landedOld = useOldSince(landed.kept)
  const news = createMemo(() => {
    const data = landed.data()
    return data && { ...data, freshness: asOf(data.freshness, landedOld()) }
  })
  const icons = useAction(IconsAction, null, shownInline)
  const chat = useExternal(openChat.get, openChat.subscribe)
  const isOf =
    ({ id, place: of }: Pick<Lane, 'id' | 'place'>) =>
    (item: { laneId?: string; place: string | null }) =>
      item.laneId === id && item.place === of
  const saidIn = (lane: Lane) => asks.data()?.said.some(isOf(lane))
  const known = (lane: Lane) =>
    lane.lead === 'ultimate'
      ? ultimateLaneState(workIn(lane.place))
      : laneState(
          lane,
          hostsInView().some(({ host, freshness }) => host === lane.host && isOld(freshness)),
          chat(),
        )
  const unanswered = () => asks.data()?.asks.filter(({ qid }) => !wasSent(qid))
  const asksToGoOn = (lane: Lane) => unanswered()?.some((ask) => ask.permission && isOf(lane)(ask))
  const stateOf = (lane: Lane): LaneState => {
    if (asksToGoOn(lane)) return 'asks'
    const state = known(lane)
    return (state === 'idle' || state === 'ended') && saidIn(lane) ? 'needs a reply' : state
  }
  const open = createMemo(() => unanswered()?.filter((ask) => ask.delivery !== 'pending'))
  const asksOld = useOldSince(asks.kept)
  const now = useNow(60_000)
  const isLedgerUnread = () => asks.data()?.freshness.state === 'unavailable'
  const waiting = (id: string) => {
    const shown = open()
    const said = asks.data()?.said ?? []
    const count = shown && [...shown, ...said].filter((ask) => ask.place === id).length
    return count === 0 && isLedgerUnread() ? undefined : count
  }
  const everywhere = () => {
    const shown = open()
    const count = shown && shown.length + (asks.data()?.said.length ?? 0)
    return count === 0 && isLedgerUnread() ? undefined : count
  }
  const questions = () => (isAll() ? everywhere() : waiting(place().id))
  createEffect(
    () => {
      const name = `${appName() ?? 'Cockpit'} - ${(isAll() ? allTitle() : place().title).toUpperCase()}`
      return questions() ? `(${questions()}) ${name}` : name
    },
    (title) => {
      document.title = title
    },
  )
  const elsewhere = createMemo(() => {
    if (isAll()) return 0
    const here = place().id
    return [...(open() ?? []), ...(asks.data()?.said ?? [])].filter((ask) => ask.place !== here)
      .length
  })
  const waited = (lane: Lane) => {
    const hadAsked = lane.lead === 'ultimate' && !!openWork(workIn(lane.place))?.asks.length
    return lastWaited(lane, stateOf(lane), hadAsked, asks.data())
  }
  const placeIn = (lane: string) => {
    const id = chatNamed(lane)?.lane ?? lane
    const shown = inView()?.find((item) => item.id === id)
    return shown ? shown.place : place().id
  }
  const asksOf = (id: string, of = placeIn(id)) =>
    open()?.filter(isOf({ id, place: of })).length ?? 0
  const countOf = (id: string, of = placeIn(id)) =>
    asksOf(id, of) + (asks.data()?.said.filter(isOf({ id, place: of })).length ?? 0)
  const visible = usePageVisible()
  createEffect(
    () => {
      const read = lanes.data()
      const { id } = place()
      return visible() && read && read.active[id] > read.looked[id]
        ? { place: id, at: read.active[id] }
        : undefined
    },
    (seen) => {
      if (seen) void markSeen(seen)
    },
  )
  const asked = createMemo((): Page => {
    const shown = nav.page()
    return shown.page === 'lanes' && viewport() !== 'phone' ? { page: 'agent' } : shown
  })
  const isReadingAgain = () =>
    lanes.kept() !== undefined ||
    !!lanes.error() ||
    !!lanes.data()?.hosts.some(({ freshness }) => freshness.state === 'stale' && !isOld(freshness))
  const openedAlone = createMemo((last?: Lane): Lane | undefined => {
    const to = asked()
    const read = lanes.data()
    const { id } = place()
    if (to.page !== 'agent' || to.lane || !read || 'lane' in read.main) return undefined
    if (last?.place === id && !isClosed(last)) return last
    const [only, ...others] = notClosed(listed())
    const mayBeWrong = read.hosts.some(
      ({ host, freshness }) =>
        freshness.state === 'unavailable' || (host === only?.host && freshness.state === 'stale'),
    )
    if (isReadingAgain() || mayBeWrong) return undefined
    return only?.place === id && !others.length ? only : undefined
  })
  const page = createMemo((): Page => {
    const to = asked()
    const alone = openedAlone()
    return to.page === 'agent' && alone ? { ...to, lane: alone.id } : to
  })
  const main = () => lanes.data()?.main
  const undecided = () => {
    const shown = page()
    const lead = main()
    return (
      shown.page === 'main' ||
      shown.page === 'lanes' ||
      (shown.page === 'agent' && !shown.lane && !(lead && 'lane' in lead))
    )
  }
  const paged = () => page() as OpenPage
  const besides = createMemo(() => {
    const shown = page()
    if (shown.page === 'inbox' || shown.page === 'system') return 0
    const lead = main()
    const first = lead && 'lane' in lead ? lead.lane : undefined
    const on = shown.page === 'agent' && !shown.worker ? (shown.lane ?? first) : undefined
    return (questions() ?? 0) - (on ? countOf(on, place().id) : 0)
  })
  createEffect(besides, waitsElsewhere.set)
  const likelyNext = createMemo(
    () => {
      const read = lanes.data()
      if (!read) return undefined
      const first = 'lane' in read.main ? read.main.lane : undefined
      const shown = page()
      const onScreen = shown.page === 'agent' ? (shown.lane ?? first) : undefined
      const awake = read.lanes.filter((lane) => !isQuiet(lane, stateOf(lane))).map(({ id }) => id)
      const chats = [...new Set(first === undefined ? awake : [first, ...awake])]
      return {
        place: place().id,
        design: place().design,
        docs: place().docs,
        telemetry: hasTelemetry(),
        chats: chats.filter((id) => id !== onScreen),
      }
    },
    { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  )
  createEffect(likelyNext, (next) => {
    if (next) void readAhead(next)
  })
  const choosing = () => {
    const lead = main()
    if (page().page === 'agent' && notClosed(listed()).length < 2 && isReadingAgain())
      return undefined
    return lead && (lead.state === 'choose' || page().page === 'main') && lanes.data()?.lanes.length
      ? lead
      : undefined
  }
  const none = () => {
    const lead = main()
    return lead?.state === 'none' ? lead : undefined
  }
  const working = createMemo(() => {
    const shown = isAll() ? all().lanes : lanes.data()?.lanes
    const inFlight = (isAll() ? works().map((item) => item.work()) : [work()])
      .map(openWork)
      .reduce((sum, doing) => sum + (doing && !isOld(doing.freshness) ? runningIn(doing) : 0), 0)
    return shown && workingNow(shown, stateOf, inFlight)
  })
  const openReopened = async (lane: string, to?: string) => {
    const from = location.hash
    await lanes.refetch()
    if (location.hash === from) nav.open({ page: 'agent', lane }, to)
  }
  const isKeyboardUp = useKeyboardUp()
  const showsMenu = () => viewport() === 'phone' && hasMenu(page()) && !isKeyboardUp()
  const isListUnread = () => (!open() && !asks.loading()) || isLedgerUnread()
  const isUnreadHere = () =>
    isListUnread() || !!asks.data()?.unread.some((missing) => missing.place === place().id)
  const isAsksUnread = () => (isAll() ? isListUnread() : isUnreadHere())
  const isElsewhereUnread = () =>
    (isAll() && isUnreadHere()) ||
    !!asks.data()?.unread.some((missing) => missing.place !== place().id)
  const hasSidebar = () =>
    viewport() === 'phone'
      ? page().page === 'lanes'
      : itemOf(page()) !== 'inbox' && !nav.sidebarHidden()
  const waitsIn = (lane: Lane) => waitsForOwner(stateOf(lane), countOf(lane.id)) || waited(lane)
  const waits = () => !!inView()?.some(waitsIn)
  const chooseAll = (on: boolean) => {
    listAll(on)
    if (!on) return
    if (nav.sidebarHidden()) nav.toggleSidebar()
    if (viewport() === 'phone') nav.open({ page: 'lanes' })
    else if (itemOf(nav.page()) === 'inbox' || isOfOne(nav.page())) nav.open({ page: 'agent' })
  }
  const ended = (of: Lane) => stateOf(of) === 'ended' && (viewport() !== 'phone' || !countOf(of.id))
  const laneCount = () => {
    const lead = main()
    const isMain = ({ id }: Lane) => !isAll() && !!lead && 'lane' in lead && id === lead.lane
    return inView()?.filter((lane) => !ended(lane) || isMain(lane)).length
  }
  const titleOf = (id: string | null) => props.places.find((item) => item.id === id)?.title
  const sidebar = () => (
    <Sidebar
      all={isAll() ? { titleOf } : undefined}
      asksOf={asksOf}
      countOf={countOf}
      ended={ended}
      error={isAll() ? all().error : lanes.error()?.message}
      hosts={isAll() ? all().hosts : hosts()}
      landed={news()}
      lanes={inView()}
      main={main()}
      onReopened={(lane, to) => void openReopened(lane, to)}
      page={page()}
      place={place().id}
      stateOf={stateOf}
      waits={waitsIn}
      waitOf={(lane) => waitOf(lane, now(), open(), asksOld() ? undefined : asks.data())}
      work={work()}
    />
  )
  return (
    <>
      <Show when={viewport() !== 'phone' || hasMenu(page())}>
        <TopBar
          all={
            props.places.length > 1
              ? {
                  title: allTitle(),
                  isOn: isAll(),
                  count: everywhere(),
                  isUnread: isListUnread(),
                  choose: chooseAll,
                }
              : undefined
          }
          active={lanes.data()?.active ?? props.active}
          elsewhere={elsewhere()}
          elsewhereUnread={isElsewhereUnread()}
          icons={icons.data()?.icons}
          isUnread={isAsksUnread()}
          list={page().page === 'lanes' ? { count: laneCount() } : undefined}
          looked={lanes.data()?.looked ?? props.looked}
          nav={nav}
          place={place()}
          places={places()}
          questions={questions()}
          waiting={waiting}
          waits={!hasSidebar() && waits()}
          working={working()}
        />
      </Show>
      <ConnectionLine />
      <div class="flex min-h-0 flex-1">
        <Show when={hasSidebar()}>
          <aside
            aria-label={`${isAll() ? allTitle() : place().title} lanes`}
            class={cn(
              'flex shrink-0 flex-col bg-sidebar',
              viewport() === 'phone' ? 'w-full' : 'w-72 border-r',
            )}
          >
            {sidebar()}
          </aside>
        </Show>
        <main
          class={cn(
            'flex min-w-0 flex-1 flex-col overflow-y-auto',
            page().page === 'lanes' && 'hidden',
          )}
        >
          <Show when={undecided()} fallback={<PageHost page={paged()} place={place()} />}>
            <Barred title="Main lane">
              <Switch fallback={<State title="Reading the lanes" />}>
                <Match when={choosing()}>
                  {(lead) => (
                    <MainLane
                      lanes={lanes.data()?.lanes ?? []}
                      main={lead()}
                      onChosen={() => {
                        void lanes.refetch()
                        nav.open({ page: 'agent' })
                      }}
                      place={place()}
                      stateOf={stateOf}
                    />
                  )}
                </Match>
                <Match when={none()}>
                  {(lead) => (
                    <State title="No lanes">
                      <OrHealth part="lanes">{lead().reason}</OrHealth>
                    </State>
                  )}
                </Match>
                <Match when={lanes.error()}>
                  {(error) => (
                    <State title="The lanes cannot be read">
                      <OrHealth part="lanes">{error().message}</OrHealth>
                    </State>
                  )}
                </Match>
              </Switch>
            </Barred>
          </Show>
        </main>
      </div>
      <Show when={showsMenu()}>
        <Menu
          elsewhere={elsewhere()}
          elsewhereUnread={isElsewhereUnread()}
          isUnread={isAsksUnread()}
          ofAll={isAll()}
          open={(to) => nav.open(to)}
          page={page()}
          place={place()}
          questions={questions()}
          waits={waits()}
        />
      </Show>
      <LaneCloser
        onReopened={(lane, to) => void openReopened(lane, to)}
        onClosed={({ id }, at) => {
          setClosed((before) => ({ ...before, [id]: at }))
          const shown = page()
          if (shown.page === 'agent' && shown.lane === id)
            nav.open({ page: viewport() === 'phone' ? 'lanes' : 'agent' })
        }}
      />
    </>
  )
}

export function Frame() {
  const places = useAction(PlacesAction, null, { ...shownInline, every: placesEvery })
  const [isRead, setIsRead] = createSignal(false)
  return (
    <div
      class="relative flex min-h-0 flex-1 flex-col bg-background text-[13px] leading-[1.45] text-foreground"
      data-cockpit-ready={isRead() || places.error() ? 'true' : undefined}
      data-theme="light"
      data-ui="cockpit"
    >
      <Switch fallback={<State title="Opening the cockpit" />}>
        <Match when={places.data()}>
          {(data) => (
            <Window
              active={data().active}
              looked={data().looked}
              onRead={() => setIsRead(true)}
              places={data().places}
            />
          )}
        </Match>
        <Match when={places.error()}>
          {(error) => <State title="The cockpit cannot open">{error().message}</State>}
        </Match>
      </Switch>
    </div>
  )
}
