import { ArrowUp, RefreshCw } from '@lucide/solid'
import { createEffect, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, errorMessage, useExternal } from '@/sdk/solid'
import type { AccountView } from '../../shared/account-settings.ts'
import { ProfilesAction, SaveProfilesAction } from './account-refs.shared.ts'
import { loginVersion } from './state.web.ts'

export function Accounts(props: { login: (name: string) => void }) {
  const [data, setData] = createSignal<AccountView>()
  const [dirty, setDirty] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal('')
  const version = useExternal(loginVersion.get, loginVersion.subscribe)
  async function refresh(save = false, keepDraft = false) {
    if (busy()) return
    setBusy(true)
    setError('')
    try {
      const draft = data()
      const result =
        save && draft
          ? await api.action(SaveProfilesAction, {
              revision: draft.revision,
              automatic: draft.automatic,
              order: draft.order,
              labels: draft.labels,
            })
          : await api.action(ProfilesAction, null)
      if (keepDraft && draft && dirty() && result) {
        setData({ ...draft, profiles: result.profiles, last: result.last })
        return
      }
      setData(result ?? undefined)
      setDirty(false)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  createEffect(version, () => {
    void refresh(false, true)
  })
  function change(update: Partial<AccountView>) {
    setData((previous) => previous && { ...previous, ...update })
    setDirty(true)
  }
  return (
    <>
      <Show when={error()}>
        <div role="alert" class="px-3 text-sm text-destructive">
          {error()}{' '}
          <Button size="sm" variant="ghost" onClick={() => void refresh()}>
            Refresh
          </Button>
        </div>
      </Show>
      <Show when={data()}>
        {(view) => {
          const label = (name: string) =>
            Object.hasOwn(view().labels, name) ? view().labels[name] : name
          const attached = (name: string) => view().order.includes(name)
          const ordered = () => [
            ...view().order,
            ...view()
              .profiles.map((p) => p.name)
              .filter((n) => !attached(n)),
          ]
          const signedIn = (name: string) =>
            view().profiles.some((p) => p.name === name && p.signedIn)
          function status(name: string) {
            const profile = view().profiles.find((p) => p.name === name)
            if (!attached(name)) return 'Disconnected'
            if (!profile?.signedIn) return 'Signed out'
            if (profile.blockedUntil)
              return 'Limited until ' + new Date(profile.blockedUntil).toLocaleString()
            if (!view().automatic && view().order[0] !== name) return 'Off'
            if (view().last?.name === name) return 'Last selected'
            return view().order[0] === name ? 'Connected' : 'Backup'
          }
          function promote(name: string) {
            const order = [...view().order]
            const i = order.indexOf(name)
            order.splice(i, 1)
            order.splice(i - 1, 0, name)
            change({ order })
          }
          return (
            <fieldset disabled={busy()} class="mx-3 min-w-0 border-b border-border pb-4 text-sm">
              <div class="flex items-center justify-between">
                <h3 class="font-semibold">Codex profiles</h3>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Refresh profiles"
                  disabled={dirty()}
                  onClick={() => void refresh()}
                >
                  <RefreshCw class="size-4" />
                </Button>
              </div>
              <p class="text-xs text-muted-foreground">
                This order chooses the profile. Host preferences control only the primary login.
              </p>
              <Show when={view().missingPreference}>
                <p class="text-warning">
                  The selected profile is no longer allowed. Save a new first profile to resume.
                </p>
              </Show>
              <Show when={!signedIn('default')}>
                <p class="text-warning">
                  Sign in to the primary Codex subscription to use profiles.
                </p>
              </Show>
              <Show when={view().last}>
                {(last) => (
                  <output class="break-words text-muted-foreground">
                    Last selected {label(last().name)} · {last().reason}
                  </output>
                )}
              </Show>
              <For each={ordered()} keyed={(name) => name}>
                {(name, index) => (
                  <div class="grid grid-cols-[minmax(0,1fr)_2rem] items-center gap-x-2 py-2 min-[720px]:grid-cols-[minmax(0,1fr)_13rem_2rem]">
                    <label class="min-w-0">
                      <input
                        class="w-full min-w-0 rounded-md border border-transparent bg-transparent px-1 py-1 hover:border-border focus:border-border focus:bg-background"
                        aria-label={'Display name for ' + name()}
                        maxlength={40}
                        value={label(name())}
                        onInput={(e) =>
                          change({ labels: { ...view().labels, [name()]: e.currentTarget.value } })
                        }
                      />
                      <span class="block break-words text-xs text-muted-foreground">
                        {name()} · {status(name())}
                      </span>
                    </label>

                    <div class="col-start-1 row-start-2 flex flex-wrap items-center min-[720px]:col-start-2 min-[720px]:row-start-1 min-[720px]:justify-end">
                      <Show when={!signedIn(name())}>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={dirty()}
                          onClick={() => props.login(name())}
                        >
                          Sign in
                        </Button>
                      </Show>
                      <Show when={name() !== 'default'}>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            change({
                              order: attached(name())
                                ? view().order.filter((n) => n !== name())
                                : [...view().order, name()],
                            })
                          }
                        >
                          {attached(name()) ? 'Disconnect' : 'Connect'}
                        </Button>
                      </Show>
                    </div>
                    <Button
                      class="col-start-2 row-start-1 min-[720px]:col-start-3 disabled:invisible"
                      size="sm"
                      variant="ghost"
                      aria-label={'Move ' + name() + ' up'}
                      disabled={!attached(name()) || index() === 0}
                      onClick={() => promote(name())}
                    >
                      <ArrowUp class="size-4" />
                    </Button>
                  </div>
                )}
              </For>
              <label class="flex items-center justify-between gap-2">
                Profile fallback
                <select
                  class="rounded-md border border-transparent bg-transparent px-1 py-1 hover:border-border focus:border-border focus:bg-background"
                  value={view().automatic ? 'on' : 'off'}
                  onChange={(e) => change({ automatic: e.currentTarget.value === 'on' })}
                >
                  <option value="on">In order</option>
                  <option value="off">Off</option>
                </select>
              </label>
              <p class="mt-2 text-xs text-muted-foreground">
                {view().automatic
                  ? view().managed || dirty()
                    ? 'Backups are tried in order.'
                    : 'The current profile stays selected while it has capacity.'
                  : 'Only the first profile can run.'}{' '}
                Disconnect keeps the login saved.
              </p>
              <Show when={dirty() || view().missingPreference}>
                <div class="mt-2 flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={() => void refresh()}>
                    Cancel
                  </Button>
                  <Button size="sm" onClick={() => void refresh(true)}>
                    Save profiles
                  </Button>
                </div>
              </Show>
            </fieldset>
          )
        }}
      </Show>
    </>
  )
}
