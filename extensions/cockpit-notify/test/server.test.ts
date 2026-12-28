import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it, vi } from 'vitest'
import { newKey } from '../../../lib/web-push.ts'
import { prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { apis, createTestExtensionHost, openers, temp, until } from '../../../test/helpers.ts'
import { CockpitApi } from '../../cockpit/api.ts'
import { admitOwner, placesOf } from '../../cockpit/settings.ts'
import { lane, settings } from '../../cockpit/test/fixtures.ts'
import { CockpitInboxApi } from '../../cockpit-inbox/api.ts'
import { ask, moveAsk } from '../../cockpit-inbox/test/fixtures.ts'
import { CockpitLaneApi } from '../../cockpit-lane/api.ts'
import { SecretsApi } from '../../secrets/api.ts'
import notify, { actions, glance, look } from '../server.ts'
import { groupedForMs } from '../waiting.ts'

const secrets = vi.hoisted(() => new Map<string, string>())
vi.mock('../../../lib/secrets.ts', async (original) => ({
  ...(await original<typeof import('../../../lib/secrets.ts')>()),
  readSecret: async (_home: string, name: string) => secrets.get(name),
}))

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  for (const close of cleanups.splice(0).toReversed()) await close()
})

const base64 = (bytes: Buffer) => bytes.toString('base64url')

function phone(name: string) {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = randomBytes(16)
  return {
    subscription: {
      endpoint: `https://web.push.apple.com/${name}`,
      keys: { p256dh: base64(ecdh.getPublicKey()), auth: base64(auth) },
    },
    read(body: Buffer) {
      const salt = body.subarray(0, 16)
      const sender = body.subarray(21, 86)
      const sealed = body.subarray(86)
      const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender])
      const input = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(sender), auth, info, 32))
      const derive = (label: string, length: number) =>
        Buffer.from(
          hkdfSync('sha256', input, salt, Buffer.from(`Content-Encoding: ${label}\0`), length),
        )
      const open = createDecipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12))
      open.setAuthTag(sealed.subarray(-16))
      const text = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()])
      return JSON.parse(text.subarray(0, text.lastIndexOf(2)).toString()) as Record<string, unknown>
    },
  }
}

async function pushService() {
  const received: { path: string; headers: Record<string, unknown>; body: Buffer }[] = []
  const answers = { status: 201, body: '', isCut: false, held: Promise.resolve() }
  const server = createServer((request, response) => {
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part))
    request.on('end', () => {
      received.push({ path: request.url!, headers: request.headers, body: Buffer.concat(parts) })
      if (answers.isCut) request.socket.destroy()
      else
        answers.held.then(() => response.writeHead(answers.status).end(answers.body), console.error)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise((resolve) => server.close(resolve)))
  const real = globalThis.fetch
  vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
    const url = new URL(input)
    if (url.hostname !== 'web.push.apple.com') throw new Error(`Called ${url.hostname}`)
    return real(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url.pathname}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), connection: 'close' },
    })
  })
  return { received, answers }
}

async function cockpit() {
  const home = await temp('cockpit-notify-')
  const prepared = await prepareHarness({ home, ultimateRoot: home, userHome: home })
  const resources = new Map<string, unknown>()
  const lifecycle = openers()
  const offered = apis()
  const notices: string[] = []
  const world = {
    asks: [ask('box:private-host:1')],
    lanes: [] as object[],
    now: 1_000_000,
    devices: ['100.64.0.2'],
    bld: async () => {},
    admitting: async () => {},
  }
  const unread = () => world.lanes.map(() => ({ place: 'tools', laneId: 'l-1', reason: '' }))
  let current: OpenHost
  const host = createTestExtensionHost({
    ...prepared,
    ...offered,
    harness: () => current.harness,
    onOpen: lifecycle.onOpen,
    notice: (message: string) => void notices.push(message),
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
  })
  const owned = () => ({ cockpit: { ...settings.cockpit, devices: world.devices } })
  offered.implement(CockpitApi, {
    admit: async (ctx, to) => world.admitting().then(() => admitOwner(owned(), ctx, to)),
    pairingOf: async (device) => device?.pairedAs,
    isStillPaired: (pairing) => world.bld().then(() => pairing !== 'removed'),
    places: async () => placesOf(settings),
    setting: async () => undefined,
    leadName: async () => 'Ultimate',
    nameUltimates: () => {},
    lanes: async () => ({
      lanes: world.lanes as never[],
      main: { state: 'none', reason: '' },
      hosts: [{ host: 'box', freshness: { state: 'fresh', at: 1 } }],
    }),
    seen: async () => {},
    addPlace: async () => {},
    activeAt: async () => {},
    answered: () => {},
    seenIn: async () => () => 0,
  })
  offered.implement(CockpitInboxApi, {
    openIds: async () => world.asks.map(({ qid }) => qid),
    open: async () => ({
      list: { asks: world.asks, said: [], unread: unread(), freshness: { state: 'fresh', at: 1 } },
      ledger: {
        qids: world.asks.map(({ qid }) => qid),
        unreadable: [],
        onBoard: {},
        freshness: { state: 'fresh', at: 1 },
      },
    }),
  })
  const stopped = vi.fn<() => Promise<object>>(async () => ({ state: 'no' }))
  offered.provided.set(CockpitLaneApi.name, { stopped })
  offered.implement(SecretsApi, {
    set: async (name, value) => {
      secrets.set(name, value)
      return { name, set: true }
    },
  })
  prepared.registry.install(notify(host))
  const open = async () => {
    current = await prepared.open()
    await lifecycle.open()
  }
  const close = async () => {
    await lifecycle.close()
    await current.close()
  }
  await open()
  cleanups.push(close)
  const from = (device: object | undefined, source = 'person') =>
    ({ host, device, by: { source } }) as ActionContext
  return {
    world,
    stopped,
    notices,
    from,
    owner: from({ device: 'Phone', login: 'owner@example.com', address: '100.64.0.2' }),
    look: async () => {
      world.now += groupedForMs
      await look(host, world.now)
    },
    glance: async (afterMs: number) => {
      world.now += afterMs
      await glance(host, () => world.now)
    },
    restart: async () => {
      await close()
      await open()
    },
  }
}

it('buzzes once with only the project and the kind, also when a restart cuts the sending off', async () => {
  secrets.clear()
  const { received } = await pushService()
  const { world, look: next, owner, restart, notices } = await cockpit()
  const mine = phone('mine')
  await actions.state({ endpoint: null }, owner)
  await actions.subscribe({ subscription: mine.subscription, replaces: null }, owner)
  await next()
  world.asks = [ask('box:private-host:2', { place: 'garden' }), ...world.asks]
  await next()
  await next()
  await until(() => received.length === 1)
  await restart()
  await next()
  await next()
  const [{ headers, body, path }] = received
  expect(path).toBe('/mine')
  const message = mine.read(body)
  expect(message).toEqual({
    cockpit: 'waiting',
    title: '2 things need you: Garden, Tools',
    count: 2,
    quiet: false,
    path: '/?waits=all',
  })
  const { waits } = await actions.state({ endpoint: mine.subscription.endpoint }, owner)
  expect(waits).toMatchObject([
    { name: 'tools', project: 'Garden', text: 'Which layout for the beds?' },
    { name: 'tools', project: 'Tools', text: 'Which layout for the beds?' },
  ])
  expect(headers).toMatchObject({ topic: 'wait', urgency: 'high' })
  const [, claims] = /^vapid t=[^.]+\.([^.]+)\./.exec(String(headers.authorization))!
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
    aud: 'https://web.push.apple.com',
    sub: 'https://example.com',
  })
  world.asks = []
  await until(async () => {
    await next()
    return mine.read(received.at(-1)!.body).count === 0
  })
  const later = received.slice(1).map((push) => mine.read(push.body))
  expect(later.every(({ quiet }) => quiet)).toBe(true)
  expect(notices).toEqual([])
})

it('tries again after the push service failed, and forgets a device it no longer knows', async () => {
  secrets.clear()
  const { received, answers } = await pushService()
  const { world, look: next, owner } = await cockpit()
  const mine = phone('mine')
  expect((await actions.state({ endpoint: null }, owner)).anyOn).toBe(false)
  await actions.subscribe({ subscription: mine.subscription, replaces: null }, owner)
  expect((await actions.state({ endpoint: null }, owner)).anyOn).toBe(true)
  await next()
  world.asks = [...world.asks, ask('q-new')]
  await next()
  answers.status = 503
  await next()
  await until(() => received.length === 1)
  answers.status = 410
  await until(async () => {
    await next()
    return received.length === 2
  })
  expect(mine.read(received[1].body)).toMatchObject({ title: '2 things need you: Tools' })
  await until(async () => {
    const { on } = await actions.state({ endpoint: mine.subscription.endpoint }, owner)
    return !on
  })
})

it('sends nothing to a device the owner took out, and does not keep trying', async () => {
  secrets.clear()
  const { received } = await pushService()
  const { world, look: next, owner, notices } = await cockpit()
  await actions.state({ endpoint: null }, owner)
  await actions.subscribe({ subscription: phone('lost').subscription, replaces: null }, owner)
  await next()
  world.devices = ['100.64.0.3']
  world.asks = [ask('q-new'), ...world.asks]
  await next()
  await next()
  await until(() => notices.length === 1)
  await next()
  await next()
  expect(notices).toHaveLength(1)
  expect(received).toEqual([])
})

it('sends nothing to a phone whose pairing was removed, and forgets it', async () => {
  secrets.clear()
  const { received } = await pushService()
  const { look: next, from, owner } = await cockpit()
  const lost = from({ ...owner.device, pairedAs: 'removed' })
  await actions.subscribe({ subscription: phone('lost').subscription, replaces: null }, lost)
  expect((await actions.state({ endpoint: null }, owner)).anyOn).toBe(false)
  await next()
  await next()
  expect(received).toEqual([])
})

it('knows the session of a told line after a restart, and gives it to nobody', async () => {
  const { received } = await pushService()
  const { world, look: next, owner, restart } = await cockpit()
  const mine = phone('mine')
  await actions.state({ endpoint: null }, owner)
  await actions.subscribe({ subscription: mine.subscription, replaces: null }, owner)
  const waits = lane('l-1', { state: 'waiting' })
  world.lanes = [{ ...waits, claudeSession: 'session-a' }]
  await next()
  await restart()
  await next()
  expect(received).toEqual([])
  world.lanes = [{ ...waits, claudeSession: 'session-b' }]
  await next()
  await until(() => received.length === 1)
  const sent = mine.read(received[0].body)
  expect(sent).toMatchObject({ quiet: false, count: 2 })
  const shown = await actions.state({ endpoint: mine.subscription.endpoint }, owner)
  expect(JSON.stringify([shown, sent])).not.toMatch('session-')
})

it('keeps a device while bld fails, and still rings after a restart cut the question off', async () => {
  const { received } = await pushService()
  const { world, look: next, owner, restart } = await cockpit()
  const mine = phone('mine')
  await actions.subscribe({ subscription: mine.subscription, replaces: null }, owner)
  await next()
  world.bld = vi.fn<() => Promise<void>>(() => new Promise(() => {}))
  world.asks = [ask('q-new'), ...world.asks]
  await next()
  await until(() => vi.mocked(world.bld).mock.calls.length > 0)
  world.bld = async () => Promise.reject(new Error('Run: bld check'))
  const state = await actions.state({ endpoint: mine.subscription.endpoint }, owner)
  expect(state).toMatchObject({ on: null, unread: 'Run: bld check' })
  world.bld = async () => {}
  await restart()
  await until(() => received.length === 1)
  expect(mine.read(received[0].body).quiet).toBe(false)
})

it('asks bld nothing for an alert that a stop has cut off, so a failure there ends no server', async () => {
  const { world, look: next, owner } = await cockpit()
  await actions.subscribe({ subscription: phone('mine').subscription, replaces: null }, owner)
  await next()
  const admission = Promise.withResolvers<void>()
  world.admitting = vi.fn<() => Promise<void>>(() => admission.promise)
  world.bld = vi.fn<() => Promise<void>>(async () => Promise.reject(new Error('Run: bld check')))
  world.asks = [ask('q-new'), ...world.asks]
  await next()
  await until(() => vi.mocked(world.admitting).mock.calls.length > 0)
  const closing = cleanups.pop()!()
  await new Promise(setImmediate)
  admission.resolve()
  await closing
  expect(world.bld).not.toHaveBeenCalled()
})

it('serves only the owner’s own devices and calls only real push services', async () => {
  secrets.clear()
  secrets.set('COCKPIT_PUSH_KEY', newKey())
  const { received } = await pushService()
  const { world, from, owner } = await cockpit()
  const { subscription } = phone('mine')
  const { endpoint } = subscription
  const strangers = [
    from({ device: 'Laptop', login: 'other@example.com', address: '100.64.0.2' }),
    from({ device: 'Server', login: 'owner@example.com', address: '100.64.0.9' }),
    from(undefined),
  ]
  for (const stranger of strangers) {
    await expect(actions.state({ endpoint }, stranger)).rejects.toThrow(/./)
    await expect(actions.subscribe({ subscription, replaces: null }, stranger)).rejects.toThrow(/./)
    await expect(actions.unsubscribe({ endpoint }, stranger)).rejects.toThrow(/./)
    await expect(actions.test({ endpoint }, stranger)).rejects.toThrow(/./)
  }
  const agent = from(owner.device, 'agent')
  await expect(actions.subscribe({ subscription, replaces: null }, agent)).rejects.toThrow(
    'Only the owner',
  )
  for (const elsewhere of [
    'http://web.push.apple.com/x',
    'https://127.0.0.1/x',
    'https://web.push.apple.com.example.com/x',
    'https://web.push.apple.com:8443/x',
    'https://user@web.push.apple.com/x',
    'https://push.apple.com@example.com/x',
  ])
    await expect(
      actions.subscribe(
        { subscription: { ...subscription, endpoint: elsewhere }, replaces: null },
        owner,
      ),
    ).rejects.toThrow('push service')

  await actions.subscribe({ subscription, replaces: null }, owner)
  expect(await actions.test({ endpoint }, owner)).toEqual({ sent: true })
  world.devices = ['100.64.0.3']
  const other = from({ device: 'New', login: 'owner@example.com', address: '100.64.0.3' })
  await expect(actions.test({ endpoint }, other)).rejects.toThrow('does not list this device')
  expect(received).toHaveLength(1)
  expect(received[0].headers.topic).toBe('test')
  await actions.unsubscribe({ endpoint }, other)
  expect(await actions.state({ endpoint }, other)).toMatchObject({ on: false, waits: null })
})

async function switchedOn(asks: ReturnType<typeof ask>[]) {
  secrets.clear()
  const push = await pushService()
  const at = await cockpit()
  const mine = phone('mine')
  at.world.asks = asks
  await actions.state({ endpoint: null }, at.owner)
  await actions.subscribe({ subscription: mine.subscription, replaces: null }, at.owner)
  await at.look()
  const messages = () => push.received.map(({ body }) => mine.read(body))
  const lookUntil = (sent: number) =>
    until(async () => {
      await at.look()
      return push.received.length === sent
    })
  return { ...push, ...at, mine, messages, lookUntil }
}

it('shows only a known push refusal code, not other service response text', async () => {
  const { answers, mine, owner } = await switchedOn([])
  const { endpoint } = mine.subscription
  answers.status = 400
  answers.body = JSON.stringify({ reason: 'BadWebPushTopic', endpoint })
  expect(await actions.test({ endpoint }, owner)).toEqual({
    sent: false,
    reason: 'The push service refused it (400: BadWebPushTopic). Try again later.',
  })
  for (const reason of [endpoint, 'X'.repeat(41), 'Token123']) {
    answers.body = JSON.stringify({ reason })
    expect(await actions.test({ endpoint }, owner)).toEqual({
      sent: false,
      reason: 'The push service refused it (400). Try again later.',
    })
  }
})

it('looks at once for a new question, and holds the next one over a restart', async () => {
  const { stopped, glance: next, look: later, ...at } = await switchedOn([ask('q-old')])
  const loud = () => at.messages().flatMap(({ count, quiet }) => (quiet ? [] : [count]))
  at.world.asks = [ask('q-1'), ...at.world.asks]
  await next(3000)
  await until(() => loud().length === 1)
  await at.restart()
  at.world.asks = [ask('q-2'), ...at.world.asks]
  await next(groupedForMs - 1)
  const looks = stopped.mock.calls.length
  await next(1)
  expect(stopped.mock.calls.length).toBeGreaterThan(looks)
  await until(() => later().then(() => loud().at(-1) === 3))
})

it('sends what came up while a push was on its way as soon as that is over', async () => {
  const { answers, glance: next, received, world } = await switchedOn([ask('q-old')])
  const push = Promise.withResolvers<void>()
  answers.held = push.promise
  world.asks = [ask('q-1')]
  await next(groupedForMs)
  world.asks = [ask('q-2')]
  await next(groupedForMs)
  push.resolve()
  await vi.waitFor(() => next(0).then(() => expect(received).toHaveLength(2)), 5000)
})

it('still buzzes for what a failed push held when another question goes away', async () => {
  const { world, answers, notices, messages, lookUntil } = await switchedOn([ask('q-old')])
  answers.status = 503
  answers.body = JSON.stringify({ reason: 'BadWebPushTopic', token: 'Private123' })
  world.asks = [ask('q-new', { place: 'garden' }), ask('q-old')]
  await lookUntil(1)
  await until(() => notices.length === 1)
  expect(notices).toEqual([
    'Cockpit notification: The push service refused it (503: BadWebPushTopic). Try again later.',
  ])
  answers.status = 201
  world.asks = [ask('q-new', { place: 'garden' })]
  await lookUntil(2)
  expect(messages()[1]).toMatchObject({ title: 'Garden needs an answer', quiet: false })
})

it('buzzes once when the push service takes a message but its answer is lost', async () => {
  const { world, answers, notices, messages, lookUntil, look: next } = await switchedOn([])
  answers.isCut = true
  world.asks = [ask('q-new')]
  await lookUntil(1)
  await until(() => notices.length === 1)
  await lookUntil(2)
  await until(() => notices.length === 2)
  await next()
  expect(messages().map(({ quiet }) => quiet)).toEqual([false, true])
})

it('shows a device as off once its address is no longer listed, and replaces its old endpoint', async () => {
  const { world, from, mine, received, notices, lookUntil } = await switchedOn([])
  world.devices = ['100.64.0.3']
  const moved = from({ device: 'Phone', login: 'owner@example.com', address: '100.64.0.3' })
  const { endpoint } = mine.subscription
  expect(await actions.state({ endpoint }, moved)).toMatchObject({ on: false, waits: null })
  const { subscription } = phone('again')
  await actions.subscribe({ subscription, replaces: endpoint }, moved)
  world.asks = [ask('q-new')]
  await lookUntil(1)
  expect(received[0].path).toBe('/again')
  expect(notices).toEqual([])
})

it('tells the push service nothing by the size of a message', async () => {
  const { world, received, lookUntil } = await switchedOn([])
  world.asks = [ask('q-new')]
  await lookUntil(1)
  world.asks = [ask('q-new'), ask('q-2', { place: 'garden' })]
  await lookUntil(2)
  expect(received[1].body.length).toBe(received[0].body.length)
})

it('names its own secret when the push key is malformed', async () => {
  const { owner } = await cockpit()
  secrets.set('COCKPIT_PUSH_KEY', 'abc')
  await expect(actions.state({ endpoint: null }, owner)).rejects.toThrow(
    /^COCKPIT_PUSH_KEY: .* Delete its secret/,
  )
})

it('sends nothing more for a card that comes back when the push service will never take it', async () => {
  const { world, answers, messages, look: next, lookUntil } = await switchedOn([])
  answers.status = 400
  world.asks = [moveAsk('tried')]
  await lookUntil(1)
  world.asks = []
  await lookUntil(2)
  world.asks = [moveAsk('tried')]
  await next()
  await next()
  world.asks = []
  await next()
  expect(messages().map(({ quiet }) => quiet)).toEqual([false, true])
})

it('still buzzes for a card a failed push held when that card went away and came back', async () => {
  const { world, answers, notices, messages, lookUntil } = await switchedOn([])
  answers.status = 503
  world.asks = [moveAsk('tried')]
  await lookUntil(1)
  await until(() => notices.length === 1)
  answers.status = 201
  world.asks = []
  await lookUntil(2)
  world.asks = [moveAsk('tried')]
  await lookUntil(3)
  expect(messages().map(({ quiet }) => quiet)).toEqual([false, true, false])
})
