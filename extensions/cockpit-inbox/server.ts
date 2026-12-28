import { helpCommand } from '../../lib/help-commands.ts'
import { defineExtension } from '@earendil-works/pi-durable'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { implementAction } from '../../lib/actions.ts'
import { actorOf } from '../../lib/actor.ts'
import { inProcess, overshadowed } from '../../lib/errors.shared.ts'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { CockpitApi } from '../cockpit/api.ts'
import { CockpitModelsApi } from '../cockpit-models/api.ts'
import { ConfirmApi } from '../cockpit-confirm/api.ts'
import type { Preparing } from '../cockpit-confirm/refs.ts'
import { CockpitLaneApi } from '../cockpit-lane/api.ts'
import type { OpenPicker } from '../cockpit-lane/api.ts'
import {
  admissionOf,
  answerPicker,
  answerUltimate,
  createAnswerer,
  createPreparer,
  isBoardQid,
  isKey,
  messages,
  isQid,
  outcomeOf,
  parseAnswer,
} from './answer.ts'
import { sessionOf, withPickers } from './terminal.shared.ts'
import {
  createLedgerMemory,
  createReader,
  createTerminalReader,
  pageFreshness,
  placed,
  readHosts,
  withTerminals,
} from './asks.ts'
import { answeredOf, onBoards, withUltimates } from './ultimates.ts'
import { keepAnswered } from './kept.ts'
import { withMoves } from './move.shared.ts'
import { isHash, isRecord, ledgerAt, readAnswered, readPicture } from './ledger.ts'
import { CockpitInboxApi } from './api.ts'
import {
  AnswerAction,
  AnsweredAction,
  AsksAction,
  FinishTodoAction,
  OutcomeAction,
  PictureAction,
  PrepareAction,
} from './refs.ts'
import type { Admission, Ask } from './refs.ts'

export const traceSealed = true
export const pollActions = ['asks', 'picture']

function connect(host: ExtensionHost, command: string, answersOn: string) {
  const ledger = ledgerAt(command)
  const reader = createReader(ledger)
  const scans = host.need(ConfirmApi)
  const lanes = host.need(CockpitLaneApi)
  return {
    ledger,
    reader,
    answer: createAnswerer(
      ledger,
      reader,
      {
        refusal: (...given) => scans.refusal(...given),
        commentsOn: (...given) => lanes.commentsOn(...given),
      },
      answersOn,
    ),
    prepare: createPreparer(ledger, reader, scans, answersOn),
  }
}

const connected = new Map<string, ReturnType<typeof connect>>()

async function inboxOf(host: ExtensionHost) {
  const setting = await host.need(CockpitApi).setting('laneQuestion')
  if (setting !== undefined && (typeof setting !== 'string' || !setting.startsWith('/')))
    throw new Error(
      'Set cockpit.laneQuestion to an absolute path in the cockpit project .ultimate/settings.json.',
    )
  const command = setting ?? join(host.userHome, '.local/bin/lane-question')
  const answersOn = helpCommand(
    await host.need(CockpitApi).setting('helpCommands'),
    'answersOn',
    (message) => host.notice(message),
  )
  const key = JSON.stringify([command, answersOn])
  const known = connected.get(key) ?? connect(host, command, answersOn)
  connected.set(key, known)
  return known
}

const beingTaken = new Set<{ key: unknown }>()

function takeInHand(key: unknown): Disposable {
  const answer = { key }
  beingTaken.add(answer)
  return { [Symbol.dispose]: () => void beingTaken.delete(answer) }
}

const isTaken = (key: string) => [...beingTaken].some((answer) => answer.key === key)

async function placesWithLanes(host: ExtensionHost) {
  const cockpit = host.need(CockpitApi)
  return await Promise.all(
    (await cockpit.places()).map(async (place) => {
      const shownBySidebar = overshadowed
      const known = await cockpit.lanes(place.id).catch(shownBySidebar)
      return { place, lanes: known?.lanes ?? [], hosts: known?.hosts ?? [] }
    }),
  )
}

const reasonOf = (error: unknown) =>
  hideSecrets((error instanceof Error ? error.message : String(error)).slice(0, 300))

type Places = Awaited<ReturnType<typeof placesWithLanes>>

const offIn = (places: Places) =>
  new Map(
    places.flatMap(({ hosts }) =>
      hosts.flatMap(({ host, freshness }) =>
        freshness.state === 'stale' && freshness.off && !freshness.checking
          ? [[host, freshness.at] as const]
          : [],
      ),
    ),
  )

const silentIn = (places: Places) =>
  places.flatMap(({ place, lanes }) =>
    lanes.flatMap(({ id, name, host, silent, label }) =>
      silent ? [{ ...silent, place: place.id, laneId: id, lane: name, label, host }] : [],
    ),
  )

const readTerminals = async (host: ExtensionHost, places: Places) =>
  await Promise.all(
    places.map(async ({ place, lanes }) => ({
      place: place.id,
      title: place.title,
      lanes: lanes.length ? await host.need(CockpitLaneApi).waiting(place.id) : [],
    })),
  )

const readUltimates = async (host: ExtensionHost, places: Places) =>
  await Promise.all(
    places.map(async ({ place, lanes: listed }) => {
      const lanes = host.need(CockpitLaneApi)
      const [questions, chats] = await Promise.all([
        lanes
          .questions(place.id)
          .catch((error: unknown) => ({ asks: [], reason: reasonOf(error) })),
        lanes.asked(place.id).catch((error: unknown) => ({
          asked: [],
          unread: [{ laneId: `chats:${place.id}`, reason: reasonOf(error) }],
          checking: undefined,
        })),
      ])
      const runsOn = listed.find(({ id }) => id === `ultimate:${place.id}`)?.host ?? hostname()
      const { id, title, app } = place
      return { place: id, title, host: runsOn, app, questions, chats }
    }),
  )

const terminalReaders = new WeakMap<ExtensionHost, ReturnType<typeof createTerminalReader>>()

function terminalsOf(host: ExtensionHost) {
  const known = terminalReaders.get(host) ?? createTerminalReader()
  terminalReaders.set(host, known)
  return known
}

const ledgerMemories = new WeakMap<ExtensionHost, ReturnType<typeof createLedgerMemory>>()

function ledgerMemoryOf(host: ExtensionHost) {
  const known = ledgerMemories.get(host) ?? createLedgerMemory()
  ledgerMemories.set(host, known)
  return known
}

const lastCards = new WeakMap<ExtensionHost, Map<string, number>>()

function lastCardsOf(host: ExtensionHost) {
  const known = lastCards.get(host) ?? new Map<string, number>()
  lastCards.set(host, known)
  return known
}

const explained = new Set<string>()

async function explainNoButtons(host: ExtensionHost, asks: Ask[], pickers: OpenPicker[]) {
  const shownFor = 5000
  for (const { qid, delivery, permission, at, lane, questions } of asks) {
    const from = sessionOf(qid)
    if (delivery !== 'terminal' || permission || !from || explained.has(qid)) continue
    if (Date.now() - at < shownFor) continue
    explained.add(qid)
    const held = pickers.filter(({ session }) => session === from.session)
    const scans = (await host.need(ConfirmApi).needed({ recent: true })) ? 'on' : 'off'
    console.info(
      `Cockpit: a question from ${lane} on ${from.host} has no buttons: scans ${scans}, ${pickers.length} open pickers, ${held.length} from its session with ${held.map((picker) => picker.questions.length).join()} of ${questions.length} questions.`,
    )
  }
}

const movesIn = async (host: ExtensionHost) => (await host.want(CockpitModelsApi)?.stuck()) ?? []

async function openAsks(host: ExtensionHost) {
  const { reader } = await inboxOf(host)
  const [{ asks, unreadable, freshness }, places] = await Promise.all([
    reader.shared(),
    placesWithLanes(host),
  ])
  const isRead = readHosts(places)
  const [{ terminals, oldSince, checking }, ultimates, pickers, moves, strays] = await Promise.all([
    terminalsOf(host)(() => readTerminals(host, places)),
    readUltimates(host, places),
    host.need(CockpitLaneApi).pickers(),
    movesIn(host),
    host.need(CockpitLaneApi).strays(places.flatMap(({ lanes }) => lanes)),
  ])
  const isChecking =
    checking ??
    ultimates.some(({ questions, chats }) => 'checking' in questions || !!chats.checking)
  const waiting = ledgerMemoryOf(host)(
    asks.map(({ qid }) => qid),
    terminals,
  )
  const kept = waiting.flatMap(({ lanes }) =>
    lanes.flatMap((lane) => ('asking' in lane && lane.kept ? [lane.asking.qid] : [])),
  )
  const open = withTerminals(
    asks.map((ask) => placed(ask, places)),
    waiting,
    strays.filter((stray) => isRead.has(stray.host)),
  )
  const off = offIn(places)
  const reachable = pickers.filter(({ host: on }) => !off.has(on))
  const shown = open.asks
    .map((ask) => (off.has(ask.host) ? { ...ask, offSince: off.get(ask.host) } : ask))
    .flatMap((ask) => (kept.includes(ask.qid) ? [ask] : withPickers([ask], reachable)))
  inProcess(
    'it only explains, and the list is already read',
    explainNoButtons(host, shown, pickers),
  )
  const listed = withUltimates({ asks: shown, unread: open.unread }, ultimates, lastCardsOf(host))
  return {
    ledger: {
      qids: asks.map(({ qid }) => qid),
      unreadable: unreadable.filter((qid) => qid !== null),
      onBoard: onBoards(shown, ultimates),
      freshness,
    },
    list: {
      ...(isChecking ? { checking: true as const } : {}),
      silent: silentIn(places),
      ...listed,
      ...(open.behind ? { behind: open.behind } : {}),
      asks: withMoves(
        listed.asks,
        moves.filter(({ host: on }) => !off.has(on)),
        places,
        placed,
      ),
      freshness:
        oldSince !== undefined && freshness.state === 'fresh'
          ? { state: 'stale' as const, at: oldSince, reason: 'Reading it again.' }
          : pageFreshness(freshness, unreadable),
    },
  }
}

async function openIds(host: ExtensionHost) {
  const { reader } = await inboxOf(host)
  const places = await host.need(CockpitApi).places()
  const shownByOpen = overshadowed
  const [{ asks, unreadable }, permissions, moves, ...boards] = await Promise.all([
    reader.shared(),
    host.need(CockpitLaneApi).permissionsHere().catch(shownByOpen),
    movesIn(host),
    ...places
      .filter(({ ultimate }) => ultimate !== undefined)
      .map(({ id }) => host.need(CockpitLaneApi).questions(id).catch(shownByOpen)),
  ])
  return [
    ...[...asks, ...boards.flatMap((board) => board?.asks ?? [])].map(({ qid }) => qid),
    ...unreadable.filter((qid) => qid !== null),
    ...(permissions ?? []),
    ...moves.map(({ id }) => id),
  ]
}

async function answeredBefore(host: ExtensionHost) {
  const { ledger } = await inboxOf(host)
  const places = await placesWithLanes(host)
  const missing: { of: string; reason: string }[] = []
  const [cards, ...own] = await Promise.all([
    readAnswered(ledger).catch((error: unknown) => {
      missing.push({ of: 'Answers to lanes', reason: reasonOf(error) })
      return []
    }),
    ...places.map(async ({ place, lanes }) => {
      const read = await host.need(CockpitLaneApi).answered(place.id)
      if (read.reason) missing.push({ of: place.title, reason: read.reason })
      const runsOn = lanes.find(({ id }) => id === `ultimate:${place.id}`)?.host ?? hostname()
      const about = { title: place.title, host: runsOn, ...(place.app ? { app: place.app } : {}) }
      return {
        checking: read.checking,
        answered: read.answered.map((each) => answeredOf(each, about)),
      }
    }),
  ])
  const answered = [
    ...cards.map(({ ask, comments, ...given }) => ({
      ...given,
      ask: placed(ask, places),
      comments: comments.map(hideSecrets),
    })),
    ...(await keepAnswered(
      host.harness(),
      own.flatMap((read) => read.answered),
    )),
  ].toSorted((a, b) => b.sentAt - a.sentAt)
  return {
    answered,
    missing,
    ...(own.some(({ checking }) => checking) ? { checking: true as const } : {}),
  }
}

export const actions = {
  answered: implementAction(AnsweredAction, async (_, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    return await answeredBefore(ctx.host)
  }),
  asks: implementAction(AsksAction, async (_, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    return (await openAsks(ctx.host)).list
  }),
  picture: implementAction(PictureAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    if (!isRecord(args) || !isQid(args.qid) || !isHash(args.hash))
      throw new Error('Name the question and the picture to show.')
    if (isBoardQid(args.qid))
      return await ctx.host.need(CockpitLaneApi).picture(args.qid, args.hash)
    const { ledger, reader } = await inboxOf(ctx.host)
    return await readPicture(ledger, (await reader.shared()).asks, args.qid, args.hash)
  }),
  outcome: implementAction(OutcomeAction, async (args, ctx) => {
    const mayClose = isRecord(args) && args.close === true
    await ctx.host.need(CockpitApi).admit(ctx, mayClose ? 'write' : 'read')
    if (!isRecord(args) || !isQid(args.qid) || (args.key !== undefined && !isKey(args.key)))
      throw new Error('Name the question to look up.')
    if (args.age !== undefined && typeof args.age !== 'number')
      throw new Error('Give age in milliseconds.')
    if (isBoardQid(args.qid))
      return await ctx.host.need(CockpitLaneApi).outcome(args.qid, args.key, args.age)
    const { ledger } = await inboxOf(ctx.host)
    const reply = await ledger('state', [args.qid])
    const login = ctx.device?.login
    const { qid, key } = args
    const answerSentWith = async (sentKey: string): Promise<Admission> => {
      if (!login) return 'unknown'
      const [actor, closes] = [actorOf(login), mayClose && !isTaken(sentKey)]
      return sessionOf(qid)
        ? await ctx.host.need(CockpitLaneApi).pickerOutcome(sentKey, closes ? actor : undefined)
        : await admissionOf(ledger, actor, sentKey, closes ? 'close-key' : 'admission')
    }
    const answer = key ? await answerSentWith(key) : 'not_sent'
    const open = isRecord(reply) && reply.state === 'open'
    const settlement = isRecord(reply) ? reply.settlement : undefined
    return { outcome: open ? 'open' : outcomeOf(settlement), answer }
  }),
  answer: implementAction(
    AnswerAction,
    async (args, ctx): Promise<NonNullable<(typeof AnswerAction)['result']>> => {
      using _ = takeInHand(isRecord(args) ? args.key : undefined)
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const actor = actorOf(ctx.device?.login)
      const { confirmation } = isRecord(args) ? args : {}
      const parsed = parseAnswer(args)
      if (isBoardQid(parsed.qid))
        return confirmation === undefined
          ? await answerUltimate(ctx.host.need(CockpitLaneApi), parsed)
          : { sent: false, ...messages.noScan, newKey: true }
      const from = sessionOf(parsed.qid)
      if (from) return await answerPicker(ctx.host.need(CockpitLaneApi), actor, from, parsed)
      const { answer } = await inboxOf(ctx.host)
      const proof =
        confirmation === undefined ? undefined : ctx.host.need(ConfirmApi).proof(confirmation)
      return await answer(parsed, actor, proof)
    },
  ),
  finishTodo: implementAction(FinishTodoAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    actorOf(ctx.device?.login)
    if (!isRecord(args) || !isQid(args.qid) || !isHash(args.revision))
      throw new Error('Name the to-do as it was shown.')
    const check = args.check === undefined ? undefined : true
    return await ctx.host.need(CockpitLaneApi).finishTodo(args.qid, args.revision, check)
  }),
  prepare: implementAction(PrepareAction, async (args, ctx): Promise<Preparing> => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    const actor = actorOf(ctx.device?.login)
    const parsed = parseAnswer(args)
    if (isBoardQid(parsed.qid)) return { state: 'refused', ...messages.noScan }
    const { prepare } = await inboxOf(ctx.host)
    return await prepare(parsed, actor)
  }),
}

export default function inbox(host: ExtensionHost) {
  host.want(CockpitModelsApi)
  host.need(CockpitApi)
  host.need(ConfirmApi)
  host.need(CockpitLaneApi)
  host.implement(CockpitInboxApi, { open: () => openAsks(host), openIds: () => openIds(host) })
  return defineExtension({ name: 'cockpit-inbox' })
}
