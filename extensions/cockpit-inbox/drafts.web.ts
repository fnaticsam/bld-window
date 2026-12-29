import { createSignal } from 'solid-js'
import {
  api,
  errorMessage,
  formatTime,
  ROOT,
  splitTrailingAttachments,
  withAttachments,
} from '@/sdk/solid'
import { afterEarlierTry } from '../../lib/not-sent.shared.ts'
import { ageOf, replyWasLost, whyFailed } from '../cockpit/ui.solid.tsx'
import type { Confirmation, Delivered } from '../cockpit-confirm/refs.ts'
import { mayBeApproval } from './approval.shared.ts'
import { togetherTooLongBy, toSend, tooLongBy, wordsIn } from './attached.web.ts'
import { AnswerAction, FinishTodoAction, OutcomeAction } from './refs.ts'
import type { Answer, Ask } from './refs.ts'
import { isPicker } from './route.web.ts'
import type { Route } from './route.web.ts'
import { sessionOf } from './terminal.shared.ts'
import { dropPictures, notStored } from './uploads.web.ts'

export type Draft = {
  ask: Ask
  picks: number[][]
  comments: string[]
  key: string
  state: 'open' | 'sending' | 'sent'
  changed: boolean
  message?: string
  sentAt?: number
  approved?: boolean
  lost?: boolean
  sentUnscanned?: boolean
  pressedAt?: number
  done?: true
  closedAs?: string
  keptWords?: ('to choose' | 'chosen' | undefined)[]
}

type Typed = Pick<Draft, 'picks' | 'comments' | 'key' | 'lost' | 'sentUnscanned' | 'pressedAt'> & {
  revision: string | null
  sending?: true
  asker?: Asker
}

type Asker = Pick<Ask, 'place' | 'project' | 'host' | 'lane' | 'label' | 'laneId' | 'lead' | 'at'>

const storageKey = 'cockpit-inbox.drafts'
const mostTyped = 50
const unconfirmed =
  "Couldn't confirm that your answer was recorded. Send it again to check; it won't be sent twice."

const nothingSent = 'Nothing was sent.'

const unconfirmedApproval =
  "Couldn't confirm that your last answer was recorded. Look under Answered before you send again."

const unconfirmedTodo =
  "Couldn't confirm that your message arrived. Look in its Ultimate's chat: if it is there, clear the field and tap Done; if not, change your words and send again."

const stored = () =>
  JSON.parse(localStorage.getItem(storageKey) ?? '{}') as Readonly<Record<string, Typed>>

const [beforeThisPage, setBeforeThisPage] = createSignal(stored())
const knownHere = new Set(Object.keys(stored()))

addEventListener('storage', ({ key }) => {
  if (key !== storageKey) return
  const kept = stored()
  setBeforeThisPage((all) => Object.fromEntries(Object.entries(all).filter(([qid]) => qid in kept)))
})

const isInTerminal = ({ qid }: Pick<Ask, 'qid'>) => sessionOf(qid) !== undefined
const isUnconfirmed = ({ ask, lost }: Draft) => !!lost && (isInTerminal(ask) || isPicker(ask))
const mayHaveArrived = (draft: Draft): Draft => ({
  ...draft,
  state: 'open',
  lost: true,
  sentUnscanned: true,
  message: undefined,
})

function keepTyped(draft: Draft) {
  const { ask, comments, key, lost, sentUnscanned, pressedAt, state } = draft
  const isOut = isUnconfirmed(draft) || (isInTerminal(ask) && state === 'sending')
  const picks = mayBeApproval(ask) && !isOut ? draft.picks.map(() => []) : draft.picks
  const { [ask.qid]: _, ...others } = stored()
  const hasTyped = picks.some((chosen) => chosen.length) || comments.some((text) => text.trim())
  const { revision, place, project, host, lane, label, laneId, lead, at } = ask
  const asker = { place, project, host, lane, label, laneId, lead, at }
  const kept = { picks, comments, key, lost, sentUnscanned, pressedAt }
  const mine: Typed = { revision, asker, ...kept }
  if (state === 'sending') mine.sending = true
  const isKept = state !== 'sent' && hasTyped
  if (isKept) knownHere.add(ask.qid)
  else if (!knownHere.has(ask.qid)) return
  const all = isKept ? { ...others, [ask.qid]: mine } : others
  localStorage.setItem(
    storageKey,
    JSON.stringify(Object.fromEntries(Object.entries(all).slice(-mostTyped))),
  )
}

function typedBefore(ask: Ask): Draft | undefined {
  const typed = beforeThisPage()[ask.qid]
  if (!typed) return undefined
  const isTodo = ask.todo !== undefined
  if (isInTerminal(ask) && (typed.sending || typed.lost)) {
    const { revision, picks, comments, key, pressedAt } = typed
    const asked = { ...blank(ask), ask: { ...ask, revision } }
    return mayHaveArrived({ ...asked, picks, comments, key, pressedAt })
  }
  if (mayBeApproval(ask))
    return {
      ...blank(ask),
      ask: { ...ask, revision: typed.revision },
      comments: ask.questions.map((_, at) => typed.comments[at] ?? ''),
      keptWords: ask.questions.map((_, at) =>
        takesWords(ask) && typed.comments[at]?.trim() ? 'to choose' : undefined,
      ),
      ...(typed.sending || typed.lost
        ? { message: isTodo ? unconfirmedTodo : unconfirmedApproval }
        : {}),
    }
  const { revision, sending, asker: _, ...draft } = typed
  return {
    ...draft,
    ask: { ...ask, revision },
    state: 'open',
    changed: false,
    ...(sending ? { sentUnscanned: true, message: isTodo ? unconfirmedTodo : unconfirmed } : {}),
  }
}

type Drafts = Readonly<Record<string, Draft>>
let newestDrafts: Drafts = {}
const [shownDrafts, showDrafts] = createSignal(newestDrafts)
const drafts = () => {
  shownDrafts()
  return newestDrafts
}
const setDrafts = (change: (all: Drafts) => Drafts) => {
  newestDrafts = change(newestDrafts)
  showDrafts(newestDrafts)
}
export const allDrafts = () => Object.values(drafts())
export const storedDraft = (qid: string): Draft | undefined => drafts()[qid]

const withoutItsQuestion = (qid: string, { asker, sending, ...typed }: Typed): Draft[] =>
  asker
    ? [
        {
          ...typed,
          ask: {
            ...asker,
            qid,
            revision: null,
            delivery: 'ready',
            truncated: false,
            approval: null,
            comments: true,
            prototype: null,
            questions: [],
          },
          state: 'open',
          changed: false,
          ...(sending ? { sentUnscanned: true } : {}),
        },
      ]
    : []

export const unsentTexts = () =>
  [
    ...allDrafts(),
    ...Object.entries(beforeThisPage()).flatMap(([qid, typed]) =>
      storedDraft(qid) ? [] : withoutItsQuestion(qid, typed),
    ),
  ].filter((draft) => draft.state === 'open' && hasText(draft))

export function discard(qid: string) {
  const kept = storedDraft(qid) ?? stored()[qid]
  for (const text of kept?.comments ?? []) dropPictures(text, '')
  const without = <T>(all: Readonly<Record<string, T>>) =>
    Object.fromEntries(Object.entries(all).filter(([key]) => key !== qid))
  localStorage.setItem(storageKey, JSON.stringify(without(stored())))
  setBeforeThisPage(without)
  setDrafts(without)
}

export const takesPart = ({ app }: Ask) => app !== undefined
export const takesWords = ({ comments, approval }: Ask) => comments && !approval

const blank = (ask: Ask): Draft => ({
  ask,
  picks: ask.questions.map(() => []),
  comments: ask.questions.map(() => ''),
  key: crypto.randomUUID(),
  state: 'open',
  changed: false,
})

export const isCutOff = (ask: Ask, draft = storedDraft(ask.qid) ?? typedBefore(ask)) =>
  ask.delivery === 'terminal' &&
  (!!draft?.lost || !!draft?.sentUnscanned || draft?.message === nothingSent)

export function draftOf(ask: Ask): Draft {
  const draft = storedDraft(ask.qid) ?? typedBefore(ask)
  if (!draft) return blank(ask)
  if (isCutOff(ask, draft)) return { ...draft, ask: { ...ask, revision: draft.ask.revision } }
  if (draft.state === 'open' && draft.ask.revision !== ask.revision) {
    const mayStay = (at: number) =>
      !takesWords(ask) || (!takesPart(ask) && !!draft.picks[at]?.length)
    return {
      ...blank(ask),
      comments: ask.questions.map((_, at) => {
        const text = mayStay(at) ? (draft.comments[at] ?? '') : ''
        return takesWords(ask) ? text : wordsIn(text)
      }),
      changed: draft.picks.some((_, at) => isGiven(draft, at)) || hasWordsToChoose(draft),
    }
  }
  return { ...draft, ask }
}

export function isLocked(ask: Ask) {
  const draft = draftOf(ask)
  return ask.delivery !== 'ready' || draft.state !== 'open' || isUnconfirmed(draft)
}

const show = (draft: Draft) => setDrafts((all) => ({ ...all, [draft.ask.qid]: draft }))

function putOnceSent(draft: Draft) {
  show(draft)
  try {
    keepTyped(draft)
  } catch (error) {
    console.warn('Cockpit: this browser could not store what became of an answer:', error)
  }
}

const put = (draft: Draft) => {
  keepTyped(draft)
  show(draft)
}

const edited = (draft: Draft): Draft => ({
  ...draft,
  key: crypto.randomUUID(),
  message: undefined,
  lost: undefined,
  sentUnscanned: undefined,
  pressedAt: undefined,
})

export function pick(ask: Ask, question: number, options: number[]) {
  const draft = draftOf(ask)
  put({
    ...edited(draft),
    changed: false,
    picks: draft.picks.map((old, at) =>
      at === question ? options.toSorted((a, b) => a - b) : old,
    ),
  })
}

export function comment(ask: Ask, question: number, text: string) {
  const draft = draftOf(ask)
  if (draft.state !== 'open' || isUnconfirmed(draft))
    throw new Error('This answer is already on its way.')
  put({
    ...edited(draft),
    changed: draft.changed && !takesWords(ask),
    comments: ask.questions.map((_, at) => (at === question ? text : (draft.comments[at] ?? ''))),
    keptWords: draft.keptWords?.map((kept, at) => (at === question ? undefined : kept)),
  })
}

export function addWords(ask: Ask, question: number, words: string) {
  const { text, files } = splitTrailingAttachments(draftOf(ask).comments[question] ?? '')
  const before = text.trimEnd()
  comment(ask, question, withAttachments(`${before ? `${before} ` : ''}${words}`, files))
}

export function putStored(qid: string, waiting: string, id: string) {
  const draft = storedDraft(qid)
  if (draft?.comments.some((text) => text.includes(waiting)))
    put({ ...draft, comments: draft.comments.map((text) => text.replace(waiting, id)) })
}

export function chooseWords(ask: Ask, question: number, chosen: boolean) {
  const draft = draftOf(ask)
  put({
    ...edited(draft),
    keptWords: draft.keptWords?.map((kept, at) =>
      at === question ? (chosen ? 'chosen' : 'to choose') : kept,
    ),
  })
}

export const hasWordsToChoose = ({ picks, keptWords }: Draft) =>
  picks.some((chosen, at) => !chosen.length && keptWords?.[at] === 'to choose')

const canGo = ({ ask, state, comments }: Draft, at: number) =>
  state !== 'open' ||
  (!tooLongBy(comments[at] ?? '') && (!takesWords(ask) || !notStored(comments[at] ?? '').length))

const isGiven = ({ ask, picks, comments, keptWords }: Draft, at: number) =>
  picks[at].length > 0 ||
  (takesWords(ask) && !!comments[at]?.trim() && keptWords?.[at] !== 'to choose')
export const isAnswered = (draft: Draft, at: number) => isGiven(draft, at) && canGo(draft, at)
export const answeredIn = (draft: Draft) =>
  draft.picks.filter((_, at) => isAnswered(draft, at)).length

export const isComplete = (draft: Draft) =>
  draft.picks.every((_, at) => canGo(draft, at)) &&
  !hasWordsToChoose(draft) &&
  !togetherTooLongBy(draft) &&
  answeredIn(draft) >= (takesPart(draft.ask) ? 1 : draft.picks.length)

export const hasText = ({ comments }: Draft) => comments.some((text) => text.trim())

const sentButOpen = (ask: Ask): Draft => ({
  ...blank(ask),
  message: 'It was sent, but this is still open. Tap Done to close it.',
})

async function afterFailure(draft: Draft, error: unknown): Promise<Draft> {
  const { ask, key, pressedAt } = draft
  if (!replyWasLost(error)) return { ...draft, sentUnscanned: true, message: errorMessage(error) }
  const again = (message: string): Draft =>
    isInTerminal(ask) ? mayHaveArrived(draft) : { ...draft, sentUnscanned: true, message }
  try {
    const { answer, outcome } = await api.action(
      OutcomeAction,
      { qid: ask.qid, key, age: ageOf(pressedAt), close: true },
      { conversationId: ROOT, timeoutMs: 45_000 },
    )
    if (answer === 'sent') return ask.todo && outcome === 'open' ? sentButOpen(ask) : sent(draft)
    if (answer === 'not_sent' || answer === 'closed')
      return { ...edited(draft), message: 'It was not sent. Send it again.' }
  } catch {
    return again(
      "Couldn't reach the cockpit. Check your connection and send again; it won't be sent twice.",
    )
  }
  return again(ask.todo ? unconfirmedTodo : unconfirmed)
}

const sent = (draft: Draft, scanned?: boolean): Draft => ({
  ...draft,
  state: 'sent',
  message: undefined,
  lost: undefined,
  sentAt: Date.now(),
  approved: scanned && !draft.sentUnscanned,
})

function withItsPress(draft: Draft): Draft {
  const kept = stored()[draft.ask.qid]
  const elsewhere = kept?.key === draft.key ? kept.pressedAt : undefined
  return { ...draft, pressedAt: draft.pressedAt ?? elsewhere }
}

const wasTried = (draft: Draft) => !!draft.lost || withItsPress(draft).pressedAt !== undefined

const answerOf = (draft: Draft, revision: string): Answer => ({
  qid: draft.ask.qid,
  revision,
  key: draft.key,
  selections: draft.picks,
  ...toSend(draft.ask.questions.map((_, at) => draft.comments[at] ?? '')),
})

export function answerToApprove(ask: Ask): Answer | undefined {
  if (ask.revision === null) return undefined
  const draft = withItsPress(draftOf(ask))
  put(draft)
  return answerOf(draft, ask.revision)
}

export async function sendUnlessScanNeeded(ask: Ask, refresh: () => Promise<unknown>) {
  const typed = withItsPress(draftOf(ask))
  if (typed.state !== 'open' || !isComplete(typed) || ask.revision === null) return 'done'
  const draft = { ...typed, pressedAt: typed.pressedAt ?? Date.now() }
  put({ ...draft, state: 'sending', message: undefined })
  const unscanned = { ...draft, sentUnscanned: true }
  let outcome: 'done' | 'scan needed' = 'done'
  const answer = answerOf(draft, ask.revision)
  try {
    const result = await api.action(
      AnswerAction,
      { ...answer, age: ageOf(draft.pressedAt) },
      { timeoutMs: answer.files ? 5 * 60_000 : 45_000 },
    )
    if (result.sent) put(result.open ? sentButOpen(ask) : sent(draft))
    else if (result.scan) {
      outcome = 'scan needed'
      put({ ...typed, message: undefined })
    } else if (result.lost && isInTerminal(ask)) put(mayHaveArrived(draft))
    else if (result.onlyThisTry && typed.pressedAt !== undefined)
      put({ ...unscanned, message: afterEarlierTry(unconfirmed, result) })
    else put({ ...(result.newKey ? edited(draft) : unscanned), message: result.message })
  } catch (error) {
    put(await afterFailure(draft, error))
  }
  await refresh()
  return outcome
}

const finishing = new Set<string>()

export async function finishTodo(ask: Ask, refresh: () => Promise<unknown>, onlyLook?: true) {
  const draft = draftOf(ask)
  if (!ask.todo || draft.state !== 'open' || finishing.has(ask.qid)) return
  finishing.add(ask.qid)
  show({ ...draft, state: 'sending', done: true, message: undefined })
  const at = onlyLook ? `Checked at ${formatTime(Date.now())}. ` : ''
  try {
    const result = await api.action(
      FinishTodoAction,
      { qid: ask.qid, revision: ask.todo, ...(onlyLook ? { check: onlyLook } : {}) },
      { conversationId: ROOT, timeoutMs: 90_000 },
    )
    if (result.state === 'done')
      putOnceSent({ ...sent(blank(ask)), done: true, closedAs: result.closedAs })
    else {
      const lost = result.state === 'unknown' || undefined
      show({ ...draft, lost, message: at + result.reason })
    }
  } catch (error) {
    const lost = onlyLook || replyWasLost(error) || undefined
    show({ ...draft, lost, message: at + whyFailed(error) })
  }
  finishing.delete(ask.qid)
  await refresh()
}

export function unsureOf({ qid, key }: Answer) {
  const draft = storedDraft(qid)
  return draft?.key === key && wasTried(draft) ? unconfirmed : undefined
}

export const prepare = async (answer: Answer, route: Route) => {
  const reply = await route.prepare(answer)
  const draft = storedDraft(answer.qid)
  if (reply.state === 'refused' && !reply.newKey)
    return { ...reply, message: afterEarlierTry(unsureOf(answer), reply) }
  if (reply.state === 'sent' && draft) put(sent(draft, true))
  if (reply.state === 'refused' && reply.newKey && draft?.key === answer.key) put(edited(draft))
  return reply
}

export async function approve(
  answer: Answer,
  confirmation: Confirmation,
  route: Route,
): Promise<Delivered> {
  const shown = storedDraft(answer.qid)
  if (!shown) return { state: 'unknown' }
  const known = withItsPress(shown)
  const isTried = () => known.pressedAt !== undefined || !!storedDraft(answer.qid)?.lost
  const draft = { ...known, key: answer.key, pressedAt: known.pressedAt ?? Date.now() }
  try {
    put(draft)
  } catch (error) {
    return {
      state: 'refused',
      message: `Not sent. This browser could not store it first, so free some of its storage and try again. ${whyFailed(error)}`,
    }
  }
  try {
    const result = await route.send(answer, confirmation)
    if (result.sent) putOnceSent(sent(draft, true))
    else if (result.lost || (result.newKey && result.onlyThisTry && isTried()))
      putOnceSent({ ...draft, lost: true, message: undefined })
    else {
      if (result.newKey) putOnceSent(edited(draft))
      return {
        state: 'refused',
        message: afterEarlierTry(result.onlyThisTry && isTried() ? unconfirmed : undefined, result),
        ...(result.scan ? { again: true as const } : {}),
      }
    }
    return { state: result.sent ? 'sent' : 'unknown' }
  } catch (error) {
    if (!replyWasLost(error)) return { state: 'refused', message: errorMessage(error) }
    putOnceSent({ ...draft, lost: true, message: undefined })
    return { state: 'unknown' }
  }
}

export async function check(ask: Ask, route: Route, refresh: () => Promise<unknown>) {
  const draft = draftOf(ask)
  const found = (next: Draft) => {
    if (draftOf(ask).key === draft.key) put(next)
  }
  const at = `Checked at ${formatTime(Date.now())}.`
  const hasNoSend = isInTerminal(ask) && ask.delivery === 'terminal'
  try {
    const answer = await route.find({
      qid: ask.qid,
      key: draft.key,
      pressedAt: draft.pressedAt,
    })
    if (answer === 'sent') found(sent(draft, true))
    else if (answer === 'closed' && hasNoSend) found({ ...edited(draft), message: nothingSent })
    else if (answer !== 'unknown' && !hasNoSend)
      found({ ...edited(draft), message: 'It was not recorded. Send it again.' })
    else
      found({
        ...draft,
        message: `${at} It is still not known whether your answer was recorded. Check again in a minute.${isUnconfirmed(draft) ? ` If it stays like this, answer in its terminal on ${ask.host}.` : ''}`,
      })
  } catch (error) {
    found({ ...draft, message: `${at} ${whyFailed(error)}` })
  }
  await refresh()
}
