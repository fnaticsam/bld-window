import type { EntryRecord } from '@earendil-works/pi-durable'
import { settle } from '@ui-sdk/core/testing'
import { flush, For, Show } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import { UI_REVISION } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  writes: [] as UiUpdateRequest['ops'],
  paths: [] as string[],
  write: vi.fn<UiWrite>(),
  startAction:
    vi.fn<(body: { args: { source: number; text: string; images?: unknown[] } }) => Response>(),
}))

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path =
      typeof input === 'string' ? input : input instanceof Request ? input.url : input.href
    harness.paths.push(path)
    if (path === '/api/extensions/threads/actions/start') {
      const body = JSON.parse(init!.body as string) as {
        args: { source: number; text: string; images?: unknown[] }
      }
      return harness.startAction(body)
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
    uiState: createUiState(harness.write),
  }
})

import { shellKeys } from '../../../../web/src/sdk/actions.ts'
import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import {
  createTranscriptFrame,
  defineWebExtension,
  ExtensionName,
  openPanel,
  Transcript,
  usePanels,
  writingAs,
} from '@/sdk/solid'
import threadsWeb from '../../web.solid.tsx'

const server = fakeSubscriptions(harness.sources)
harness.server = server

const ultimate = parseConversationId(2)
const standing = parseConversationId(3)
const coordinator = parseConversationId(4)
const lander = parseConversationId(5)
const thread = parseConversationId(6)
const worker = parseConversationId(7)
const unlabeled = parseConversationId(8)
const createdThread = parseConversationId(99)

const stream = () => harness.sources.at(-1)!
const ThreadAction = threadsWeb.messageActions![0]

function messageEntry(
  conversationId: ReturnType<typeof parseConversationId>,
  id: number,
): EntryRecord {
  return {
    id: parseEntryId(id),
    conversationId,
    kind: 'pi.user',
    data: {},
    model: [{ role: 'user', content: 'hello', timestamp: 1_700_000_000_000 }],
  }
}

async function show(id: ReturnType<typeof parseConversationId>) {
  store.show(id)
  await settle()
  server.of(id)?.send('view', {
    conversation: { id },
    entries: [],
    docs: {},
  })
  flush()
}

let rev = 0

beforeEach(async () => {
  harness.writes.length = 0
  harness.paths.length = 0
  rev = 0
  harness.write.mockReset()
  harness.write.mockImplementation(async ({ ops }) => {
    harness.writes.push(...ops)
    return { ok: true, rev: ++rev }
  })
  harness.startAction.mockReset()
  harness.startAction.mockImplementation(() => Response.json({ result: { id: createdThread } }))
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  await registry.setLoaders({
    'extensions/diff/web.solid.tsx': async () => ({
      default: defineWebExtension({
        panels: [{ id: 'diff', title: 'Diff', order: 0, component: () => null }],
      }),
    }),
    'extensions/tasks/web.solid.tsx': async () => ({
      default: defineWebExtension({
        panels: [{ id: 'tasks', title: 'Tasks', order: 1, component: () => null }],
      }),
    }),
    'extensions/threads/web.solid.tsx': async () => ({ default: threadsWeb }),
  })
  uiState.restarted()
  uiState.receive({ [UI_REVISION]: rev })
  store.start()
  stream().open()
  stream().send('conversations', [
    { id: ultimate, busy: false, title: '@ultimate', label: 'agent' },
    { id: standing, busy: false, title: '@cloudflare', label: 'agent' },
    { id: coordinator, busy: false, title: 'Feature branch', label: 'coordinator' },
    { id: lander, busy: false, title: '@lander', label: 'lander' },
    { id: thread, busy: false, title: 'Side thread', label: 'thread' },
    { id: worker, busy: false, title: 'Worker task', label: 'worker' },
    { id: unlabeled, busy: false, title: 'Plain conversation' },
  ])
  await show(ultimate)
})

afterEach(async () => {
  await uiState.flush()
  store.stop()
  vi.unstubAllGlobals()
})

it('leaves the main composer in its lane even with an old thread preference', async () => {
  uiState.receive({ [UI_REVISION]: ++rev, 'ext.threads.mode': { [ultimate]: 'thread' } })
  await show(ultimate)
  expect(threadsWeb.composer).toBeUndefined()
  expect(threadsWeb.commands?.some((command) => command.keys === 'tab')).toBeFalsy()
  expect(harness.startAction).not.toHaveBeenCalled()
})

it('offers explicit thread actions only on standing agents', async () => {
  const entries = [
    messageEntry(ultimate, 101),
    messageEntry(standing, 102),
    messageEntry(coordinator, 103),
    messageEntry(lander, 104),
    messageEntry(thread, 105),
    messageEntry(worker, 106),
    messageEntry(unlabeled, 107),
  ]
  const { frame } = createTranscriptFrame(() => entries)
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <Transcript value={frame}>
        <For each={entries}>{(entry) => <ThreadAction entry={entry} text="hello" />}</For>
      </Transcript>
    </ExtensionName>
  ))
  await settle()
  flush()

  expect(view.querySelector('[data-thread-action="101"]')).not.toBeNull()
  expect(view.querySelector('[data-thread-action="102"]')).not.toBeNull()
  expect(view.querySelector('[data-thread-action="103"]')).toBeNull()
  expect(view.querySelector('[data-thread-action="104"]')).toBeNull()
  expect(view.querySelector('[data-thread-action="105"]')).toBeNull()
  expect(view.querySelector('[data-thread-action="106"]')).toBeNull()
  expect(view.querySelector('[data-thread-action="107"]')).toBeNull()
})

it('falls back to the first tab when switching from @ultimate with Thread open to a coordinator, while keeping legacy threaded conversations openable', async () => {
  const legacyCoordinator = parseConversationId(20)
  const legacyThread = parseConversationId(21)
  stream().send('conversations', [
    { id: ultimate, busy: false, title: '@ultimate', label: 'agent' },
    { id: coordinator, busy: false, title: 'Feature branch', label: 'coordinator' },
    { id: legacyCoordinator, busy: false, title: 'Older branch', label: 'coordinator' },
    {
      id: legacyThread,
      busy: false,
      title: 'Existing thread',
      label: 'thread',
      forkOf: { conversationId: legacyCoordinator, at: parseEntryId(1) },
    },
  ])
  flush()

  function PanelProbe() {
    const panels = usePanels()
    return (
      <div
        data-active-panel={panels.active()?.id ?? ''}
        data-panel-tabs={panels
          .tabs()
          .map((panel) => panel.id)
          .join(',')}
      />
    )
  }

  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <PanelProbe />
    </ExtensionName>
  ))
  await settle()
  flush()

  writingAs('person', () => openPanel('threads'))
  await uiState.flush()
  flush()

  const probe = () => view.querySelector('[data-active-panel]')!
  expect(probe().getAttribute('data-active-panel')).toBe('threads')
  expect(probe().getAttribute('data-panel-tabs')).toBe('diff,threads,tasks')

  await show(coordinator)
  expect(probe().getAttribute('data-active-panel')).toBe('diff')
  expect(probe().getAttribute('data-panel-tabs')).toBe('diff,tasks')

  await show(ultimate)
  expect(probe().getAttribute('data-active-panel')).toBe('threads')
  expect(probe().getAttribute('data-panel-tabs')).toBe('diff,threads,tasks')

  await show(legacyCoordinator)
  expect(probe().getAttribute('data-active-panel')).toBe('threads')
  expect(probe().getAttribute('data-panel-tabs')).toBe('diff,threads,tasks')
})

it('hides the panel on X without concluding or stopping the thread, busy or idle', async () => {
  const ThreadPanel = threadsWeb.panels![0].component
  function PanelProbe() {
    const panels = usePanels()
    return (
      <Show when={panels.open()}>
        <ThreadPanel />
      </Show>
    )
  }
  const view = renderSolid(() => (
    <ExtensionName value="threads">
      <PanelProbe />
    </ExtensionName>
  ))
  const hide = () => view.querySelector<HTMLButtonElement>(`[aria-label="Hide thread #${thread}"]`)
  const settled = async () => {
    await uiState.flush()
    await settle()
    flush()
  }

  for (const busy of [true, false]) {
    stream().send('conversations', [
      { id: ultimate, busy: false, title: '@ultimate', label: 'agent' },
      { id: thread, busy, title: 'Side thread', label: 'thread' },
    ])
    uiState.receive({
      [UI_REVISION]: ++rev,
      [shellKeys.panelOpen]: true,
      'ext.threads.open': { [ultimate]: thread },
    })
    await settled()
    harness.writes.length = 0
    harness.paths.length = 0

    harness.write.mockRejectedValueOnce(new Error('denied'))
    hide()!.click()
    await settled()
    expect(hide()).not.toBeNull()

    hide()!.click()
    await settled()
    expect(hide()).toBeNull()
    expect(harness.writes).toEqual([
      expect.objectContaining({ key: shellKeys.panelOpen, value: false, who: 'person' }),
    ])
    expect(harness.paths.filter((path) => /conclude|abort/.test(path))).toEqual([])
  }
})
