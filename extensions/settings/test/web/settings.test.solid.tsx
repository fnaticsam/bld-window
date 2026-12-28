import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  writes: [] as { key: string; value: unknown; source: string | null }[],
  sources: [] as FakeSource[],
  phone: false,
  resized: [] as (() => void)[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (path === '/api/ui') {
      const { ops } = JSON.parse(init!.body as string) as UiUpdateRequest
      for (const { key, value } of ops)
        harness.writes.push({ key, value, source: new Headers(init?.headers).get(SOURCE_HEADER) })
      return Response.json({ ok: true, rev: harness.writes.length })
    }
    return server.handle(path, init) ?? Response.json({ result: undefined })
  }
  const server = fakeSubscriptions(harness.sources)
  const pageFetch = answerReadsWith(fetch)
  const store = createStore({
    fetch: pageFetch,
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
  })
  const api = createApi(store, { fetch: pageFetch })
  return {
    api,
    store,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(api.updateUi),
  }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { ExtensionName, writingAs } from '../../../../web/src/sdk/solid.ts'
import { provide } from '../../../../web/src/sdk/types.ts'
import { OPEN_KEY, Settings } from '../../surface.solid.tsx'
import {
  openSettings,
  SettingsFillPhone,
  SettingsLeftOut,
  settingsSection,
} from '../../ui.solid.tsx'

vi.stubGlobal('matchMedia', () => ({
  get matches() {
    return !harness.phone
  },
  addEventListener: (_: string, listener: () => void) => harness.resized.push(listener),
  removeEventListener() {},
}))

const section = (id: string, title: string, order: number) =>
  settingsSection({
    id,
    title,
    order,
    summary: () => <>{id} summary</>,
    body: () => <p data-body={id}>{id} body</p>,
  })

it('shows one settings tab, honors direct requests and preserves their source', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => store.stop())
  harness.sources.at(-1)!.open()
  await registry.setLoaders({
    'extensions/one/web.solid.tsx': async () => ({
      default: { provides: [section('secrets', 'Secrets', 40)] },
    }),
    'extensions/two/web.solid.tsx': async () => ({
      default: { provides: [section('agents', 'Agents', 20)] },
    }),
  })
  renderSolid(() => (
    <ExtensionName value="settings">
      <Settings />
    </ExtensionName>
  ))
  await settle()
  flush()
  const page = document.querySelector<HTMLElement>('[data-settings-dialog]')!
  const tabs = [...page.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  expect(tabs.map((tab) => tab.textContent)).toEqual(['Agents', 'Secrets'])
  expect(page.querySelector('[data-body="agents"]')).not.toBeNull()
  expect(page.querySelector('[data-body="secrets"]')).toBeNull()

  writingAs('agent', () => openSettings('secrets'))
  await uiState.flush()
  await settle()
  flush()
  expect(page.querySelector('[data-body="secrets"]')).not.toBeNull()
  expect(
    page
      .querySelector('[data-body="agents"]')
      ?.closest('[role="tabpanel"]')
      ?.hasAttribute('hidden'),
  ).toBe(true)
  expect(page.textContent).toContain('secrets summary')
  expect(harness.writes).toEqual([
    { key: 'shell.surface', source: 'agent', value: 'settings' },
    { key: OPEN_KEY, source: 'agent', value: ['secrets'] },
  ])

  tabs[0].click()
  await uiState.flush()
  flush()
  expect(tabs[0].getAttribute('aria-selected')).toBe('true')
  expect(
    page
      .querySelector('[data-body="secrets"]')
      ?.closest('[role="tabpanel"]')
      ?.hasAttribute('hidden'),
  ).toBe(true)
  expect(harness.writes.at(-1)).toEqual({
    key: OPEN_KEY,
    source: 'person',
    value: ['agents'],
  })
})

it('fills a phone for an app that asks for it: the sections first, then one with a way back', async () => {
  await registry.setLoaders({
    'extensions/one/web.solid.tsx': async () => ({
      default: {
        provides: [
          section('agents', 'Agents', 20),
          section('secrets', 'Secrets', 40),
          provide(SettingsFillPhone, () => () => true as const),
        ],
      },
    }),
  })
  renderSolid(() => (
    <ExtensionName value="settings">
      <Settings />
    </ExtensionName>
  ))
  harness.phone = true
  for (const resized of harness.resized) resized()
  await settle()
  flush()
  const page = [...document.querySelectorAll<HTMLElement>('[data-settings-dialog]')].at(-1)!
  const shown = () =>
    [...page.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter(
      (panel) => panel.style.display !== 'none',
    )
  expect(shown()).toHaveLength(0)
  page.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1].click()
  await settle()
  flush()
  expect(shown()[0].textContent).toContain('secrets body')
  shown()[0].querySelector<HTMLButtonElement>('[aria-label="All settings"]')!.click()
  flush()
  expect(shown()).toHaveLength(0)
})

it('leaves out what does not concern the app behind it, unless asked for directly', async () => {
  store.setUi({ surface: { id: 'garden', title: 'Garden' } })
  await registry.setLoaders({
    'extensions/one/web.solid.tsx': async () => ({
      default: {
        provides: [
          section('agents', 'Agents', 20),
          section('secrets', 'Secrets', 40),
          provide(SettingsLeftOut, () => () => ({ surface: 'garden', sections: ['agents'] })),
        ],
      },
    }),
  })
  renderSolid(() => (
    <ExtensionName value="settings">
      <Settings />
    </ExtensionName>
  ))
  await settle()
  flush()
  const tabs = () =>
    [
      ...[...document.querySelectorAll('[data-settings-dialog]')]
        .at(-1)!
        .querySelectorAll('[role="tab"]'),
    ].map((tab) => tab.textContent)
  expect(tabs()).toEqual(['Secrets'])
  openSettings('agents')
  await settle()
  flush()
  expect(tabs()).toEqual(['Agents', 'Secrets'])
})
