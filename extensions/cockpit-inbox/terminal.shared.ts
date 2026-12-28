import type { OpenPicker } from '../cockpit-lane/api.ts'
import type { TerminalAsk } from '../cockpit/refs.ts'
import type { Ask } from './refs.ts'

const terminalQid = /^([^:]+):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):[^:]+$/

export function sessionOf(qid: string) {
  const [, host, session] = terminalQid.exec(qid) ?? []
  return session ? { host, session } : undefined
}

const wordsOf = (questions: { question: string }[]) =>
  JSON.stringify(questions.map(({ question }) => question))

export const withSent = (
  questions: Ask['questions'],
  sent: Ask['questions'][number]['pictures'] = [],
): Ask['questions'] =>
  questions.map((question, at) =>
    at ? question : { ...question, pictures: [...question.pictures, ...sent] },
  )

export const shown = (
  questions: TerminalAsk['questions'],
  sent?: Ask['questions'][number]['pictures'],
): Ask['questions'] =>
  withSent(
    questions.map((question) => ({
      ...question,
      pictures: [],
      options: question.options.map((option) => ({ ...option, recommended: false, picture: null })),
    })),
    sent,
  )

export const withPickers = (asks: Ask[], pickers: OpenPicker[]): Ask[] =>
  asks.map((ask) => {
    const from = ask.delivery === 'terminal' && !ask.permission && sessionOf(ask.qid)
    const held = pickers.filter(
      ({ host, session }) => from && host === from.host && session === from.session,
    )
    const why = held.find(({ onlyThere }) => onlyThere)?.onlyThere
    if (why) return { ...ask, why }
    const open = held.find(({ questions }) => wordsOf(questions) === wordsOf(ask.questions))
    return open
      ? {
          ...ask,
          delivery: 'ready',
          revision: open.revision,
          truncated: false,
          mayApprove: true,
          comments: true,
          questions: shown(open.questions, ask.questions[0].pictures),
        }
      : ask
  })

export const askInTerminal = (
  { questions, pictures, ...asking }: TerminalAsk,
  place: string,
  laneId: string,
): Ask => ({
  ...asking,
  place,
  laneId,
  lead: 'claude',
  revision: null,
  delivery: 'terminal',
  truncated: false,
  approval: null,
  comments: false,
  prototype: null,
  questions: shown(questions, pictures),
})
