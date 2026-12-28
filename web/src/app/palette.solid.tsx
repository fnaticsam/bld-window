import { cn } from 'cn'
import { createMemo, For, Show } from 'solid-js'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Kbd, KbdGroup } from '@/components/ui/kbd.solid.tsx'
import {
  formatKeys,
  runCommand,
  touchKeyboard,
  useCommands,
  useExtensions,
  useStore,
  useViewport,
} from '../sdk/hooks.ts'
import { useKeyboardHeight } from '../sdk/keyboard-height.ts'
import { useAllProvided } from '../sdk/contribution.solid.tsx'
import { PaletteItems } from '../sdk/types.ts'
import { applies, belongsToShownApp, currentContext } from '../sdk/actions.ts'
import { store } from '../sdk/client.ts'
import { HOME, surfaceItems } from '../sdk/registry.ts'

export function Shortcut(props: { keys: string }) {
  return (
    <KbdGroup>
      <For each={formatKeys(props.keys)}>{(key) => <Kbd>{key}</Kbd>}</For>
    </KbdGroup>
  )
}

export function useCommandKeys() {
  const commands = useCommands()
  return (id: string) => commands().find((command) => command.id === id)?.keys
}

export function CommandKeys(props: { command: string }) {
  const keysOf = useCommandKeys()
  return <Show when={keysOf(props.command)}>{(keys) => <Shortcut keys={keys()} />}</Show>
}

const safariKeepsDigits = /^((?!chrome|chromium|crios|fxios|edg).)*safari/i.test(
  navigator.userAgent,
)

export function ShortcutCap(props: { command: string; class: string }) {
  const keysOf = useCommandKeys()
  const cap = () => {
    const keys = keysOf(props.command)
    const held = /\b(?:mod|cmd|command|meta)\+/i
    if (!keys || !held.test(keys)) return undefined
    const key = keys.replace(held, '')
    return safariKeepsDigits && /^\d$/.test(key) ? undefined : formatKeys(key).join('')
  }
  return (
    <Show when={cap()}>
      {(text) => (
        <span
          aria-hidden="true"
          class={cn(
            'inline-flex max-w-0 overflow-hidden opacity-0 transition-[max-width,opacity,margin] duration-80 ease-out in-data-mod-held:max-w-40 in-data-mod-held:opacity-100 in-data-mod-held:duration-150 pointer-coarse:hidden motion-reduce:transition-none',
            props.class,
          )}
        >
          <Kbd class="normal-case">{text()}</Kbd>
        </span>
      )}
    </Show>
  )
}

function PaletteBody() {
  const open = useStore((state) => state.ui.paletteOpen)
  const provided = useAllProvided(PaletteItems, () => null)
  const places = createMemo(() => provided().flat())
  const state = useStore((current) => current)
  const commands = useCommands()
  const extensions = useExtensions()
  const viewport = useViewport()
  const surfaceId = () => state().ui.surface?.id ?? HOME
  const findsPlacesOnly = createMemo(
    () =>
      viewport() === 'phone' &&
      !!surfaceItems(extensions()).find(({ id }) => id === surfaceId())?.ownsTopBar,
  )
  const words = () => {
    if (findsPlacesOnly()) return { label: 'Search places', hint: 'Find a project, lane or page…' }
    if (places().length)
      return { label: 'Search places and commands', hint: 'Find a project, lane or command…' }
    return { label: 'Search commands', hint: 'Run a command…' }
  }
  const groups = createMemo(() => {
    if (!open() || findsPlacesOnly()) return []
    const surface = surfaceId()
    const context = currentContext()
    const noOpCommands = new Set(['ultimate.palette', `ultimate.surface.${surface}`])
    const visible = commands().filter(
      (command) =>
        !noOpCommands.has(command.id) && belongsToShownApp(command) && applies(command, context),
    )
    return [...Map.groupBy(visible, (command) => command.group ?? command.extension)]
  })
  const run = (id: string) => {
    store.setUi({ paletteOpen: false })
    const place = places().find((item) => item.id === id)
    if (place) place.run()
    else runCommand(id)
  }
  return (
    <Command class="pointer-coarse:min-h-0" onAction={run}>
      <CommandInput
        aria-label={words().label}
        class="text-[0.8125rem]"
        placeholder={words().hint}
      />
      <CommandList class="max-h-[50vh] pointer-coarse:max-h-none" data-ui="palette">
        <CommandEmpty class="py-6 text-center text-[0.75rem] text-muted-foreground">
          {places().length ? 'Nothing matches.' : 'No matching command.'}
        </CommandEmpty>
        <For
          each={[...Map.groupBy(places(), (item) => item.group)]}
          keyed={([group]) => `place ${group}`}
        >
          {(group) => (
            <CommandGroup heading={group()[0]}>
              <For each={group()[1]} keyed={(item) => item.id}>
                {(item) => (
                  <CommandItem
                    class="text-[0.7813rem] pointer-coarse:min-h-11"
                    keywords={[item().detail ?? '']}
                    label={item().title}
                    value={item().id}
                  >
                    <span class="truncate">{item().title}</span>
                    <span class="ml-auto shrink-0 text-muted-foreground">{item().detail}</span>
                  </CommandItem>
                )}
              </For>
            </CommandGroup>
          )}
        </For>
        <For each={groups()} keyed={([group]) => group}>
          {(group) => (
            <CommandGroup heading={group()[0]}>
              <For each={group()[1]} keyed={(command) => command.id}>
                {(command) => (
                  <CommandItem
                    class="text-[0.7813rem] pointer-coarse:min-h-11"
                    keywords={[command().id, command().extension]}
                    label={command().title}
                    value={command().id}
                  >
                    <span class="truncate">{command().title}</span>
                    <Show when={command().keys}>
                      {(keys) => (
                        <CommandShortcut class="pointer-coarse:hidden">
                          <Shortcut keys={keys()} />
                        </CommandShortcut>
                      )}
                    </Show>
                  </CommandItem>
                )}
              </For>
            </CommandGroup>
          )}
        </For>
      </CommandList>
    </Command>
  )
}

export function CommandPalette() {
  const open = useStore((state) => state.ui.paletteOpen)
  const keyboard = useKeyboardHeight()
  return (
    <Dialog onOpenChange={(next) => store.setUi({ paletteOpen: next })} open={open()}>
      <DialogContent
        backdropClass="data-ending-style:transition-none"
        class="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 font-mono data-ending-style:transition-none sm:max-w-xl pointer-coarse:top-[calc(env(safe-area-inset-top)+0.5rem)] pointer-coarse:flex pointer-coarse:max-h-[calc(100dvh-env(safe-area-inset-top)-max(var(--keyboard),env(safe-area-inset-bottom))-1rem)] pointer-coarse:flex-col pointer-coarse:**:data-[slot=command-input-wrapper]:h-12 pointer-coarse:**:data-[slot=command-input-wrapper]:shrink-0 pointer-coarse:**:data-[slot=command-input-wrapper]:pr-12"
        data-showme-dismiss
        showCloseButton={touchKeyboard()}
        style={{ '--keyboard': `${keyboard()}px` }}
      >
        <DialogTitle class="sr-only">Command Palette</DialogTitle>
        <DialogDescription class="sr-only">Search for a command to run...</DialogDescription>
        <PaletteBody />
      </DialogContent>
    </Dialog>
  )
}
