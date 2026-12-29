import { createMemo, Show } from 'solid-js'
import { keepLast, ROOT, useAction, useEnabled, useNow } from '@/sdk/solid'
import { UsageAction } from '../cockpit-system/refs.ts'
import { asOf, useOldSince } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { hrefOf } from './address.web.ts'
import { Meter, StorageLine } from './usage.solid.tsx'

export function useUsage() {
  const hasTelemetry = useEnabled('cockpit-system')
  const { data, error, kept } = useAction(UsageAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: (usage) => (hasTelemetry() && !usage?.hasNoSource ? 60_000 : undefined),
  })
  const oldSince = useOldSince(kept)
  const usage = createMemo(() => {
    const read = data()
    return read && { ...read, freshness: asOf(read.freshness, oldSince()) }
  })
  return { usage, error, hasTelemetry }
}

export function Foot(props: { place: string; page: Page }) {
  const { usage, error, hasTelemetry } = useUsage()
  const now = useNow(60_000)
  const part = () => (props.page.page === 'system' ? props.page.part : undefined)
  const href = (to?: 'usage' | 'storage') => hrefOf(props.place, { page: 'system', part: to })
  return (
    <Show when={hasTelemetry() && !usage()?.hasNoSource}>
      <Meter
        error={error()?.message}
        freshness={usage()?.freshness}
        href={href('usage')}
        now={now()}
        on={part() === 'usage'}
        providers={usage()?.providers}
      />
      <StorageLine
        href={href('storage')}
        on={part() === 'storage'}
        storage={usage()?.storage ?? (error() && [])}
      />
    </Show>
  )
}
