import { ChevronLeft, ChevronRight } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog.solid.tsx'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/ui/tabs.solid.tsx'
import {
  cn,
  Contribution,
  ErrorCard,
  errorMessage,
  showSurface,
  useAllProvidedEntries,
  useBackCloses,
  useExternal,
  useProvided,
  useStore,
  useUiState,
  useViewport,
  writingAs,
} from '@/sdk/solid'
import { requested, SettingsFillPhone, SettingsLeftOut, SettingsSection } from './points.web.ts'

export const OPEN_KEY = 'ext.settings.open'

const fallback = (extension: string, error: unknown) => (
  <ErrorCard error={errorMessage(error)} extension={extension} />
)

export function Settings() {
  const request = useExternal(requested.get, requested.subscribe)
  const [kept, setAsked] = createSignal<string>()
  const asked = () => request()?.id ?? kept()
  const provided = useAllProvidedEntries(SettingsSection, () => null)
  const leftOut = useProvided(SettingsLeftOut, () => null)
  const behind = useStore((state) => state.ui.surface?.id)
  const hidden = () => {
    const out = leftOut()
    return out && out.surface === behind() ? out.sections : []
  }
  const all = createMemo(() =>
    provided()
      .map(({ value, extension, version }) => ({ ...value, extension, version }))
      .filter(({ id }) => !hidden().includes(id) || id === asked())
      .toSorted((a, b) => a.order - b.order || a.title.localeCompare(b.title)),
  )
  const accounts = createMemo(() =>
    all().find((item) => item.id === 'accounts' && item.extension === 'accounts'),
  )
  const combined = createMemo(
    () => accounts() && all().some((item) => item.id === 'models' && item.extension === 'models'),
  )
  const sections = createMemo(() =>
    all()
      .filter((item) => !combined() || item !== accounts())
      .map((item) => (combined() && item.id === 'models' ? { ...item, title: 'Accounts' } : item)),
  )
  const [open, setOpen] = useUiState<string[]>(OPEN_KEY, [])
  const viewport = useViewport()
  const fillsPhone = useProvided(SettingsFillPhone, () => null)
  const fills = () => viewport() === 'phone' && !!fillsPhone()
  const [chosen, setChosen] = createSignal(false)
  const listed = () => fills() && !chosen()
  const current = createMemo(() => {
    const id = request()?.id ?? open().at(-1)
    return (
      sections().find((item) => item.id === (id === 'accounts' && combined() ? 'models' : id)) ??
      sections()[0]
    )
  })
  createEffect(
    () => ({ wanted: request(), active: current()?.id }),
    ({ wanted, active }) => {
      if (
        !wanted ||
        (wanted.id && wanted.id !== active && !(wanted.id === 'accounts' && combined()))
      )
        return
      const id = wanted.id
      if (id) {
        writingAs(wanted.source, () => setOpen([id]))
        setChosen(true)
        setAsked(id)
      }
      requested.set(undefined)
    },
  )
  const close = () => {
    requested.set(undefined)
    showSurface(behind() ?? 'agent')
  }
  useBackCloses(() => true, close)
  useBackCloses(
    () => fills() && chosen(),
    () => setChosen(false),
  )
  return (
    <Dialog open onOpenChange={(next) => !next && close()}>
      <DialogContent
        backdropClass="bg-background/60"
        style={{ 'box-shadow': 'var(--shadow-pop, var(--shadow-2xl))' }}
        class={cn(
          'flex h-[min(40rem,90dvh)] min-w-0 flex-col gap-0 overflow-hidden rounded-xl p-0 shadow-2xl max-[720px]:top-auto max-[720px]:bottom-0 max-[720px]:h-[92dvh] max-[720px]:max-w-full max-[720px]:translate-y-0 max-[720px]:rounded-b-none sm:max-w-[min(55rem,calc(100%-2rem))]',
          fills() &&
            'max-[720px]:h-dvh max-[720px]:rounded-none max-[720px]:border-0 max-[720px]:pt-[env(safe-area-inset-top)] max-[720px]:pb-[env(safe-area-inset-bottom)] sm:max-w-full [&>[aria-label=Close]]:top-[calc(env(safe-area-inset-top)+0.375rem)] [&>[aria-label=Close]]:right-1.5 [&>[aria-label=Close]]:grid [&>[aria-label=Close]]:size-11 [&>[aria-label=Close]]:place-items-center',
        )}
        data-settings-dialog
      >
        <Tabs
          bind={[() => current()?.id ?? '', (id) => setOpen([id])]}
          class="flex min-h-0 min-w-0 flex-1 flex-col min-[720px]:flex-row"
          orientation={viewport() === 'phone' && !fills() ? 'horizontal' : 'vertical'}
        >
          <div
            class={cn(
              'flex min-h-0 min-w-0 shrink-0 flex-col border-border/60 bg-sidebar dark:bg-muted/40 max-[720px]:border-b min-[720px]:w-[12.5rem] min-[720px]:border-r',
              fills() && 'flex-1 border-0 bg-transparent',
              fills() && !listed() && 'sr-only',
            )}
            inert={fills() && !listed()}
          >
            <DialogTitle
              class={cn(
                'flex h-14 shrink-0 items-center px-5 text-base font-semibold',
                fills() && 'px-4 text-[1.1875rem]',
              )}
            >
              Settings
            </DialogTitle>
            <TabsList
              aria-label="Settings sections"
              class={cn(
                'relative min-h-0 min-w-0 shrink gap-0.5 overflow-auto rounded-none border-0 px-3 pb-3',
                fills() && 'w-full flex-col items-stretch gap-0 px-4',
              )}
            >
              <For each={sections()} keyed={(item) => item.id}>
                {(section) => (
                  <TabsTab
                    class={cn(
                      'h-auto min-h-9 gap-2 rounded-md px-2.5 py-2 text-left font-sans text-[0.8125rem] font-medium hover:text-foreground data-selected:bg-background data-selected:font-semibold data-selected:shadow-sm dark:data-selected:bg-accent min-[720px]:whitespace-normal',
                      fills() &&
                        'min-h-13 w-full justify-start rounded-none border-0 border-b border-border px-0 text-[0.875rem] text-foreground data-selected:bg-transparent data-selected:font-medium data-selected:shadow-none dark:data-selected:bg-transparent',
                    )}
                    onClick={() => setChosen(true)}
                    value={section().id}
                  >
                    {section().title}
                    <Show when={section().indicator}>
                      {(icon) => (
                        <Contribution
                          fallback={fallback}
                          item={{ ...section(), component: icon() }}
                          props={{}}
                        />
                      )}
                    </Show>
                    <Show when={fills()}>
                      <ChevronRight
                        aria-hidden="true"
                        class="ml-auto size-3.5 text-muted-foreground"
                      />
                    </Show>
                  </TabsTab>
                )}
              </For>
            </TabsList>
          </div>
          <For each={sections()} keyed={(item) => item.id}>
            {(section) => {
              const visited = createMemo<boolean>((seen) => seen || current()?.id === section().id)
              return (
                <TabsPanel
                  keepMounted={visited()}
                  style={{
                    display: current()?.id === section().id && !listed() ? undefined : 'none',
                  }}
                  class="flex min-h-0 min-w-0 flex-1 flex-col [&[hidden]]:hidden"
                  value={section().id}
                >
                  <div class="flex shrink-0 items-center border-b border-border/60">
                    <Show when={fills() && current()?.id === section().id}>
                      <Button
                        aria-label="All settings"
                        class="ml-1 size-11 shrink-0 text-muted-foreground"
                        onClick={() => setChosen(false)}
                        size={null}
                        variant="ghost"
                      >
                        <ChevronLeft class="size-4" />
                      </Button>
                    </Show>
                    <div
                      class={cn(
                        'flex min-h-14 min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-4 min-[720px]:pr-12',
                        fills() && 'content-center py-1.5 pr-14 pl-1',
                      )}
                    >
                      <h2
                        class={cn('text-[0.9375rem] font-semibold', fills() && 'w-full truncate')}
                      >
                        {section().title}
                      </h2>
                      <span class="min-w-0 truncate font-mono text-xs text-muted-foreground">
                        <Contribution
                          fallback={fallback}
                          item={{ ...section(), component: section().summary }}
                          props={{}}
                        />
                      </span>
                    </div>
                  </div>
                  <div class="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-4 pb-6">
                    <Show when={section().id === 'models' && accounts()}>
                      {(item) => (
                        <div class="mb-4 border-b border-border pb-3">
                          <h3 class="px-3 pb-1 text-sm font-semibold">Host preferences</h3>
                          <Contribution
                            fallback={fallback}
                            item={{ ...item(), component: item().body }}
                            props={{}}
                          />
                        </div>
                      )}
                    </Show>
                    <Contribution
                      fallback={fallback}
                      item={{ ...section(), component: section().body }}
                      props={{}}
                    />
                  </div>
                </TabsPanel>
              )
            }}
          </For>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
