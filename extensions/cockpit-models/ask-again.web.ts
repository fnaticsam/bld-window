import { api, errorMessage, ROOT } from '@/sdk/solid'
import { isConnectionLost } from '../../lib/errors.shared.ts'
import { AskAgainAction } from './refs.ts'
import type { Asked, LaneRef } from './refs.ts'

export async function sendAgain(revision: number, lane?: LaneRef): Promise<Asked> {
  const one = lane && { lane: { host: lane.host, name: lane.name } }
  try {
    return await api.action(AskAgainAction, { revision, ...one }, { conversationId: ROOT })
  } catch (error) {
    return isConnectionLost(error)
      ? { state: 'unknown' }
      : { state: 'refused', reason: errorMessage(error) }
  }
}
