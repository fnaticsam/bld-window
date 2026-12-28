import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { Models } from '@earendil-works/pi-ai'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { expect, it } from 'vitest'
import { routeCodex } from '../server/codex-routing.ts'

const codex = {
  ...fauxProvider().getModel(),
  id: 'gpt-6.1-sol',
  provider: 'openai-codex',
  api: 'openai-codex-responses',
  baseUrl: 'https://chatgpt.com/backend-api',
}

async function run(
  failure: 'quota' | 'partial' | 'abort' | 'accepted' | 'throttle' | 'relogin',
  used = 10,
  controls?: Parameters<typeof routeCodex>[3],
) {
  const calls: string[] = []
  let observed = Promise.resolve()
  const controller = new AbortController()
  const resetAt = Date.now() + 60_000
  const provider =
    (name: string): Models['streamSimple'] =>
    (model, _context, options) => {
      calls.push(name)
      const stream = createAssistantMessageEventStream()
      stream.push({ type: 'start', partial: fauxAssistantMessage([]) })
      if (name === 'extra' || (failure === 'relogin' && calls.length === 2)) {
        stream.push({ type: 'done', reason: 'stop', message: fauxAssistantMessage('answer') })
        return stream
      }
      const error = fauxAssistantMessage(failure === 'partial' ? 'first' : [], {
        stopReason: 'error',
        errorMessage: '429 Too Many Requests',
      })
      if (failure === 'partial') {
        stream.push({ type: 'text_start', contentIndex: 0, partial: error })
        stream.push({ type: 'text_delta', contentIndex: 0, delta: 'first', partial: error })
      }
      const code = failure === 'throttle' ? 'rate_limit_exceeded' : 'usage_limit_reached'
      observed = Promise.resolve(
        options?.onProviderStreamEvent?.(
          failure === 'accepted'
            ? { type: 'response.failed', response: { id: 'resp_1', error: { code } } }
            : { type: 'error', code, resets_at: resetAt / 1000 },
          model,
        ),
      )
      if (failure === 'relogin') route.changed(name)
      if (failure === 'abort') controller.abort()
      stream.push({ type: 'error', reason: 'error', error })
      return stream
    }
  const route = routeCodex(
    provider('unrouted'),
    new Map([
      ['default', provider('default')],
      ['extra', provider('extra')],
    ]),
    async () => ({ used, resetAt }),
    controls,
  )
  const stream = route(codex, { messages: [] }, { signal: controller.signal })
  const events = await Array.fromAsync(stream)
  await observed
  return { calls, events, result: await stream.result(), route }
}

it('retries a confirmed quota failure before output and exposes only the successful turn', async () => {
  const { calls, events, result } = await run('quota')
  expect(calls).toEqual(['default', 'extra'])
  expect(events.map((event) => event.type)).toEqual(['start', 'done'])
  expect(result.content).toMatchObject([{ text: 'answer' }])
})

it('preserves partial output without replaying the turn on another account', async () => {
  const { calls, events } = await run('partial')
  expect(events.map((event) => event.type)).toEqual(['start', 'text_start', 'text_delta', 'error'])
  expect(calls).toEqual(['default'])
})

it('does not retry a quota failure after cancellation', async () => {
  const { calls, result } = await run('abort')
  expect(result.stopReason).toBe('error')
  expect(calls).toEqual(['default'])
})

it('returns a transient 429 when usage is healthy', async () => {
  const { calls, result } = await run('throttle')
  expect(result).toMatchObject({
    stopReason: 'error',
    errorMessage: '429 Too Many Requests',
  })
  expect(calls).toEqual(['default'])
})

it('starts no generation when all accounts are exhausted', async () => {
  const { calls, result } = await run('quota', 100)
  expect(result.stopReason).toBe('error')
  expect(calls).toEqual([])
})

it('does not replay a response the provider has already accepted', async () => {
  const { calls } = await run('accepted')
  expect(calls).toEqual(['default'])
})

it('limits routing to the configured order and stops after quota rejection in manual mode', async () => {
  const policy = { order: ['extra', 'default'], automatic: false }
  const selected: string[] = []
  const controls = { policy: () => policy, selected: (name: string) => selected.push(name) }
  expect((await run('quota', 10, controls)).calls).toEqual(['extra'])
  policy.order.reverse()
  expect((await run('quota', 10, controls)).calls).toEqual(['default'])
  policy.automatic = true
  expect((await run('quota', 10, controls)).calls).toEqual(['default', 'extra'])
  policy.order = []
  expect((await run('quota', 10, controls)).calls).toEqual([])
  expect(selected).toEqual(['extra', 'default', 'default', 'extra'])
})

it('keeps a new login eligible when an old request reports a late quota failure', async () => {
  const { calls, result, route } = await run('relogin')
  expect(result.stopReason).toBe('error')
  expect((await route(codex, { messages: [] }).result()).stopReason).toBe('stop')
  expect(calls).toEqual(['default', 'default'])
})
