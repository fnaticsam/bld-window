import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'
import { lanes, places } from '../../../cockpit/test/fixtures.ts'
import { SessionAction } from '../../refs.ts'
import type { Session } from '../../refs.ts'
import { entries, session } from '../fixtures.ts'
import { parseEntryId } from '../../../../lib/ids.shared.ts'
import { ROOT } from '../../../../web/src/sdk/api.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  asked: [] as { name: string; args: Record<string, unknown> }[],
  answer: (_name: string, _args: Record<string, unknown>): unknown => undefined,
  watchers: [] as { see: (seen: boolean) => void }[],
}))
vi.stubGlobal('matchMedia', (query: string) => ({
  matches: /min-width/.test(query),
  addEventListener() {},
  removeEventListener() {},
}))
vi.stubGlobal(
  'IntersectionObserver',
  class {
    changed: IntersectionObserverCallback
    constructor(changed: IntersectionObserverCallback) {
      this.changed = changed
    }
    observe(target: Element) {
      if (target.matches('[data-chat-end]')) return
      harness.watchers.push({
        see: (isIntersecting) =>
          this.changed(
            [{ isIntersecting } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          ),
      })
    }
    disconnect() {}
  },
)
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(async (input, init) => {
    const path = input as string
    const name = path.replace('/api/extensions/', '').replace('/actions', '')
    if (path.startsWith('/api/extensions/')) {
      const { args } = JSON.parse(init!.body as string) as { args: Record<string, unknown> }
      harness.asked.push({ name, args })
      const result = harness.answer(name, args)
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
    reportWhen: () => {},
  }
})

import { api, store } from '../../../../web/src/sdk/client.ts'
import { LanePage } from '../../lane.solid.tsx'
import { sentOn } from '../../send-on.web.ts'
import { canSendFirst } from '../../messages.shared.ts'
import { finish, form, goOnWith, leave, start } from '../../new-lane.web.ts'

harness.server = fakeSubscriptions(harness.sources)

const target: Session = { ...session, lane: 'l-2', session: 's-shed' }
const shed = { ...lanes.lanes[1], lead: 'claude' as const }
const codexPond = { ...lanes.lanes[1], id: 'l-4', name: 'codex-pond' }
const answers: Record<string, unknown> = {}
beforeEach(() => {
  harness.asked.length = 0
  harness.watchers.length = 0
  localStorage.clear()
  answers['cockpit/lanes'] = { ...lanes, lanes: [...lanes.lanes.with(1, shed), codexPond] }
  answers['cockpit/places'] = { places }
  answers['cockpit-lane/send'] = { state: 'queued', id: 'm' }
  answers.shed = { ...target, sending: { state: 'ready' } }
  answers['cockpit-lane/session'] = session
  harness.answer = (name, args) =>
    name === 'cockpit-lane/session' && args.lane === 'l-2' ? answers.shed : answers[name]
})

function show(lane?: string, worker?: string) {
  store.start()
  harness.sources.at(-1)?.open()
  const container = renderSolid(() => (
    <LanePage page={{ page: 'agent', lane, worker }} place="tools" />
  ))
  const until = async (check: () => void) =>
    await vi.waitFor(() => {
      flush()
      check()
    })
  return { container, until }
}
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (item) => (item.getAttribute('aria-label') ?? item.textContent) === name,
  )!
const messageBox = () =>
  document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')
const askedFor = (name: string) => harness.asked.filter((each) => each.name === name)
const choose = (label: string, value: string) => {
  const select = document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

async function openedOnShed() {
  const shown = show()
  await shown.until(() => expect(button('Send message #1 to another lane')).toBeDefined())
  button('Send message #1 to another lane').click()
  await shown.until(() => expect(document.querySelectorAll('option').length).toBeGreaterThan(3))
  expect(button('Send').disabled).toBe(true)
  choose('Lane', 'l-2')
  await shown.until(() => expect(button('Send').disabled).toBe(false))
  return shown
}

it('sends the text on screen to the session it read, on the second press and only once', async () => {
  const { until } = await openedOnShed()
  const box = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')!
  expect(box.value).toBe('From tools in Tools, my message there:\n\n> How are the tomatoes?\n')
  expect(document.body.textContent).toContain('Last there: They are')
  expect(document.querySelector('option[value="l-1"]')).toBeNull()
  expect(askedFor('cockpit-lane/send')).toEqual([])
  box.value += 'Please check.'
  box.dispatchEvent(new Event('input', { bubbles: true }))
  flush()
  button('Send').click()
  button('Send').click()
  await until(() => expect(document.body.textContent).toContain('Sent to codex-shed.'))
  expect(askedFor('cockpit-lane/send').map(({ args }) => args)).toEqual([
    {
      place: 'tools',
      lane: 'l-2',
      session: 's-shed',
      key: expect.any(String) as string,
      text: 'From tools in Tools, my message there:\n\n> How are the tomatoes?\nPlease check.',
    },
  ])
  button('Close').click()
  await until(() => expect(button('Close')).toBeUndefined())
})

it('keeps the text when the lane refuses it, and reads that chat again before another try', async () => {
  answers['cockpit-lane/send'] = { state: 'refused', reason: 'Another session took over.' }
  const { until } = await openedOnShed()
  button('Send').click()
  await until(() => expect(document.body.textContent).toContain('Not sent. Another session took'))
  expect(button('Send').disabled).toBe(true)
  answers.shed = { ...target, session: 's-new', sending: { state: 'ready' } }
  answers['cockpit-lane/send'] = { state: 'sent' }
  button('Check again').click()
  await until(() => expect(button('Send').disabled).toBe(false))
  button('Send').click()
  await until(() => expect(document.body.textContent).toContain('Sent to codex-shed.'))
  expect(askedFor('cockpit-lane/send').map(({ args }) => args.session)).toEqual(['s-shed', 's-new'])
  button('Close').click()
  await until(() => expect(button('Close')).toBeUndefined())
})

it('quotes every line, however it is broken', () => {
  const text = ['Done.', 'one', 'two', 'three', 'four'].join('\r')
  const lines = (said: string) => sentOn(said, { name: 'a', place: 'b', mine: false }).split('\n')
  const quoted = ['> Done.', '> one', '> two', '> three', '> four', '']
  expect(lines(text).slice(2)).toEqual(quoted)
  expect(lines('Done.\r\none\u2028two\u0085three\vfour').slice(2)).toEqual(quoted)
})

it('never calls a message in a worker’s chat the user’s own', async () => {
  const { until } = show(undefined, 'w-1')
  await until(() => expect(button('Send message #1 to another lane')).toBeDefined())
  button('Send message #1 to another lane').click()
  await until(() => expect(messageBox()?.value).toContain(', a message to it:'))
  button('Cancel').click()
  await until(() => expect(messageBox()).toBeNull())
})

it('says a message was not sent when the browser cannot store it, and lets it be tried again', async () => {
  const { until } = await openedOnShed()
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Quota exceeded')
  })
  button('Send').click()
  await until(() => expect(document.body.textContent).toContain('Not sent. This browser could not'))
  full.mockRestore()
  expect(askedFor('cockpit-lane/send')).toEqual([])
  button('Check again').click()
  await until(() => expect(button('Send').disabled).toBe(false))
  button('Send').click()
  await until(() => expect(document.body.textContent).toContain('Sent to codex-shed.'))
  expect(askedFor('cockpit-lane/send')).toHaveLength(1)
  button('Close').click()
  await until(() => expect(button('Close')).toBeUndefined())
})

it('keeps edited text through a new session and Escape, until it is cancelled', async () => {
  const { container, until } = await openedOnShed()
  messageBox()!.value += 'My note.'
  messageBox()!.dispatchEvent(new Event('input', { bubbles: true }))
  flush()
  const later = entries.map((entry) => ({ ...entry, id: parseEntryId(entry.id + 5000) }))
  answers['cockpit-lane/session'] = { ...session, session: 's-2', entries: later }
  await api.action(SessionAction, { place: 'tools', lane: 'l-1' }, { conversationId: ROOT })
  await until(() => expect(container.querySelector('[data-message-actions="5001"]')).not.toBeNull())
  messageBox()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  flush()
  expect(messageBox()?.value).toBe(
    'From tools in Tools, my message there:\n\n> How are the tomatoes?\nMy note.',
  )
  button('Cancel').click()
  await until(() => expect(messageBox()).toBeNull())
})

it('asks for a picture only once it is in view, holds it only while it is, and says why one cannot be shown', async () => {
  const image = (index: number) => ({
    type: 'image',
    data: '',
    mimeType: '',
    from: { at: 1, index },
  })
  const content = [{ type: 'text', text: 'Look' }, image(0), image(1)]
  const pictured = { ...entries[0], model: [{ role: 'user', content, timestamp: 0 }] }
  answers['cockpit-lane/session'] = { ...session, entries: [pictured, ...entries.slice(1)] }
  harness.answer = (name, args) =>
    name !== 'cockpit-lane/chatPicture'
      ? answers[name]
      : args.index === 0
        ? { state: 'shown', mimeType: 'image/png', data: 'AAAA' }
        : { state: 'refused', reason: 'It is too large to show here.' }
  const { container, until } = show('l-9')
  await until(() => expect(harness.watchers).toHaveLength(2))
  expect(askedFor('cockpit-lane/chatPicture')).toEqual([])
  harness.watchers[0].see(true)
  await until(() =>
    expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA'),
  )
  expect(askedFor('cockpit-lane/chatPicture').map(({ args }) => args)).toEqual([
    { place: 'tools', lane: 'l-1', session: 's-1', at: 1, index: 0 },
  ])
  harness.watchers[0].see(false)
  await until(() => expect(container.querySelector('img')).toBeNull())
  harness.watchers[0].see(true)
  await until(() => expect(container.querySelector('img')).not.toBeNull())
  expect(askedFor('cockpit-lane/chatPicture')).toHaveLength(1)
  harness.watchers[1].see(true)
  await until(() => expect(container.textContent).toContain('It is too large to show here.'))
})

it('sends a first message once, and never after Don’t send', async () => {
  expect(canSendFirst('codex', true) || canSendFirst('gemini', true)).toBe(false)
  const now = { state: 'opened' as const, lane: 'l-2', place: 'tools', notes: null }
  const lane = { request: 'r', host: 'box', project: 'shed', kind: 'project' as const, now }
  for (const count of [0, 1]) {
    start.set({ ...lane, computer: 'box', text: 'Hi', key: 'k', at: Date.now(), from: '' })
    localStorage.setItem('cockpit-lane.start', JSON.stringify(start.get()))
    const sending = [finish(true), finish(true)]
    if (!count) leave()
    await Promise.all(sending)
    expect(askedFor('cockpit-lane/send')).toHaveLength(count)
  }
})

it('keeps a first message for one project out of the start of another', async () => {
  form.set({ text: 'For the garden' })
  const pond = { request: 'p', host: 'box', name: 'pond', kind: 'empty' as const, repo: null }
  await goOnWith({ ...pond, at: 0, state: 'stopped', reason: null, left: null, again: true }, 'box')
  expect([start.get()?.text, form.get().text]).toEqual(['', 'For the garden'])
})

it('shows a Codex lane at work without a box, and offers none as a target', async () => {
  const sending = { state: 'unavailable', reason: 'Write to this lane in Codex itself.' }
  answers.shed = { ...target, lead: 'codex', busy: true, sending }
  const { container, until } = show('l-2')
  await until(() => expect(container.textContent).toContain('Codex itself. If it waits for a'))
  expect(container.querySelector('textarea')).toBeNull()
  button('Send message #1 to another lane').click()
  await until(() => expect(document.body.textContent).toContain('Choose a lane'))
  expect(document.body.textContent).not.toContain('codex-pond')
})
