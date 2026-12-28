import type { EntryRecord } from '@earendil-works/pi-durable'
import { createSignal, flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { answersIn } from '../../messages.shared.ts'
import { useSeen } from '../../seen.solid.tsx'

const said = (timestamp: number, stopReason: string) =>
  ({
    model: [{ role: 'assistant', content: [{ type: 'text', text: 'x' }], stopReason, timestamp }],
  }) as unknown as EntryRecord

it('marks answers but not steps as seen, and tries again after a failure', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IntersectionObserver', function (seen: (all: unknown[]) => void) {
    return { observe: () => seen([{ isIntersecting: true }]), disconnect() {} }
  })
  const mark = vi.fn<(at: number) => Promise<boolean>>().mockResolvedValue(true)
  mark.mockResolvedValueOnce(false)
  const [entries, setEntries] = createSignal([said(1, 'stop')])
  renderSolid(() => {
    const chat = { entries, said: answersIn, seenAt: () => 0, refetch: async () => {}, mark }
    return <p ref={useSeen(chat).end} />
  })
  await vi.advanceTimersByTimeAsync(6000)
  setEntries((all) => [...all, said(2, 'toolUse')])
  flush()
  expect(mark.mock.calls).toEqual([[1], [1]])
  vi.useRealTimers()
})
