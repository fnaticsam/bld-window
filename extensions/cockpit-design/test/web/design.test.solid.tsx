import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { places } from '../../../cockpit/test/fixtures.ts'
import { page, prototypes } from '../fixtures.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  results: {} as Record<string, unknown>,
  phone: false,
}))
vi.stubGlobal('matchMedia', (query: string) => ({
  get matches() {
    return /min-width/.test(query) && !harness.phone
  },
  addEventListener() {},
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(async (input, init) => {
    const action = /\/actions\/(\w+)$/.exec(input as string)?.[1]
    if (action) return Response.json({ result: harness.results[action] })
    return harness.server!.handle(input as string, init) ?? Response.json({})
  })
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(undefined),
  }
})

import { store } from '../../../../web/src/sdk/client.ts'
import { DesignPage } from '../../design.solid.tsx'
import { DocsPage } from '../../docs.solid.tsx'
import { framed, pagePolicy } from '../../frame.shared.ts'

const agent = createAgent()
harness.server = fakeSubscriptions(harness.sources)
beforeAll(() => {
  store.start()
  harness.sources[0].open()
})
afterAll(() => store.stop())

async function press(label: string) {
  const control = agent.snapshot().find((entry) => !entry.offPage && entry.label === label)!
  const { ok } = await agent.act({ steps: [{ ref: control.ref, action: 'press' }] })
  expect(ok).toBe(true)
  await settle()
  flush()
}

it('frames a page with scripts only, and the policy before anything of its own', () => {
  const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')
  const outer = parse(framed(page))
  const frame = outer.querySelector('iframe')!
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
  expect(frame.getAttribute('allow')).toBe('')
  expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer')
  expect(outer.querySelector('script')).toBeNull()
  for (const document of [outer, parse(frame.getAttribute('srcdoc')!)]) {
    const first = document.head.firstElementChild!
    expect(first.getAttribute('http-equiv')).toBe('Content-Security-Policy')
    expect(first.getAttribute('content')).toBe(pagePolicy)
  }
  expect(pagePolicy).toMatch(/^default-src 'none';.*connect-src 'none'; form-action 'none'/)
  expect(frame.getAttribute('srcdoc')).toContain(`onclick="this.textContent='Watered'"`)
})

it('shows every prototype of the record on one page, those waiting first', async () => {
  harness.results = {
    places: { places },
    prototypes: {
      prototypes,
      unreadable: ['wall: status is not one the record uses'],
      freshness: { state: 'live', at: Date.parse('2026-01-07T12:00:00Z') },
    },
    picture: { data: 'AAAA' },
    system: {
      tokens: {
        file: 'tokens.css',
        groups: [
          {
            title: 'Colour',
            tokens: [{ name: 'muted', value: 'var(--leaf)', kind: 'colour' }],
          },
        ],
        left: [],
      },
      inventory: null,
      prototype: null,
      problems: ['The documents cannot be listed.'],
    },
    photo: { state: 'none' },
  }
  const root = renderSolid(() => <DesignPage page={{ page: 'design' }} place="garden" />)
  await settle()
  flush()
  const cards = () =>
    [...root.querySelectorAll('section button[aria-label^="Prototype "]')].map((card) =>
      card.getAttribute('aria-label'),
    )
  expect(cards()).toEqual([
    'Prototype gate (gate)',
    'Prototype beds (beds)',
    'Prototype pond (pond)',
  ])
  const [gate, beds] = root.querySelectorAll('section button[aria-label^="Prototype "]')
  expect(gate.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA')
  expect(beds.firstElementChild?.textContent).toBe('Prototype beds')
  expect(root.textContent).toContain('Waiting for you')
  expect(root.textContent).toContain('Unknown')
  expect(root.textContent).toContain('wall: status is not one the record uses')
  const system = [...root.querySelectorAll('[aria-label="Design system"] button')]
  expect(system.map((card) => card.getAttribute('aria-label'))).toEqual(['Tokens', 'Design'])
  expect(root.textContent).toContain('The documents cannot be listed.')
  await press('Tokens')
  const tokens = root.querySelector<HTMLElement>('.ds')!
  expect(tokens.style.getPropertyValue('--muted')).toBe('')
  expect(tokens.style.getPropertyValue('--ds-muted')).toBe('var(--ds-leaf)')
  await press('Back')
  expect(root.querySelector('iframe')).toBeNull()
  harness.results.page = { state: 'saved', html: page, from: 'garden: design/index.html' }
  await press('Prototype beds (beds)')
  expect(root.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts')
})

it('leaves History on a phone before the page goes full screen, so the full screen is not hidden', async () => {
  harness.phone = true
  harness.results.page = { state: 'saved', html: page, from: 'garden: design/index.html', tag: 'a' }
  const root = renderSolid(() => (
    <DesignPage page={{ page: 'design', prototype: 'beds' }} place="garden" />
  ))
  await settle()
  flush()
  const click = (name: string) => {
    const buttons = [...root.querySelectorAll('button')]
    buttons.find((button) => button.textContent === name)!.click()
    flush()
  }
  click('History')
  const dialog = root.querySelector('dialog')!
  expect(dialog.closest('[class~="max-md:hidden"]')).not.toBeNull()
  let isHidden: boolean | undefined
  dialog.showModal = () => {
    isHidden = !!dialog.closest('[class~="max-md:hidden"]')
  }
  click('Full screen')
  expect(isHidden).toBe(false)
  harness.phone = false
})

const libraryDoc = { path: 'README.md', title: 'Garden', about: '', group: null, archived: false }
const fresh = { state: 'fresh', at: Date.now() }
const library = {
  state: 'read',
  value: { sha: 'a'.repeat(40), scoped: false, docs: [libraryDoc] },
  freshness: fresh,
}

it('renders a document without any picture from elsewhere or raw HTML', async () => {
  harness.results.library = library
  harness.results.plan = { state: 'none' }
  harness.results.read = {
    ...libraryDoc,
    state: 'read',
    sha: 'a'.repeat(40),
    heading: 'Garden',
    line: 1,
    next: null,
    markdown:
      '## Beds\n\n![plan](https://example.com/plan.png)\n\n<img src="https://example.com/x.png"><script>top.x = 1</script>\n\nWater [them](<#/garden/docs/README.md>).',
  }
  const root = renderSolid(() => (
    <DocsPage page={{ page: 'docs', path: 'README.md' }} place="garden" />
  ))
  await settle()
  flush()
  expect(root.textContent).toContain('Water them.')
  expect(root.querySelector('img, picture, source, script, iframe, video')).toBeNull()
  expect(root.querySelector('a[href^="#/garden/"]')?.hasAttribute('target')).toBe(false)
  expect(root.querySelector('.docs-outline')?.textContent).toContain('Beds')
})

it('says which parts of a plan it could not read, and leads a to-do to its question', async () => {
  const missing = { state: 'unavailable', reason: 'It is asleep.' }
  harness.results.library = library
  const text = 'Choose the roses for the gate'
  const ask = { qid: 'q-1', place: 'tools', questions: [{ header: 'Roses', question: `${text}?` }] }
  harness.results.asks = { asks: [ask], said: [], unread: [], freshness: fresh }
  harness.results.work = missing
  harness.results.plan = {
    state: 'plan',
    walkthrough: null,
    journey: null,
    roadmap: missing,
    delivery: missing,
    todos: { state: 'read', value: [{ id: 1, text, owner: 'user' }], freshness: fresh },
  }
  const root = renderSolid(() => <DocsPage page={{ page: 'docs' }} place="tools" />)
  await settle()
  flush()
  expect(root.textContent).toContain('The plan unavailable')
  expect(root.textContent).toContain('Checks unavailable')
  expect(root.textContent).toContain('Your to-do · Inbox')
  expect(root.textContent).not.toContain('Nothing running')
  expect(root.textContent).toContain('What Ultimate is doing')
  expect(root.querySelector('.docs-now')).toBeNull()
  expect(root.querySelector('.docs-phase')).toBeNull()
})
