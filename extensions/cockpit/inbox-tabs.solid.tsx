import { For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, useAllProvidedEntries, useProvided } from '@/sdk/solid'
import { CockpitNavigation, CockpitPages } from './points.web.ts'

const row =
  'flex h-[46px] shrink-0 items-center px-5 text-[14px] font-semibold @max-[704px]/inbox:h-[52px] @max-[704px]/inbox:border-b @max-[704px]/inbox:px-4'

export function InboxTabs(props: { on: 'inbox' | 'messages' }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const pages = useAllProvidedEntries(CockpitPages, () => null)
  const beside = () => pages().find(({ value }) => value?.page === 'messages')?.value?.inboxTab
  return (
    <Show fallback={<h1 class={row}>Inbox</h1>} when={beside()}>
      {(title) => (
        <nav aria-label="Inbox" class={cn(row, 'gap-5')}>
          <For
            each={[
              { page: 'inbox' as const, title: 'Inbox' },
              { page: 'messages' as const, title: title() },
            ]}
            keyed={({ page }) => page}
          >
            {(tab) => (
              <Show fallback={<h1>{tab().title}</h1>} when={tab().page !== props.on}>
                <Button
                  class="relative h-full rounded-none text-[14px] font-semibold text-muted-foreground after:absolute after:-inset-x-2.5 after:inset-y-0 hover:text-foreground"
                  onClick={() => nav()?.open({ page: tab().page })}
                  size={null}
                  variant={null}
                >
                  {tab().title}
                </Button>
              </Show>
            )}
          </For>
        </nav>
      )}
    </Show>
  )
}
