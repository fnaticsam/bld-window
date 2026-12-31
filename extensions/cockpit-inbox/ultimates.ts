import type { AnsweredAsk, ChatQuestion, UltimateAsk } from '../cockpit-lane/api.ts'
import type { Answered, Ask, Said, Unread } from './refs.ts'

type Read = {
  place: string
  title: string
  host: string
  app?: string
  questions: {
    asks: UltimateAsk[]
    reason?: string
    more?: string[]
    readAt?: number
    stopped?: true
  }
  chats: { asked: ChatQuestion[]; unread: { laneId: string; reason: string }[] }
}

const seen = (text: string) => text.replaceAll(/\s+/g, ' ').trim()
const asSeen = ({ laneId, lane, place, questions }: Ask) =>
  JSON.stringify([
    place,
    lane === `ultimate-${place}` ? `ultimate:${place}` : laneId,
    questions.map(({ question, multiSelect, options }) => [
      seen(question),
      multiSelect,
      options.map(({ label, description, preview = '' }) => [
        seen(label),
        seen(`${description} ${preview}`),
      ]),
    ]),
  ])

const askOf = (
  asked: UltimateAsk,
  { title, host, app }: Pick<Read, 'title' | 'host' | 'app'>,
): Ask => ({
  qid: asked.qid,
  revision: asked.why ? null : asked.revision,
  place: asked.place,
  project: title,
  host,
  lane: asked.lane,
  laneId: asked.laneId,
  lead: 'ultimate',
  at: asked.at,
  delivery: asked.why ? 'chat' : 'ready',
  ...(asked.why ? { why: asked.why } : {}),
  app: { ...asked.address, ...(app ? { origin: app } : {}) },
  truncated: false,
  approval: null,
  ...(asked.mayApprove ? { mayApprove: true } : {}),
  ...(asked.asksApproval ? { asksApproval: true } : {}),
  ...(asked.adds ? { adds: asked.adds } : {}),
  ...(asked.todo !== undefined ? { todo: asked.todo } : {}),
  comments: true,
  prototype: null,
  questions: asked.questions.map(({ body, question, hint, multiSelect, options }, index) => ({
    header: '',
    question: body ? `${body}\n\n${question}` : question,
    ...(hint ? { hint } : {}),
    multiSelect,
    options: options.map((option) => ({ ...option, picture: null })),
    pictures: index
      ? []
      : asked.pictures.map((picture, at) => ({ ...picture, alt: `Picture ${at + 1}` })),
  })),
})

const sameTurnMs = 15 * 60_000

export const answeredOf = (
  { ask, answer, at }: AnsweredAsk,
  place: Pick<Read, 'title' | 'host' | 'app'>,
): Answered => ({
  ask: askOf(ask, place),
  picks: answer.selections,
  comments: answer.comments.map((text) => text ?? ''),
  sentAt: at,
})

export function onBoards(asks: Ask[], reads: Read[]): Record<string, string> {
  const boards = new Map(
    reads.flatMap((read) => read.questions.asks.map((ask) => [asSeen(askOf(ask, read)), ask.qid])),
  )
  return Object.fromEntries(
    asks.flatMap((ask) => {
      const qid = boards.get(asSeen(ask))
      return qid === undefined ? [] : [[ask.qid, qid]]
    }),
  )
}

export function withUltimates(
  known: { asks: Ask[]; unread: Unread[] },
  reads: Read[],
  lastCards = new Map<string, number>(),
): {
  asks: Ask[]
  said: Said[]
  hadAsked: Pick<Said, 'place' | 'laneId'>[]
  unread: Unread[]
  stopped: string[]
} {
  const inLedger = new Set(known.asks.map(asSeen))
  const own = reads.flatMap((read) =>
    read.questions.asks.map((ask) => askOf(ask, read)).filter((ask) => !inLedger.has(asSeen(ask))),
  )
  const asks = [...known.asks, ...own].toSorted((a, b) => b.at - a.at)
  const keyOf = ({ place, laneId }: Pick<Ask, 'place' | 'laneId'>) => `${place} ${laneId}`
  const asking = new Set(asks.filter(({ todo }) => todo === undefined).map(keyOf))
  for (const ask of known.asks)
    if (ask.laneId && (!ask.permission || ask.permission.mayBeQuestion))
      lastCards.set(keyOf(ask), Math.max(ask.at, lastCards.get(keyOf(ask)) ?? 0))
  const wasOnCard = (asked: ChatQuestion & { place: string }) => {
    const card = lastCards.get(keyOf(asked))
    return card !== undefined && card > asked.since && Math.abs(asked.at - card) < sameTurnMs
  }
  const inChats = reads
    .flatMap(({ place, chats }) => chats.asked.map((asked) => ({ ...asked, place })))
    .filter((asked) => !asking.has(keyOf(asked)) && !wasOnCard(asked))
    .toSorted((a, b) => b.at - a.at)
  return {
    asks,
    said: inChats.filter(({ isOld }) => !isOld),
    hadAsked: inChats.flatMap(({ isOld, place, laneId }) => (isOld ? [{ place, laneId }] : [])),
    stopped: reads.flatMap(({ place, questions }) => (questions.stopped ? [place] : [])),
    unread: [
      ...known.unread,
      ...reads.flatMap(({ place, title, questions, chats }) => [
        ...(questions.reason
          ? [
              {
                place,
                laneId: `ultimate:${place}`,
                ...(questions.readAt === undefined ? {} : { readAt: questions.readAt }),
                ...(questions.more ? { more: questions.more } : {}),
                reason: `${title}: newer questions may be missing.`,
                detail: questions.reason,
              },
            ]
          : []),
        ...chats.unread.map(({ laneId, reason }) => ({
          place,
          laneId,
          reason: `${title}: questions asked in chat may be missing.`,
          detail: reason,
        })),
      ]),
    ],
  }
}
