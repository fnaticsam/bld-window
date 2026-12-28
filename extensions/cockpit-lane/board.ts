import { createHash } from 'node:crypto'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import { answerable, openQuestion } from '../../lib/message-state.shared.ts'
import type { Answer, Reply } from '../messages/refs.ts'
import type { UltimateAnswer, UltimateAsk } from './api.ts'
import { asksApproval, asksForAskFirst, couldApprove } from './approval.ts'
import { isObject, objectsOf, stringOf } from './records.ts'
import type { Json } from './records.ts'

const longest = { text: 12_000, question: 4000, label: 500, more: 6000, all: 60_000 }
const most = { questions: 20, options: 30, steps: 10 }

export const reasons = {
  approval: 'This asks for an approval, so it is answered in its own Ultimate.',
  shortened: 'It cannot be shown here in full, so it is answered in its own Ultimate.',
  reading: 'Its pictures are still being read.',
  unknown: 'The cockpit does not know this kind of question. Answer it in its own Ultimate.',
}

const boardName = /^board\.(ask|todo):([a-z0-9][a-z0-9-]*):([1-9]\d{0,15})$/
export function boardNamed(qid: string) {
  const [, kind, place, id] = boardName.exec(qid) ?? []
  return place ? { isTodo: kind === 'todo', place, id: Number(id) } : undefined
}

export const todoAsked = (conversation: number, { id, at, text, done }: Json) => ({
  id: Number(id),
  from: conversation,
  to: 'user',
  reply: true,
  state: done === undefined ? 'delivered' : 'answered',
  at,
  text,
  isTodo: true,
})

export const userTodos = (conversation: number, items: Json[]) =>
  items
    .filter(({ kind = 'todo', owner }) => kind === 'todo' && owner === 'user')
    .map((item) => todoAsked(conversation, item))

export const quoted = (id: number, text: unknown, words: string) =>
  `${`To-do #${id}: ${stringOf(text) ?? ''}`.replaceAll(/^/gm, '> ')}\n\n${words}`

type Status = Parameters<typeof openQuestion>[0]
type Choice = { label: string; detail: string; preview: string; recommended: boolean }
type Asked = {
  text: string
  hint: string
  ref: string | undefined
  many: boolean
  yesOrNo: boolean
  choices: Choice[]
}
type OpenMessage = Json & { id: number; from: number }

export const isAsk = (message: Json): message is OpenMessage =>
  Number.isSafeInteger(message.id) &&
  Number(message.id) > 0 &&
  Number.isSafeInteger(message.from) &&
  Number(message.from) > 0

export const isOpenAsk = (message: Json): message is OpenMessage =>
  openQuestion(message as Status) && isAsk(message)

export const stillTakes = (message: Json) => answerable(message as Status)

function choicesOf(question: Json): Choice[] | undefined {
  const plain = (label: string, detail = ''): Choice => ({
    label,
    detail,
    preview: '',
    recommended: false,
  })
  if (question.kind === 'text') return []
  if (question.kind === 'confirm') return [plain('Yes'), plain('No')]
  if (question.kind === 'scale') {
    const { min, max, low, high } = isObject(question.scale) ? question.scale : {}
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) return undefined
    const [from, steps] = [Number(min), Number(max) - Number(min) + 1]
    if (steps < 2 || steps > most.steps) return undefined
    return Array.from({ length: steps }, (_, step) =>
      plain(String(from + step), stringOf(step === 0 ? low : step === steps - 1 ? high : '')),
    )
  }
  if (question.kind !== 'choice' && question.kind !== 'multi') return undefined
  if (!Array.isArray(question.options)) return undefined
  const choices = objectsOf(question.options).map((option) => ({
    label: stringOf(option.label) ?? '',
    detail: stringOf(option.detail) ?? '',
    preview: stringOf(option.preview) ?? '',
    recommended: option.recommended === true,
  }))
  return choices.length === question.options.length && choices.length ? choices : undefined
}

const blank: Asked = {
  text: '',
  hint: '',
  ref: undefined,
  many: false,
  yesOrNo: false,
  choices: [],
}

function askedBy(message: Json): Asked[] | undefined {
  const text = stringOf(message.text) ?? ''
  if (message.questions === undefined) return [{ ...blank, text }]
  const listed = objectsOf(message.questions)
  if (!listed.length || listed.length !== (message.questions as unknown[]).length) return undefined
  const asked = listed.map((question) => ({
    text: stringOf(question.text) ?? '',
    hint: question.kind === 'text' ? (stringOf(question.placeholder) ?? '') : '',
    ref: stringOf(question.ref),
    many: question.kind === 'multi',
    yesOrNo: question.kind === 'confirm',
    choices: choicesOf(question),
  }))
  return asked.every((question): question is Asked => question.choices !== undefined)
    ? asked
    : undefined
}

const unseen =
  /(?![\t\n\r\u200c\u200d])[\p{Cc}\p{Cf}\u{e0100}-\u{e01ef}\u115f\u1160\u2800\u3164\uffa0]/gu
export const withoutUnseen = (text: string) => text.replaceAll(unseen, '')
const asSeen = (text: string) =>
  text
    .normalize('NFKC')
    .replaceAll(/\u200c|\u200d|[\ufe00-\ufe0f]/g, '')
    .replaceAll(/\s+/g, ' ')
    .trim()
const isRepeated = (texts: string[]) => new Set(texts.map(asSeen)).size !== texts.length

export function revisionOf(root: string, { id, from, at, text, questions, images }: Json) {
  return createHash('sha256')
    .update(JSON.stringify([root, id, from, at, text, questions, images]))
    .digest('hex')
}

export const withPictures = (revision: string, hashes: string[]) =>
  hashes.length
    ? createHash('sha256')
        .update(JSON.stringify([revision, hashes]))
        .digest('hex')
    : revision

export const whileScansAreOn = (revision: string) =>
  createHash('sha256')
    .update(JSON.stringify([revision, 'scans on']))
    .digest('hex')

export type Mapped = Omit<
  UltimateAsk,
  'place' | 'laneId' | 'lane' | 'address' | 'pictures' | 'adds'
> & { asksForAskFirst?: true }

export const tooLong: UltimateAsk['questions'] = [
  { body: '', question: 'A question too long to show here', multiSelect: false, options: [] },
]

export function mapAsk(message: OpenMessage, place: string, root: string): Mapped {
  const known = {
    qid: `board.${message.isTodo ? 'todo' : 'ask'}:${place}:${message.id}`,
    revision: revisionOf(root, message),
    at: typeof message.at === 'number' && Number.isFinite(message.at) ? message.at : 0,
  }
  if (JSON.stringify([message.text, message.questions]).length > longest.all)
    return { ...known, why: reasons.shortened, asksForAskFirst: true, questions: tooLong }
  let whole = true
  const shown = (text: string, limit: number) => {
    const cut = withoutUnseen(hideSecrets(text.slice(0, limit)))
    if (cut !== text) whole = false
    return text.length > limit ? `${cut}…` : cut
  }
  const text = stringOf(message.text) ?? ''
  const asked = askedBy(message)
  const listed = asked ?? [blank]
  const questions = listed.slice(0, most.questions).map((question, index) => {
    const own = shown(
      question.text,
      message.questions === undefined ? longest.text : longest.question,
    )
    const isAlone = message.questions === undefined && asked !== undefined
    const lead = index || isAlone ? '' : shown(text, longest.text)
    return {
      body: lead,
      question: own || (lead ? '' : 'A question without words'),
      ...(question.hint ? { hint: shown(question.hint, longest.label) } : {}),
      multiSelect: question.many,
      options: question.choices.slice(0, most.options).map((choice) => ({
        label: shown(choice.label, longest.label),
        description: shown(choice.detail, longest.more),
        ...(choice.preview ? { preview: shown(choice.preview, longest.more) } : {}),
        recommended: choice.recommended,
      })),
    }
  })
  const cannotBeNamed =
    listed.some(
      ({ text: words, choices }) => !asSeen(words) || isRepeated(choices.map((c) => c.label)),
    ) ||
    listed.some(({ choices }) => choices.some(({ label }) => !asSeen(label))) ||
    isRepeated(listed.map((question) => question.text)) ||
    listed.length > most.questions ||
    listed.some(({ choices }) => choices.length > most.options)
  const why = !asked ? reasons.unknown : !whole || cannotBeNamed ? reasons.shortened : undefined
  const judged = {
    text: message.questions === undefined ? '' : text,
    pictures: message.images !== undefined,
    questions: listed.map(({ choices, ...question }) => ({
      ...question,
      options: choices.map(({ label, detail, preview }) => ({
        label,
        more: `${detail}\n${preview}`,
      })),
    })),
  }
  return {
    ...known,
    ...(why ? { why } : {}),
    ...(!why && couldApprove(judged) ? { mayApprove: true as const } : {}),
    ...(!why && asksApproval(judged) ? { asksApproval: true as const } : {}),
    ...(asksForAskFirst(judged) ? { asksForAskFirst: true as const } : {}),
    questions,
  }
}

export function replyOf(
  message: Json,
  { selections, comments }: UltimateAnswer,
): Reply | undefined {
  const asked = askedBy(message)
  if (!asked || selections.length !== asked.length || comments.length !== asked.length)
    return undefined
  const isPossible = asked.every(({ choices, many }, index) => {
    const picks = selections[index]
    return (
      (many || picks.length <= 1) &&
      picks.every((pick, at) => pick < choices.length && (at === 0 || picks[at - 1] < pick))
    )
  })
  if (!isPossible || !asked.some((_, index) => selections[index].length || comments[index]))
    return undefined
  if (message.questions === undefined) return { text: comments[0]!.trim() }
  const answers = asked.flatMap(({ text, choices, many }, index): Answer[] => {
    const labels = selections[index].map((pick) => choices[pick].label)
    const given = labels.length ? (many ? labels : labels[0]) : comments[index]
    return given ? [{ question: text, answer: given }] : []
  })
  const note = asked
    .flatMap(({ ref }, index) => {
      const comment = selections[index].length ? comments[index] : null
      return comment ? [asked.length > 1 ? `${ref ?? index + 1}: ${comment}` : comment] : []
    })
    .join('\n')
    .trim()
  return { answers, ...(note ? { note } : {}) }
}

export const approvesNothing =
  'This does not approve spending, permanent deletion, contacting people or giving access, or using passwords.'

export function withApprovesNothing({ text, answers, note }: Reply): Reply {
  if (text !== undefined) return { text: `${text}\n\n${approvesNothing}` }
  return { answers, note: note ? `${note}\n${approvesNothing}` : approvesNothing }
}

export function replyGiven(messages: Json[], id: number): Reply | undefined {
  const reply = messages.findLast((item) => item.from === 'user' && item.re === id && !item.via)
  if (!reply) return undefined
  if (!isObject(reply.response)) return { text: stringOf(reply.text) ?? '' }
  const note = stringOf(reply.response.note)
  const answers = objectsOf(reply.response.answers).map(
    ({ question, answer }) => ({ question, answer }) as Answer,
  )
  return { answers, ...(note ? { note } : {}) }
}

export const sameWords = (reply: Reply) =>
  JSON.stringify(reply).replaceAll(/`[^`]*\/(\d{13}-[0-9a-f]{32}\.\w+)`/g, '`$1`')

export function chosenBy(message: Json, messages: Json[]): UltimateAnswer | undefined {
  const given = replyGiven(messages, Number(message.id))
  const asked = askedBy(message)
  if (!given || !asked) return undefined
  const { text, answers = [], note } = mayAnswer(given).at(-1)!
  const words = (value: string) => withoutUnseen(hideSecrets(value.slice(0, longest.more)))
  const each = asked.map(({ text: question, choices }) => {
    const answer = answers.find((item) => item.question === question)?.answer ?? []
    const labels = Array.isArray(answer) ? answer : [answer]
    const picks = choices.flatMap(({ label }, index) => (labels.includes(label) ? [index] : []))
    return { picks, typed: picks.length ? '' : labels.join(', ') }
  })
  const last = each.length - 1
  return {
    selections: each.map(({ picks }) => picks),
    comments: each.map(
      ({ typed }, index) =>
        words([typed, index === last && (text ?? note)].filter(Boolean).join('\n')) || null,
    ),
  }
}

const without = (text: string | undefined, end: string) =>
  text?.endsWith(end) ? text.slice(0, -end.length) : undefined

export function mayAnswer(given: Reply): Reply[] {
  const { text, answers, note } = given
  const typed = without(text, `\n\n${approvesNothing}`)
  const noted = without(note, `\n${approvesNothing}`)
  return [
    given,
    ...(typed === undefined ? [] : [{ text: typed }]),
    ...(noted === undefined ? [] : [{ answers, note: noted }]),
    ...(note === approvesNothing ? [{ answers }] : []),
  ]
}
