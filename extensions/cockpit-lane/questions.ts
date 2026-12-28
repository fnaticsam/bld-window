import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { chatLane } from '../../lib/chat-lane.shared.ts'
import { imagesOf } from '../../lib/entries.shared.ts'
import { errnoCode, inProcess } from '../../lib/errors.shared.ts'
import { readJson as readJsonFile } from '../../lib/json-file.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { EntryRecord } from '@earendil-works/pi-durable'
import type { Mapped } from './board.ts'
import type {
  AnswerFiles,
  AskPicture,
  CockpitLaneService,
  UltimateAnswer,
  UltimateAsk,
} from './api.ts'
import {
  approvesNothing,
  boardNamed,
  chosenBy,
  isAsk,
  isOpenAsk,
  mapAsk,
  mayAnswer,
  quoted,
  reasons,
  replyGiven,
  replyOf,
  revisionOf,
  sameWords,
  stillTakes,
  todoAsked,
  tooLong,
  whileScansAreOn,
  withApprovesNothing,
  withoutUnseen,
  withPictures,
} from './board.ts'
import { sizeOf } from './image-size.ts'
import { cut, isObject, objectsOf } from './records.ts'
import type { Json } from './records.ts'
import type { Receipt } from './refs.ts'
import type { sender } from './sends.ts'
import { askUltimate, readJson, UltimateRefusal } from './stream.ts'
import { refusesConnections } from './ultimate.ts'
import type { Missing, NameOf, UltimateLead } from './ultimate.ts'
import type { UltimateWorks } from './works.ts'
import { turns } from './turns.ts'

type Lead = UltimateLead | Missing | undefined
type Shown = AskPicture & { data: string }
type Answered = { state: 'sent'; open?: true } | { state: 'refused' | 'unknown'; reason: string }

const mostAsks = 50
const mostAnswered = 40
const mostPictures = 4
const largestPicture = 2 * 1024 * 1024
const pictureTimeoutMs = 5000
const answerTimeoutMs = 20_000
const pictureAgainAfterMs = 60_000
const mostPicturesKept = 1000
const mostPlaceText = 300_000
const countedForMs = 60_000

const refused = (reason: string) => ({ state: 'refused' as const, reason })
export const said = {
  gone: 'This question is no longer open, so nothing was sent.',
  changed: 'This question changed. Check it and choose again.',
  moved: 'Its Ultimate moved while the pictures were copied, so nothing was sent. Send again.',
  invalid: 'Choose one of the listed answers.',
  todoClosed: 'This to-do is already closed.',
  todoChanged: 'This to-do changed. Read it again.',
  todoOpen: 'It is still open.',
  todoUnconfirmed:
    'Its Ultimate did not confirm your message. Look in its chat: if it is there, clear the field and tap Done; if not, change your words and send again.',
  unconfirmed:
    'Its Ultimate did not confirm your answer. Send it again to check; it won’t be sent twice.',
}

const picturesNamed = ({ images }: Json) =>
  isObject(images) && Number.isSafeInteger(images.entry) && Number.isSafeInteger(images.count)
    ? { entry: Number(images.entry), count: Number(images.count) }
    : undefined

async function readPictures(port: number, message: Json): Promise<Shown[]> {
  const named = picturesNamed(message)
  if (!named || named.count > mostPictures) throw new Error('Its pictures are not known here')
  const response = await fetch(
    `http://127.0.0.1:${port}/api/conversations/${Number(message.from)}/history?before=${named.entry + 1}&after=${named.entry}`,
    { redirect: 'error', signal: AbortSignal.timeout(pictureTimeoutMs) },
  )
  if (!response.ok) throw new Error(`Its Ultimate answered ${response.status}`)
  const page = await readJson(response)
  const entry = objectsOf(isObject(page) ? page.entries : []).find(({ id }) => id === named.entry)
  const pictures = imagesOf(entry as EntryRecord | undefined).map(({ data }) => {
    const bytes = Buffer.from(data, 'base64')
    const size = bytes.length <= largestPicture ? sizeOf(bytes) : undefined
    if (!size || size.mimeType === 'image/gif')
      throw new Error('One of its pictures is not a picture the cockpit shows')
    const hash = createHash('sha256').update(bytes).digest('hex')
    return { hash, ...size, data: bytes.toString('base64') }
  })
  if (pictures.length !== named.count) throw new Error('Some of its pictures are missing')
  return pictures
}

async function tailnetPort(host: ExtensionHost, root: string) {
  const { ports } = await readJsonFile<Json>(join(host.userHome, '.ultimate', 'tailscale.json'), {})
  const entry = isObject(ports) ? ports[root] : undefined
  const port = isObject(entry) ? entry.port : undefined
  return typeof port === 'number' && port > 0 && port < 65_536 ? port : undefined
}

export function boardQuestions({
  works,
  leadOf,
  senderOf,
  submit,
  commentsFor,
  scansNeeded,
  now,
}: {
  works: Pick<UltimateWorks, 'board'>
  leadOf: (host: ExtensionHost, place: string) => Promise<Lead>
  senderOf: (host: ExtensionHost) => ReturnType<typeof sender>
  submit: (lead: UltimateLead, place: string, text: string) => Promise<Receipt>
  commentsFor: (
    host: ExtensionHost,
    answer: UltimateAnswer & AnswerFiles & { mayApprove?: true },
    port?: number,
  ) => Promise<(string | null)[]>
  scansNeeded: (host: ExtensionHost, options?: { recent: true }) => Promise<boolean>
  now: () => number
}) {
  const inTurn = turns()
  const ticked = new Set<string>()
  const last = new Map<string, { asks: UltimateAsk[]; at: number; root: string }>()
  const mapped = new WeakMap<object, Mapped>()
  const pictures = new Map<string, { until: number; shown?: AskPicture[] }>()
  const readingPictures = new Map<string, Promise<unknown>>()

  function mappedOnce(message: Parameters<typeof mapAsk>[0], place: string, root: string) {
    const known = mapped.get(message)
    if (known) return known
    const ask = mapAsk(message, place, root)
    mapped.set(message, ask)
    return ask
  }

  async function picturesNow(port: number, message: Json): Promise<AskPicture[] | undefined> {
    if (message.images === undefined) return []
    try {
      const shown = await readPictures(port, message)
      return shown.map(({ hash, mimeType, width, height }) => ({ hash, mimeType, width, height }))
    } catch (error) {
      console.warn('Cockpit: the pictures of a question were not read:', cut(String(error), 300))
      return undefined
    }
  }

  const picturesName = ({ port, root, pid }: UltimateLead, { from, images }: Json) =>
    JSON.stringify([port, root, pid, from, images])

  function keepPictures(name: string, shown: AskPicture[] | undefined) {
    const until = shown ? Number.POSITIVE_INFINITY : now() + pictureAgainAfterMs
    pictures.set(name, { shown, until })
    for (const [old, read] of pictures)
      if (pictures.size > mostPicturesKept && 'shown' in read) pictures.delete(old)
  }

  function picturesOf(place: string, lead: UltimateLead, message: Json) {
    if (message.images === undefined) return { shown: [] }
    const name = picturesName(lead, message)
    const known = pictures.get(name)
    if (known && now() < known.until) return known
    pictures.set(name, { ...known, until: Number.POSITIVE_INFINITY })
    const oneAtATime = (readingPictures.get(place) ?? Promise.resolve()).then(async () => {
      keepPictures(name, await picturesNow(lead.port, message))
    })
    readingPictures.set(place, oneAtATime)
    inProcess('the next page to ask reads them again', oneAtATime)
    return pictures.get(name)!
  }

  function judged(
    { asksForAskFirst, asksApproval, ...ask }: Mapped,
    scans: boolean,
    read: { shown?: AskPicture[] },
  ): Omit<UltimateAsk, 'place' | 'laneId' | 'lane' | 'address'> {
    const why =
      ask.why ??
      (!('shown' in read)
        ? reasons.reading
        : !read.shown
          ? reasons.shortened
          : scans && asksForAskFirst
            ? reasons.approval
            : undefined)
    const shown = read.shown ?? []
    const revision = withPictures(
      ask.revision,
      shown.map(({ hash }) => hash),
    )
    return {
      ...ask,
      revision: scans ? whileScansAreOn(revision) : revision,
      ...(asksApproval && !scans ? { asksApproval } : {}),
      ...(why ? { why } : scans ? { adds: approvesNothing } : {}),
      pictures: shown,
    }
  }

  function shownAsk(
    message: Parameters<typeof mapAsk>[0],
    place: string,
    lead: UltimateLead,
    scans: boolean,
    nameOf: NameOf,
    tailnet: number | undefined,
  ): UltimateAsk {
    const lane = `ultimate:${place}`
    const isMain = message.from === lead.conversation
    const named = isMain ? undefined : nameOf(message.from)
    const name = withoutUnseen(named?.feature ?? named?.title ?? '').trim()
    const ask = mappedOnce(message, place, lead.root)
    return {
      ...judged(ask, scans, picturesOf(place, lead, message)),
      ...(message.isTodo
        ? { todo: scans && (ask.why || ask.asksForAskFirst) ? null : ask.revision }
        : {}),
      place,
      laneId: isMain ? lane : chatLane(lane, message.from),
      lane: isMain ? '@ultimate' : cut(name || `#${message.from}`, 200),
      address: {
        port: lead.port,
        ...(tailnet ? { tailnetPort: tailnet } : {}),
        conversation: message.from,
        ...(message.isTodo ? {} : { message: message.id }),
      },
    }
  }

  function withinOnePlace(asks: UltimateAsk[]) {
    let text = 0
    return asks.map((ask) => {
      text += JSON.stringify(ask.questions).length
      return text > mostPlaceText
        ? { ...ask, why: reasons.shortened, questions: tooLong, pictures: [] }
        : ask
    })
  }

  async function questions(
    host: ExtensionHost,
    place: string,
  ): ReturnType<CockpitLaneService['questions']> {
    const lead = await leadOf(host, place)
    if (!lead) return { asks: [] }
    const before = last.get(place)
    const kept = before?.root === lead.root ? before : undefined
    const old = { asks: kept?.asks ?? [], ...(kept ? { readAt: kept.at } : {}) }
    const unread = async (reason: string, port: number | undefined) =>
      !old.asks.length && port !== undefined && (await refusesConnections(port))
        ? { asks: [], stopped: true as const }
        : { ...old, reason }
    if (lead.state === 'unavailable') return await unread(lead.reason, lead.stoppedAt)
    const board = await works.board(lead)
    if (board.state === 'reading')
      return kept && now() - kept.at < countedForMs
        ? { ...old, checking: true as const }
        : { asks: [], checking: true as const }
    if (board.state === 'unavailable') return await unread(board.reason, lead.port)
    const open = [...board.todos, ...board.messages].filter(isOpenAsk).toReversed()
    const [tailnet, scans] = await Promise.all([
      tailnetPort(host, lead.root),
      scansNeeded(host, { recent: true }),
    ])
    const asks = withinOnePlace(
      open
        .slice(0, mostAsks)
        .map((ask) => shownAsk(ask, place, lead, scans, board.nameOf, tailnet)),
    )
    last.set(place, { asks, at: now(), root: lead.root })
    return {
      asks,
      ...(asks.some(({ why }) => why === reasons.reading) ? { checking: true as const } : {}),
      ...(open.length > mostAsks
        ? {
            reason: `${open.length - mostAsks} more are only in its app.`,
            more: open.slice(mostAsks).map((ask) => mappedOnce(ask, place, lead.root).qid),
          }
        : {}),
    }
  }

  async function answered(
    host: ExtensionHost,
    place: string,
  ): ReturnType<CockpitLaneService['answered']> {
    const lead = await leadOf(host, place)
    if (!lead) return { answered: [] }
    if (lead.state === 'unavailable') return { answered: [], reason: lead.reason }
    const board = await works.board(lead)
    if (board.state === 'reading') return { answered: [], checking: true }
    if (board.state === 'unavailable') return { answered: [], reason: board.reason }
    const replies = board.messages
      .filter(({ from, via, re }) => from === 'user' && !via && typeof re === 'number')
      .toReversed()
    const byId = new Map(board.messages.map((message) => [message.id, message]))
    const newest = [...new Map(replies.map((reply) => [reply.re, reply])).keys()]
    const list = newest.slice(0, mostAnswered).flatMap((id) => {
      const message = byId.get(id)
      const chosen = message && isAsk(message) && chosenBy(message, board.messages)
      if (!chosen) return []
      const at = Number(replies.find(({ re }) => re === id)?.at)
      const { images: _, ...withoutImages } = message
      const ask = shownAsk(withoutImages, place, lead, false, board.nameOf, undefined)
      return [{ ask, answer: chosen, at: Number.isFinite(at) ? at : ask.at }]
    })
    return { answered: list }
  }

  async function find(host: ExtensionHost, qid: string) {
    const named = boardNamed(qid)
    const lead = named && (await leadOf(host, named.place))
    if (!named || !lead) return { state: 'unavailable' as const, reason: said.gone }
    if (lead.state === 'unavailable') return lead
    const board = await works.board(lead, true)
    if (board.state === 'unavailable') return board
    if (board.state === 'reading')
      return { state: 'unavailable' as const, reason: 'Its Ultimate is still being read.' }
    const message = board[named.isTodo ? 'todos' : 'messages'].find(({ id }) => id === named.id)
    const messages = named.isTodo ? [] : board.messages
    return { state: 'found' as const, named, lead, message, messages }
  }

  async function lookAt(host: ExtensionHost, qid: string, revision: string) {
    const found = await find(host, qid)
    if (found.state === 'unavailable') return found
    const { message, named, lead } = found
    if (!message?.isTodo || !isAsk(message)) return refused(said.todoClosed)
    const ask = mappedOnce(message, named.place, lead.root)
    const isSame = ask.revision === revision
    if (!isOpenAsk(message)) return isSame ? { state: 'done' as const } : refused(said.todoClosed)
    return isSame ? { state: 'open' as const, lead, named, ask } : refused(said.todoChanged)
  }

  async function finish(
    host: ExtensionHost,
    ...[qid, revision, check]: Parameters<CockpitLaneService['finishTodo']>
  ): ReturnType<CockpitLaneService['finishTodo']> {
    const seen = await lookAt(host, qid, revision)
    if (seen.state === 'unavailable')
      return check
        ? { state: 'unknown', reason: seen.reason }
        : refused(`${seen.reason} Nothing was sent.`)
    if (seen.state === 'refused') return seen
    if (seen.state === 'done') return check ? { state: 'done' } : refused(said.todoClosed)
    if (check) return refused(said.todoOpen)
    if ((seen.ask.why || seen.ask.asksForAskFirst) && (await scansNeeded(host)))
      return refused(seen.ask.why ?? reasons.approval)
    const { lead, named } = seen
    let cause: unknown = 'It answered without saying so.'
    try {
      const item = await askUltimate(
        lead.port,
        ['inbox', 'done'],
        { id: named.id },
        AbortSignal.timeout(answerTimeoutMs),
      )
      if (isObject(item) && item.id === named.id && typeof item.done === 'number') {
        ticked.add(`${lead.root}:${named.id}`)
        const closed = mapAsk(todoAsked(lead.conversation, item), named.place, lead.root)
        return {
          state: 'done',
          ...(closed.revision === revision ? {} : { closedAs: closed.questions[0].question }),
        }
      }
    } catch (error) {
      if (errnoCode(error instanceof Error ? error.cause : undefined) === 'ECONNREFUSED')
        return refused('Its Ultimate is not running, so nothing was sent.')
      cause = error
    }
    console.warn(`Cockpit: to-do ${named.id} of ${named.place} was not ticked for sure:`, cause)
    const later = await lookAt(host, qid, revision)
    if (later.state === 'done') return { state: 'done' }
    return cause instanceof UltimateRefusal && cause.said !== undefined && later.state === 'open'
      ? refused(cut(`Its Ultimate refused it: ${cause.said}`, 400))
      : { state: 'unknown', reason: 'Its Ultimate did not confirm that it is done.' }
  }

  async function pictureOf(host: ExtensionHost, qid: string, hash: string) {
    const found = await find(host, qid)
    if (found.state === 'unavailable') throw new Error(found.reason)
    if (!found.message || !isOpenAsk(found.message)) throw new Error('This question has closed.')
    const shown = (await readPictures(found.lead.port, found.message)).find(
      (item) => item.hash === hash,
    )
    if (!shown) throw new Error('This question has no such picture.')
    return { mimeType: shown.mimeType, data: shown.data }
  }

  async function answer(
    host: ExtensionHost,
    qid: string,
    revision: string,
    key: string,
    chosen: UltimateAnswer & AnswerFiles,
    age?: number,
  ): Promise<Answered> {
    const unconfirmed = boardNamed(qid)?.isTodo ? said.todoUnconfirmed : said.unconfirmed
    const wasTried = await senderOf(host).mayHaveSent(key, age)
    const found = await find(host, qid)
    const notSent = (reason: string) =>
      wasTried ? { state: 'unknown' as const, reason: unconfirmed } : refused(reason)
    if (found.state === 'unavailable') return notSent(`${found.reason} Nothing was sent.`)
    const { lead, message, messages, named } = found
    if (!message) return notSent(said.gone)
    const mayApprove = isAsk(message)
      ? mappedOnce(message, named.place, lead.root).mayApprove
      : undefined
    const replyWith = async (port?: number) => {
      try {
        const reply = replyOf(message, {
          ...chosen,
          comments: await commentsFor(host, { ...chosen, mayApprove }, port),
        })
        return reply ?? notSent(said.invalid)
      } catch (error) {
        return notSent(error instanceof Error ? error.message : String(error))
      }
    }
    const reply = await replyWith()
    if ('state' in reply) return reply

    const words = sameWords(reply)
    const hasReply = (board: Json[]) => {
      const given = replyGiven(board, named.id)
      return !!given && mayAnswer(given).some((each) => sameWords(each) === words)
    }
    const whereNow = async (ifStillOpen: Receipt): Promise<Receipt> => {
      const later = await find(host, qid)
      if (later.state === 'unavailable' || !later.message)
        return { state: 'unknown', reason: said.unconfirmed }
      if (hasReply(later.messages)) return { state: 'sent' }
      return isOpenAsk(later.message) ? ifStillOpen : refused(said.gone)
    }
    const settledBy = async (item: Json, board: Json[], scans: boolean) => {
      if (named.isTodo && ticked.has(`${lead.root}:${named.id}`)) return refused(said.gone)
      if (!isOpenAsk(item)) return hasReply(board) ? { state: 'sent' as const } : refused(said.gone)
      const shown = await picturesNow(lead.port, item)
      if (item.images !== undefined) keepPictures(picturesName(lead, item), shown)
      const ask = judged(mappedOnce(item, named.place, lead.root), scans, { shown })
      if (ask.why) return notSent(ask.why)
      return ask.revision === revision ? undefined : notSent(said.changed)
    }
    const deliver = async (): Promise<Receipt> => {
      const scans = await scansNeeded(host)
      const before = await settledBy(message, messages, scans)
      if (before) return before
      const given = await replyWith(lead.port)
      if ('state' in given) return given
      if (chosen.files) {
        const later = await find(host, qid)
        if (later.state === 'unavailable') return notSent(`${later.reason} Nothing was sent.`)
        if (!later.message) return notSent(said.gone)
        if (later.lead.port !== lead.port) return notSent(said.moved)
        const since = await settledBy(later.message, later.messages, await scansNeeded(host))
        if (since) return since
      }
      const whole = scans ? withApprovesNothing(given) : given
      if (named.isTodo)
        return await submit(lead, named.place, quoted(named.id, message.text, whole.text!))
      try {
        await askUltimate(
          lead.port,
          ['messages', 'answer'],
          { messageId: named.id, ...whole },
          AbortSignal.timeout(answerTimeoutMs),
        )
        return { state: 'sent' }
      } catch (error) {
        const cause = error instanceof Error ? error.cause : undefined
        if (errnoCode(cause) === 'ECONNREFUSED')
          return notSent('Its Ultimate is not running, so nothing was sent.')
        const answeredNo = error instanceof UltimateRefusal && error.said !== undefined
        return await whereNow(
          answeredNo
            ? refused(cut(`Its Ultimate refused it: ${error.said}`, 400))
            : { state: 'unknown', reason: said.unconfirmed },
        )
      }
    }
    const receipt = await senderOf(host).send(
      key,
      { lane: qid, session: revisionOf(lead.root, message), text: words },
      deliver,
      named.isTodo
        ? undefined
        : async () => (hasReply(messages) ? { state: 'sent' } : await deliver()),
    )
    if (receipt.state === 'sent') {
      if (!named.isTodo || !isOpenAsk(message)) return { state: 'sent' }
      const shown = mappedOnce(message, named.place, lead.root).revision
      const { state } = await finish(host, qid, shown)
      return { state: 'sent', ...(state === 'done' ? {} : { open: true }) }
    }
    if (named.isTodo && receipt.state === 'unknown')
      return { state: 'unknown', reason: unconfirmed }
    return 'reason' in receipt && receipt.state !== 'withdrawn'
      ? { state: receipt.state, reason: receipt.reason }
      : { state: 'unknown', reason: said.unconfirmed }
  }

  async function outcome(host: ExtensionHost, qid: string, key?: string, age?: number) {
    const sends = senderOf(host)
    const arrived: 'sent' | 'not_sent' | 'unknown' =
      key === undefined
        ? 'not_sent'
        : sends.isRunning(key)
          ? 'unknown'
          : await sends.arrived(key, age)
    const found = await find(host, qid)
    const message = found.state === 'found' ? found.message : undefined
    const state = !message
      ? ('unknown' as const)
      : isOpenAsk(message)
        ? ('open' as const)
        : stillTakes(message)
          ? ('withdrawn' as const)
          : message.state === 'answered'
            ? ('answered' as const)
            : ('closed' as const)
    const given =
      arrived === 'unknown' && message && found.state === 'found'
        ? replyGiven(found.messages, found.named.id)
        : undefined
    const session =
      given && message && found.state === 'found' && revisionOf(found.lead.root, message)
    const isOurs =
      key !== undefined &&
      given &&
      session &&
      (await sends.wasForOneOf(
        key,
        mayAnswer(given).map((each) => ({ lane: qid, session, text: sameWords(each) })),
      ))
    return { outcome: state, answer: isOurs ? ('sent' as const) : arrived }
  }

  const oneAtATime =
    <Given extends [ExtensionHost, string, ...unknown[]], Result>(
      act: (...given: Given) => Promise<Result>,
    ) =>
    (...given: Given) =>
      boardNamed(given[1])?.isTodo ? inTurn(given[1], () => act(...given)) : act(...given)

  return {
    questions,
    answered,
    picture: pictureOf,
    answer: oneAtATime(answer),
    finish: oneAtATime(finish),
    outcome,
  }
}
