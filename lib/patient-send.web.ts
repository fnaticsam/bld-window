import { isConnectionLost } from './errors.shared.ts'
import { pace } from './timers.shared.ts'

const answerMs = 10_000
const slowestCharsPerMs = 40
const retryPausesMs = [3_000, 12_000]

export const answerTimeMs = (data: string) => Math.ceil(answerMs + data.length / slowestCharsPerMs)

const pauseOrOnline = (pauseMs: number, signal: AbortSignal) =>
  Promise.race([
    pace(pauseMs, signal),
    new Promise((resolve) => addEventListener('online', resolve, { once: true })),
  ])

export async function sendPatiently<T>(
  sendRepeatable: () => Promise<T>,
  signal: AbortSignal,
  [pauseMs, ...laterPausesMs] = retryPausesMs,
): Promise<T> {
  try {
    return await sendRepeatable()
  } catch (failure) {
    if (signal.aborted || pauseMs === undefined || !isConnectionLost(failure)) throw failure
  }
  await pauseOrOnline(pauseMs, signal)
  signal.throwIfAborted()
  return await sendPatiently(sendRepeatable, signal, laterPausesMs)
}
