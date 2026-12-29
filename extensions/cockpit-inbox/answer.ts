import { helpCommands } from '../../lib/help-commands.ts'
import { laneName } from '../../lib/lane-name.shared.ts'
import { soNotSent } from '../../lib/not-sent.shared.ts'
import type { Refusal } from '../../lib/not-sent.shared.ts'
import type { ConfirmService } from '../cockpit-confirm/api.ts'
import type { Confirmation, Preparing } from '../cockpit-confirm/refs.ts'
import type { CockpitLaneService } from '../cockpit-lane/api.ts'
import type { SentFile } from '../cockpit-lane/refs.ts'
import type { createReader } from './asks.ts'
import { isHash, isRecord } from './ledger.ts'
import type { Ledger, LedgerAsk } from './ledger.ts'
import { COMMENT_LIMIT, placeholders } from './limits.shared.ts'
import type { Admission, Answer, AnswerAction, Outcome } from './refs.ts'

type Result = NonNullable<(typeof AnswerAction)['result']>
type Scans = Pick<ConfirmService, 'prepared' | 'refusal'>
type ScansAndFiles = Pick<ConfirmService, 'refusal'> & Pick<CockpitLaneService, 'commentsOn'>

const keyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const qidPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*(:[A-Za-z0-9._-]{1,200}){2}$/
const intentBytes = 32 * 1024
const provenIntentBytes = 64 * 1024
const mostQuestions = 64

export const messages = {
  delegationOff: (answersOn: string) =>
    `Answers to Claude Code from this window are switched off. Run ${answersOn} in your own terminal on the ledger's machine.`,
  forbidden: soNotSent(
    'The question ledger does not accept answers from this cockpit',
    'Answer in the lane instead.',
  ),
  unrecorded: 'The question ledger did not record your answer. Send it again.',
  unconfirmed:
    "Couldn't confirm that your answer was recorded. Send it again to check; it won't be sent twice.",
  unprepared: 'The question ledger could not prepare this approval. Close it and try again.',
  gone: soNotSent('This question is no longer open'),
  changed: 'This question changed. Check it and choose again.',
  invalidChoice:
    'Choose one of the listed answers, or write your own where the question takes one.',
  noComments: 'Comments are not available for this question. Remove the comment and send again.',
  noPictures: 'An approval takes no pictures. Remove them and send again.',
  tooLong: 'The comments are too long together. Shorten them and send again.',
  pending: 'An answer to this question is already being recorded.',
  expired: soNotSent('This question expired'),
  withdrawn: soNotSent('The lane withdrew this question'),
  answered: soNotSent('This question was already answered'),
  replaced: soNotSent('The lane replaced this question with a newer one'),
  rejected: soNotSent('The question ledger refused this answer'),
  full: soNotSent('The question ledger is full'),
  noScan: soNotSent('This question takes no approval here. Answer it in its own Ultimate'),
  conflict: 'A different answer was already sent from here. Wait for the question to refresh.',
} as const

const refusalOf = (said: string | Refusal): Refusal =>
  typeof said === 'string' ? { message: said } : { message: said.message, reason: said.reason }
const refused = (said: string | Refusal) =>
  ({ sent: false, ...refusalOf(said), newKey: true }) as const
const thisTryRefused = (said: string | Refusal) =>
  ({ ...refused(said), onlyThisTry: true }) as const
const undecided = (message: string): Result => ({ sent: false, message })
const inTerminal = ({ lane, host }: LedgerAsk) =>
  refused(`Answer this in ${laneName(lane)}'s terminal on ${host}.`)

export const isKey = (value: unknown): value is string =>
  typeof value === 'string' && keyPattern.test(value)

export const isQid = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 512 && qidPattern.test(value)

export const isBoardQid = (qid: string) => /^board\.(ask|todo):/.test(qid)

export async function answerUltimate(
  lanes: Pick<CockpitLaneService, 'answer'>,
  { qid, revision, key, selections, comments, files, age }: Answer,
): Promise<Result> {
  const result = await lanes.answer(qid, revision, key, { selections, comments, files }, age)
  if (result.state === 'sent') return { sent: true, ...(result.open ? { open: true } : {}) }
  return result.state === 'refused'
    ? refused(result.reason)
    : { sent: false, message: result.reason, lost: true }
}

export async function answerPicker(
  lanes: Pick<CockpitLaneService, 'answerPicker'>,
  actor: string,
  from: { host: string; session: string },
  { revision, key, selections, comments, files }: Answer,
): Promise<Result> {
  const given = { ...from, revision, key, selections, comments, files }
  const result = await lanes.answerPicker(actor, given)
  if (result.state === 'sent') return { sent: true }
  return result.state === 'refused'
    ? refused(result.reason)
    : { sent: false, message: result.reason, lost: true }
}

const isIndices = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length <= mostQuestions &&
  value.every((index) => Number.isSafeInteger(index) && index >= 0)

const isComment = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length <= COMMENT_LIMIT)

const areFiles = (value: unknown): value is SentFile[] =>
  Array.isArray(value) &&
  value.every(
    (file) => isRecord(file) && typeof file.id === 'string' && typeof file.name === 'string',
  )

export function parseAnswer(args: unknown): Answer {
  if (
    !isRecord(args) ||
    !isQid(args.qid) ||
    !isHash(args.revision) ||
    !isKey(args.key) ||
    !Array.isArray(args.selections) ||
    args.selections.length > mostQuestions ||
    !args.selections.every(isIndices) ||
    !Array.isArray(args.comments) ||
    args.comments.length !== args.selections.length ||
    !args.comments.every(isComment) ||
    (args.files !== undefined &&
      !(
        Array.isArray(args.files) &&
        args.files.length === args.comments.length &&
        args.files.every(areFiles)
      )) ||
    (args.age !== undefined && typeof args.age !== 'number')
  )
    throw new Error('This answer is not in the form the cockpit sends. Reload the page.')
  const { qid, revision, key, selections, comments, files, age } = args
  if (JSON.stringify([comments, files]).search(placeholders) >= 0)
    throw new Error(
      'A picture in this answer is not uploaded yet, so nothing was sent. Wait for it or remove it, then send again.',
    )
  return {
    qid,
    revision,
    key,
    selections,
    comments: comments.map((comment) => comment?.trim() || null),
    ...(files?.some((each) => each.length) ? { files } : {}),
    ...(age === undefined ? {} : { age }),
  }
}

const isAnswer = (ask: LedgerAsk, { selections, comments, files }: Answer) =>
  selections.length === ask.questions.length &&
  ask.questions.every(({ options, multiSelect }, index) => {
    const chosen = selections[index]
    if (!chosen.length)
      return ask.comments && !ask.approval && !!(comments[index] || files?.[index].length)
    return (
      (multiSelect || chosen.length === 1) &&
      chosen.every((option, at) => option < options.length && (at === 0 || chosen[at - 1] < option))
    )
  })

export function outcomeOf(settlement: unknown): Outcome {
  if (!isRecord(settlement)) return 'unknown'
  if (settlement.route === 'expired') return 'expired'
  if (settlement.reason === 'answered') return 'answered'
  if (settlement.reason === 'cancelled') return 'withdrawn'
  return 'closed'
}

function settled(settlement: unknown) {
  if (isRecord(settlement) && settlement.route === 'superseded') return messages.replaced
  const outcome = outcomeOf(settlement)
  return outcome === 'answered' || outcome === 'withdrawn' || outcome === 'expired'
    ? messages[outcome]
    : messages.gone
}

const ledgerErrors: Record<string, Refusal> = {
  forbidden: messages.forbidden,
  capacity: messages.full,
  invalid_request: messages.rejected,
  unknown_qid: messages.gone,
}

const refusals: Record<string, string | Refusal> = {
  unknown_qid: messages.gone,
  stale_card: messages.changed,
  invalid_selection: messages.invalidChoice,
  answer_too_long: messages.tooLong,
}

function resultOf(
  reply: unknown,
  ask: LedgerAsk | undefined,
  answersOn: string,
): Result | undefined {
  if (!isRecord(reply)) return undefined
  if (reply.error !== undefined) {
    if (reply.error === 'key_closed') return refused(messages.unrecorded)
    if (reply.error === 'key_conflict') return undecided(messages.conflict)
    const known = typeof reply.error === 'string' ? ledgerErrors[reply.error] : undefined
    return known ? thisTryRefused(known) : undefined
  }
  if (reply.decision === 'accepted') return { sent: true }
  if (reply.decision === 'pending') return undecided(messages.pending)
  if (reply.decision !== 'refused') return undefined
  if (reply.code === 'host_unavailable') return refused(messages.delegationOff(answersOn))
  if (reply.code === 'already_settled') return refused(settled(reply.settlement))
  if (ask && (reply.code === 'terminal_only' || reply.code === 'terminal_active'))
    return inTerminal(ask)
  const known = typeof reply.code === 'string' ? refusals[reply.code] : undefined
  return known ? refused(known) : thisTryRefused(messages.rejected)
}

export async function admissionOf(
  ledger: Ledger,
  actor: string,
  key: string,
  verb: 'admission' | 'close-key',
): Promise<Admission> {
  try {
    const reply = await ledger(verb, [actor, key])
    if (!isRecord(reply)) return 'unknown'
    if (reply.admission === 'admitted') return 'sent'
    return reply.closed === true ? 'not_sent' : 'unknown'
  } catch {
    return 'unknown'
  }
}

async function recorded(ledger: Ledger, actor: string, key: string): Promise<Result> {
  const answer = await admissionOf(ledger, actor, key, 'close-key')
  if (answer === 'sent') return { sent: true }
  if (answer === 'not_sent') return refused(messages.unrecorded)
  return { sent: false, message: messages.unconfirmed, lost: true }
}

async function unlessRecorded(
  ledger: Ledger,
  actor: string,
  key: string,
  said: string | Refusal,
): Promise<Result> {
  const before = await recorded(ledger, actor, key)
  if (before.sent) return before
  return before.lost ? thisTryRefused(said) : refused(said)
}

function refusedBefore(ask: LedgerAsk | undefined, version: 2 | 3, answer: Answer) {
  const ledgerReplaysOrExplains = !ask
  if (!ledgerReplaysOrExplains) {
    if (ask.delivery === 'pending') return undecided(messages.pending)
    if (ask.delivery === 'terminal') return inTerminal(ask)
    if (ask.revision !== answer.revision) return refused(messages.changed)
    if (ask.approval && answer.files) return refused(messages.noPictures)
    if (!isAnswer(ask, answer)) return refused(messages.invalidChoice)
  }
  const noComments = version !== 3 && (answer.comments.some(Boolean) || !!answer.files)
  return noComments ? refused(messages.noComments) : undefined
}

function scanRefusal(
  scans: Pick<ConfirmService, 'refusal'>,
  reply: unknown,
  qid: string,
): Result | undefined {
  const known = scans.refusal(reply, qid.split(':', 1)[0])
  const again = known?.again ? { scan: true as const } : {}
  return known && { sent: false, ...refusalOf(known), onlyThisTry: true, ...again }
}

export const createPreparer =
  (
    ledger: Ledger,
    reader: ReturnType<typeof createReader>,
    scans: Scans,
    answersOn = helpCommands.answersOn,
  ) =>
  async (answer: Answer, actor: string): Promise<Preparing> => {
    const { asks, version } = await reader.fresh()
    const ask = asks.find((item) => item.qid === answer.qid)
    let result: Result | undefined = answer.files
      ? refused(messages.noPictures)
      : refusedBefore(ask, version, answer)
    if (!result) {
      const reply = await ledger('confirm', [], { v: 4, ...answer, actor })
      const prepared = scans.prepared(reply)
      if (prepared) return { state: 'ready', prepared }
      if (isRecord(reply) && reply.error === 'key_closed')
        return { state: 'refused', message: messages.unrecorded, newKey: true }
      result = scanRefusal(scans, reply, answer.qid) ?? resultOf(reply, ask, answersOn)
    }
    if (result?.sent) return { state: 'sent' }
    return { state: 'refused', ...refusalOf(result ?? messages.unprepared) }
  }

async function commentsThere(
  lanes: ScansAndFiles,
  { comments, files }: Answer,
  ask: LedgerAsk,
): Promise<{ comments: Answer['comments'] } | { refusal: Result } | { tooLong: true }> {
  try {
    const whole = await lanes.commentsOn(ask.host, { comments, files })
    return whole.some((comment) => comment && comment.length > COMMENT_LIMIT)
      ? { tooLong: true }
      : { comments: whole }
  } catch (error) {
    return { refusal: undecided(error instanceof Error ? error.message : String(error)) }
  }
}

async function submit(
  ledger: Ledger,
  reader: ReturnType<typeof createReader>,
  scans: ScansAndFiles,
  answersOn: string,
  args: Answer,
  actor: string,
  confirmation?: Confirmation,
): Promise<Result> {
  const { qid, revision, key, selections, files } = args
  let reading
  try {
    reading = await reader.fresh()
  } catch {
    return await recorded(ledger, actor, key)
  }
  const ask = reading.asks.find((item) => item.qid === qid)
  const refusedHere = (said: string | Refusal) => unlessRecorded(ledger, actor, key, said)
  const early = refusedBefore(ask, reading.version, args)
  if (early && !early.sent) return early.newKey ? await refusedHere(early) : early
  if (files && confirmation) return await refusedHere(messages.noPictures)
  if (files && !ask) {
    const before = await recorded(ledger, actor, key)
    return before.sent || before.lost ? before : refused(messages.gone)
  }
  const there = files && ask ? await commentsThere(scans, args, ask) : args
  if ('tooLong' in there) return await refusedHere(messages.tooLong)
  if ('refusal' in there) return there.refusal
  const { comments } = there
  const intent = {
    v: confirmation ? 4 : reading.version,
    qid,
    revision,
    key,
    actor,
    selections,
    confirmed: true,
    ...(reading.version === 3 ? { comments } : {}),
    ...(confirmation ? { confirmation } : {}),
  }
  const most = confirmation ? provenIntentBytes : intentBytes
  if (Buffer.byteLength(JSON.stringify(intent)) >= most) return await refusedHere(messages.tooLong)
  try {
    const reply = await ledger('answer', [], intent)
    const result = scanRefusal(scans, reply, qid) ?? resultOf(reply, ask, answersOn)
    if (!result) return await recorded(ledger, actor, key)
    const isUnclear = !result.sent && result.newKey && result.onlyThisTry
    return isUnclear ? await refusedHere(result) : result
  } catch {
    return await recorded(ledger, actor, key)
  } finally {
    reader.expire()
  }
}

export function createAnswerer(
  ledger: Ledger,
  reader: ReturnType<typeof createReader>,
  scans: ScansAndFiles,
  answersOn = helpCommands.answersOn,
) {
  const sending = new Map<string, { key: string; result: Promise<Result> }>()
  return (args: Answer, actor: string, confirmation?: Confirmation): Promise<Result> => {
    const current = sending.get(args.qid)
    if (current)
      return current.key === args.key
        ? current.result
        : Promise.resolve(undecided(messages.pending))
    const result = submit(ledger, reader, scans, answersOn, args, actor, confirmation).finally(() =>
      sending.delete(args.qid),
    )
    sending.set(args.qid, { key: args.key, result })
    return result
  }
}
