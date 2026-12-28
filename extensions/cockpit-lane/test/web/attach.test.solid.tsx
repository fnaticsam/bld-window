import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({ asked: [] as string[] }))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const fetch = async (_: unknown, init?: RequestInit) => {
    const { name } = (JSON.parse(init!.body as string) as { args: { name: string } }).args
    harness.asked.push(name)
    if (name !== 'silent.txt') return Response.json({ result: { id: name } })
    return await new Promise<Response>((_resolve, reject) =>
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error)),
    )
  }
  const store = createStore({ fetch })
  return { store, api: createApi(store, { fetch }) }
})

import { isConnectionLost } from '../../../../lib/errors.shared.ts'
import { deadline } from '../../../../lib/timers.shared.ts'
import { laneFiles } from '../../attach.web.ts'

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const late = new AbortController()
    deadline(ms, () => late.abort(new DOMException('Too late', 'TimeoutError')))
    return late.signal
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('ends an upload that never gets an answer, and lets the next one through', async () => {
  const { signal } = new AbortController()
  const silent = laneFiles
    .upload(new File(['a'], 'silent.txt'), { signal })
    .catch((failure: unknown) => failure)
  const next = laneFiles.upload(new File(['b'], 'next.txt'), { signal })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(isConnectionLost(await silent)).toBe(true)
  expect(await next).toEqual({ path: 'next.txt' })
  expect(harness.asked).toEqual(['silent.txt', 'silent.txt', 'silent.txt', 'next.txt'])
})
