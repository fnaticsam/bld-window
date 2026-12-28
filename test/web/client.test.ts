import { afterEach, expect, it, vi } from 'vitest'
import type { StreamedView, SystemInfo } from '../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from './fake-source.ts'

function storage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn<Storage['setItem']>((key, value) => {
      values.set(key, value)
    }),
    removeItem: (key: string) => values.delete(key),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('keeps syncing UI state, selection and theme, writing the theme only when it changes', async () => {
  vi.useFakeTimers()
  const location = { href: 'http://localhost/', reload: vi.fn<() => void>() }
  const writeUrl = (_state: unknown, _title: string, url: URL) => (location.href = url.href)
  const session = storage()
  const local = storage()
  const toggle = vi.fn<DOMTokenList['toggle']>()
  const paint = vi.fn<(color: string) => void>()
  let painted = ''
  const themeColor = {
    dataset: {},
    get content() {
      return painted
    },
    set content(color: string) {
      painted = color
      paint(color)
    },
  }
  const source = new FakeSource('/api/events')
  const server = fakeSubscriptions([source])
  vi.stubGlobal('location', location)
  vi.stubGlobal('history', { replaceState: writeUrl, pushState: writeUrl })
  vi.stubGlobal('sessionStorage', session)
  vi.stubGlobal('localStorage', local)
  vi.stubGlobal('document', {
    getElementById: () => null,
    querySelector: (selector: string) =>
      selector === 'meta[name=ultimate-web]' ? { content: 'old' } : themeColor,
    documentElement: { classList: { toggle } },
  })
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('EventSource', function () {
    return source
  })
  vi.stubGlobal(
    'fetch',
    async (path: string, init?: RequestInit) =>
      server.handle(path, init) ?? Response.json({ providers: [], models: [] }),
  )
  const { store, uiState } = await import('../../web/src/sdk/client.ts')
  try {
    store.start()
    source.open()
    source.send('ui', { value: { 'shell.surface': 'agent' } })
    source.send('ui', { value: { 'shell.surface': 'system', 'shell.conversation': 7 } })
    await vi.advanceTimersByTimeAsync(10)
    location.href = 'http://localhost/'
    server.of(7, true)?.send('view', {
      conversation: { id: 7 },
      entries: [],
      docs: {},
    } as unknown as StreamedView)
    store.setUi({ theme: 'light' })
    expect(uiState.get('shell.surface')).toBe('system')
    expect(store.getState().view?.conversation.id).toBe(7)
    expect(location.href).toBe('http://localhost/?conversation=7')
    expect(local.getItem('ultimate.theme')).toBe('light')
    expect(toggle).toHaveBeenLastCalledWith('dark', false)
    expect(paint).toHaveBeenLastCalledWith('#f2f3f5')

    // Later updates with the same theme write nothing: a theme-color write per event leaked in Chrome app windows.
    const themeWrites = [paint.mock.calls.length, toggle.mock.calls.length]
    source.send('ui', { value: { 'shell.surface': 'agent', 'shell.conversation': 7 } })
    store.setUi({ theme: 'light' })
    expect([paint.mock.calls.length, toggle.mock.calls.length]).toEqual(themeWrites)
    store.setUi({ theme: 'dark' })
    expect(local.getItem('ultimate.theme')).toBe('dark')
    expect(toggle).toHaveBeenLastCalledWith('dark', true)
    expect(paint).toHaveBeenLastCalledWith('#0e0e10')

    source.send('system', {
      web: { id: 'new', changed: ['web/src/sdk/client.ts'] },
      process: { pid: 1, generation: 1 },
    } as SystemInfo)
    await vi.advanceTimersByTimeAsync(1000)
    expect(
      session.setItem.mock.calls.filter(([key]) => key === 'ultimate.web-switch'),
    ).toHaveLength(1)
    expect(location.reload).toHaveBeenCalledOnce()
  } finally {
    store.stop()
  }
})

// Chrome completed the address to the `?conversation=<id>` the page had written, and every open bld page turned into
// the stock Agent view, which stayed after a reload (2026-12-25).
it('opens on the project’s own first surface, also at a conversation address with Agent saved', async () => {
  vi.resetModules()
  vi.useFakeTimers()
  const location = { href: 'http://localhost/?conversation=7', reload: () => {} }
  const source = new FakeSource('/api/events')
  const server = fakeSubscriptions([source])
  vi.stubGlobal('location', location)
  vi.stubGlobal('history', { replaceState: () => {}, pushState: () => {} })
  vi.stubGlobal('sessionStorage', storage())
  vi.stubGlobal('localStorage', storage())
  vi.stubGlobal('document', {
    getElementById: () => null,
    querySelector: (selector: string) =>
      selector === 'meta[name=theme-color]' ? { dataset: { surface: 'own' }, content: '' } : null,
    documentElement: { classList: { toggle: () => {} } },
  })
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('EventSource', function () {
    return source
  })
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => server.handle(path, init))
  const { store, uiState } = await import('../../web/src/sdk/client.ts')
  try {
    store.start()
    source.open()
    source.send('ui', { value: { 'shell.surface': 'agent' } })
    expect(uiState.get('shell.surface')).toBeUndefined()
  } finally {
    store.stop()
  }
})
