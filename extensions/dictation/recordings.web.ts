import type { ConversationId } from '@earendil-works/pi-durable'
import { createRoot, createSignal } from 'solid-js'
import { api, errorMessage, writingAs } from '@/sdk/solid'
import { isConnectionLost } from '../../lib/errors.shared.ts'
import { answerTimeMs, sendPatiently } from '../../lib/patient-send.web.ts'
import { base64 } from './capture.web.ts'
import { TranscribeAction } from './refs.ts'

const longestWorkMs = 120_000

export type Insert = (text: string) => void
type Recording = { blob: Blob; conversation: ConversationId; insert: Insert; source: string }
type Kept = Recording & { failed: false | string }

const [recordings, setRecordings] = createRoot(() =>
  createSignal<Readonly<Record<string, Kept>>>({}),
)
const inserts = new Map<string, Insert>()

export const recordingAt = (place: string): Kept | undefined => recordings()[place]

const keep = (place: string, kept: Kept) => setRecordings((all) => ({ ...all, [place]: kept }))
export const discard = (place: string) =>
  setRecordings(({ [place]: _discarded, ...others }) => others)

export function showsAt(place: string, insert: Insert) {
  inserts.set(place, insert)
  return () => {
    if (inserts.get(place) === insert) inserts.delete(place)
  }
}

export async function writeDown(place: string, recording: Recording) {
  const { blob, conversation, source } = recording
  keep(place, { ...recording, failed: false })
  try {
    const args = { audio: await base64(blob), mimeType: blob.type }
    const timeoutMs = answerTimeMs(args.audio) + longestWorkMs
    const { text } = await sendPatiently(
      () =>
        writingAs(source, () =>
          api.action(TranscribeAction, args, { conversationId: conversation, timeoutMs }),
        ),
      new AbortController().signal,
    )
    if (text) writingAs(source, () => (inserts.get(place) ?? recording.insert)(text))
    discard(place)
    return text
  } catch (failure) {
    const failed = isConnectionLost(failure)
      ? 'No connection. Your recording is kept.'
      : errorMessage(failure)
    keep(place, { ...recording, failed })
    return undefined
  }
}
