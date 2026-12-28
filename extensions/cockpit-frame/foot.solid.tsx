import { Orbit, SlidersHorizontal } from '@lucide/solid'
import { createMemo, Show } from 'solid-js'
import { cn, keepLast, ROOT, useAction, useEnabled, useNow } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import { UsageAction } from '../cockpit-system/refs.ts'
import { asOf, LeadMark, useOldSince } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { openSettings } from '../settings/ui.solid.tsx'
import { hrefOf } from './address.web.ts'
import { selected } from './row.solid.tsx'
import { Meter, StorageLine } from './usage.solid.tsx'

const link =
  'flex min-h-8 items-center gap-[7px] rounded-lg px-[9px] text-[12px] text-muted-foreground hover:bg-foreground/5 max-md:min-h-11'

export function useUsage() {
  const hasTelemetry = useEnabled('cockpit-system')
  const { data, error, kept } = useAction(UsageAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: () => (hasTelemetry() ? 60_000 : undefined),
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
  const part = () => (props.page.page === 'system' ? (props.page.part ?? 'top') : undefined)
  const href = (to?: 'usage' | 'storage') => hrefOf(props.place, { page: 'system', part: to })
  return (
    <>
      <Show when={hasTelemetry()}>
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
      <div class="mx-2.5 mb-[9px] flex shrink-0 items-center gap-1">
        <LeadMark class="mr-1 ml-[9px] size-4 shrink-0" lead="ultimate" />
        <Show when={hasTelemetry()}>
          <a
            aria-current={part() === 'top' ? 'page' : undefined}
            class={cn(link, part() === 'top' && [selected, 'text-foreground'])}
            href={href()}
          >
            <Orbit class="size-3" />
            Telemetry
          </a>
        </Show>
        <Button
          aria-haspopup="dialog"
          class={cn(link, 'font-normal')}
          onClick={() => openSettings()}
          size={null}
          variant={null}
        >
          <SlidersHorizontal class="size-3" />
          Settings
        </Button>
      </div>
    </>
  )
}
