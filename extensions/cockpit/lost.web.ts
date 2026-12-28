import { ActionError, errorMessage } from '@/sdk/solid'

export const replyWasLost = (error: unknown) =>
  error instanceof ActionError && (error.status === 0 || error.status > 500)

export const whyFailed = (error: unknown) =>
  replyWasLost(error) ? 'Check your connection.' : errorMessage(error)

export const ageOf = (at: number | undefined) => (at === undefined ? undefined : Date.now() - at)
