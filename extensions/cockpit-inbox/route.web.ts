import { api, ROOT } from '@/sdk/solid'
import { laneName, shownLane } from '../../lib/lane-name.shared.ts'
import type { Asking, SentPicture } from '../cockpit/refs.ts'
import { ageOf } from '../cockpit/ui.solid.tsx'
import type { Confirmation, Preparing, Statement } from '../cockpit-confirm/refs.ts'
import {
  CheckMessageAction,
  PrepareAction as PrepareMessageAction,
  SendAction,
} from '../cockpit-lane/refs.ts'
import type { Message } from '../cockpit-lane/refs.ts'
import { AnswerAction, OutcomeAction, PrepareAction } from './refs.ts'
import type { Admission, Answer, Ask } from './refs.ts'
import { shown } from './terminal.shared.ts'

type Result = NonNullable<(typeof AnswerAction)['result']>

export type Route = {
  where: string
  expect: Partial<Statement>
  prepare: (answer: Answer) => Promise<Preparing>
  send: (answer: Answer, confirmation: Confirmation) => Promise<Result>
  find: (answer: Pick<Answer, 'qid' | 'key'> & { pressedAt?: number }) => Promise<Admission>
}

const kindsShownDifferently: Record<string, string> = {
  external_message: 'external-message',
  production_change: 'prod-change',
}
function declaredKind({ approval }: Ask) {
  const [category = ''] = approval?.categories ?? []
  return kindsShownDifferently[category] ?? category
}

export const throughLedger = (ask: Ask): Route => ({
  where: `${shownLane(ask)} on ${ask.host}`,
  expect: {
    kind: 'inbox',
    host: ask.qid.split(':', 1)[0],
    lane: ask.lane,
    question: ask.qid,
    category: declaredKind(ask),
  },
  prepare: (answer) => api.action(PrepareAction, answer),
  send: (answer, confirmation) => api.action(AnswerAction, { ...answer, confirmation }),
  find: async ({ qid, key, pressedAt }) =>
    (
      await api.action(
        OutcomeAction,
        { qid, key, age: ageOf(pressedAt), close: true },
        { conversationId: ROOT },
      )
    ).answer,
})

export type OpenPicker = Asking & {
  place: string
  lane: string
  session: string
  name: string
  host: string
  pictures?: SentPicture[]
}

export const isPicker = ({ qid }: Ask) => qid.startsWith('picker:')

export const askOfPicker = (picker: OpenPicker): Ask => ({
  qid: `picker:${picker.prompt}`,
  revision: picker.revision,
  place: picker.place,
  host: picker.host,
  lane: picker.name,
  laneId: picker.lane,
  lead: 'claude',
  at: 0,
  delivery: 'ready',
  truncated: false,
  approval: null,
  comments: false,
  prototype: null,
  questions: shown(picker.questions, picker.pictures),
})

export function throughTerminal(picker: OpenPicker): Route {
  const { place, lane, session, prompt, revision, host } = picker
  const messageOf = ({ key, selections }: Answer): Message => ({
    place,
    lane,
    session,
    key,
    text: JSON.stringify(selections),
    needs: { prompt, revision },
  })
  const inRoot = { conversationId: ROOT }
  return {
    where: `${laneName(picker.name)} · Claude Code on ${host}`,
    expect: { kind: 'picker', host, lane, question: prompt, category: '' },
    prepare: (answer) => api.action(PrepareMessageAction, messageOf(answer), inRoot),
    async send(answer, confirmation) {
      const receipt = await api.action(SendAction, { ...messageOf(answer), confirmation }, inRoot)
      if (receipt.state === 'unknown') return { sent: false, message: receipt.reason, lost: true }
      if (receipt.state !== 'refused' && receipt.state !== 'withdrawn') return { sent: true }
      return {
        sent: false,
        message: receipt.reason,
        newKey: true,
        ...(receipt.scan ? { scan: true } : {}),
      }
    },
    async find({ key, pressedAt }) {
      const { state } = await api.action(CheckMessageAction, { key, age: ageOf(pressedAt) }, inRoot)
      if (state === 'refused' || state === 'withdrawn') return 'not_sent'
      return state === 'sent' || state === 'queued' || state === 'read' ? 'sent' : 'unknown'
    },
  }
}
