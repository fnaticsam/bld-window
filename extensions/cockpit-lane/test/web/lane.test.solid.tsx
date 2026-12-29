import { settle } from '@ui-sdk/core/testing'
import type { JSX } from '@solidjs/web'
import { createSignal, flush } from 'solid-js'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'
import { lanes } from '../../../cockpit/test/fixtures.ts'
import { session } from '../fixtures.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  answers: {} as Record<string, unknown>,
  sent: [] as Record<string, unknown>[],
  phone: false,
}))
vi.stubGlobal('matchMedia', (query: string) => ({
  matches: harness.phone ? /max-width/.test(query) : /min-width/.test(query),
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
    const name = path.replace('/api/extensions/', '').replace('/actions', '')
    if (/^cockpit-lane\/(send|stop|makePictures|setPaused)$/.test(name))
      harness.sent.push(JSON.parse(init!.body as string) as Record<string, unknown>)
    const answer = await harness.answers[name]
    if (answer instanceof Error) throw answer
    if (answer) return Response.json({ result: answer })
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

import { registry, store } from '../../../../web/src/sdk/client.ts'
import {
  foreignConversation,
  parseConversationId,
  parseEntryId,
} from '../../../../lib/ids.shared.ts'
import { defineWebExtension, provide } from '../../../../web/src/sdk/solid.ts'
import { LanesAction } from '../../../cockpit/refs.ts'
import { CockpitNavigation } from '../../../cockpit/ui.solid.tsx'
import type { Navigation } from '../../../cockpit/ui.solid.tsx'
import { MessagesAction } from '../../../cockpit-messages/refs.ts'
import laneMessages from '../../../cockpit-messages/web.solid.tsx'
import { MentionLink } from '../../../conversations/mention.solid.tsx'
import { LanderLogEntry } from '../../../workspaces/log.solid.tsx'
import { PlacesAction } from '../../../cockpit/refs.ts'
import { prefetch, ROOT, useAction } from '../../../../web/src/sdk/solid.ts'
import { SessionAction, WorkAction } from '../../refs.ts'
import type { Work } from '../../refs.ts'
import { chatDoes } from '../../doing.web.ts'
import { PausePress } from '../../pause.solid.tsx'
import { useDraft } from '../../drafts.web.ts'
import { LanePage } from '../../lane.solid.tsx'
import { Pictures } from '../../pictures.solid.tsx'
import { pushPrompt } from '../../push.shared.ts'
import { PushButton } from '../../push.solid.tsx'

harness.server = fakeSubscriptions(harness.sources)

const [lead, ...others] = lanes.lanes
const landed = { repo: 'example/tools', number: 13, action: 'opened' }

beforeEach(() => {
  harness.sent.length = 0
  harness.phone = false
  harness.answers = {
    'cockpit/lanes': { ...lanes, lanes: [{ ...lead, prs: [...lead.prs!, landed] }, ...others] },
    'cockpit-lane/session': session,
    'cockpit-system/landed': {
      landed: { 'example/tools/13': { title: 'The gate shuts', at: 0, live: null } },
    },
  }
})

const show = (page: { lane?: string; worker?: string } = {}) =>
  shown(() => <LanePage page={{ page: 'agent', ...page }} place="tools" />)
async function shown(view: () => JSX.Element) {
  store.start()
  harness.sources.at(-1)?.open()
  const container = renderSolid(view)
  const until = async (check: () => void) =>
    await vi.waitFor(() => {
      flush()
      check()
    })
  return { container, until }
}
const button = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll('button')].find(
    (item) => (item.getAttribute('aria-label') ?? item.textContent) === name,
  )!

async function readAgain(lane: string, action = SessionAction) {
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(action, { place: 'tools', lane }, { conversation: ROOT }))
    return null
  })
  await refetch!()
}

async function readLanesAgain() {
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(LanesAction, { place: 'tools' }, { conversation: ROOT }))
    return null
  })
  await refetch!()
}

it.each(['desktop', 'phone'])(
  'draws the main orchestrator as a chat on %s, with details closed until asked for',
  async (size) => {
    harness.phone = size === 'phone'
    const { container, until } = await show()
    await until(() => {
      expect(container.textContent).toContain('How are the tomatoes?')
      expect(container.querySelector('h1')?.textContent).toBe('tools')
    })
    expect(container.querySelector('strong, [data-streamdown="strong"]')?.textContent).toBe('ripe')
    expect(container.textContent).toContain('Sending from here isn’t switched on yet.')
    expect(container.querySelector('textarea')).toBeNull()
    expect(container.querySelector('aside')).toBeNull()
    button(container, 'Details').click()
    await until(() =>
      expect(container.querySelector('aside')?.textContent).toMatch(/The gate shutstools 13Merged/),
    )
    const panel = container.querySelector('aside')!.textContent
    expect(panel).toContain('Worker w-2')
    expect(panel).toContain('tools 12Last action: opened')
    expect(panel).toContain('Agent opens this lane, because you chose it.')
    await settle()
  },
)

it('sends to the session a draft was written for, never the one that replaced it', async () => {
  harness.answers['cockpit-lane/session'] = {
    ...session,
    lane: 'l-2',
    session: 's-2',
    sending: { state: 'ready' },
  }
  harness.answers['cockpit-lane/send'] = { state: 'sent' }
  useDraft(() => 'tools/l-2').write('Water it', 's-1')
  const { container, until } = await show({ lane: 'l-2' })
  await until(() => expect(container.textContent).toContain('Another session runs this chat now.'))
  expect(button(container, 'Send to codex-shed').disabled).toBe(true)
  container
    .querySelector('textarea')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await settle()
  expect(harness.sent).toEqual([])
  button(container, 'Use it here').click()
  await until(() => expect(button(container, 'Send prompt to codex-shed')).toBeDefined())
  button(container, 'Send prompt to codex-shed').click()
  await until(() => expect(container.querySelector('[data-receipt="sent"]')).not.toBeNull())
  expect(harness.sent).toHaveLength(1)
  expect(JSON.stringify(harness.sent)).toContain('s-2')
})

it('leaves what other lanes wrote out of the chat, and keeps what the owner wrote', async () => {
  await registry.setLoaders({
    'extensions/m/web.solid.tsx': async () => ({ default: laneMessages }),
  })
  onTestFinished(() => registry.setLoaders({}))
  const from = { name: 'shed', at: null }
  const to = { name: 'garden', at: { place: 'tools', lane: session.lane } }
  const words = { id: 'm', thread: 'm', type: 'note', from, to, state: 'read', created: Date.now() }
  const messages = [
    { ...words, sender: 'lane', text: 'The rake is free.' },
    { ...words, id: 'n', sender: 'owner', text: 'Water the beds.' },
  ]
  harness.answers['cockpit-messages/messages'] = { state: 'read', messages, deaf: [] }
  const { container, until } = await show({ lane: session.lane })
  await readAgain(session.lane, MessagesAction as never)
  await until(() => expect(container.textContent).toContain('Water the beds.'))
  expect(container.textContent).not.toContain('The rake is free.')
})

it('gives one push on a double tap, to the session on screen, and leaves the draft', async () => {
  const ready = { ...session, lane: 'l-2', session: 's-2', sending: { state: 'ready' } }
  harness.answers['cockpit-lane/session'] = ready
  harness.answers['cockpit-lane/send'] = { state: 'sent' }
  const media = vi.spyOn(window, 'matchMedia')
  media.mockReturnValue({ matches: true } as MediaQueryList)
  onTestFinished(() => media.mockRestore())
  const draft = useDraft(() => 'tools/l-2')
  draft.write('Water it', 's-1')
  const { container, until } = await show({ lane: 'l-2' })
  await until(() => expect(container.textContent).toContain('Another session runs this chat now.'))
  const push = button(container, 'Give codex-shed a push')
  push.click()
  await settle()
  expect(harness.sent).toEqual([])
  button(container, 'Use it here').click()
  await until(() => expect(push.getAttribute('aria-disabled')).not.toBe('true'))
  push.click()
  await Promise.resolve()
  push.click()
  await until(() => expect(container.querySelector('[data-receipt="sent"]')).not.toBeNull())
  push.click()
  await settle()
  const args = { place: 'tools', lane: 'l-2', session: 's-2', text: pushPrompt }
  const key = expect.any(String) as string
  expect(harness.sent).toEqual([{ args: { ...args, key }, conversationId: ROOT }])
  expect(draft.kept().text).toBe('Water it')
  draft.write('', 's-2')
  for (const item of draft.kept().outgoing) draft.remove(item.key)
  flush()
})

it('gives one push while Enter is held down', () => {
  const media = vi.spyOn(window, 'matchMedia')
  media.mockReturnValue({ matches: true } as MediaQueryList)
  onTestFinished(() => media.mockRestore())
  const onPush = vi.fn<() => void>()
  const container = renderSolid(() => (
    <PushButton class={undefined} held={undefined} name="shed" onPush={onPush} onWrite={() => {}} />
  ))
  const push = button(container, 'Give shed a push')
  const keyDown = (key: string, repeat: boolean) =>
    push.dispatchEvent(
      new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }),
    )
  for (const repeat of [false, true, true]) if (keyDown('Enter', repeat)) push.click()
  expect(onPush).toHaveBeenCalledOnce()
  expect(keyDown('Tab', true)).toBe(true)
})

it('finds out on Check that a message sent without a network never left, and offers it again', async () => {
  harness.answers['cockpit-lane/session'] = {
    ...session,
    lane: 'l-2',
    lead: 'ultimate',
    sending: { state: 'ready' },
  }
  harness.answers['cockpit-lane/send'] = new TypeError('Failed to fetch')
  useDraft(() => 'tools/l-2').write('Water the roses', session.session)
  const { container, until } = await show({ lane: 'l-2' })
  await readAgain('l-2')
  await until(() => expect(container.textContent).toContain('Goes to Ultimate'))
  const send = container.querySelector<HTMLElement>('[aria-label^="Send prompt to"]')!
  send.click()
  await until(() =>
    expect(container.textContent).toContain('Not confirmed. Check your connection.'),
  )
  const receipt = { state: 'refused', reason: 'It never left this page. Send it again.' }
  harness.answers['cockpit-lane/checkMessage'] = receipt
  button(container, 'Check the chat for: Water the roses').click()
  await until(() => expect(button(container, 'Try sending again: Water the roses')).toBeDefined())
  expect(container.textContent).toContain('Not sent. It never left this page.')
})

it('checks a message by itself when the connection is back, but never one it is still sending', async () => {
  harness.answers['cockpit-lane/session'] = { ...session, lane: 'l-2', sending: { state: 'ready' } }
  const { promise, reject } = Promise.withResolvers<never>()
  harness.answers['cockpit-lane/send'] = promise.catch((error: unknown) => error)
  const checked = vi.fn<() => object>(() => ({ state: 'sending' }))
  Object.defineProperty(harness.answers, 'cockpit-lane/checkMessage', { get: checked })
  const draft = useDraft(() => 'tools/l-2')
  draft.write('Water the ferns', session.session)
  const { container, until } = await show({ lane: 'l-2' })
  await until(() => expect(button(container, 'Send prompt to codex-shed')).toBeDefined())
  button(container, 'Send prompt to codex-shed').click()
  await until(() => expect(harness.sent).toHaveLength(1))
  const source = harness.sources.at(-1)!
  const reconnect = async () => {
    source.drop()
    await settle()
    source.open()
    await settle()
  }
  await reconnect()
  expect(checked).not.toHaveBeenCalled()
  reject(new TypeError('Failed to fetch'))
  await until(() => expect(container.textContent).toContain('Not confirmed.'))
  await reconnect()
  expect(checked).toHaveBeenCalledOnce()
  for (const { key } of draft.kept().outgoing) draft.remove(key)
})

it('says why a chat cannot be read', async () => {
  harness.answers['cockpit-lane/session'] = {
    state: 'unavailable',
    reason: 'This session has no saved chat yet.',
  }
  const { container, until } = await show({ lane: 'l-3' })
  await until(() => {
    expect(container.textContent).toContain('This session has no saved chat yet.')
    expect(container.textContent).toContain('It ran in Claude Code on laptop.')
  })
  button(container, 'Open Details').click()
  await until(() => expect(container.querySelector('aside')).not.toBeNull())
})

it('says when what it shows is old, and how much of it could not be read', async () => {
  harness.answers['cockpit-lane/session'] = {
    ...session,
    skipped: 2,
    freshness: { state: 'stale', at: 0, reason: 'laptop did not answer.' },
  }
  const { container, until } = await show({ lane: 'l-4' })
  await until(() => {
    expect(container.textContent).toContain('laptop did not answer.')
    expect(container.textContent).toContain('2 records here could not be read')
  })
})

it('keeps a chat on screen as last known when it can no longer be read', async () => {
  harness.answers['cockpit-lane/session'] = { ...session, sending: { state: 'ready' } }
  const { container, until } = await show({ lane: 'l-5' })
  await until(() => expect(container.textContent).toContain('How are the tomatoes?'))
  harness.answers['cockpit-lane/session'] = { state: 'unavailable', reason: 'The lane is gone.' }
  await readAgain('l-5')
  await until(() => expect(container.textContent).toContain('The lane is gone.'))
  expect(container.textContent).toContain('How are the tomatoes?')
  expect(container.textContent).toContain('Your draft is kept until this chat answers again.')
})

it('goes back past any number of steps to a message in one tap, and says where a chat starts', async () => {
  const steps = (id: number) => ({
    state: 'page',
    entries: [{ ...session.entries[0], id: parseEntryId(id), kind: 'pi.tool-result', model: [] }],
    skipped: 0,
    before: String(id - 1),
  })
  const pages = [
    ...Array.from({ length: 9 }, (_, index) => steps(990 - index)),
    {
      ...steps(980),
      entries: [
        {
          ...session.entries[0],
          id: parseEntryId(980),
          kind: 'pi.user',
          model: [{ role: 'user', content: 'Plant the hedge', timestamp: 0 }],
        },
      ],
    },
    { state: 'page', entries: [], skipped: 0 },
  ]
  harness.answers['cockpit-lane/session'] = {
    ...session,
    entries: session.entries.map((entry) => ({ ...entry, id: parseEntryId(entry.id + 1000) })),
    before: '1000',
  }
  Object.defineProperty(harness.answers, 'cockpit-lane/earlier', { get: () => pages.shift() })
  const { container, until } = await show({ lane: 'l-7' })
  await until(() => expect(container.textContent).toContain('Load earlier'))
  button(container, 'Load earlier').click()
  await until(() => expect(container.textContent).toContain('Plant the hedge'))
  await until(() => expect(button(container, 'Load earlier')).toBeDefined())
  button(container, 'Load earlier').click()
  await until(() => expect(container.textContent).toContain('This chat starts here'))
})

it('says that a lane left the list while its chat was open, and keeps its name and the draft', async () => {
  harness.answers['cockpit-lane/session'] = { ...session, lane: 'l-2', sending: { state: 'ready' } }
  useDraft(() => 'tools/l-2').write('Water the hedge', session.session)
  const { container, until } = await show({ lane: 'l-2' })
  await until(() => expect(container.querySelector('textarea')).not.toBeNull())
  harness.answers['cockpit/lanes'] = { ...lanes, lanes: [lead] }
  harness.answers['cockpit-lane/session'] = {
    state: 'unavailable',
    reason: 'This lane is not in the list. It may have ended, or moved to another project.',
  }
  await readAgain('l-2')
  await readLanesAgain()
  await until(() => expect(container.textContent).toContain('This lane is no longer in the list.'))
  expect(container.querySelector('h1')?.textContent).toBe('codex-shed')
  expect(container.querySelector('textarea')).toBeNull()
  expect(container.textContent).toContain('Water the hedgeDraft, not sent')
})

it('shows a chat seen before at once, as last known until the server answers', async () => {
  harness.answers['cockpit-lane/session'] = { ...session, sending: { state: 'ready' } }
  await prefetch(SessionAction, { place: 'tools', lane: 'l-8' })
  const later = Date.now() + 5 * 60_000
  const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
  onTestFinished(() => clock.mockRestore())
  harness.answers['cockpit-lane/session'] = new Promise(() => {})
  const { container } = await show({ lane: 'l-8' })
  flush()
  expect(container.textContent).toContain('How are the tomatoes?')
  expect(container.textContent).toContain('Reading it again.')
  expect(container.textContent).toContain('Your draft is kept until this chat answers again.')
})

it('sends messages for a worker to its lane', async () => {
  const { container, until } = await show({ lane: 'l-1', worker: 'w-1' })
  await until(() => {
    expect(container.querySelector('h1')?.textContent).toBe('Worker w-1')
    expect(container.textContent).toContain('This worker takes messages through its lane.')
  })
  expect(container.querySelector('textarea')).toBeNull()
})

it('opens a chat of only steps on the last message before them', async () => {
  harness.answers['cockpit-lane/session'] = {
    ...session,
    entries: session.entries.slice(1, 3),
    before: '2',
    lastMessage: session.entries[0],
  }
  const { container, until } = await show({ lane: 'l-6' })
  await until(() => {
    expect(container.textContent).toContain('How are the tomatoes?')
    expect(container.textContent).toMatch(/tomatoes\?Jan \d+cockpit-lane\.note/)
  })
})

const view = { before: { high: 90, cut: false }, after: { high: 90, cut: false } }
const drawnViews = {
  changed: { ...view, changedAt: 40, same: false },
  same: { ...view, changedAt: null, same: true },
}
const pictures = (more: object) => ({ state: 'on', job: null, failure: null, made: null, ...more })
const made = {
  commit: 'b'.repeat(40),
  at: 1,
  moved: false,
  uncommitted: 2,
  noBefore: null,
  more: 0,
  entries: [
    { id: 'beds', phone: drawnViews.changed, desktop: drawnViews.same },
    { id: 'gate', phone: drawnViews.same, desktop: drawnViews.same },
  ],
}

it('makes pictures of a branch, and shows what looks different', async () => {
  harness.answers['cockpit-lane/makePictures'] = { state: 'asked' }
  harness.answers['cockpit-lane/branchPicture'] = { data: 'AAAA' }
  harness.answers['cockpit-lane/pictures'] = pictures({})
  const { container, until } = await shown(() => (
    <Pictures branch={{ place: 'tools', conversation: 500 }} />
  ))
  await until(() => expect(button(container, 'Make pictures')).toBeDefined())
  harness.answers['cockpit-lane/pictures'] = pictures({ made })
  button(container, 'Make pictures').click()
  await until(() => expect(container.querySelectorAll('img')).toHaveLength(2))
  expect(harness.sent).toMatchObject([{ args: { place: 'tools', conversation: 500 } }])
  expect(container.textContent).toContain('2 files not committed')
  expect(container.textContent).toContain('Looks the same: gate')
  expect(container.textContent).not.toContain('Make pictures')
})

it.each([
  { conversation: 501, now: { job: { state: 'working', step: 'drawing' } } },
  { conversation: 502, now: { failure: 'It took longer than 5 minutes.' } },
])('says that pictures are old also beside $now', async ({ conversation, now }) => {
  harness.answers['cockpit-lane/branchPicture'] = { data: 'AAAA' }
  harness.answers['cockpit-lane/pictures'] = pictures({ made: { ...made, moved: true }, ...now })
  const { container, until } = await shown(() => (
    <Pictures branch={{ place: 'tools', conversation }} />
  ))
  await until(() => expect(container.textContent).toContain('Old pictures'))
})

it('opens the changes of a branch beside its chat, to read only', async () => {
  harness.answers['cockpit-lane/pictures'] = { state: 'off' }
  const doing = { runState: 'idle', underway: null, parked: false }
  harness.answers['cockpit/lanes'] = {
    ...lanes,
    lanes: [{ ...lead, id: 'ultimate:tools', lead: 'ultimate' }],
  }
  harness.answers['cockpit-lane/session'] = {
    ...session,
    lane: 'ultimate:tools:500',
    lead: 'ultimate',
    about: { id: 500, title: 'Plant the beds', feature: null },
  }
  harness.answers['cockpit-lane/work'] = {
    state: 'open',
    freshness: { state: 'fresh', at: 1 },
    paused: { since: 1, limited: 'some-model', playsAt: null, finishing: [] },
    ultimate: { ...doing, id: 42, latestAt: 1 },
    lander: null,
    threads: [],
    flights: [{ ...doing, id: 500, work: { commits: 1, edits: 0 }, helpers: [] }],
    submissions: [],
    landings: [],
    asks: [],
    timers: [],
  }
  const patch = '@@ -1 +1 @@\n-dry\n+wet'
  const file = { path: 'beds.ts', status: 'modified', additions: 1, deletions: 1, patch }
  harness.answers['cockpit-lane/changes'] = {
    state: 'open',
    diff: { state: 'working', target: 'main', base: 'a'.repeat(40), files: [file] },
  }
  const { container, until } = await show({ lane: 'ultimate:tools:500' })
  const panel = () => container.querySelector('aside')?.textContent
  await until(() => expect(button(container, 'Changes')).toBeDefined())
  expect(container.textContent).toMatch(/Paused since .+: some-model reached its limit\.\s*Play/)
  button(container, 'Changes').focus()
  button(container, 'Changes').click()
  await until(() => expect(panel()).toContain('+1 −1'))
  button(container, 'Diff of beds.ts').click()
  await until(() => expect(panel()).toContain('wet'))
  expect(container.querySelector('aside [aria-label^="Comment on"]')).toBeNull()
  harness.answers['cockpit-lane/changes'] = { state: 'unavailable', reason: 'It is away.' }
  button(container, 'Close changes').click()
  await until(() => expect(panel()).toBeUndefined())
  expect(document.activeElement).toBe(button(container, 'Changes'))
  button(container, 'Changes').click()
  await until(() => expect(panel()).toContain('It is away.'))
  expect(panel()).not.toContain('no changes')
})

it('pauses once on a double tap, and calls a paused Ultimate paused', async () => {
  harness.answers['cockpit-lane/setPaused'] = { state: 'done' }
  const paused = { since: 1, limited: null, playsAt: null, finishing: [] }
  const [now, setNow] = createSignal<typeof paused | null>(null)
  const refetch = async () => void setNow(paused)
  const { container, until } = await shown(() => (
    <PausePress name="Tools" paused={now()} place="tools" refetch={refetch} />
  ))
  button(container, 'Pause Tools').click()
  await until(() => expect(button(container, 'Play Tools').disabled).toBe(false))
  button(container, 'Play Tools').click()
  flush()
  expect(harness.sent).toEqual([{ args: { place: 'tools', paused: true }, conversationId: 1 }])
  const work: Work = {
    state: 'open',
    freshness: { state: 'fresh', at: 1 },
    paused,
    ultimate: { id: 42, runState: 'idle', underway: null, parked: false, latestAt: 1 },
    lander: null,
    threads: [],
    flights: [],
    submissions: [],
    landings: [],
    asks: [],
    timers: [{ name: 'Order seeds', nextAt: 9, subscribers: [42] }],
  }
  expect(chatDoes({ ...work, paused: null }, undefined)?.word).toMatch(/^Waits on Order seeds/)
  expect(chatDoes(work, undefined)?.word).toBe('Paused')
})

it('draws the Lander’s log as its cards, whose links open that project’s branch', async () => {
  const opened = vi.fn<Navigation['open']>()
  const navigation: Navigation = {
    place: () => 'tools',
    page: () => ({ page: 'agent' }),
    open: opened,
    switchPlace: () => {},
    sidebarHidden: () => false,
    toggleSidebar: () => {},
  }
  await registry.setLoaders({
    'extensions/log/web.solid.tsx': async () => ({
      default: defineWebExtension({
        entries: { 'ultimate.lander': LanderLogEntry },
        link: MentionLink,
        provides: [provide(CockpitNavigation, () => () => navigation)],
      }),
    }),
  })
  onTestFinished(() => registry.setLoaders({}))
  const log = {
    submission: 's-1',
    conversationId: 500,
    tip: 'a'.repeat(40),
    target: 'main',
    subject: { title: 'Plant the beds' },
  }
  const started = { ...log, step: 'started', at: 1000 }
  const checking = { ...log, step: 'checking: pnpm test', runs: 'pnpm test', at: 2000 }
  const outcome = {
    ...log,
    outcome: 'failed',
    reason: 'tests',
    divergence: 'As #500 said',
    at: 3000,
  }
  harness.answers['cockpit-lane/session'] = {
    ...session,
    lane: 'ultimate:tools:28',
    lead: 'ultimate',
    entries: [started, checking, outcome].map((data, index) => ({
      id: parseEntryId(index + 1),
      conversationId: foreignConversation,
      kind: 'ultimate.lander',
      data,
    })),
  }
  const { container, until } = await show({ lane: 'ultimate:tools:28' })
  harness.sources
    .at(-1)!
    .send('conversations', [
      { id: parseConversationId(500), title: 'The cockpit’s own', label: 'agent', busy: false },
    ])
  await until(() => expect(container.textContent).toContain('Not landed: tests'))
  expect(container.textContent).toContain('Plant the beds')
  expect(container.textContent).toContain('As #500 said')
  expect(container.textContent).not.toContain('The cockpit’s own')
  expect(container.querySelector('[data-conversation-mention]')).toBeNull()
  button(container, 'Show submitting conversation in landing row #3: #500').click()
  expect(opened).toHaveBeenCalledWith({ page: 'agent', lane: 'ultimate:tools:500' })
})

it('shows a branch’s landing in its chat, and as last known when the reading is old', async () => {
  const quiet = { runState: 'answered', underway: null, parked: false }
  const work = {
    state: 'open',
    freshness: { state: 'fresh', at: 0 },
    ultimate: { ...quiet, id: 42, latestAt: null },
    lander: { ...quiet, id: 28, landing: true, queued: 0, latestAt: null },
    threads: [],
    flights: [],
    submissions: [
      {
        id: 's-1',
        from: 500,
        state: 'landing',
        position: 1,
        tip: 'a'.repeat(40),
        target: 'main',
        lander: 28,
        steps: [
          { step: 'checking: lint', at: 1000, runs: 'lint' },
          { step: 'checking: test', at: 1000, runs: 'test' },
          { step: 'checked: lint', at: 4000, check: { command: 'lint', result: 'passed' } },
        ],
      },
    ],
    landings: [],
    asks: [],
    timers: [],
  }
  harness.answers['cockpit-lane/work'] = work
  harness.answers['cockpit-lane/session'] = {
    ...session,
    lane: 'ultimate:tools:500',
    lead: 'ultimate',
  }
  const { container, until } = await show({ lane: 'ultimate:tools:500' })
  const card = () => container.querySelector('[data-landing-progress]')
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(WorkAction, () => ({ place: 'tools' }), { conversation: ROOT }))
    return null
  })
  await refetch!()
  await until(() => expect(card()?.textContent).toContain('checking: test'))
  expect(card()!.textContent).toMatch(/lint3\.0s/)
  expect(card()!.querySelectorAll('.animate-spin')).toHaveLength(2)
  const stale = { state: 'stale', at: 0, reason: 'It stopped answering.' }
  harness.answers['cockpit-lane/work'] = { ...work, freshness: stale }
  await refetch!()
  await until(() => expect(card()?.textContent).toContain('last known'))
  expect(card()!.querySelector('.animate-spin')).toBeNull()
})

it.each([
  ['ultimate:tools:500', 'https://tools.example.com', '/?conversation=500'],
  ['ultimate:tools:500', undefined, undefined],
  ['l-1', 'https://tools.example.com', undefined],
])('links the chat %s to its own app at %s', async (lane, app, path) => {
  const tools = { id: 'tools', title: 'Tools', color: '#2f7d5b', tool: true }
  harness.answers['cockpit/places'] = {
    places: [{ ...tools, docs: false, design: false, ...(app ? { app } : {}) }],
  }
  harness.answers['cockpit-lane/session'] = { ...session, lane }
  const { container, until } = await show({ lane })
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(PlacesAction, null, { conversation: ROOT }))
    return null
  })
  await refetch!()
  await until(() => expect(container.textContent).toContain('How are the tomatoes?'))
  const link = container.querySelector<HTMLAnchorElement>('header a[target="_blank"]')
  expect(link?.href).toBe(path && `${app}${path}`)
  expect(link?.rel).toBe(path && 'noopener noreferrer')
})

async function showReady(lanePage: () => JSX.Element) {
  harness.answers['cockpit-lane/session'] = { ...session, sending: { state: 'ready' } }
  const page = await shown(lanePage)
  let refetch!: () => Promise<unknown>
  renderSolid(() => {
    const at = () => ({ place: 'tools', lane: 'l-1' })
    ;({ refetch } = useAction(SessionAction, at, { conversation: ROOT }))
    return null
  })
  await refetch()
  await page.until(() => expect(page.container.querySelector('input[type=file]')).not.toBeNull())
  return { ...page, refetch }
}
function pick(container: HTMLElement, name: string) {
  const input = container.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', { value: [new File(['x'], name)], configurable: true })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

it('names a file that was still on its way when the user went to another lane', async () => {
  harness.answers['cockpit-lane/uploadFile'] = Promise.resolve({ id: 'late' })
  const [lane, setLane] = createSignal('l-1')
  const { container, until } = await showReady(() => (
    <LanePage page={{ page: 'agent', lane: lane() }} place="tools" />
  ))
  pick(container, 'beds.csv')
  await until(() => expect(container.textContent).toContain('beds.csv'))
  setLane('l-2')
  flush()
  setLane('l-1')
  await until(() =>
    expect(container.querySelector('[role=alert]')?.textContent).toBe(
      'Not attached: beds.csv. Attach it again.',
    ),
  )
})

it('keeps a file on its way while the lane takes no messages for a moment', async () => {
  const uploaded = Promise.withResolvers<{ id: string }>()
  harness.answers['cockpit-lane/uploadFile'] = uploaded.promise
  const { container, refetch, until } = await showReady(() => (
    <LanePage page={{ page: 'agent', lane: 'l-1' }} place="tools" />
  ))
  pick(container, 'beds.csv')
  await until(() => expect(container.textContent).toContain('beds.csv'))
  const reason = 'Write in its terminal.'
  harness.answers['cockpit-lane/session'] = {
    ...session,
    sending: { state: 'unavailable', reason },
  }
  await refetch()
  await until(() => expect(container.textContent).toContain(reason))
  expect(container.querySelector('.hidden [data-ui="file-chip"], .hidden textarea')).not.toBeNull()
  uploaded.resolve({ id: `0000000000005-${'a'.repeat(32)}.csv` })
  harness.answers['cockpit-lane/session'] = { ...session, sending: { state: 'ready' } }
  await refetch()
  await until(() => {
    expect(button(container, `Send prompt to ${lead.name}`).disabled).toBe(false)
    expect(container.querySelector('[data-ui="file-chip"]')?.textContent).toContain('beds.csv')
  })
})

const ultimateChat = (more: object = {}) => {
  harness.answers['cockpit/lanes'] = {
    ...lanes,
    lanes: [{ ...lead, id: 'ultimate:tools', lead: 'ultimate' }],
  }
  harness.answers['cockpit-lane/session'] = {
    ...session,
    lane: 'ultimate:tools',
    lead: 'ultimate',
    sending: { state: 'ready' },
    ...more,
  }
}
async function showUltimate() {
  const page = await show({ lane: 'ultimate:tools' })
  let refetch!: () => Promise<unknown>
  let refetchChat!: () => Promise<unknown>
  renderSolid(() => {
    ;({ refetch } = useAction(LanesAction, () => ({ place: 'tools' }), { conversation: ROOT }))
    const at = () => ({ place: 'tools', lane: 'ultimate:tools' })
    ;({ refetch: refetchChat } = useAction(SessionAction, at, { conversation: ROOT }))
    return null
  })
  await Promise.all([refetch(), refetchChat()])
  return { ...page, refetchChat }
}

it('stops a run only after a second press, and says what happened', async () => {
  ultimateChat({ busy: true, canStop: true })
  const { container, until } = await showUltimate()
  const dialog = () => document.querySelector<HTMLElement>('[role=dialog]')
  await until(() => expect(button(container, 'Stop tools')).toBeDefined())
  button(container, 'Stop tools').click()
  await until(() => expect(dialog()?.textContent).toContain('Stop “tools”'))
  expect(harness.sent).toEqual([])
  harness.answers['cockpit-lane/stop'] = { state: 'unknown', reason: 'It did not confirm.' }
  button(dialog()!, 'Stop').click()
  await until(() => expect(dialog()?.textContent).toContain('It did not confirm.'))
  harness.answers['cockpit-lane/stop'] = { state: 'stopped' }
  await until(() => expect(button(dialog()!, 'Stop').disabled).toBe(false))
  button(dialog()!, 'Stop').click()
  ultimateChat({ waits: true })
  await until(() => {
    expect(dialog()).toBeNull()
    expect(container.querySelector('header')?.textContent).toContain('Stopped')
  })
  expect(button(container, 'Stop tools')).toBeUndefined()
  expect(container.textContent).toContain('A message still waits here.')
  const args = { place: 'tools', lane: 'ultimate:tools', session: 's-1' }
  expect(harness.sent).toMatchObject([{ args }, { args }])
})

it('takes the Stop question back when the run ends by itself', async () => {
  ultimateChat({ busy: true, canStop: true })
  const { container, refetchChat, until } = await showUltimate()
  await until(() => expect(button(container, 'Stop tools')).toBeDefined())
  button(container, 'Stop tools').click()
  const dialog = () => document.querySelector('[role=dialog]')
  await until(() => expect(dialog()).not.toBeNull())
  ultimateChat({ about: null })
  await refetchChat()
  flush()
  expect(dialog()).not.toBeNull()
  ultimateChat()
  await refetchChat()
  await until(() => {
    expect(dialog()).toBeNull()
    expect(container.querySelector('header')?.textContent).toContain('It had already finished')
  })
  expect(harness.sent).toEqual([])
})

it('asks what became of a thread that was not confirmed, and sends nothing for it', async () => {
  ultimateChat()
  const draft = useDraft(() => 'tools/ultimate:tools')
  const key = '11111111-2222-4333-8444-555555555555'
  const item = { key, session: 's-1', text: 'Which tulips?', after: 0, thread: true as const }
  draft.start({ ...item, state: 'unknown', reason: 'The page closed.' })
  const { container, until } = await showUltimate()
  const check = () => button(container, 'Check whether this thread started: Which tulips?')
  await until(() => expect(check()).toBeDefined())
  harness.answers['cockpit-lane/checkMessage'] = { state: 'sent', thread: 900 }
  check().click()
  await until(() => {
    expect(container.textContent).toContain('Thread started')
    expect(button(container, 'Open')).toBeDefined()
  })
  expect(harness.sent).toEqual([])
  draft.settle(key, { state: 'unknown', reason: 'The page closed.' })
  await until(() => expect(button(container, 'Dismiss: Which tulips?')).toBeDefined())
  button(container, 'Dismiss: Which tulips?').click()
  await until(() => expect(container.textContent).not.toContain('Which tulips?'))
  expect(draft.kept()).toMatchObject({ text: '', outgoing: [] })
})

it('offers no Stop for a Claude Code or Codex lane at work', async () => {
  harness.answers['cockpit-lane/session'] = { ...session, busy: true }
  const { container, until } = await show({ lane: 'l-1' })
  await until(() => expect(container.textContent).toContain('How are the tomatoes?'))
  expect(container.textContent).not.toContain('Stop')
})

it('sends a message marked as a new thread as one, and keeps it when it was refused', async () => {
  ultimateChat()
  harness.answers['cockpit-lane/send'] = { state: 'refused', reason: 'No thread was started.' }
  const { container, until } = await showUltimate()
  await until(() => expect(button(container, 'New thread')).toBeDefined())
  button(container, 'New thread').click()
  await until(() => expect(container.querySelector('textarea')?.placeholder).toContain('thread'))
  const draft = useDraft(() => 'tools/ultimate:tools')
  draft.write('Which roses?', 's-1')
  await until(() => expect(button(container, 'Send prompt to tools').disabled).toBe(false))
  button(container, 'Send prompt to tools').click()
  await until(() => expect(container.textContent).toContain('No thread was started.'))
  expect(harness.sent).toMatchObject([{ args: { text: 'Which roses?', thread: true } }])
  button(container, 'Back to the draft: Which roses?').click()
  await until(() => expect(container.querySelector('textarea')?.placeholder).toContain('thread'))
  expect(draft.kept()).toMatchObject({ text: 'Which roses?', thread: true })
})

it('says once that a computer does not answer, and names it on a phone only when it is another one', async () => {
  const reason = 'laptop does not answer.'
  let seen = 0
  const stale = { state: 'stale', at: 0, reason } as const
  const away = { ...others[0], id: 'l-6', host: 'laptop', lead: 'claude', questions: 0 }
  const feed = (own: string, questions: number) => ({
    ...lanes,
    lanes: [{ ...away, questions }],
    hosts: [
      { host: 'box', freshness: session.freshness, ...(own === 'box' ? { isOwn: true } : {}) },
      {
        host: 'laptop',
        freshness: { ...stale, at: seen, off: true },
        ...(own === 'box' ? {} : { isOwn: true }),
      },
    ],
  })
  const sending = { state: 'paused', reason }
  harness.answers['cockpit-lane/session'] = { ...session, lane: 'l-6', freshness: stale, sending }
  harness.answers['cockpit/lanes'] = feed('box', 0)
  await readLanesAgain()
  const { container, until } = await show({ lane: 'l-6' })
  const named = () => container.querySelector('header .md\\:hidden')?.textContent
  await until(() => expect(named()).toBe('on laptop'))
  await until(() => expect(container.textContent.split(reason)).toHaveLength(2))
  harness.answers['cockpit/lanes'] = feed('laptop', 1)
  await readLanesAgain()
  await until(() => expect(named()).toBeUndefined())
  expect(container.textContent).not.toMatch(/laptop does not answer\.|Last known, |last read at/)
  seen = 120_000
  harness.answers['cockpit/lanes'] = feed('box', 1)
  await readLanesAgain()
  await until(() => expect(container.textContent).toContain('This chat was last read at '))
})
