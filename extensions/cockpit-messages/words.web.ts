import { dayOf, whyDeaf } from '../cockpit/ui.solid.tsx'
import { sessionEnded } from '../../lib/session-ended.shared.ts'
import { plainWords } from '../../lib/question-words.shared.ts'
import type { LaneMessage } from './refs.ts'

export const previewOf = (text: string) => plainWords(text.replaceAll(/^\s*[-*+]\s+/gm, ''))

const saysYou = /^\s*you(r|rs)?(?![\p{L}\p{N}])/iu
export function laneCalled(name: string | null, unnamed: string) {
  if (!name) return unnamed
  const read = name.normalize('NFKC').replaceAll(/\p{Cf}/gu, '')
  return saysYou.test(read) ? `lane "${name}"` : name
}

const marks: Partial<Record<LaneMessage['state'], string>> = {
  waiting: 'waiting',
  woken: 'waiting',
  sent: 'sent',
  expired: 'not delivered',
  refused: 'refused',
  unknown: 'not confirmed',
  ended: 'not delivered',
}
export const markOf = ({ state }: { state?: LaneMessage['state'] }) => state && marks[state]
const lost = new Set<LaneMessage['state']>(['expired', 'refused', 'unknown', 'ended'])
export const isLost = ({ state }: Pick<LaneMessage, 'state'>) => lost.has(state)

export const cautionOf = (note: string | null | undefined) =>
  note === undefined ? 'It is not known now whether the writers are checked.' : note

export function whereItIs(message: LaneMessage) {
  const to = laneCalled(message.to.name, 'the lane')
  switch (message.state) {
    case 'waiting':
    case 'woken':
      if (message.isNext) return `${to} will see it after this step.`
      if (message.held)
        return `Waiting for ${to}. ${whyDeaf({ since: null, reason: message.held })}`
      return message.expires === undefined || message.expires < Date.now()
        ? `Waiting for ${to}.`
        : `Waiting for ${to}, until ${dayOf(message.expires)} at the latest.`
    case 'read':
      return undefined
    case 'answered':
      return 'It got a reply.'
    case 'sent':
      return 'Sent. Nobody can tell whether it was read.'
    case 'expired':
      return `${to} did not take it in time. Send it again if it still matters.`
    case 'refused':
      return 'It was not delivered. Send it again.'
    case 'ended':
      return sessionEnded
    case 'unknown':
      return `It may have arrived. Look in the chat of ${to} before sending it again.`
    default:
      return message.state satisfies never
  }
}

export function speakerOf({ sender, from }: LaneMessage) {
  switch (sender) {
    case 'owner':
      return 'You'
    case 'owner_answer':
      return 'Your answer'
    case 'forwarded':
      return `You, from ${laneCalled(from.name, 'a lane')}`
    case 'lane':
      return laneCalled(from.name, 'Another lane')
    default:
      return sender satisfies never
  }
}
