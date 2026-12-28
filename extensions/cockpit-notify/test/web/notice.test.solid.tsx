import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, onTestFinished, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'
import { places } from '../../../cockpit/test/fixtures.ts'
import type { Waits } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  waits: [] as Waits[],
  isDown: false,
  anyOn: undefined as boolean | undefined,
}))
vi.stubGlobal('matchMedia', () => ({
  matches: true,
  addEventListener() {},
  removeEventListener() {},
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(async (input, init) => {
    const path = input as string
    if (path.includes('cockpit/actions/places')) return Response.json({ result: { places } })
    if (path.includes('cockpit-notify/actions/state')) {
      if (harness.isDown) return Response.json({ error: 'It did not answer.' }, { status: 500 })
      return Response.json({
        result: { key: 'k', on: true, anyOn: harness.anyOn, waits: harness.waits },
      })
    }
    return harness.server?.handle(path, init) ?? Response.json({ ok: true })
  })
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(vi.fn<UiWrite>(async () => ({ ok: true, rev: 1 }))),
  }
})

import { registry, store } from '../../../../web/src/sdk/client.ts'
import { Nothing } from '../../../cockpit-inbox/list.solid.tsx'
import { here } from '../../device.web.ts'
import { NoDevice, Waiting } from '../../notice.solid.tsx'
import notify from '../../web.solid.tsx'

harness.server = fakeSubscriptions(harness.sources)
const waits = (question: string): Waits => ({
  id: `id-${question}`,
  kind: 'answer',
  name: 'orchard',
  lead: 'claude',
  text: `Is ${question} right?`,
  project: 'Tools',
  place: 'tools',
  question,
})

it('opens what a tap names although the page last knew something else, also after a failed read', async () => {
  const worker = new EventTarget()
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { serviceWorker: worker }))
  const tap = (id: string) =>
    worker.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'ultimate:open', url: `${location.origin}/?waits=${id}` },
      }),
    )
  const lands = (hash: string) =>
    vi.waitFor(() => {
      flush()
      expect(location.hash).toBe(hash)
    })
  store.start()
  harness.sources.at(-1)?.open()
  harness.waits = [waits('old')]
  here.set({ endpoint: 'https://web.push.apple.com/mine', isJustOn: false })
  const page = renderSolid(() => <Waiting />)
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toContain('orchard asks in ToolsIs old right?Answer')
  })

  harness.waits = [waits('new')]
  tap('id-new')
  await lands('#/tools/inbox/new')

  harness.isDown = true
  harness.waits = [waits('newest')]
  tap('id-newest')
  document.dispatchEvent(new Event('visibilitychange'))
  await new Promise(setImmediate)
  flush()
  expect(location.hash).toBe('#/tools/inbox/new')
  harness.isDown = false
  document.dispatchEvent(new Event('visibilitychange'))
  await lands('#/tools/inbox/newest')
})

it.each([
  {
    anyOn: false,
    isDown: false,
    says: 'No device gets alerts. This browser cannot receive notifications.',
  },
  { anyOn: true, isDown: false, says: '' },
  { anyOn: undefined, isDown: false, says: '' },
  { anyOn: false, isDown: true, says: '' },
])('says that no device gets alerts only when that is known: %o', async (given) => {
  Object.assign(harness, given)
  vi.stubGlobal('navigator', { userAgent: '' })
  here.set({ endpoint: `https://web.push.apple.com/${JSON.stringify(given)}`, isJustOn: false })
  const page = renderSolid(() => <NoDevice />)
  expect(page.textContent).toBe('')
  await settle()
  expect(page.textContent).toBe(given.says)
})

it.each([true, false, undefined])(
  'promises a call in an empty Inbox only while a device gets alerts: %o',
  async (anyOn) => {
    Object.assign(harness, { anyOn, isDown: false })
    here.set({ endpoint: `https://web.push.apple.com/calls-${anyOn}`, isJustOn: false })
    await registry.setLoaders({
      'extensions/cockpit-notify/web.solid.tsx': async () => ({ default: notify }),
    })
    onTestFinished(() => registry.setLoaders({}))
    const page = renderSolid(() => <Nothing lead="Ultimate" />)
    await settle()
    const promise = anyOn ? 'Ultimate calls when something does.' : ''
    expect(page.textContent).toBe(`Nothing needs you${promise}`)
  },
)
