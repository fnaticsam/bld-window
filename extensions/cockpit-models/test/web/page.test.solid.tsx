import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'
import type { Agents, Setting } from '../../refs.ts'
import { opus, sol } from '../fixtures.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  saves: [] as Record<string, unknown>[],
  answer: (_name: string, _args: Record<string, unknown>): unknown => undefined,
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
    if (path.startsWith('/api/extensions/')) {
      const { args } = JSON.parse(init!.body as string) as { args: Record<string, unknown> }
      const result = harness.answer(path.split('/').at(-1)!, args)
      if (result) return Response.json({ result })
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
    uiState: createUiState(vi.fn<UiWrite>()),
  }
})

import { store } from '../../../../web/src/sdk/client.ts'
import { ModelsAndAccounts } from '../../page.solid.tsx'

harness.server = fakeSubscriptions(harness.sources)

const worker: Setting = {
  id: 'agent/worker',
  revision: 'r1',
  model: sol,
  modelName: 'GPT-6.2 Sol',
  effort: 'high',
  agents: [{ name: 'Worker', effort: 'high' }],
  features: [],
  alone: true,
  problem: 'codex',
}
const shared: Setting = {
  id: 'family/tiny',
  revision: 'r2',
  model: opus,
  modelName: 'Claude Opus 5.6',
  effort: 'low',
  agents: [
    { name: 'Scout', effort: 'low' },
    { name: 'Brief', effort: 'low' },
  ],
  features: ['Summaries'],
}

const shows = async (text: string) =>
  await vi.waitFor(() => {
    flush()
    expect(document.body.textContent).toContain(text)
  })
const buttonWith = (text: string) =>
  [...document.querySelectorAll('button')].find((button) => button.textContent.includes(text))!

it('shows what each agent runs on, what changes with it, and why a save was refused', async () => {
  const agents: Record<string, Agents> = {
    garden: {
      place: 'garden',
      state: 'read',
      settings: [shared, worker],
      models: [{ ref: opus, name: 'Claude Opus 5.6', efforts: ['low', 'high'] }],
      codexOff: { until: null },
    },
    pond: { place: 'pond', state: 'unavailable', reason: 'This Ultimate is not running.' },
  }
  harness.answer = (name, args) => {
    if (name === 'projects')
      return {
        projects: [
          { id: 'garden', title: 'Garden' },
          { id: 'pond', title: 'Pond' },
        ],
      }
    if (name === 'agents') return agents[String(args.place)]
    if (name === 'fleet') return { state: 'unavailable', reason: 'The fleet did not answer.' }
    if (name === 'lastSwitch') return { last: null }
    harness.saves.push(args)
    return { state: 'refused', reason: 'This changed meanwhile. Check it and save again.' }
  }
  store.start()
  harness.sources.at(-1)?.open()
  renderSolid(() => <ModelsAndAccounts />)
  await shows('WorkerSet on its ownGPT-6.2 SolStill on CodexHigh')
  await shows('Codex is off.')

  buttonWith('Scout').click()
  await shows('Also changes: Brief, Summaries.')
  buttonWith('Cancel').click()
  await vi.waitFor(() => {
    flush()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  buttonWith('Worker').click()
  await shows('Set on its own. New runs use it.')
  document.querySelector<HTMLElement>('[aria-label^="Model:"]')!.click()
  await vi.waitFor(() => {
    flush()
    expect(document.querySelector('[role="menuitemradio"]')).not.toBeNull()
  })
  document.querySelector<HTMLElement>('[role="menuitemradio"]')!.click()
  flush()
  buttonWith('Save').click()
  await shows('This changed meanwhile. Check it and save again.')
  expect(harness.saves).toMatchObject([
    { place: 'garden', setting: 'agent/worker', revision: 'r1', model: opus, effort: 'high' },
  ])
  buttonWith('Cancel').click()

  document.querySelector<HTMLElement>('[aria-label^="Project:"]')!.click()
  await vi.waitFor(() => {
    flush()
    expect(buttonWith('Garden')).toBeDefined()
    expect(document.querySelectorAll('[role="menuitemradio"]').length).toBe(2)
  })
  document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[1].click()
  await shows('This Ultimate is not running.')
})
