import { parseConversationId } from '../../../lib/ids.shared.ts'
import type { ConversationId } from '@earendil-works/pi-durable'
import { ActionError, actionMessage, createApi } from './api.ts'
import { createReads } from './reads.ts'
import { errorMessage } from './format.ts'
import { keepLast } from '../../../lib/errors.shared.ts'
import { pace } from '../../../lib/timers.shared.ts'
import { linkedConversation } from './link.ts'
import { HOME, createRegistry } from './registry.ts'
import { createStore } from './store.ts'
import { createTestHook } from './test-hook.ts'
import { createUiAgent } from './agent.ts'
import { createControlWaiter } from './controls.ts'
import { agentsPage } from './writer.ts'
import { firstRender } from './resume.ts'
import { createUiState, tabWrites } from './ui-state.ts'

const initialUrl = new URL(location.href)
let initialUrlSelectionResolved = false
let replaceSelection = true
let selected: number | undefined

function urlConversation() {
  const value = new URL(location.href).searchParams.get('conversation')
  const id = value && /^\d+$/.test(value) ? Number(value) : undefined
  return id !== undefined && Number.isSafeInteger(id) && id > 0 ? id : undefined
}
function writeConversation(id: ConversationId, replace: boolean) {
  const url = new URL(location.href)
  if (url.searchParams.get('conversation') === String(id)) return
  url.searchParams.set('conversation', String(id))
  if (replace) history.replaceState(history.state, '', url)
  else history.pushState(history.state, '', url)
}

export const store = createStore({
  ui: {
    theme: localStorage.getItem('ultimate.theme') === 'light' ? 'light' : 'dark',
  },
  onFallback: () => {
    replaceSelection = true
    uiState.delete('shell.conversation')
  },
})
const driven = sessionStorage.getItem('ultimate.driven') === '1'
if (driven) agentsPage()

export const api = createApi(store)

export const reads = createReads(api, store)

const { shares: followsSharedUiState, ...tabOnly } = tabWrites({
  driven,
  detached:
    sessionStorage.getItem('ultimate.detached') === '1' ||
    initialUrl.searchParams.has('showme') ||
    initialUrl.searchParams.has('shell'),
  webdriver: navigator.webdriver,
})

export const uiState = createUiState(followsSharedUiState ? api.updateUi : undefined, {
  onError: (error) =>
    store.notify({
      level: 'error',
      message: `UI state not saved: ${String(error)}`,
    }),
  ...tabOnly,
})

export const uiAgent = createUiAgent()
export const controlWaiter = createControlWaiter(uiAgent.bridge, firstRender, (signal) =>
  reads.settledInUse(signal),
)

const pageAnswers = async () => {
  try {
    const { ok } = await fetch(location.href, {
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
    return ok
  } catch (error) {
    keepLast(error)
    return false
  }
}
const nextChangeWhileOpen = () =>
  new Promise<void>((resolve) => {
    const stop = store.subscribe(() => {
      if (store.getState().connection.status !== 'open') return
      stop()
      resolve()
    })
  })
async function untilPageAnswers() {
  while (!(await pageAnswers())) await nextChangeWhileOpen()
}

const themeColor = document.querySelector<HTMLMetaElement>('meta[name=theme-color]')
const opening = themeColor?.dataset.surface && {
  surface: themeColor.dataset.surface,
  color: themeColor.content,
}

export const registry = createRegistry({
  ownSurface: opening && opening.surface !== HOME ? opening.surface : undefined,
  onMissing: () => dispatchEvent(new Event('ultimate:part-missing')),
})
registry.subscribe(() => {
  const isWhole = registry.getSnapshot().length > 0 && !registry.getReady().pending.length
  if (!isWhole || registry.isMissing()) return
  sessionStorage.removeItem('ultimate.reloaded-for-parts')
  dispatchEvent(new Event('ultimate:whole'))
})
let wasOpen = false
store.subscribe(() => {
  const isOpen = store.getState().connection.status === 'open'
  if (isOpen && !wasOpen) registry.retryNow()
  wasOpen = isOpen
})
addEventListener(
  'pointerdown',
  () => {
    if (store.getState().connection.status !== 'open') store.checkStream()
  },
  { capture: true, passive: true },
)

if (driven) window.ultimate = createTestHook(store, api, uiAgent, uiState, controlWaiter)

export const bundle = document.querySelector<HTMLMetaElement>('meta[name=ultimate-web]')?.content

const reloadNoticeMs = 600
let switching = false
const switchKey = 'ultimate.web-switch'
export const switched = ((): { at: number; changed: string[] } | undefined => {
  const stored = sessionStorage.getItem(switchKey)
  sessionStorage.removeItem(switchKey)
  const value = stored ? (JSON.parse(stored) as { at: number; changed: string[] }) : undefined
  return value && Date.now() - value.at < 30000 ? value : undefined
})()

let uiStateServerProcess: string | undefined

let previousProcessUiSnapshot: unknown

function resetRevisionsBeforeUiSnapshot(process: string | undefined, shared: unknown) {
  if (process !== uiStateServerProcess) {
    if (uiStateServerProcess !== undefined) {
      uiState.restarted()
      previousProcessUiSnapshot = shared
    }
    uiStateServerProcess = process
  }
}

async function switchToNewBundle() {
  await pace(reloadNoticeMs)
  await untilPageAnswers()
  sessionStorage.setItem(
    switchKey,
    JSON.stringify({ at: Date.now(), changed: store.getState().system?.web.changed ?? [] }),
  )
  location.reload()
}

const opensLightKey = 'ultimate.opens-light'
const opensLight = localStorage.getItem(opensLightKey) !== null
function keepFirstPaint() {
  if (!store.getState().ui.surface) return
  if (document.querySelector('#app [data-theme="light"]')) localStorage.setItem(opensLightKey, '1')
  else localStorage.removeItem(opensLightKey)
}

let appliedTheme: string | undefined
let appliedDark: boolean | undefined

store.subscribe(() => {
  const { shared, ui, system } = store.getState()
  if (system && !registry.getReady().ready) registry.receiveSystem()

  if (!switching && system?.web.id && bundle && system.web.id !== bundle) {
    switching = true
    void switchToNewBundle()
  }

  const process = system && `${system.process.pid}:${system.process.generation}`
  resetRevisionsBeforeUiSnapshot(process, shared)
  if (shared && shared !== previousProcessUiSnapshot) {
    if (!initialUrlSelectionResolved) {
      uiState.receive(shared)
      if (initialUrl.searchParams.has('conversation')) {
        const id = urlConversation()
        if (id === undefined) uiState.delete('shell.conversation')
        else uiState.set('shell.conversation', id)
      }
      const navigation = performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined
      if (registry.ownSurface) {
        if (uiState.get('shell.surface') === HOME) uiState.delete('shell.surface')
      } else if (linkedConversation(initialUrl, navigation?.type))
        uiState.set('shell.surface', HOME)
      initialUrlSelectionResolved = true
      followSelection()
    } else if (followsSharedUiState) uiState.receive(shared)
  }

  const { view, requested } = store.getState()
  const chosenConversationHasSnapshot =
    initialUrlSelectionResolved && view && requested === view.conversation.id
  if (chosenConversationHasSnapshot) {
    writeConversation(view.conversation.id, true)
    replaceSelection = false
  }

  if (ui.theme !== appliedTheme) {
    appliedTheme = ui.theme
    localStorage.setItem('ultimate.theme', ui.theme)
  }
  const color =
    opening && (ui.surface?.id ?? opening.surface) === opening.surface
      ? opening.color
      : ui.theme === 'dark'
        ? '#0e0e10'
        : '#f2f3f5'
  if (themeColor && themeColor.content !== color) themeColor.content = color
  const isDark = ui.theme === 'dark' && !(opensLight && !ui.surface)
  if (isDark !== appliedDark) {
    appliedDark = isDark
    document.documentElement.classList.toggle('dark', isDark)
  }
})

const whenFailures = new Set<string>()

export function reportWhen(what: 'compact' | 'panel', extension: string, error: unknown) {
  const failure = `extension ${extension}: ${what} is off, its when() threw: ${errorMessage(error)}`
  if (whenFailures.has(failure)) return
  whenFailures.add(failure)
  queueMicrotask(() => store.notify({ level: 'error', message: failure }))
}

export function replaceNextSelection() {
  replaceSelection = true
}

function followSelection() {
  if (!initialUrlSelectionResolved) return
  const value = uiState.get('shell.conversation')
  const id = typeof value === 'number' ? parseConversationId(value) : undefined
  if (id !== selected) {
    selected = id
    if (id !== undefined) writeConversation(id, replaceSelection)
  }
  store.show(id)
  replaceSelection = false
}
uiState.subscribe(followSelection)
addEventListener('popstate', () => {
  replaceSelection = true
  const id = urlConversation()
  if (id === undefined) uiState.delete('shell.conversation')
  else uiState.set('shell.conversation', id)

  followSelection()
  const { view, requested } = store.getState()
  if (view && requested === view.conversation.id) {
    writeConversation(view.conversation.id, true)
    replaceSelection = false
  }
})
addEventListener('pagehide', keepFirstPaint)
addEventListener('pagehide', () => void uiState.exit())

addEventListener('unhandledrejection', (event) => {
  if (!(event.reason instanceof ActionError)) return
  event.preventDefault()
  store.notify({ level: 'error', message: actionMessage(event.reason) })
})
