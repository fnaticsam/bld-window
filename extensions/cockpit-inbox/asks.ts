import { takesMessages } from '../../lib/lane-name.shared.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import type { PlaceSetting, ServerLane } from '../cockpit/api.ts'
import type { Freshness } from '../cockpit/refs.ts'
import { readCards } from './ledger.ts'
import type { Ledger, LedgerAsk, Reading } from './ledger.ts'
import type { Stray, Waiting } from '../cockpit-lane/api.ts'
import type { Ask, Unread } from './refs.ts'
import { inTerminalAnswer } from './limits.shared.ts'
import { askOfPermission } from './permission.shared.ts'
import { askInTerminal, sessionOf, withSent } from './terminal.shared.ts'

const sharedForMs = 2000

type Places = { place: PlaceSetting; lanes: ServerLane[] }[]

export function createReader(ledger: Ledger, now: () => number = Date.now) {
  let good: (Reading & { at: number }) | undefined
  let shown: Promise<Pick<Reading, 'asks' | 'unreadable'> & { freshness: Freshness }> | undefined
  let until = 0

  async function fresh() {
    good = { ...(await readCards(ledger)), at: now() }
    return good
  }

  async function read() {
    try {
      const { asks, at, unreadable } = await fresh()
      const freshness: Freshness = { state: 'fresh', at }
      return { asks, unreadable, freshness }
    } catch (error) {
      const failed = error instanceof Error ? error.message : String(error)
      const reason = `${failed} bld keeps trying.`
      const freshness: Freshness = good
        ? { state: 'stale', at: good.at, reason }
        : { state: 'unavailable', reason }
      return { asks: good?.asks ?? [], unreadable: good?.unreadable ?? [], freshness }
    } finally {
      until = now() + sharedForMs
    }
  }

  return {
    shared() {
      if (!shown || now() >= until) {
        until = Number.POSITIVE_INFINITY
        shown = read()
      }
      return shown
    },
    fresh,
    expire() {
      until = 0
    },
  }
}

export const pageFreshness = (freshness: Freshness, { length }: unknown[]): Freshness =>
  freshness.state === 'fresh' && length
    ? {
        state: 'stale',
        at: freshness.at,
        reason: `${length} more cannot be shown here. Answer in the lane that asked.`,
      }
    : freshness

const shownPicture = <P extends { alt: string; caption?: string }>(picture: P): P => ({
  ...picture,
  alt: hideSecrets(picture.alt),
  ...(picture.caption ? { caption: hideSecrets(picture.caption) } : {}),
})

const sentBytes = (text: string) => Buffer.byteLength(JSON.stringify(inTerminalAnswer(text)))

const hiddenIn = ({ questions }: Ask) =>
  questions
    .flatMap(({ question, options }) => [
      question,
      ...options.flatMap(({ label, description }) => [label, description]),
    ])
    .map((text) => sentBytes(text) - sentBytes(hideSecrets(text)))
    .reduce((sum, bytes) => sum + Math.max(0, bytes), 0)

const withoutSecrets = (ask: Ask): Ask => ({
  ...ask,
  ...(hiddenIn(ask) ? { hiddenBytes: hiddenIn(ask) } : {}),
  approval: ask.approval && { ...ask.approval, action: hideSecrets(ask.approval.action) },
  questions: ask.questions.map((question) => ({
    ...question,
    header: hideSecrets(question.header),
    question: hideSecrets(question.question),
    pictures: question.pictures.map(shownPicture),
    options: question.options.map((option) => ({
      ...option,
      label: hideSecrets(option.label),
      description: hideSecrets(option.description),
      picture: option.picture && shownPicture(option.picture),
    })),
  })),
})

const ownsMailbox = (lane: ServerLane, ask: LedgerAsk, place: PlaceSetting) => {
  if (lane.host !== ask.host) return false
  if (ask.askedBy !== undefined) return lane.id === ask.askedBy
  if (lane.id === `ultimate:${place.id}`)
    return ask.lane === `ultimate-${place.id}` && place.lanes.includes(ask.lane)
  return (
    (ask.tmux !== null && lane.tmux?.session === ask.tmux) ||
    lane.name === ask.lane ||
    lane.name === `lane-${ask.lane}`
  )
}

const isOver = ({ state }: ServerLane) => state === 'offline'

function mailboxes(ask: LedgerAsk, places: Places) {
  const matches = new Map(
    places
      .flatMap(({ place, lanes }) => lanes.map((lane) => ({ place, lane })))
      .filter(({ place, lane }) => ownsMailbox(lane, ask, place))
      .toSorted((a, b) => Number(isOver(b.lane)) - Number(isOver(a.lane)))
      .map(({ place, lane: { id, lead, label } }) => [id, { place, lead, label }] as const),
  )
  if ([...matches.values()].some(({ lead }) => takesMessages(lead)))
    for (const [id, match] of matches) if (!takesMessages(match.lead)) matches.delete(id)
  const leads = new Set([...matches.values()].map(({ lead }) => lead))
  const lead = leads.size === 1 ? [...leads][0] : null
  return { matches, lead }
}

export function placed(card: LedgerAsk, places: Places): Ask {
  const { tmux: _tmux, askedBy: _askedBy, ...ask } = card
  const { matches, lead } = mailboxes(card, places)
  if (matches.size && [...matches.values()].every((match) => !takesMessages(match.lead)))
    return withoutSecrets({ ...ask, place: null, lead: null, delivery: 'terminal', revision: null })
  if (matches.size === 1) {
    const [[laneId, { place, label }]] = matches
    return withoutSecrets({
      ...ask,
      laneId,
      place: place.id,
      project: place.title,
      lead,
      ...(label ? { label } : {}),
    })
  }
  const named = places.filter(({ place }) => place.lanes.includes(ask.lane))
  return withoutSecrets({
    ...ask,
    lead,
    ...(named.length === 1
      ? { place: named[0].place.id, project: named[0].place.title }
      : { place: null }),
  })
}

type Terminals = { place: string; title: string; lanes: Waiting[] }[]
const terminalsRecentForMs = 60_000

export function createTerminalReader(now: () => number = Date.now) {
  let last: { at: number; terminals: Terminals } | undefined
  let running: Promise<Terminals> | undefined
  const run = async (read: () => Promise<Terminals>) => {
    try {
      const terminals = await read()
      last = { at: now(), terminals }
      return terminals
    } finally {
      running = undefined
    }
  }
  return async (read: () => Promise<Terminals>) => {
    running ??= run(read)
    if (last && now() - last.at < terminalsRecentForMs) return { terminals: await running }
    inProcess('the next page to ask reads them again', running)
    return { terminals: last?.terminals ?? [], oldSince: last?.at, checking: true as const }
  }
}

const ledgerRemembers = 500

export function createLedgerMemory() {
  let had: string[] = []
  return (inLedger: string[], waiting: Terminals): Terminals => {
    had = [...had.filter((qid) => !inLedger.includes(qid)), ...inLedger].slice(-ledgerRemembers)
    return waiting.map((place) => ({
      ...place,
      lanes: place.lanes.map((lane) =>
        'asking' in lane && lane.kept && had.includes(lane.asking.qid)
          ? { laneId: lane.laneId, reason: lane.kept }
          : lane,
      ),
    }))
  }
}

export function readHosts(places: { hosts: { host: string; freshness: Freshness }[] }[]) {
  if (!places.every(({ hosts }) => hosts.length)) return new Set<string>()
  const read = places
    .flatMap(({ hosts }) => hosts)
    .filter(({ freshness }) => freshness.state !== 'unavailable')
  return new Set(read.map(({ host }) => host))
}

export function withTerminals(asks: Ask[], waiting: Terminals, strays: Stray[] = []) {
  const requesting = waiting.flatMap(({ lanes }) =>
    lanes.flatMap((lane) => ('permission' in lane ? [lane.laneId] : [])),
  )
  const asking = new Set([...asks.map(({ laneId }) => laneId), ...requesting])
  const all = new Map(asks.map((ask) => [ask.qid, ask]))
  const inChats = waiting.flatMap(({ lanes }) =>
    lanes.flatMap((lane) => ('asking' in lane ? [lane.asking] : [])),
  )
  for (const { host, session, permission } of strays) {
    const isAsked = [...asks, ...inChats].some(({ qid }) => {
      const from = sessionOf(qid)
      return from?.host === host && from.session === session
    })
    const ask = askOfPermission({ permission, host, lane: 'A lane' }, null)
    if (permission.tool !== 'terminal') all.set(ask.qid, ask)
    else if (!isAsked) all.set(ask.qid, { ...ask, chat: `${host}:${session}:` })
  }
  const unread: Unread[] = []
  const behind: Unread[] = []
  const isKnownQuestion = (lane: string) =>
    asks.some(({ laneId, qid }) => laneId === lane && sessionOf(qid))
  for (const { place, title, lanes } of waiting)
    for (const lane of lanes)
      if ('reason' in lane) {
        if (!asking.has(lane.laneId)) unread.push({ place, ...lane })
        else if (lane.cannotRead && !isKnownQuestion(lane.laneId)) behind.push({ place, ...lane })
      } else if ('permission' in lane) {
        if (lane.permission.mayBeQuestion && isKnownQuestion(lane.laneId)) continue
        const ask = askOfPermission(lane, place, title)
        all.set(ask.qid, ask)
      } else {
        const { qid, pictures } = lane.asking
        const known = all.get(qid)
        all.set(
          qid,
          known
            ? { ...known, questions: withSent(known.questions, pictures) }
            : {
                ...askInTerminal(lane.asking, place, lane.laneId),
                project: title,
                ...(lane.kept ? { readAt: lane.readAt } : {}),
              },
        )
      }
  return {
    asks: [...all.values()].toSorted((a, b) => b.at - a.at),
    unread,
    ...(behind.length ? { behind } : {}),
  }
}
