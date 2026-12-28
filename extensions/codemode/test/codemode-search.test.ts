import { expect, it, vi } from 'vitest'
import type { Cursor } from '@earendil-works/pi-durable'
import { actions } from '../server.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'

it('stops a history search between pages once it is cancelled', async () => {
  const cancel = new AbortController()
  const entries = vi
    .fn<() => Promise<{ items: []; next?: Cursor }>>(async () => ({ items: [] }))
    .mockImplementationOnce(async () => {
      cancel.abort(new DOMException('Search cancelled', 'AbortError'))
      return { items: [], next: { page: 2 } }
    })
  const host = createTestExtensionHost({
    harness: () => ({ conversation: async () => ({ entries }) }),
  })
  await expect(
    actions.read({ op: 'search', args: ['needle', { conversationId: 1 }] }, {
      host,
      signal: cancel.signal,
    } as ActionContext),
  ).rejects.toMatchObject({ name: 'AbortError', message: 'Search cancelled' })
  expect(entries).toHaveBeenCalledTimes(1)
})
it('does not return a result when cancelled while reading the final page', async () => {
  const cancel = new AbortController()
  const host = createTestExtensionHost({
    harness: () => ({
      conversation: async () => ({
        entries: async () => {
          cancel.abort(new DOMException('Search stopped', 'AbortError'))
          return { items: [] }
        },
      }),
    }),
  })
  await expect(
    actions.read({ op: 'search', args: ['needle', { conversationId: 1 }] }, {
      host,
      signal: cancel.signal,
    } as ActionContext),
  ).rejects.toMatchObject({ name: 'AbortError', message: 'Search stopped' })
})
