import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { expect, it, vi } from 'vitest'
import { observeQuota } from '../server/codex-failure.ts'

const limit = { type: 'usage_limit_reached', resets_at: 2_000_000_000, message: 'private' }

it('keeps the original 429 body readable and forgets the quota on the next attempt', async () => {
  const response = Response.json({ error: limit }, { status: 429 })
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(response)
    .mockResolvedValueOnce(new Response())
  const observed = observeQuota({ fetch })
  const result = await observed.options.fetch!('https://example.test')
  expect(result).toBe(response)
  expect(await result.json()).toEqual({ error: limit })
  expect(observed.quota()).toEqual({ resetAt: 2_000_000_000_000 })
  await observed.options.fetch!('https://example.test')
  expect(observed.quota()).toBeUndefined()
})

it('ignores transient throttling, billing errors and unstructured error text', async () => {
  for (const body of [
    JSON.stringify({ error: { code: 'rate_limit_exceeded' } }),
    JSON.stringify({ error: { code: 'insufficient_quota', message: limit.type } }),
    limit.type,
  ]) {
    const observed = observeQuota({ fetch: async () => new Response(body, { status: 429 }) })
    await observed.options.fetch!('https://example.test')
    expect(observed.quota()).toBeUndefined()
  }
})

it('observes structured Codex failures and forwards every stream event', async () => {
  const model = fauxProvider().getModel()
  const onProviderStreamEvent = vi.fn<() => void>()
  const observed = observeQuota({ onProviderStreamEvent })
  const emit = observed.options.onProviderStreamEvent!
  for (const event of [
    { type: 'error', code: limit.type },
    { type: 'error', error: { code: limit.type } },
    { type: 'response.failed', response: { error: { code: limit.type } } },
  ]) {
    await emit(event, model)
    expect(onProviderStreamEvent).toHaveBeenLastCalledWith(event, model)
    expect(observed.quota()).toEqual({})
  }
  await emit({ type: 'response.completed', code: limit.type }, model)
  expect(observed.quota()).toBeUndefined()
})

it('preserves a failing observer instead of routing around it', async () => {
  const observed = observeQuota({
    onProviderStreamEvent: async () => {
      throw new Error('observer failed')
    },
  })
  await expect(
    observed.options.onProviderStreamEvent!(
      { type: 'error', error: limit },
      fauxProvider().getModel(),
    ),
  ).rejects.toThrow('observer failed')
  expect(observed.quota()).toBeUndefined()
})
