import type { Models } from '@earendil-works/pi-ai'
import { meansNone } from '../lib/errors.shared.ts'

type Options = NonNullable<Parameters<Models['streamSimple']>[2]>
type Failure = { code?: string; type?: string; resets_at?: number }
type Event = Failure & {
  error?: Failure
  response?: { id?: string; error?: Failure }
  response_id?: string
}

function quotaFailure(error?: Failure) {
  if (error?.code !== 'usage_limit_reached' && error?.type !== 'usage_limit_reached')
    return undefined
  const reset = error.resets_at
  return typeof reset === 'number' && reset > 0 && Number.isFinite(reset * 1000)
    ? { resetAt: reset * 1000 }
    : {}
}

export function observeQuota(options: Options) {
  let quota: { resetAt?: number } | undefined
  let accepted = false
  let ambiguous = true
  const observed: Options = {
    ...options,
    async fetch(input, init) {
      quota = undefined
      ambiguous = true
      const response = await (options.fetch ?? globalThis.fetch)(input, init)
      if (response.status === 429) {
        const body = (await response.clone().json().catch(meansNone)) as Event | undefined
        ambiguous = !body?.error?.code && !body?.error?.type
        quota = quotaFailure(body?.error)
      }
      return response
    },
    async onResponse(response, model) {
      const current = quota
      const previous = ambiguous
      ambiguous = false
      quota = undefined
      await options.onResponse?.(response, model)
      ambiguous = previous
      quota = current
    },
    async onProviderStreamEvent(data, model) {
      quota = undefined
      ambiguous = false
      if (options.onProviderStreamEvent) await options.onProviderStreamEvent(data, model)
      const event = data as Event | undefined
      if (
        event?.response?.id ||
        event?.response_id ||
        (typeof event?.type === 'string' &&
          event.type.startsWith('response.') &&
          event.type !== 'response.failed')
      )
        accepted = true
      quota =
        event?.type === 'error'
          ? (quotaFailure(event.error) ?? quotaFailure(event))
          : event?.type === 'response.failed' &&
              event.response?.error?.code === 'usage_limit_reached'
            ? quotaFailure(event.response.error)
            : undefined
    },
  }
  return {
    options: observed,
    quota: () => quota,
    accepted: () => accepted,
    ambiguous: () => ambiguous,
  }
}
