import { flush } from 'solid-js'
import { settle } from '@ui-sdk/core/testing'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'
import { ask } from '../../../cockpit-inbox/test/fixtures.ts'
import { usage } from '../../../cockpit-system/test/fixtures.ts'
import { lane, lanes, places } from '../../../cockpit/test/fixtures.ts'
import { landing } from '../../../cockpit-lane/test/older.ts'
import type { Freshness } from '../../../cockpit/refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  answers: {} as Record<string, unknown>,
}))
let isPhone = false
const resized = new Set<() => void>()
vi.stubGlobal('matchMedia', () => ({
  get matches() {
    return !isPhone
  },
  addEventListener: (_: string, listener: () => void) => resized.add(listener),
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
    const answer =
      await harness.answers[path.replace('/api/extensions/', '').replace('/actions', '')]
    if (answer instanceof Error) return Response.json({ error: answer.message }, { status: 500 })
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
  }
})

import { reads, registry, store } from '../../../../web/src/sdk/client.ts'
import { CockpitPages, openChat } from '../../../cockpit/ui.solid.tsx'
import type { Navigation, Page } from '../../../cockpit/ui.solid.tsx'
import { provide, ROOT, useAction } from '../../../../web/src/sdk/solid.ts'
import { AsksAction } from '../../../cockpit-inbox/refs.ts'
import { Frame } from '../../frame.solid.tsx'
import { Menu } from '../../menu.solid.tsx'
import { listAll, useNavigation } from '../../navigation.web.ts'
import { toldBy } from '../../told.web.ts'
import { TopBar } from '../../topbar.solid.tsx'

harness.server = fakeSubscriptions(harness.sources)
afterEach(() => openChat.set(undefined))

it('shows the place, its main chat and lanes, and what is unknown as unknown', async () => {
  location.hash = '#/tools/system'
  Object.assign(harness.answers, {
    'cockpit/places': { places, active: {}, looked: {} },
    'cockpit/lanes': lanes,
    'cockpit-inbox/asks': {
      asks: [
        ask('q-1', { laneId: 'l-1' }),
        ask('q-2', { place: 'garden' }),
        ask('q-3', { place: null }),
      ],
      said: [],
      unread: [],
      freshness: { state: 'fresh', at: 0 },
    },
    'cockpit-system/usage': usage,
    'cockpit-system/landed': {
      freshness: { state: 'stale', at: 0, reason: 'laptop is asleep.' },
      landed: { 'example/tools/12': { title: 'The door shuts', at: 1000, live: null } },
    },
  })
  store.start()
  harness.sources.at(-1)?.open()
  const page = renderSolid(() => <Frame />)
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toContain('Quiet (1)')
  })
  expect(page.textContent).not.toContain('One 57%')
  await registry.setLoaders({
    'extensions/cockpit-system/web.solid.tsx': async () => ({ default: {} }),
  })
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toContain('One 57%')
  })
  const quiet = [...page.querySelectorAll('button')].find(
    (each) => each.textContent === 'Quiet (1)',
  )
  quiet!.click()
  await settle()
  const text = page.textContent
  expect(text).not.toContain('120 GB')
  expect(document.title).toMatch(/^\(1\) Cockpit - [A-Z ]+$/)
  expect(text).toContain('laptop: last known')
  expect(text).not.toContain('far-shed')
  expect(text).toContain('One 57%')
  expect(text).toContain('Account in use unknown')
  expect(text).toContain('Turn on cockpit-system')
  const news = page.querySelector('aside button[aria-label^="tools on box,"]')!
  expect(news.textContent).toMatch(/^Last known · Merged .+ · The door shuts1 running$/)
  const nav = page.querySelector('nav')!
  expect(nav.textContent).toMatch(/^AgentsInbox\+21Find(⌘|Ctrl )K$/)
  const inbox = nav.querySelector('a[href="#/tools/inbox"]')!
  const first = page.querySelector('aside a')!
  expect(inbox.getAttribute('aria-label')).toBe(
    'Open the Inbox, 1 question here, 2 in other projects',
  )
  expect(first.getAttribute('aria-label')).toBe(
    'tools on box, led by Claude Code, asks, 1 question',
  )
  expect(first.textContent).toMatch(/^tools.*Main.*lane$/)
  expect(first.textContent).not.toContain('question')
  expect(first.getAttribute('href')).toBe('#/tools/agent/l-1')
  const shed = () =>
    page.querySelector('[aria-label^="codex-shed on box"]')?.getAttribute('aria-label')
  expect(shed()).toMatch(/^codex-shed on box, led by Codex, idle \d+d$/)
  openChat.set({ lane: 'l-2', busy: true, old: false })
  flush()
  expect(shed()).toBe('codex-shed on box, led by Codex, working')
})

it.each([undefined, 'https://garden.example.com'])(
  'opens a project’s own app from its menu only at an address from settings: %s',
  async (app) => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const switchPlace = vi.fn<(place: string) => void>()
    const nav = {
      place: () => 'garden',
      page: () => ({ page: 'inbox' as const }),
      open: () => {},
      switchPlace,
      sidebarHidden: () => false,
      toggleSidebar: () => {},
    }
    const place = { ...places[0], ...(app ? { app } : {}) }
    const bar = renderSolid(() => (
      <TopBar
        active={{}}
        elsewhere={0}
        elsewhereUnread={false}
        icons={undefined}
        isUnread={false}
        looked={{}}
        nav={nav}
        place={place}
        places={[place, places[1]]}
        questions={undefined}
        waiting={() => undefined}
        waits={!!app}
      />
    ))
    expect(!!bar.querySelector('nav [aria-label="Agents, waiting for you"] [data-waits]')).toBe(
      !!app,
    )
    bar.querySelector<HTMLElement>('[aria-label*="switch project"]')!.click()
    await settle()
    const items = [
      ...document.querySelectorAll<HTMLElement>('[role="menu"][data-open] [role="menuitem"]'),
    ]
    expect(items.map((item) => item.textContent)).toEqual([
      'Garden',
      'Tools',
      ...(app ? ['Open Garden’s own app'] : []),
      'Telemetry',
      'Settings',
    ])
    items.at(-3)!.click()
    await settle()
    expect(opened.mock.calls).toEqual(app ? [[app, '_blank', 'noopener,noreferrer']] : [])
    expect(switchPlace.mock.calls).toEqual(app ? [] : [['tools']])
    opened.mockRestore()
  },
)

it('marks an idle lane that asked in plain words, until it works again', async () => {
  location.hash = '#/tools/system'
  const said = { place: 'tools', laneId: 'l-2', lane: 'codex-shed', host: 'box', lead: 'codex' }
  Object.assign(harness.answers, {
    'cockpit-inbox/asks': {
      asks: [],
      said: [{ ...said, at: 1, text: 'Shall I water it?' }],
      unread: [],
      freshness: { state: 'unavailable', reason: 'The ledger is down.' },
    },
  })
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(AsksAction, null, { conversation: ROOT }))
    return null
  })
  await refetch!()
  const page = renderSolid(() => <Frame />)
  const shed = () =>
    page.querySelector('[aria-label^="codex-shed on box"]')?.getAttribute('aria-label')
  await vi.waitFor(() => {
    flush()
    expect(shed()).toBe('codex-shed on box, led by Codex, needs a reply')
  })
  expect(page.querySelector('nav a[href="#/tools/inbox"]')!.textContent).toBe('Inbox1')
  openChat.set({ lane: 'l-2', busy: true, old: false })
  flush()
  expect(shed()).toBe('codex-shed on box, led by Codex, working')
})

it('lists what a place’s own Ultimate has in flight and landed, each opening its page', async () => {
  location.hash = '#/garden/agent'
  const quiet = { runState: 'answered', underway: null, parked: false }
  Object.assign(harness.answers, {
    'cockpit-inbox/asks': {
      asks: [ask('q-4', { place: 'garden', laneId: 'ultimate:garden' })],
      said: [],
      unread: [],
      freshness: { state: 'fresh', at: 0 },
    },
    'cockpit/lanes': {
      ...lanes,
      lanes: [
        lane('ultimate:garden', { place: 'garden', lead: 'ultimate', name: 'Head gardener' }),
      ],
    },
    'cockpit-lane/work': {
      state: 'open',
      freshness: { state: 'fresh', at: 0 },
      ultimate: { ...quiet, id: 42, underway: 'self', latestAt: null },
      lander: { ...quiet, id: 28, landing: true, queued: 2, latestAt: null },
      threads: [
        { ...quiet, id: 700, title: 'Which roses?', feature: 'Rose Bed', underway: 'self' },
        { ...quiet, id: 710, title: 'How deep?', unseen: true },
        ...[711, 712].map((id) => ({
          ...quiet,
          id,
          title: `Old ${id}`,
          from: 'gardener',
          unseen: id === 712,
        })),
      ].map((each) => ({ feature: null, from: null, unseen: false, latestAt: null, ...each })),
      flights: [
        {
          ...quiet,
          id: 500,
          title: 'Plant the beds',
          feature: 'Spring Beds',
          queue: 'landing',
          notLanded: null,
          reviewing: false,
          unseen: false,
          latestAt: null,
          work: { commits: 3, edits: 1 },
          activity: { turns: 12, calls: 40, cost: 3, lastAt: null, workers: 0 },
          helpers: [510, 511, 512, 513].map((id) => ({
            ...quiet,
            id,
            parent: 500,
            label: `helper ${id}`,
            title: null,
            model: null,
            adhoc: false,
          })),
        },
        {
          ...quiet,
          id: 501,
          title: 'Rake the leaves',
          feature: null,
          queue: null,
          notLanded: null,
          reviewing: false,
          unseen: true,
          latestAt: null,
          work: null,
          activity: null,
          helpers: [],
        },
      ],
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
          ],
        },
      ],
      landings: [landing],
      asks: [],
      timers: [],
    },
  })
  const page = renderSolid(() => <Frame />)
  await vi.waitFor(() => {
    flush()
    expect(page.querySelector('[data-flight="500"]')).not.toBeNull()
  })
  expect(page.querySelector('[data-standing="lander"]')!.textContent).toContain('landing · queue 2')
  expect(page.querySelector('[data-standing="ultimate"] b')!.textContent).toBe('Head gardener')
  expect(page.querySelector('[data-flight="501"]')).toBeNull()
  const finished = page.querySelector('[data-sidebar-section="cockpit-garden-finished"]')!
  expect(finished.textContent).toMatch(/^Finished1/)
  const flight = page.querySelector('[data-flight="500"]')!
  expect(flight.textContent).toMatch(/^Plant the bedsSpring Bedslanding[\d\w ]+$/)
  expect(flight.querySelector('a')!.getAttribute('href')).toBe(
    '#/garden/agent/ultimate%3Agarden%3A500',
  )
  expect(page.querySelector('[data-standing="ultimate"]')!.getAttribute('aria-label')).toMatch(
    /, 1 question$/,
  )
  expect(page.querySelector('header')!.textContent).not.toContain('unknown')
  const threads = page.querySelector('[data-threads="garden"]')!
  expect([...threads.querySelectorAll('a')].map((row) => row.getAttribute('aria-label'))).toEqual([
    'Open thread Rose Bed, working',
    'Open thread How deep?, idle',
    'Open thread Old 711 from gardener, idle',
  ])
  const marked = [...page.querySelectorAll('nav [data-badge], aside [data-badge]')].map(
    (each) => each.textContent,
  )
  expect(marked).toEqual(['1'])
  expect(page.querySelectorAll('aside [data-waits]')).toHaveLength(1)
  expect(threads.querySelector('[data-waits]')).toBeNull()
  expect(threads.querySelector('[data-thread="711"]')!.textContent).toContain('gardener')
  expect(threads.querySelector('a')!.getAttribute('href')).toBe(
    '#/garden/agent/ultimate%3Agarden%3A700',
  )
  page.querySelector<HTMLElement>('[aria-label="Show 1 more threads"]')!.click()
  flush()
  expect(threads.querySelectorAll('a')).toHaveLength(4)
  const news = page.querySelector<HTMLElement>('aside button[aria-label^="Head gardener,"]')!
  expect(news.textContent).toMatch(/^Merged .+ · Fix the gate$/)
  news.click()
  flush()
  expect(page.querySelector('[data-landed] a')!.getAttribute('href')).toBe(
    `#/garden/landed/${landing.sha}`,
  )
  location.hash = '#/garden/agent/ultimate%3Agarden%3A500'
  await vi.waitFor(() => {
    flush()
    expect(page.querySelector('[data-flight="500"]')!.textContent).toMatch(
      /checking: lint \+1.*3 commits.*1 edit.*12 turns · 40 calls.*2 earlier/,
    )
  })
})

it.each(['#/other/agent/l-9', ''])(
  'keeps Other open at "%s" when its last lane goes',
  async (at) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    onTestFinished(() => void vi.useRealTimers())
    const component = (props: { place: string }) => <textarea aria-label={props.place} />
    const chatPage = provide(CockpitPages, () => () => ({ page: 'agent' as const, component }))
    await registry.setLoaders({
      'extensions/cockpit-lane/web.solid.tsx': async () => ({ default: { provides: [chatPage] } }),
    })
    localStorage.setItem('cockpit.place', 'other')
    location.hash = at
    const answer = (shown: typeof places) =>
      Object.assign(harness.answers, {
        'cockpit/places': { places: shown, active: {}, looked: {} },
        'cockpit/lanes': { ...lanes, main: { state: 'set', lane: 'l-9', reason: '' } },
      })
    answer([...places, { ...places[1], id: 'other', title: 'Other' }])
    store.start()
    harness.sources.at(-1)?.open()
    const page = renderSolid(() => <Frame />)
    const chat = () => page.querySelector('main textarea')
    await vi.waitFor(() => {
      flush()
      expect(chat()).not.toBeNull()
    })
    const box = chat()
    answer(places)
    await vi.advanceTimersByTimeAsync(61_000)
    flush()
    expect(chat()).toBe(box)
    expect(box!.getAttribute('aria-label')).toBe('other')
  },
)

async function onlyLane(place: string) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  onTestFinished(() => void vi.useRealTimers())
  const component = (props: { page: Page }) => (
    <textarea aria-label={props.page.page === 'agent' ? props.page.lane : undefined} />
  )
  const chatPage = provide(CockpitPages, () => () => ({ page: 'agent' as const, component }))
  await registry.setLoaders({
    'extensions/cockpit-lane/web.solid.tsx': async () => ({ default: { provides: [chatPage] } }),
  })
  const [first, second] = ['l-1', 'l-2'].map((id) => lane(id, { place }))
  const answer = (shown: (typeof first)[], freshness: Freshness = { state: 'fresh', at: 1 }) =>
    Object.assign(harness.answers, {
      'cockpit/places': { places, active: {}, looked: {} },
      'cockpit/lanes': {
        ...lanes,
        main: { state: 'choose', reason: '' },
        hosts: [{ host: 'box', freshness }],
        lanes: shown,
      },
    })
  const readAgain = async () => {
    await vi.advanceTimersByTimeAsync(61_000)
    flush()
  }
  location.hash = `#/${place}/agent`
  answer([first])
  store.start()
  harness.sources.at(-1)?.open()
  const page = renderSolid(() => <Frame />)
  await readAgain()
  await readAgain()
  const chat = () => page.querySelector('main textarea')
  expect(chat()?.getAttribute('aria-label')).toBe('l-1')
  const ended = { ...first, state: 'offline' as const }
  return { page, chat, answer, readAgain, first, second, ended }
}

it('keeps the chat of the only lane open while a second lane starts and the first one ends', async () => {
  const { chat, answer, readAgain, first, second, ended } = await onlyLane('shed')
  const box = chat()
  for (const shown of [[first, second], [ended, second], [second], [ended], [], [first]]) {
    answer(shown)
    await readAgain()
    expect(chat()).toBe(box)
    expect(box!.getAttribute('aria-label')).toBe('l-1')
  }
  answer([first, second], { state: 'stale', at: 1, reason: 'It did not answer.' })
  await readAgain()
  expect(chat()).toBe(box)
})

it('opens no lane from an old list, says that it reads, and opens the one of the new list', async () => {
  const { page, chat, answer, readAgain, second, ended } = await onlyLane('pond')
  location.hash = '#/garden/inbox'
  await readAgain()
  const { promise, resolve } = Promise.withResolvers<unknown>()
  harness.answers['cockpit/lanes'] = promise
  location.hash = '#/pond/agent'
  await readAgain()
  expect(chat()).toBeNull()
  expect(page.querySelector('main')!.textContent).toContain('Reading the lanes')
  answer([ended, second])
  resolve(harness.answers['cockpit/lanes'])
  await readAgain()
  expect(chat()?.getAttribute('aria-label')).toBe('l-2')
})

it('counts the questions of every project at the Inbox of a phone, and marks only the open project as unread', () => {
  const inbox = (elsewhere: number, unread?: 'here' | 'elsewhere') => {
    const page = renderSolid(() => (
      <Menu
        elsewhere={elsewhere}
        elsewhereUnread={unread === 'elsewhere'}
        ofAll={false}
        isUnread={unread === 'here'}
        open={() => {}}
        page={{ page: 'lanes' }}
        place={places[0]}
        questions={0}
        waits={false}
      />
    ))
    const button = page.querySelector('button[aria-label^="Inbox"]')!
    page.remove()
    return [button.textContent, button.getAttribute('aria-label')]
  }
  expect(inbox(2)).toEqual(['2Inbox', 'Inbox, 2 in other projects'])
  expect(inbox(0)).toEqual(['Inbox', 'Inbox'])
  expect(inbox(0, 'here')).toEqual(['?Inbox', 'Inbox, some questions could not be read'])
  expect(inbox(0, 'elsewhere')).toEqual(['Inbox', 'Inbox, some projects could not be read'])
})

it('keeps the same tab when the project switches, or opens Agent where there is none', async () => {
  let nav: Navigation | undefined
  renderSolid(() => {
    nav = useNavigation(() => places)
    return null
  })
  const switched = async (from: string, to: string) => {
    location.hash = from
    await vi.waitFor(() => {
      flush()
      expect([nav!.place(), nav!.page().page]).toEqual(from.split('/').slice(1, 3))
    })
    nav!.switchPlace(to)
    return location.hash
  }
  expect(await switched('#/garden/inbox/q-1', 'tools')).toBe('#/tools/inbox')
  expect(await switched('#/garden/docs/docs%2Fplan.md', 'tools')).toBe('#/tools/agent')
  expect(await switched('#/tools/lanes', 'garden')).toBe('#/garden/lanes')
  expect(await switched('#/tools/agent/l-1', 'garden')).toBe('#/garden/agent')
})

it('shows what a lane did, without what is next, for a day, and an empty allowance until it resets', () => {
  const line = { text: 'Planted. Next, water the beds.', at: 1000 }
  const out = { text: 'You are out', at: 1000, out: { until: 200_000_000 } }
  expect(toldBy({ line }, 1000)?.line).toBe('Planted.')
  expect(toldBy({ line }, 86_401_000)).toBeUndefined()
  expect(toldBy({ line: out }, 199_999_999)?.line).toMatch(/^Out of Claude until today /)
})

it('lists the lanes of every project by computer and keeps the open project’s page', async () => {
  location.hash = '#/tools/agent/l-1'
  const bed = lane('l-9', { name: 'bean-bed', place: 'garden', host: 'laptop' })
  Object.assign(harness.answers, {
    'cockpit/places': { places, active: {}, looked: {} },
    'cockpit/lanes': lanes,
    'cockpit/allLanes': { hosts: lanes.hosts, lanes: [...lanes.lanes, bed] },
  })
  onTestFinished(() => listAll(false))
  store.start()
  harness.sources.at(-1)?.open()
  const page = renderSolid(() => <Frame />)
  await vi.waitFor(() => {
    flush()
    expect(page.querySelector('aside[aria-label="Tools lanes"]')).toBeTruthy()
  })
  expect(page.textContent).not.toContain('bean-bed')
  listAll(true)
  const group = (host: string) => page.querySelector(`aside section[aria-label="${host}"]`)
  await vi.waitFor(() => {
    flush()
    expect(group('laptop')?.textContent).toContain('bean-bed')
  })
  expect(group('box')?.textContent).toContain('Quiet (1)')
  expect(page.querySelector('[aria-label^="bean-bed"]')?.getAttribute('href')).toBe(
    '#/garden/agent/l-9',
  )
  expect(location.hash).toBe('#/tools/agent/l-1')
})

async function longList(on: Record<string, Freshness>, more: Record<string, unknown> = {}) {
  location.hash = isPhone ? '#/tools/lanes' : '#/tools/agent'
  const hosts = Object.entries(on).map(([host, freshness]) => ({ host, freshness }))
  const free = { state: 'idle', closable: true, unseen: 1 } as const
  const own = lane('l-1', { ...free, name: 'photo-sort', host: hosts[0].host })
  const bed = lane('l-9', { ...free, name: 'bean-bed', place: 'garden', host: hosts.at(-1)!.host })
  Object.assign(harness.answers, {
    'cockpit/lanes': { ...lanes, hosts, lanes: [own] },
    'cockpit/allLanes': { hosts, lanes: [own, bed] },
    'cockpit-lane/closedOffered': { offered: true },
    ...more,
  })
  onTestFinished(() => listAll(false))
  listAll(true)
  const page = renderSolid(() => <Frame />)
  for (const read of ['cockpit/allLanes', 'cockpit-inbox/asks', 'cockpit-lane/closedOffered'])
    await reads.get(...(read.split('/') as [string, string]), null, ROOT).refetch()
  await settle()
  return page
}
const fresh = (): Freshness => ({ state: 'fresh', at: Date.now() })

it('names the project before closing and follows the reopened lane to its new home', async () => {
  const page = await longList(
    { box: fresh() },
    {
      'cockpit-lane/lookToClose': { state: 'open', session: 's', since: null, reopens: null },
      'cockpit-lane/closeLane': { state: 'closed', at: 1, record: 'r' },
      'cockpit-lane/reopenLane': { state: 'opened', lane: 'l-new', place: 'tools' },
    },
  )
  page.querySelector<HTMLElement>('[aria-label="Close bean-bed in Garden on box"]')!.click()
  await settle()
  const box = document.querySelector('[role=dialog]')!
  expect(box.textContent).toContain('In Garden, on box')
  for (const word of ['Close lane', 'Reopen']) {
    ;[...box.querySelectorAll('button')].find((each) => each.textContent.includes(word))!.click()
    await settle()
  }
  await vi.waitFor(() => expect(location.hash).toBe('#/tools/agent/l-new'))
})

it('marks the entry of the long list when no question can be read', async () => {
  const freshness = { state: 'unavailable', reason: 'No.' }
  const page = await longList(
    { box: fresh() },
    { 'cockpit-inbox/asks': { asks: [], said: [], unread: [], freshness } },
  )
  page.querySelector<HTMLElement>('[aria-label$="switch project"]')!.click()
  await settle()
  const entry = document.querySelector('[role="menu"][data-open] [role="menuitem"]')!
  expect(entry.textContent).toBe('?All projects')
})

it('takes the state of a lane and the note of its computer from the long list’s own reading', async () => {
  const away: Freshness = { state: 'stale', at: 1, reason: 'No recent reading.' }
  const bed = lane('l-9', { name: 'bean-bed', place: 'garden', host: 'garden' })
  const listed = { lanes: [bed], hosts: [{ host: 'garden', freshness: away }] }
  const page = await longList({ garden: fresh() }, { 'cockpit/allLanes': listed })
  expect(page.querySelector('[aria-label^="bean-bed"]')!.ariaLabel).not.toContain('working')
  expect(page.querySelector('aside')!.textContent).toContain('garden: last known at')
  page.remove()
  const reason = 'laptop has not been read yet.'
  const other = await longList({ box: fresh(), laptop: { state: 'unavailable', reason } })
  expect(other.querySelector('[aria-label=laptop] h3')!.textContent).toBe(
    'laptophas not been read yet.',
  )
})

it('keeps the card of a lane that waits, and the word permission, while readings are old', async () => {
  const resize = (to: boolean) => {
    isPhone = to
    for (const listener of resized) listener()
  }
  resize(true)
  onTestFinished(() => resize(false))
  const old: Freshness = { state: 'stale', at: 1, reason: 'No recent reading.' }
  const permission = { id: '01P', tool: 'Bash', fields: [] } as never
  const some = ['waited', 'unread', 'elsewhere', 'gone', 'may-i', 'kept'].map((name) =>
    lane(name, { state: name === 'waited' ? 'waiting' : name === 'gone' ? 'offline' : 'idle' }),
  )
  const asks = [
    ask('q-p', { laneId: 'may-i', permission }),
    ask('q-k', { laneId: 'kept', delivery: 'terminal', offSince: 1 }),
  ]
  const waits = Object.entries({ unread: 'tools', gone: 'tools', elsewhere: 'garden' })
  const unread = waits.map(([laneId, place]) => ({ laneId, place, reason: 'It waits.' }))
  const listed = { hosts: [{ host: 'box', freshness: old }], lanes: some }
  for (const freshness of [fresh(), old]) {
    const read = { 'cockpit-inbox/asks': { asks, said: [], unread, freshness } }
    const page = await longList({ box: old }, { 'cockpit/allLanes': listed, ...read })
    const cards = [...page.querySelectorAll('aside b.text-warning')]
    expect(cards.map((lead) => lead.closest('.grid')!.textContent).toSorted()).toEqual([
      expect.stringMatching(/^kept.*Waiting for you Open$/),
      expect.stringMatching(freshness === old ? /^may-i.*Asks permission Open$/ : /Answer$/),
      expect.stringMatching(/^unread.*Waiting for you Open$/),
      expect.stringMatching(/^waited.*Waiting for you Open$/),
    ])
    page.remove()
  }
})
