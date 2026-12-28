import { Accounts } from './accounts.solid.tsx'
import { openSettings } from '../settings/ui.solid.tsx'
import { KeyRound } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { useDialog, useModels } from '@/sdk/solid'
import { authLabel, dialogs, openLogin } from './state.web.ts'

function useLogins() {
  const models = useModels()
  return createMemo(() =>
    (models()?.providers ?? []).filter((provider) => provider.status.configured),
  )
}

export function LoginsSummary() {
  const models = useModels()
  const logins = useLogins()
  return (
    <Show when={models()}>
      <Show when={logins().length} fallback={null}>
        {logins().length} {logins().length === 1 ? 'login' : 'logins'}
      </Show>
    </Show>
  )
}

export function Logins() {
  const logins = useLogins()
  const [, setLogin] = useDialog(dialogs.login)
  const open = (provider?: string, profile?: string) =>
    openLogin({ open: () => setLogin(true), close: () => undefined }, provider, profile)
  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2 px-3">
        <h3 class="text-sm font-semibold">Project settings</h3>
        <Button size="sm" variant="outline" onClick={() => openSettings('agents')}>
          Models by role →
        </Button>
      </div>
      <Accounts login={(name) => open('openai-codex', name === 'default' ? undefined : name)} />

      <div class="flex items-center gap-2 px-3">
        <p class="min-w-0 flex-1 text-[0.7813rem] leading-snug text-muted-foreground">
          Shared Pi logins
        </p>
        <Button
          class="h-7 gap-1.5 px-2 font-mono text-[0.7188rem]"
          onClick={() => open()}
          size="sm"
          variant="outline"
        >
          <KeyRound class="size-3.5" /> Connect provider
        </Button>
      </div>
      <p class="px-3 text-xs text-muted-foreground">
        Connect Gemini with an API key. Unlisted providers need external setup. Only Codex profiles
        support ordering.
      </p>
      <Show when={logins().length}>
        <ul aria-label="Project settings" class="divide-y divide-border/60">
          <For each={logins()} keyed={(provider) => provider.id}>
            {(provider) => (
              <li class="flex items-center gap-3 px-3 py-2">
                <span class="size-1.5 shrink-0 rounded-full bg-success" />
                <span class="min-w-0 flex-1 truncate text-[0.8125rem] text-foreground">
                  {provider().name}
                  <span class="ml-1.5 font-mono text-[0.6563rem] text-muted-foreground/60">
                    {provider().id}
                  </span>
                </span>
                <span class="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">
                  {authLabel(provider())}
                </span>
                <Button
                  aria-label={`Manage ${provider().name} login`}
                  class="h-6 px-1.5 font-mono text-[0.6875rem] text-muted-foreground hover:text-foreground"
                  onClick={() => open(provider().id)}
                  size="sm"
                  variant="ghost"
                >
                  Manage
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}
