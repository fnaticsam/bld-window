import { api, errorMessage, ROOT } from '@/sdk/solid'
import { MarkSeenAction } from './refs.ts'

export const markSeen = (seen: NonNullable<(typeof MarkSeenAction)['args']>): Promise<boolean> =>
  api.action(MarkSeenAction, seen, { conversationId: ROOT }).then(
    () => true,
    (error: unknown) => {
      console.warn('Cockpit: what you saw was not noted:', errorMessage(error))
      return false
    },
  )
