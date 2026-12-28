import { createSignal, onCleanup } from 'solid-js'
import { errorMessage } from '@/sdk/solid'
import { afterEarlierTry, notSent } from '../../lib/not-sent.shared.ts'
import type { Confirmation, Delivered, Prepared, Preparing, Statement } from './refs.ts'
import { canScan, isWhatWasAsked, scanWithinTap } from './scan.web.ts'

export type Asked = {
  expect: Partial<Statement>
  prepare: () => Promise<Preparing>
  deliver: (proof: Confirmation) => Promise<Delivered>
  onClose: () => void
  unsure?: string
}

type Phase = 'preparing' | 'ready' | 'scanning' | 'sending' | 'stopped'
type Shown = { phase: Phase; prepared?: Prepared; message?: string }

const staleBeforeScanMs = 4 * 60_000
export const messages = {
  unsupported: 'This browser cannot scan. Open the cockpit in Safari.',
  otherSite: (rp: string) =>
    notSent(
      `This browser cannot use your key at this address. Open the cockpit at https://${rp}, or update to Safari 18 or later`,
    ),
  cancelled: notSent('Not approved'),
  expired: 'That took too long. Check it and scan again.',
  mismatch: notSent('This is not what you asked to approve', 'Close it and try again.'),
}

export function approvalFlow(asked: Asked) {
  const [shown, show] = createSignal<Shown>(
    canScan() ? { phase: 'preparing' } : { phase: 'stopped', message: messages.unsupported },
  )
  const closing = new AbortController()
  onCleanup(() => closing.abort())
  let current: { prepared: Prepared; at: number } | undefined
  let busy = false

  async function prepare(message?: string) {
    current = undefined
    show({ phase: 'preparing', message })
    try {
      const reply = await asked.prepare()
      if (closing.signal.aborted) return
      if (reply.state === 'sent') return asked.onClose()
      if (reply.state === 'refused') return show({ phase: 'stopped', message: reply.message })
      const { prepared } = reply
      if (!(await isWhatWasAsked(prepared, asked.expect)))
        return show({
          phase: 'stopped',
          message: afterEarlierTry(asked.unsure, messages.mismatch),
        })
      current = { prepared, at: performance.now() }
      show({ phase: 'ready', prepared, message })
    } catch (error) {
      show({ phase: 'stopped', message: errorMessage(error) })
    }
  }

  async function approveOnce() {
    if (!current) return
    const { prepared, at } = current
    if (performance.now() - at > staleBeforeScanMs) return await prepare(messages.expired)
    show({ phase: 'scanning', prepared })
    const proof = await scanWithinTap(prepared, closing.signal)
    if (closing.signal.aborted) return
    if ('problem' in proof) {
      const problem =
        proof.problem === 'other site' ? messages.otherSite(prepared.rp) : messages.cancelled
      return show({ phase: 'ready', prepared, message: afterEarlierTry(asked.unsure, problem) })
    }
    show({ phase: 'sending', prepared })
    const result = await asked.deliver(proof)
    if (result.state !== 'refused') return asked.onClose()
    if (result.again) return await prepare(result.message)
    current = undefined
    show({ phase: 'stopped', prepared, message: result.message })
  }

  async function approve() {
    if (busy) return
    busy = true
    try {
      await approveOnce()
    } finally {
      busy = false
    }
  }

  return { shown, approve, start: () => (canScan() ? prepare() : Promise.resolve()) }
}
