import { createMemo, For, Show } from 'solid-js'
import { cn } from '@/sdk/solid'
import type { Freshness } from '../cockpit/refs.ts'
import type { AccountUsage, ProviderUsage, Storage } from '../cockpit-system/refs.ts'
import { diskUsed, fullness, when } from '../cockpit-system/ui.solid.tsx'
import { providerNames } from './lanes.web.ts'
import { clock } from './times.web.ts'
import { LeadMark } from '../cockpit/ui.solid.tsx'

const LOW = 15
const isLow = (left: number | null) => left !== null && left < LOW

export function summary({ accounts }: ProviderUsage) {
  const known = accounts.flatMap(({ left }) => (left === null ? [] : [left]))
  const inUse = accounts.find((account) => account.inUse === true)
  return {
    left: known.length
      ? Math.round(known.reduce((sum, left) => sum + left, 0) / known.length)
      : null,
    unread: accounts.length - known.length,
    inUse,
    share: inUse && (inUse.left === null ? 'unknown' : `${Math.round(inUse.left)}%`),
    use: inUse
      ? inUse.label
      : accounts.length && accounts.every((account) => account.inUse === false)
        ? 'No account in use'
        : 'Account in use unknown',
  }
}

function Ring(props: { provider: ProviderUsage['provider']; accounts: AccountUsage[] }) {
  const share = () => 300 / props.accounts.length
  const gap = () => (props.accounts.length > 1 ? 12 : 0)
  const segment = (part: number) => {
    const length = (share() - gap()) * part
    return `${length} ${300 - length}`
  }
  return (
    <svg aria-hidden="true" class="size-[30px] shrink-0" viewBox="0 0 36 36">
      <g fill="none" stroke-width="5" transform="rotate(-90 18 18)">
        <For each={props.accounts} keyed={(account) => account.id}>
          {(account, index) => {
            const offset = () => -(index() * share() + gap() / 2)
            return (
              <>
                <circle
                  class="stroke-foreground/12"
                  cx="18"
                  cy="18"
                  pathLength="300"
                  r="14.5"
                  stroke-dasharray={segment(1)}
                  stroke-dashoffset={offset()}
                />
                <Show when={account().left}>
                  {(left) => (
                    <circle
                      cx="18"
                      cy="18"
                      pathLength="300"
                      r="14.5"
                      stroke={
                        isLow(left())
                          ? 'var(--destructive)'
                          : `var(--cockpit-${props.provider}-${(index() % 3) + 1})`
                      }
                      stroke-dasharray={segment(Math.min(100, left()) / 100)}
                      stroke-dashoffset={offset()}
                    />
                  )}
                </Show>
              </>
            )
          }}
        </For>
      </g>
    </svg>
  )
}

function Provider(props: { usage: ProviderUsage; freshness: Freshness; now: number }) {
  const shown = createMemo(() => summary(props.usage))
  const age = () =>
    props.freshness.state === 'stale'
      ? `as of ${clock(props.freshness.at)}`
      : shown().unread
        ? `${shown().unread} of ${props.usage.accounts.length} unknown`
        : ''
  return (
    <span class="flex min-w-0 items-center gap-[11px]">
      <Ring accounts={props.usage.accounts} provider={props.usage.provider} />
      <span class="min-w-0 flex-1 tabular-nums">
        <span class="flex items-center gap-1.5 text-[12px]">
          <LeadMark class="size-3 shrink-0" lead={props.usage.provider} />
          <b class="font-[550]">{providerNames[props.usage.provider]}</b>
          <b class={cn('font-[650]', isLow(shown().left) && 'text-error')}>
            {shown().left === null ? 'unknown' : `${shown().left}% left`}
          </b>
          <Show when={isLow(shown().left)}>
            <span class="text-[11px] max-md:text-[12px] font-semibold text-error">Low</span>
          </Show>
          <span class="ml-auto truncate text-[11px] max-md:text-[12px] text-muted-foreground">
            {age()}
          </span>
        </span>
        <span class="flex flex-wrap items-center gap-x-1.5 text-[11px] max-md:text-[12px] text-muted-foreground">
          <span class={cn('flex min-w-0', isLow(shown().inUse?.left ?? null) && 'text-error')}>
            <span class="truncate" title={shown().use}>
              {shown().use}
            </span>
            <Show when={shown().share}>
              {(share) => <span class="whitespace-pre">{` ${share()}`}</span>}
            </Show>
          </span>
          <Show when={shown().inUse?.resetsAt}>
            {(at) => (
              <span class="ml-auto whitespace-nowrap">
                {at() > props.now ? 'resets' : 'reset'} {when(at(), props.now)}
              </span>
            )}
          </Show>
        </span>
      </span>
    </span>
  )
}

export function Meter(props: {
  href: string
  on: boolean
  providers?: ProviderUsage[]
  freshness?: Freshness
  error?: string
  now: number
}) {
  const reason = () =>
    props.freshness?.state === 'unavailable' ? props.freshness.reason : props.error
  return (
    <a
      aria-current={props.on ? 'page' : undefined}
      class={cn(
        'grid shrink-0 gap-[9px] border-t py-[11px] pr-[18px] pl-4 hover:bg-foreground/5 focus-visible:-outline-offset-3',
        props.on && 'bg-foreground/5',
      )}
      href={props.href}
    >
      <span class="sr-only">Open usage. Left this week:</span>
      <For each={props.providers ?? []} keyed={(usage) => usage.provider}>
        {(usage) => (
          <Show when={props.freshness}>
            {(freshness) => <Provider freshness={freshness()} now={props.now} usage={usage()} />}
          </Show>
        )}
      </For>
      <Show when={!props.providers?.length}>
        <span class="text-[12px] text-muted-foreground">
          {props.providers || reason() ? 'Usage unknown' : 'Reading usage'}
        </span>
      </Show>
      <Show when={reason()}>
        {(text) => (
          <span class="line-clamp-2 text-[11px] max-md:text-[12px] text-muted-foreground">
            {text()}
          </span>
        )}
      </Show>
    </a>
  )
}

const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(bytes < 1e10 ? 1 : 0)} GB`
const isFull = (disk: Storage) => fullness(diskUsed(disk)) === 'full'

export function StorageLine(props: { href: string; on: boolean; storage?: Storage[] }) {
  const worst = createMemo(
    () =>
      (props.storage ?? [])
        .filter((disk) => disk.free !== null && isFull(disk))
        .toSorted((a, b) => diskUsed(b)! - diskUsed(a)!)[0] as Storage | undefined,
  )
  return (
    <Show when={worst()}>
      {(disk) => (
        <a
          aria-current={props.on ? 'page' : undefined}
          class={cn(
            'mx-2.5 mb-1 flex min-h-7 shrink-0 items-center rounded-lg px-[9px] text-[12px] font-semibold text-warning hover:bg-foreground/5 max-md:min-h-11',
            props.on && 'bg-foreground/5',
          )}
          href={props.href}
        >
          <span class="truncate tabular-nums">
            {disk().host} has only {gigabytes(disk().free!)} free
          </span>
        </a>
      )}
    </Show>
  )
}
