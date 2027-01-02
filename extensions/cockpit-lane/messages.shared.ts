import type { EntryRecord } from '@earendil-works/pi-durable'
import type { Lane } from '../cockpit/refs.ts'
import { NoteEntry } from './refs.ts'
import type { StartAgent } from './refs.ts'
import { takesMessages } from '../../lib/lane-name.shared.ts'

export { takesMessages }

export const takesNotes = (lead: Lane['lead']) => lead !== 'codex'

export const canSendFirst = (agent: StartAgent | undefined, writes: boolean) =>
  writes && takesMessages(agent ?? 'claude')

export const writeInTerminal = 'Write to this lane in Codex itself.'

const longestMessage = 16 * 1024
export const tooLong = (text: string) =>
  new TextEncoder().encode(text).length > longestMessage
    ? 'This is over 16 KB. Send it in parts.'
    : undefined

const longestForward = 9400
export const cannotForward =
  'This is too long to pass on. Copy the part you need into that lane’s box.'
export const tooLongToForward = (text: string, note = '') =>
  `${text}\n${note}`.replaceAll('\n', '\n> ').length > longestForward ? cannotForward : undefined

export const answersIn = (entries: readonly EntryRecord[]) =>
  entries.flatMap((entry) => {
    const message = entry.model?.[0]
    return message?.role === 'assistant' && isMessage(entry) ? [message.timestamp] : []
  })

export const isMessage = ({ kind, model, data }: EntryRecord) =>
  kind === 'pi.user' ||
  (kind === NoteEntry.kind && (data as { open?: boolean } | undefined)?.open === true) ||
  !!model?.some(
    (message) =>
      message.role === 'assistant' &&
      message.stopReason === 'stop' &&
      message.content.some((block) => block.type === 'text' && block.text.trim()),
  )
