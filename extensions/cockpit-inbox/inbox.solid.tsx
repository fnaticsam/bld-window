import { ChevronLeft, ChevronRight } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Match, Show, Switch, untrack } from 'solid-js'
import { Dynamic } from '@solidjs/web'
import type { JSX } from '@solidjs/web'
import {
  cn,
  column,
  formatTime,
  keepLast,
  plural,
  ROOT,
  useAction,
  usePageVisible,
  useProvided,
  useViewport,
} from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { Skeleton } from '@/components/ui/skeleton.solid.tsx'
import { shownLane } from '../../lib/lane-name.shared.ts'
import { plainWords } from '../../lib/question-words.shared.ts'
import { PlacesAction } from '../cockpit/refs.ts'
import type { Asking, TerminalAsk } from '../cockpit/refs.ts'
import { ApprovalBox, useScans } from '../cockpit-confirm/ui.solid.tsx'
import type { Approval } from '../cockpit-confirm/ui.solid.tsx'
import { LaneChat } from '../cockpit-lane/ui.solid.tsx'
import { IconsAction } from '../cockpit-system/refs.ts'
import {
  CockpitInboxNotice,
  CockpitNavigation,
  CockpitSidebarFoot,
  InboxTabs,
  leadNames,
  OrHealth,
  soonerWhileChecking,
} from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { wordsIn } from './attached.web.ts'
import { allDrafts, storedDraft, unsentTexts } from './drafts.web.ts'
import type { Draft } from './drafts.web.ts'
import { Answered, Nothing, Row, Section, SilentLane, Toast } from './list.solid.tsx'
import type { Project } from './list.solid.tsx'
import { spokenTitle } from './exact.solid.tsx'
import { kindOf, listTitle } from './looks.shared.ts'
import { askerOf, askTime, Card, Ended, Header, Sent, wasApproved } from './question.solid.tsx'
import { isPermission } from './permission.shared.ts'
import { PermissionCard, PermissionOver, permissionWords } from './permission.solid.tsx'
import { allGiven, givenTo, isOver } from './permission.web.ts'
import { isMove } from './move.shared.ts'
import { MoveOver } from './move.solid.tsx'
import { questionBox } from './question-parts.solid.tsx'
import { AnsweredAction, AsksAction } from './refs.ts'
import type { Answered as AnsweredBefore, Ask, Said, Silent, Unread } from './refs.ts'
import { askOfPicker, isPicker } from './route.web.ts'
import type { OpenPicker } from './route.web.ts'
import { askInTerminal, sessionOf } from './terminal.shared.ts'

const everyMs = 15_000
const onScreenEveryMs = 3000

function useShownAsks(every = () => everyMs) {
  const read = useAction(AsksAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: (known) =>
      soonerWhileChecking(
        known?.asks.some(({ permission }) => permission) ? onScreenEveryMs : every(),
      )(known),
  })
  const freshness = () => read.data()?.freshness
  const asks = () => read.data()?.asks ?? []
  const said = () => read.data()?.said ?? []
  const missing = () => read.data()?.unread ?? []
  const silent = () =>
    (read.data()?.silent ?? []).filter(
      (lane) =>
        lane.unreachable ||
        !asks().some(
          ({ laneId, delivery, move }) => laneId === lane.laneId && delivery !== 'pending' && !move,
        ),
    )
  const loading = () => !!read.data()?.checking || (!read.data() && !read.error())
  const unread = () => {
    const now = freshness()
    if (now?.state === 'unavailable') return now.reason
    return read.data() ? undefined : read.error()?.message
  }
  const late = () => {
    const now = freshness()
    if (now?.state === 'stale') return `Last read at ${formatTime(now.at)}. ${now.reason}`
    return read.data() && read.error() ? read.error()?.message : undefined
  }
  const stopped = () => read.data()?.stopped ?? []
  const unreachable = (qid: string, lane?: string) =>
    [...missing(), ...stopped().map((place) => ({ place, laneId: `ultimate:${place}` }))].some(
      ({ place, laneId }) =>
        laneId === lane ||
        (laneId === `ultimate:${place}` &&
          ['ask', 'todo'].some((kind) => qid.startsWith(`board.${kind}:${place}:`))),
    )
  const unreadLane = (qid: string, about?: Ask) => {
    const from = sessionOf(qid) ?? (about?.permission?.mayBeQuestion ? about : undefined)
    if (!from) return undefined
    const lane = about?.laneId
    const isOf = (laneId: string | undefined, host: string) =>
      lane ? laneId === lane : host === from.host
    const isOff = asks().some((ask) => ask.offSince !== undefined && isOf(ask.laneId, ask.host))
    return (
      [...missing(), ...(read.data()?.behind ?? [])].find(
        ({ laneId, cannotRead }) => cannotRead && isOf(laneId, cannotRead),
      ) ?? (isOff ? { reason: `${from.host} does not answer.` } : undefined)
    )
  }
  const closedTexts = () =>
    loading() || unread() !== undefined || late() !== undefined
      ? []
      : unsentTexts().filter(
          ({ ask }) =>
            !asks().some(({ qid }) => qid === ask.qid) &&
            !unreachable(ask.qid, ask.laneId) &&
            !unreadLane(ask.qid, ask),
        )
  const { refetch } = read
  return {
    refetch,
    asks,
    said,
    missing,
    silent,
    stopped,
    loading,
    unread,
    late,
    unreachable,
    unreadLane,
    closedTexts,
  }
}

const detailsOf = ({ detail, readAt }: Unread) => [
  ...(detail ? [detail] : []),
  ...(readAt === undefined ? [] : [`Last read at ${formatTime(readAt)}.`]),
]

function Missing(props: { unread: Unread[]; class: string }) {
  const notices = () => [...Map.groupBy(props.unread, ({ reason }) => reason)]
  return (
    <For each={notices()} keyed={([reason]) => reason}>
      {(notice) => (
        <output class={cn('block text-warning', props.class)}>
          <Show when={notice()[1].flatMap(detailsOf).join(' ')} fallback={notice()[0]}>
            {(details) => (
              <Collapsible>
                {notice()[0]}{' '}
                <CollapsibleTrigger class="relative underline underline-offset-2 after:absolute after:-inset-3.5 md:after:hidden">
                  Why?
                </CollapsibleTrigger>
                <CollapsibleContent class="text-muted-foreground">{details()}</CollapsibleContent>
              </Collapsible>
            )}
          </Show>
          <Show when={notice()[1][0].link}>
            {(link) => (
              <a
                class="mt-1 block w-fit underline underline-offset-2 max-md:py-2.5"
                href={link()}
                rel="noreferrer"
                target="_blank"
              >
                Open it in Claude
              </a>
            )}
          </Show>
        </output>
      )}
    </For>
  )
}

const mostAnswered = 20

const sentBefore = (answered: AnsweredBefore): Draft => ({
  ...answered,
  key: '',
  state: 'sent',
  changed: false,
})

const chatPrefix = 'chat:'
const chatOf = ({ place, laneId }: Said | Silent) => `${chatPrefix}${place}:${laneId}`
function chatIn(id: string | undefined) {
  if (!id?.startsWith(chatPrefix)) return undefined
  const [, place, ...lane] = id.split(':')
  return { id, place, lane: lane.join(':') }
}

function Unopened(props: { why: string | undefined; retry: () => Promise<unknown> }) {
  const [isTrying, setIsTrying] = createSignal(false)
  const retry = async () => {
    setIsTrying(true)
    await props.retry()
    setIsTrying(false)
  }
  return (
    <Show
      when={props.why}
      fallback={
        <output aria-label="Reading the question">
          <Skeleton class="my-[18px] h-72 rounded-[14px]" />
        </output>
      }
    >
      {(why) => (
        <div class="my-[18px]" role="alert">
          <b class="block font-[550]">This question cannot be read</b>
          <p class="mt-1 wrap-anywhere text-muted-foreground">{why()}</p>
          <Button
            class="mt-3.5 h-11 w-full"
            disabled={isTrying()}
            onClick={retry}
            variant="outline"
          >
            {isTrying() ? 'Reading…' : 'Try again'}
          </Button>
        </div>
      )}
    </Show>
  )
}

function PermissionPane(props: {
  qid: string
  before: Draft[]
  asks: Ask[]
  place: string
  known: boolean
  cannotRead: boolean
  unopened: JSX.Element
  refresh: () => Promise<unknown>
  onLeft: () => void
}) {
  const open = () => props.asks.find((item) => item.qid === props.qid)
  const seen = createMemo<Ask | undefined>((previous) => open() ?? previous)
  const became = createMemo<string | undefined>((previous) => {
    const before = seen()
    if (props.asks.some(({ qid }) => qid === previous) && !open()) return previous
    return before?.permission?.mayBeQuestion && !open()
      ? (props.asks.find(({ laneId, qid }) => laneId === before.laneId && sessionOf(qid))?.qid ??
          previous)
      : undefined
  })
  const shown = () => {
    if (isOver(props.qid)) return undefined
    return open() ?? (givenTo(props.qid) && !props.known ? seen() : undefined)
  }
  return (
    <Show
      when={shown()}
      fallback={
        <Show
          fallback={props.unopened}
          when={(props.known && !props.cannotRead) || isOver(props.qid) || became()}
        >
          <div class={cn(questionBox, 'md:*:my-0 md:*:border-0 md:*:p-0')}>
            <For
              each={[became()].filter((qid) => qid !== undefined)}
              fallback={<PermissionOver ask={seen()} qid={props.qid} />}
            >
              {(qid) => <Pane {...props} qid={qid} />}
            </For>
          </div>
        </Show>
      }
    >
      {(ask) => (
        <PermissionCard
          ask={ask()}
          header={<Header ask={ask()} place={props.place} />}
          refresh={props.refresh}
        />
      )}
    </Show>
  )
}

function Pane(props: {
  qid: string
  before: Draft[]
  asks: Ask[]
  place: string
  known: boolean
  cannotRead: boolean
  unopened: JSX.Element
  refresh: () => Promise<unknown>
  onLeft: () => void
}) {
  const draft = () =>
    storedDraft(props.qid) ?? unsentTexts().find((typed) => typed.ask.qid === props.qid)
  const isOpen = () => props.asks.some((item) => item.qid === props.qid)
  const sent = () => {
    const here = draft()
    if (here?.state === 'sent') return here
    return isOpen() ? undefined : props.before.find((item) => item.ask.qid === props.qid)
  }
  const ask = createMemo<Ask | undefined>((previous) => {
    const open = props.asks.find((item) => item.qid === props.qid)
    return (
      open ?? sent()?.ask ?? draft()?.ask ?? (previous?.qid === props.qid ? previous : undefined)
    )
  })
  return (
    <Switch fallback={props.unopened}>
      <Match when={sent()}>{(answer) => <Sent draft={answer()} place={props.place} />}</Match>
      <Match when={isOpen() || draft()?.state === 'sending' ? ask() : undefined}>
        {(open) => (
          <Card ask={open()} onLeft={props.onLeft} place={props.place} refresh={props.refresh} />
        )}
      </Match>
      <Match when={props.known && isMove(props.qid)}>
        <MoveOver ask={ask()} />
      </Match>
      <Match when={props.known}>
        <Ended
          ask={ask()}
          cannotRead={props.cannotRead}
          draft={draft()}
          place={props.place}
          qid={props.qid}
          unopened={props.unopened}
        />
      </Match>
    </Switch>
  )
}

const mayBeSent = (draft: Draft) => !!(draft.lost || draft.sentUnscanned)
export const wasSent = (qid: string) => storedDraft(qid)?.state === 'sent' || isOver(qid)

function wentOut(qid: string) {
  const draft = storedDraft(qid)
  return givenTo(qid)?.state === 'used' || (draft?.state === 'sent' && !draft.closedAs)
}

export function InboxPage(props: { place: string; page: Page }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const visible = usePageVisible()
  const viewport = useViewport()
  const read = useShownAsks(() => (visible() ? onScreenEveryMs : everyMs))
  const places = useAction(PlacesAction, null, { conversation: ROOT, onError: keepLast })
  const icons = useAction(IconsAction, null, { conversation: ROOT, onError: keepLast })
  const Notice = useProvided(CockpitInboxNotice, () => null)
  const Foot = useProvided(CockpitSidebarFoot, () => null)
  const markOf = (place: string | null): Project => ({
    color: places.data()?.places.find(({ id }) => id === place)?.color,
    icon: place === null ? undefined : icons.data()?.icons[place],
  })
  const titleOf = (place: string | null) =>
    places.data()?.places.find(({ id }) => id === place)?.title
  const isMine = ({ place }: { place: string | null }) => place === props.place
  const mineFirst = <T,>(all: T[], of: (item: T) => { place: string | null }) => [
    ...all.filter((item) => isMine(of(item))),
    ...all.filter((item) => !isMine(of(item))),
  ]
  const from = (asker: Pick<Ask, 'lane' | 'label' | 'place'>) =>
    askerOf({
      lane: shownLane(asker),
      project: isMine(asker) ? undefined : titleOf(asker.place),
    })
  const open = createMemo(() => read.asks().filter(({ qid }) => !wasSent(qid)))
  const waiting = createMemo(() => open().filter(({ delivery }) => delivery !== 'pending'))
  const recording = createMemo(() =>
    mineFirst(
      open().filter(({ delivery }) => delivery === 'pending'),
      (ask) => ask,
    ),
  )
  const groupOf = (place: string | null) => ({
    place,
    asks: waiting().filter((ask) => ask.place === place),
    said: read.said().filter((said) => said.place === place),
  })
  const mine = createMemo(() => groupOf(props.place))
  const others = createMemo(() =>
    [...new Set([...waiting(), ...read.said()].map(({ place }) => place))]
      .filter((place) => place !== null && place !== props.place)
      .map(groupOf),
  )
  const unowned = createMemo(() => groupOf(null))
  const listed = createMemo(() =>
    [mine(), ...others(), unowned()].flatMap(({ asks, said }) => [
      ...asks.map(({ qid }) => qid),
      ...said.map(chatOf),
    ]),
  )
  const hasMine = () => mine().asks.length + mine().said.length > 0
  const closed = createMemo(() => {
    const drafts = mineFirst(read.closedTexts(), ({ ask }) => ask)
    return [
      { title: 'Closed before you sent', drafts: drafts.filter((draft) => !mayBeSent(draft)) },
      { title: 'Not confirmed', drafts: drafts.filter(mayBeSent) },
    ].filter((group) => group.drafts.length)
  })
  const hasRead = createMemo<boolean>((known) => known || !read.loading())
  const isUnsure = () => read.unread() !== undefined || read.late() !== undefined
  const hasNothing = () =>
    !read.loading() &&
    !isUnsure() &&
    !read.missing().length &&
    !listed().length &&
    !read.closedTexts().some(mayBeSent)
  const ofMine = () => {
    if (!hasRead() || hasMine() || hasNothing()) return undefined
    if (read.loading()) return listed().length ? undefined : 'Reading questions…'
    const missing = listed().length ? read.missing().filter(isMine) : read.missing()
    if (isUnsure() || missing.length) return 'Questions may be missing.'
    const isGone = listed().length && places.data() && !titleOf(props.place)
    return isGone ? 'This project is no longer in the list.' : undefined
  }
  const history = useAction(AnsweredAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: soonerWhileChecking(60_000),
  })
  const before = createMemo(() => history.data()?.answered.map(sentBefore) ?? [])
  const answered = createMemo(() => {
    const here = allDrafts().filter(({ state, ask }) => state === 'sent' && !isPicker(ask))
    const both = new Map([...before(), ...here].map((draft) => [draft.ask.qid, draft]))
    return [...both.values()]
      .toSorted((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0))
      .slice(0, mostAnswered)
  })
  const unreadHistory = () => {
    const lost = history.data()?.missing ?? []
    const shownAbove = read.unread() ?? read.late() ?? ''
    const reasons = lost
      .filter(({ reason }) => !shownAbove.includes(reason))
      .map(({ of, reason }) => `${of}: ${reason}`)
    if (lost.length) return ['Older answers may be missing.', ...reasons].join(' ')
    return history.error() && `Older answers may be missing. ${history.error()!.message}`
  }
  const asked = () => (props.page.page === 'inbox' ? props.page.question : undefined)
  const [finished, setFinished] = createSignal<{ id: string; next: string | undefined }>()
  const current = createMemo<string | undefined>((previous) => {
    const done = finished()
    const kept = done && previous === done.id ? done.next : previous
    const isFirstKnown = !read.loading() || mine().asks.length > 0
    return asked() ?? kept ?? (isFirstKnown ? listed()[0] : undefined)
  })
  const isShown = (id: string) => (viewport() === 'phone' ? asked() : current()) === id
  const stoppedLine = () => {
    const stopped = mineFirst(read.stopped(), (place) => ({ place }))
    if (!stopped.length) return undefined
    const isOnlyPlace = places.data()?.places.length === 1
    const named = isOnlyPlace
      ? ''
      : `${stopped.map((place) => titleOf(place) ?? place).join(', ')}: `
    return `${named}Ultimate is not running here. Questions it had open wait there.`
  }
  const lastOpen = createMemo<Ask | undefined>(
    (previous) => read.asks().find(({ qid }) => qid === current()) ?? previous,
  )
  const askOf = (qid: string) =>
    [lastOpen(), ...unsentTexts().map(({ ask }) => ask), storedDraft(qid)?.ask].find(
      (ask) => ask?.qid === qid,
    )
  const whyUnopened = (qid: string) =>
    read.unread() ??
    read.late() ??
    read.unreadLane(qid, askOf(qid))?.reason ??
    (read.unreachable(qid)
      ? (read.missing().map(({ reason }) => reason)[0] ?? stoppedLine())
      : undefined)
  const isOnlySaidHere = (qid: string) => {
    const reason = read.unreadLane(qid, askOf(qid))?.reason
    const isInList = read.missing().some((line) => line.reason === reason)
    return !!reason && reason === whyUnopened(qid) && !isInList
  }
  let side: HTMLDivElement | undefined
  let beside: HTMLDivElement | undefined
  let pane: HTMLDivElement | undefined
  let isGoing = false
  const go = (question: string | undefined) => {
    isGoing = true
    untrack(nav)?.open({ page: 'inbox', question })
  }
  createEffect(
    () => ({ id: current(), at: asked() }),
    ({ id }, last) => {
      if (id !== last?.id && pane) pane.scrollTop = 0
      if (!isGoing) return
      isGoing = false
      const isBeside = beside?.checkVisibility()
      if (isBeside && chatIn(id)) return
      const heading = (isBeside ? pane : side)?.querySelector<HTMLElement>('h1, h2, h3')
      if (!heading) return
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    },
  )
  const [sent, setSent] = createSignal<{ to: string; done?: true }>()
  let place = 0
  createEffect(
    () => {
      const id = current()
      const isOut = !!id && !chatIn(id) && wentOut(id)
      const draft = isOut ? storedDraft(id) : undefined
      const ask = isOut ? (draft?.ask ?? givenTo(id)?.ask) : undefined
      const approved = draft && wasApproved(draft) ? ' · Approved' : ''
      return { id, isOut, to: ask && `${from(ask)}${approved}`, done: draft?.done, ids: listed() }
    },
    ({ id, isOut, to, done, ids }, last) => {
      if (id !== last?.id) place = 0
      if (id && ids.includes(id)) place = ids.indexOf(id)
      if (!id || id !== last?.id || last.isOut || !isOut || !to || !beside?.checkVisibility())
        return
      const next = ids[place] ?? ids[0]
      slidFrom = -1
      setSent({ to, done })
      setFinished({ id, next })
      go(next)
    },
  )
  const leave = (id: string) => {
    const ids = listed()
    const next = viewport() === 'phone' ? undefined : (ids[ids.indexOf(id) + 1] ?? ids.at(-2))
    setFinished({ id, next })
    go(next)
  }
  let slidFrom: number | undefined
  const slideTo = (id: string) =>
    untrack(() => {
      const at = listed().indexOf(id)
      const way = slidFrom === undefined ? undefined : at >= slidFrom ? 'right' : 'left'
      slidFrom = at
      return way
    })
  const Asks = (list: { asks: Ask[]; about?: string }) => (
    <For each={list.asks} keyed={(ask) => ask.qid}>
      {(ask) => {
        const words = () =>
          ask().permission ? permissionWords(ask()) : { text: listTitle(ask()), command: undefined }
        const spoken = () => (ask().permission ? words().text : spokenTitle(ask()))
        return (
          <Row
            command={words().command}
            isQuiet={!!list.about}
            ask={ask()}
            label={`${[spoken(), words().command].filter(Boolean).join(' ')} ${[kindOf(ask()).words, list.about, `from ${from(ask())}`, askTime(ask().at)].filter(Boolean).join(', ')}`}
            look={kindOf(ask())}
            on={isShown(ask().qid)}
            onOpen={() => go(ask().qid)}
            text={words().text}
          />
        )
      }}
    </For>
  )
  const Group = (list: { asks: Ask[]; said: Said[] }) => (
    <>
      <Asks asks={list.asks} />
      <For each={list.said} keyed={(item) => item.laneId}>
        {(item) => (
          <Row
            label={`${from(item())} asked in its chat: ${item().text}. Reply`}
            look={{ icon: 'message-circle', hue: 'violet' }}
            on={isShown(chatOf(item()))}
            onOpen={() => go(chatOf(item()))}
            text={plainWords(item().text)}
          />
        )}
      </For>
    </>
  )
  const lead = () => places.data()?.leadName || leadNames.ultimate
  return (
    <div class="@container/inbox relative flex min-h-0 flex-1 text-[13px] leading-[1.45]">
      <div
        ref={side}
        class={cn(
          'flex w-72 shrink-0 flex-col border-r bg-sidebar @max-[704px]/inbox:w-full @max-[704px]/inbox:border-0 @max-[704px]/inbox:bg-transparent',
          asked() && '@max-[704px]/inbox:hidden',
        )}
      >
        <InboxTabs on="inbox" />
        <nav
          aria-label="Questions"
          class="min-h-0 flex-1 overflow-auto px-2 pb-[calc(0.75rem+var(--cockpit-menu,0px))] [scrollbar-width:thin] @max-[704px]/inbox:px-1 @max-[704px]/inbox:pt-2"
        >
          <Show when={read.unread()}>
            {(reason) => (
              <div class="py-1.5 pr-3 pl-[60px] text-[12px] md:pl-[50px] text-warning" role="alert">
                <b class="block font-[550]">Questions cannot be read</b>
                {reason()}
              </div>
            )}
          </Show>
          <Show when={read.late()}>
            {(why) => (
              <output class="block py-1.5 pr-3 pl-[60px] text-[12px] md:pl-[50px] text-warning">
                {why()}
              </output>
            )}
          </Show>
          <Missing
            class="py-1.5 pr-3 pl-[60px] text-[12px] md:pl-[50px]"
            unread={mineFirst(read.missing(), (gap) => gap)}
          />
          <Show when={hasRead() && !read.asks().length && !read.said().length}>
            <div class="py-1.5 pr-3 pl-[60px] text-[12px] md:pl-[50px] text-muted-foreground empty:hidden">
              <OrHealth part="answers" />
            </div>
          </Show>
          <Show when={hasNothing()}>
            <Nothing class="px-6 pt-[90px] pb-[60px] @min-[704px]/inbox:hidden" lead={lead()} />
          </Show>
          <Show when={!hasRead() && !listed().length}>
            <output aria-label="Reading questions" class="grid gap-1.5">
              <For each={[1, 2, 3]}>{() => <Skeleton class="h-14 rounded-xl" />}</For>
            </output>
          </Show>
          <Show when={ofMine()}>
            {(line) => (
              <p class="py-1.5 pr-3 pl-[60px] text-[14px] md:pl-[50px] md:text-[13px] text-muted-foreground">
                {line()}
              </p>
            )}
          </Show>
          <For each={hasMine() ? [mine(), ...others()] : others()} keyed={({ place: id }) => id}>
            {(group) => (
              <Section mark={markOf(group().place)} name={titleOf(group().place) ?? group().place}>
                <Group asks={group().asks} said={group().said} />
              </Section>
            )}
          </For>
          <Show when={unowned().asks.length}>
            <Section name={unowned().asks.every(({ move }) => move) ? 'Accounts' : 'In no project'}>
              <Asks asks={unowned().asks} />
            </Section>
          </Show>
          <Show when={read.loading() && listed().length}>
            <p class="py-1.5 pr-3 pl-[60px] text-[12px] md:pl-[50px] text-muted-foreground">
              Reading more questions…
            </p>
          </Show>
          <Show when={recording().length}>
            <Section name="Answer on its way">
              <Asks about="Answer on its way" asks={recording()} />
            </Section>
          </Show>
          <For each={closed()} keyed={(group) => group.title}>
            {(group) => (
              <Section name={group().title}>
                <For each={group().drafts} keyed={(draft) => draft.ask.qid}>
                  {(draft) => {
                    const words = () => {
                      const typed = draft().comments.map(wordsIn).filter(Boolean).join(' ')
                      return typed ? `“${typed}”` : 'Only a picture'
                    }
                    return (
                      <Row
                        isQuiet
                        label={`${words()} ${group().title}, from ${from(draft().ask)}, ${askTime(draft().ask.at)}`}
                        look={{ icon: 'pencil', hue: 'slate' }}
                        on={isShown(draft().ask.qid)}
                        onOpen={() => go(draft().ask.qid)}
                        text={words()}
                      />
                    )
                  }}
                </For>
              </Section>
            )}
          </For>
          <For each={mineFirst(read.silent(), (lane) => lane)} keyed={chatOf}>
            {(lane) => <SilentLane onOpen={() => go(chatOf(lane()))} silent={lane()} />}
          </For>
          <Show when={hasRead() && stoppedLine()}>
            {(line) => (
              <p class="py-1.5 pr-3 pl-[60px] text-[12px] md:pl-[50px] text-muted-foreground">
                {line()}
              </p>
            )}
          </Show>
          <Show when={hasRead() && Notice()}>{(Line) => <Dynamic component={Line()} />}</Show>
          <Show when={hasRead() && (answered().length || unreadHistory())}>
            <Answered
              askerOf={from}
              current={current()}
              drafts={answered()}
              isJustSent={!!sent()}
              isShown={isShown}
              markOf={markOf}
              missing={unreadHistory()}
              onOpen={go}
            />
          </Show>
        </nav>
        <Show when={viewport() !== 'phone' && Foot()}>
          {(Shown) => <Dynamic component={Shown()} page={props.page} place={props.place} />}
        </Show>
      </div>
      <div
        ref={beside}
        class={cn(
          'flex min-w-0 flex-1 flex-col',
          chatIn(current()) && 'pb-(--cockpit-menu,0px)',
          !asked() && '@max-[704px]/inbox:hidden',
        )}
      >
        <Show when={asked()}>
          <div
            class={cn(
              'flex h-[52px] shrink-0 items-center border-b pr-1.5 pl-0.5 text-[14px] font-semibold',
              chatIn(asked()) ? 'md:@min-[704px]/inbox:hidden' : '@min-[704px]/inbox:hidden',
            )}
          >
            <Button
              aria-label="Back to all questions"
              class="size-11 text-muted-foreground"
              onClick={() => go(undefined)}
              size={null}
              variant="ghost"
            >
              <ChevronLeft />
            </Button>
            <span class="pl-3">Inbox</span>
          </div>
        </Show>
        <Show
          when={chatIn(current())}
          fallback={
            <div
              ref={pane}
              class="@container/pane min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-7 pt-6 pb-[calc(1.5rem+var(--cockpit-menu,0px))] max-md:px-4 max-md:pt-4"
            >
              <Show when={current() === undefined && hasNothing()}>
                <Nothing class="min-h-[62vh]" lead={lead()} />
              </Show>
              <For each={current() === undefined ? [] : [current()!]}>
                {(qid) => {
                  const Shown = isPermission(qid) ? PermissionPane : Pane
                  return (
                    <div
                      class="mx-auto max-w-[606px] md:max-w-none"
                      data-inbox-slide={slideTo(qid)}
                    >
                      <Shown
                        asks={read.asks()}
                        before={before()}
                        cannotRead={!!read.unreadLane(qid, askOf(qid))}
                        known={
                          !read.loading() && read.unread() === undefined && !read.unreachable(qid)
                        }
                        onLeft={() => leave(qid)}
                        place={props.place}
                        qid={qid}
                        refresh={read.refetch}
                        unopened={
                          <div
                            class={isOnlySaidHere(qid) ? undefined : '@min-[704px]/inbox:hidden'}
                          >
                            <Unopened
                              retry={read.refetch}
                              why={read.loading() ? undefined : whyUnopened(qid)}
                            />
                          </div>
                        }
                      />
                    </div>
                  )
                }}
              </For>
            </div>
          }
        >
          {(chat) => <LaneChat lane={chat().lane} place={chat().place} />}
        </Show>
      </div>
      <Toast onOver={() => setSent(undefined)} sent={sent()} />
    </div>
  )
}

export function LaneQuestions(props: {
  place: string
  lane: string
  asking?: TerminalAsk
  picker?: Asking & { session: string }
  folded?: boolean
}) {
  const nav = useProvided(CockpitNavigation, () => null)
  const read = useShownAsks()
  const openedAt = Date.now()
  const scans = useScans()
  const picker = createMemo((): OpenPicker | undefined => {
    const { asking, picker: found, place, lane } = props
    return asking && found && scans() === 'on'
      ? { ...found, place, lane, name: asking.lane, host: asking.host, pictures: asking.pictures }
      : undefined
  })
  const openPicker = () => {
    const asked = picker()
    return asked && storedDraft(askOfPicker(asked).qid)?.state !== 'sent' ? asked : undefined
  }
  const [approving, setApproving] = createSignal<Approval>()
  const showApproval = (asked: OpenPicker, approval: Approval) => {
    const current = () => {
      const now = openPicker()
      return (
        now?.session === asked.session &&
        now.prompt === asked.prompt &&
        now.revision === asked.revision
      )
    }
    const refuse = () => ({
      state: 'refused' as const,
      message: `${approval.unsure ?? 'Nothing was sent.'} Read it again, then answer.`,
    })
    setApproving({
      ...approval,
      get unsure() {
        return approval.unsure
      },
      deliver: async (proof) => (current() ? await approval.deliver(proof) : refuse()),
      prepare: async () => (current() ? await approval.prepare() : refuse()),
      onClose: () => {
        setApproving(undefined)
        approval.onClose()
      },
    })
  }
  const inChat = ({ place, laneId }: Pick<Ask, 'place' | 'laneId'>) =>
    place === props.place && laneId === props.lane
  const open = createMemo(() => {
    const { asking } = props
    const known = read.asks().filter(inChat)
    const all =
      asking && !known.some(({ qid }) => qid === asking.qid)
        ? [...known, askInTerminal(asking, props.place, props.lane)]
        : known
    return all.filter(
      ({ qid }) =>
        !isOver(qid) && storedDraft(qid)?.state !== 'sent' && !(picker() && qid === asking?.qid),
    )
  })
  const besideChat = (ask: Ask): Ask => ({
    ...ask,
    questions: ask.questions.map((question) => ({
      ...question,
      pictures: question.pictures.flatMap((picture) => {
        if (!('from' in picture)) return picture
        return props.asking?.isBelowPictures ? [] : { ...picture, caption: undefined }
      }),
    })),
  })
  const missing = () =>
    open().some((ask) => !ask.move) || picker() ? [] : read.missing().filter(inChat)
  const closed = createMemo(() => read.closedTexts().filter(({ ask }) => inChat(ask)))
  const sent = createMemo(() =>
    allDrafts().filter((draft) => inChat(draft.ask) && (draft.sentAt ?? 0) >= openedAt),
  )
  const waiting = () => open().filter(({ delivery }) => delivery !== 'pending').length
  const seen = createMemo<Ask[]>((before = []) => {
    const now = open().filter(({ permission }) => permission && !permission.mayBeQuestion)
    const kept = before.filter(
      (ask) => inChat(ask) && !read.asks().some(({ qid }) => qid === ask.qid),
    )
    return [...kept, ...now]
  })
  const over = () => {
    const isOpen = (qid: string) => open().some((ask) => ask.qid === qid)
    const here = allGiven().filter(({ ask, at }) => inChat(ask) && at >= openedAt)
    const known = new Map([...seen(), ...here.map(({ ask }) => ask)].map((ask) => [ask.qid, ask]))
    return [...known.values()].filter(({ qid }) => isOver(qid) || (!read.loading() && !isOpen(qid)))
  }
  const all = () => (
    <>
      <For each={sent()} keyed={(draft) => draft.ask.qid}>
        {(draft) => <Sent draft={draft()} />}
      </For>
      <For each={closed()} keyed={(draft) => draft.ask.qid}>
        {(draft) => <Ended draft={draft()} qid={draft().ask.qid} />}
      </For>
      <For each={over()} keyed={(ask) => ask.qid}>
        {(ask) => <PermissionOver ask={ask()} qid={ask().qid} />}
      </For>
      <For each={open().filter(({ permission }) => !permission)} keyed={(ask) => ask.qid}>
        {(ask) => (
          <Card ask={besideChat(ask())} inChat place={props.place} refresh={read.refetch} />
        )}
      </For>
      <Show when={approving()}>{(approval) => <ApprovalBox {...approval()} />}</Show>
      <Show when={openPicker()}>
        {(asked) => (
          <Card
            ask={besideChat(askOfPicker(asked()))}
            inChat
            picker={asked()}
            showApproval={(approval) => showApproval(asked(), approval)}
            place={props.place}
            refresh={read.refetch}
          />
        )}
      </Show>
      <For each={open().filter(({ permission }) => permission)} keyed={(ask) => ask.qid}>
        {(ask) => (
          <PermissionCard
            ask={ask()}
            beside={[...open().map(({ qid }) => qid), openPicker()?.prompt ?? '']}
            header={null}
            inChat
            refresh={read.refetch}
          />
        )}
      </For>
      <Missing class="my-2 text-[13px]" unread={missing()} />
      <Show when={read.unread() ?? (open().length ? read.late() : undefined)}>
        {(why) => (
          <output class="my-2 block text-[12px] text-muted-foreground">
            Questions may be missing here. {why()}
          </output>
        )}
      </Show>
    </>
  )
  return (
    <Show fallback={all()} when={props.folded}>
      <Show when={waiting()}>
        {(count) => (
          <Button
            class={cn(column(), 'min-h-11 shrink-0 justify-between sm:has-[>svg]:px-6')}
            onClick={() => nav()?.open({ page: 'inbox' })}
            variant="ghost"
          >
            {plural(count(), 'question')} from this chat {count() === 1 ? 'waits' : 'wait'} for you
            <ChevronRight class="size-4" />
          </Button>
        )}
      </Show>
    </Show>
  )
}
