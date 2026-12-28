import { afterEach, expect, it, vi } from 'vitest'
import { readCapacity } from '../server/codex-capacity.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

const claims = { 'https://api.openai.com/auth': { chatgpt_account_id: 'sample' } }
const token = `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`
const soon = Math.floor(Date.now() / 1000) + 3600
const later = soon + 3600

it('reads the busiest active Codex window for the signed-in account', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      rate_limit: {
        primary_window: { used_percent: 15, reset_at: later },
        secondary_window: { used_percent: 90, reset_at: soon },
      },
    }),
  )
  vi.stubGlobal('fetch', request)
  expect(await readCapacity(token)).toEqual({ used: 90, resetAt: soon * 1000 })
  expect(request).toHaveBeenCalledWith(
    'https://chatgpt.com/backend-api/wham/usage',
    expect.objectContaining({
      headers: expect.objectContaining({
        authorization: `Bearer ${token}`,
        'chatgpt-account-id': 'sample',
      }),
      redirect: 'error',
      signal: expect.any(AbortSignal),
    }),
  )
})

it('waits until both exhausted windows reset and ignores expired windows', async () => {
  const usage = (reset_at: number) =>
    Response.json({
      rate_limit: {
        primary_window: { used_percent: 100, reset_at: soon },
        secondary_window: { used_percent: 100, reset_at },
      },
    })
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValueOnce(usage(later)).mockResolvedValueOnce(usage(1)),
  )
  expect(await readCapacity(token)).toEqual({ used: 100, resetAt: later * 1000 })
  expect(await readCapacity(token)).toEqual({ used: 100, resetAt: soon * 1000 })
})

it('leaves capacity unknown on unavailable or unusable readings', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(
        Response.json({ rate_limit: { primary_window: { used_percent: '0', reset_at: soon } } }),
      ),
  )
  for (let i = 0; i < 3; i++) expect(await readCapacity(token)).toBeUndefined()
})

it('honors explicit limits even when a window still shows headroom', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      rate_limit: {
        allowed: false,
        limit_reached: true,
        primary_window: { used_percent: 50, reset_at: soon },
      },
    }),
  )
  expect(await readCapacity(token)).toBeUndefined()
})

it('rejects apparent headroom when a second window lacks a reset', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      rate_limit: {
        primary_window: { used_percent: 20, reset_at: soon },
        secondary_window: { used_percent: 100 },
      },
    }),
  )
  expect(await readCapacity(token)).toBeUndefined()
})
