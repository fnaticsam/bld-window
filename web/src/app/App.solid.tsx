import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  errorMessage,
  ROOT,
  useConversation,
  useConversations,
  useExtensions,
  useReady,
  useStore,
  useSystem,
  useUiState,
  writingAs,
} from '../sdk/hooks.ts'
import type { JsonValue } from '@earendil-works/chord/json'
import { fillsWindow, shellKeys, shownSurface } from '../sdk/actions.ts'
import { registry, store, uiState } from '../sdk/client.ts'
import { Contribution, Slot } from '../sdk/contribution.solid.tsx'
import { HOME, surfaceItems } from '../sdk/registry.ts'
import type { SurfaceItem } from '../sdk/registry.ts'
import { rendered } from '../sdk/resume.ts'
import { ExtensionErrors, StackedFailure } from './error-stack.solid.tsx'
import { Header } from './header.solid.tsx'
import { installShortcuts } from './keyboard.ts'
import { installModifierHint } from './modifier-hint.ts'
import { CommandPalette } from './palette.solid.tsx'
import { projectTitle } from './project.ts'
import { Conversation, StatusLine } from './shell.solid.tsx'
import { TitleBar } from './titlebar.solid.tsx'

function onScreen({ id, title }: { id: string; title: string }) {
  const current = store.getState().ui.surface
  if (current?.id !== id || current.title !== title) store.setUi({ surface: { id, title } })
}

function BareConversationFallback() {
  onSettled(() => onScreen({ id: HOME, title: 'Agent' }))
  return (
    <>
      <Header />
      <Conversation />
      <StatusLine />
    </>
  )
}

const { ownSurface } = registry

function OwnSurfaceFailed(props: { error?: unknown }) {
  const system = useSystem()
  const extensions = useExtensions()
  const app = () => (system()?.project.settings.app as { name?: string } | undefined)?.name
  const reason = () =>
    props.error === undefined
      ? (extensions().find((record) => record.error && !record.extension)?.error ??
        `The ${ownSurface} surface is off: enable its extension or change defaultSurface.`)
      : errorMessage(props.error)
  onSettled(() => {
    console.error(`[surface ${ownSurface}]`, props.error ?? reason())
    dispatchEvent(new Event('ultimate:shown'))
  })
  return (
    <main
      class="fixed inset-0 flex flex-col items-center justify-center gap-4 bg-(--opening-ground) p-6 text-center text-neutral-900"
      data-theme="light"
    >
      <h1 class="text-lg font-semibold">{app() ?? system()?.project.name} could not open</h1>
      <p class="max-w-full truncate text-sm text-neutral-600" title={reason()}>
        {reason()}
      </p>
      <Button
        class="border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-100 hover:text-neutral-900 pointer-coarse:h-11"
        onClick={() => location.reload()}
        variant="outline"
      >
        Reload
      </Button>
    </main>
  )
}

function SurfaceFailed(props: { surface: SurfaceItem; error: unknown; onFailed: () => void }) {
  onSettled(() => {
    const { surface, error } = props
    console.error(`[surface ${surface.id}]`, error)
    const instead = surface.id === HOME ? 'a bare conversation shows' : 'Agent shows'
    store.notify({
      level: 'warning',
      message: `The ${surface.title} surface (${surface.extension}) failed, so ${instead}: ${errorMessage(error)}`,
    })
    props.onFailed()
  })
  return null
}

function Surfaces(props: { surfaces: readonly SurfaceItem[] }) {
  return (
    <Show
      when={props.surfaces[0]}
      fallback={ownSurface ? <OwnSurfaceFailed /> : <BareConversationFallback />}
    >
      {(first) => (
        <For
          each={[first()]}
          keyed={(surface) => `${surface.extension}:${surface.id}:${surface.version}`}
        >
          {(surface) => <SurfaceLevel rest={props.surfaces.slice(1)} surface={surface()} />}
        </For>
      )}
    </Show>
  )
}

function SurfaceLevel(props: { surface: SurfaceItem; rest: readonly SurfaceItem[] }) {
  const [failed, setFailed] = createSignal(false)
  createEffect(
    () => (failed() ? undefined : { id: props.surface.id, title: props.surface.title }),
    (shown) => {
      if (shown) onScreen(shown)
    },
  )
  return (
    <Contribution
      fallback={(_, error) =>
        ownSurface ? (
          <OwnSurfaceFailed error={error} />
        ) : (
          <>
            <SurfaceFailed error={error} onFailed={() => setFailed(true)} surface={props.surface} />
            <Surfaces surfaces={props.rest} />
          </>
        )
      }
      item={props.surface}
      props={{}}
    />
  )
}

function useDocumentTitle() {
  const conversation = useConversation()
  const conversations = useConversations()
  const system = useSystem()
  const shown = useStore((state) => state.ui.surface)
  const extensions = useExtensions()
  createEffect(
    () => {
      const own = fillsWindow(
        surfaceItems(extensions()).find((item) => item.id === (shown()?.id ?? HOME)),
      )
      const { id, busy } = conversation()
      const label = conversations().find((row) => row.id === id)?.label
      const surface = shown()
      const app = surface && surface.id !== HOME ? surface.title : undefined
      const named = app ?? (id === ROOT || id === undefined ? undefined : (label ?? `#${id}`))
      const name = [projectTitle(system()) ?? 'bld', named].filter(Boolean).join(' · ')
      return own ? undefined : busy ? `● ${name}` : name
    },
    (title) => {
      if (title) document.title = title
    },
  )
}

const query = new URLSearchParams(location.search)
const embedded = (window.top !== window && !query.has('shell')) || query.has('showme')

let lastReportedMissingSurface: string | undefined

export function App() {
  const readiness = useReady()
  const ready = createMemo(() => readiness().ready)
  const extensions = useExtensions()
  const [chosen] = useUiState<JsonValue>(shellKeys.surface, null)
  const [lastShown] = useUiState<{ id: string; title: string } | null>(shellKeys.shownSurface, null)
  const preferred = useStore((state) => state.system?.project.settings.defaultSurface)
  const resolved = createMemo(() => shownSurface(extensions(), chosen(), preferred()))
  const pending = () => resolved().pending
  const streamHasSurfaceChoice = useStore(
    (state) => state.shared !== undefined && state.system !== undefined,
  )
  const shown = useStore((state) => state.ui.surface)
  const [surfaceUsed, markSurfaceUsed] = createSignal(false)
  const keepSurface = () => markSurfaceUsed(true)
  const viewed = useStore((state) => state.view !== undefined)
  const stack = (<div class="contents" />) as HTMLDivElement
  useDocumentTitle()

  createEffect(
    () => ready() && !pending() && viewed(),
    (surfaceAndConversationRendered) => {
      if (!surfaceAndConversationRendered) return
      rendered()
      dispatchEvent(new Event('ultimate:shown'))
    },
  )
  createEffect(
    () => ({ choice: streamHasSurfaceChoice(), pending: pending(), missing: resolved().missing }),
    ({ choice, pending: waiting, missing }) => {
      if (!choice || waiting || missing === lastReportedMissingSurface) return
      lastReportedMissingSurface = missing
      if (missing)
        store.notify({
          level: 'warning',
          message:
            missing === HOME
              ? 'The Agent surface is not installed, so a bare conversation shows.'
              : `The ${missing} surface is not installed, so Agent shows.`,
        })
    },
  )
  createEffect(ready, (on) => (on ? installShortcuts() : undefined))
  createEffect(ready, (on) => (on ? installModifierHint() : undefined))

  const dialog = createMemo(() => {
    const item = resolved().surface
    return item?.modal ? item : undefined
  })
  const line = createMemo(
    () => {
      const items = surfaceItems(extensions())
      const home = items.find((item) => item.id === (ownSurface ?? HOME))
      const behind = (surfaceUsed() ? shown() : (lastShown() ?? shown()))?.id
      const surface = dialog()
        ? (items.find((item) => !item.modal && item.id === behind) ?? home)
        : resolved().surface
      return [surface, surface?.id === home?.id ? undefined : home].filter(
        (item): item is SurfaceItem => item !== undefined,
      )
    },
    {
      equals: (a, b) =>
        a.length === b.length &&
        a.every(
          (item, at) =>
            item.extension === b[at].extension &&
            item.id === b[at].id &&
            item.version === b[at].version &&
            item.component === b[at].component,
        ),
    },
  )
  const settledSurface = () => !dialog() || surfaceUsed() || shown()?.id === (line()[0]?.id ?? HOME)
  createEffect(
    () => [streamHasSurfaceChoice(), chosen(), settledSurface() && shown()] as const,
    ([choice, selected, surface]) => {
      if (!surface) return
      if (choice || selected) keepSurface()
      if (choice) writingAs('app', () => uiState.set(shellKeys.shownSurface, surface))
    },
  )
  const showsShellBars = () => ready() && !embedded && !fillsWindow(line()[0])
  const outOfFlow = (extension: string, error: unknown, trace?: string) => (
    <StackedFailure error={error} extension={extension} stack={stack} trace={trace} />
  )
  return (
    <>
      <div
        class="safe-area flex"
        ref={(shell) => {
          for (const event of ['input', 'keydown', 'pointerdown'])
            shell.addEventListener(event, keepSurface, { capture: true })
        }}
      >
        <Show when={showsShellBars()}>
          <Slot fallback={outOfFlow} name="shell.rail" />
        </Show>
        <div class="flex min-w-0 flex-1 flex-col">
          <Show when={showsShellBars()}>
            <TitleBar />
          </Show>
          <Show when={ready() && !pending()}>
            <Surfaces surfaces={line()} />
          </Show>
        </div>
      </div>
      <Show when={ready() && dialog()}>
        {(item) => <Contribution fallback={outOfFlow} item={item()} props={{}} />}
      </Show>
      <CommandPalette />
      <ExtensionErrors stack={stack} />
      <Slot fallback={outOfFlow} name="overlay" />
    </>
  )
}
