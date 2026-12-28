import { createRoot, flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { approvalFlow } from '../../flow.web.ts'

const scan = vi.hoisted(() => ({ isAsked: true, problem: 'cancelled' }))
vi.mock('../../scan.web.ts', () => ({
  canScan: () => true,
  isWhatWasAsked: async () => scan.isAsked,
  scanWithinTap: async () => ({ problem: scan.problem }),
}))

it('says that nothing was sent only while no earlier try may have arrived', async () => {
  const told = async (unsure?: string, later = unsure) => {
    const prepare = async () => ({ state: 'ready', prepared: { rp: 'example.com' } }) as never
    const asked = { expect: {}, prepare, deliver: prepare, onClose: () => {}, unsure }
    const flow = createRoot(() => approvalFlow(asked))
    await flow.start()
    asked.unsure = later
    await flow.approve()
    flush()
    return flow.shown().message
  }
  const address =
    'This browser cannot use your key at this address. Open the cockpit at https://example.com, or update to Safari 18 or later.'
  for (const [change, reason, next = ''] of [
    [{ problem: 'cancelled' }, 'Not approved.'],
    [{ problem: 'other site' }, address],
    [{ isAsked: false }, 'This is not what you asked to approve.', ' Close it and try again.'],
  ] as const) {
    Object.assign(scan, change)
    expect(await told()).toBe(`${reason} Nothing was sent.${next}`)
    expect(await told('Not known.')).toBe(`${reason}${next} Not known.`)
  }
  Object.assign(scan, { isAsked: true, problem: 'cancelled' })
  expect(await told(undefined, 'Not known.')).toBe('Not approved. Not known.')
})
