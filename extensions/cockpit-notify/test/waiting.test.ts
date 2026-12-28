import { createModels } from '@earendil-works/pi-ai'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { expect, it, onTestFinished } from 'vitest'
import { context } from '../../../server/harness.ts'
import type { ServerLane } from '../../cockpit/api.ts'
import type { Freshness } from '../../cockpit/refs.ts'
import { lane } from '../../cockpit/test/fixtures.ts'
import type { CockpitInboxService } from '../../cockpit-inbox/api.ts'
import { ask, moveAsk } from '../../cockpit-inbox/test/fixtures.ts'
import type { Stopped } from '../../cockpit-lane/api.ts'
import { stuckLanes } from '../../cockpit-models/stuck.ts'
import { emptyWatch, follow, groupedForMs, readWaiting } from '../waiting.ts'

type Open = Awaited<ReturnType<CockpitInboxService['open']>>
const fresh: Freshness = { state: 'fresh', at: 1 }
const down: Freshness = { state: 'unavailable', reason: 'It did not answer.' }
const titles = new Map([
  ['garden', 'Garden'],
  ['tools', 'Tools'],
])

function world() {
  const now = {
    asks: [] as Open['list']['asks'],
    unread: [] as Open['list']['unread'],
    ledger: [] as string[],
    unreadable: [] as string[],
    onBoard: {} as Record<string, string>,
    ledgerIs: fresh,
    hostIs: fresh,
    lanes: [lane('l-1', { state: 'waiting' })] as unknown as ServerLane[],
    stopped: { state: 'no' } as Stopped,
    checking: undefined as true | undefined,
    at: 1_000_000,
  }
  let watch = emptyWatch()
  let reading: Awaited<ReturnType<typeof readWaiting>>
  const step = async (forMs = groupedForMs) => {
    now.at += forMs
    reading = await readWaiting(
      {
        places: async () =>
          [...titles].map(([id, title]) => ({
            id,
            title,
            color: '#7341ce',
            lanes: [id],
            prototypes: [],
          })),
        lanes: async (place) => ({
          lanes: place === 'tools' ? now.lanes : [lane('l-main') as unknown as ServerLane],
          main: { state: 'set', lane: place === 'tools' ? 'l-1' : 'l-main', reason: '' },
          hosts: [{ host: 'box', freshness: now.hostIs }],
        }),
      },
      {
        open: async () => ({
          list: {
            asks: now.asks,
            said: [],
            unread: now.unread,
            freshness: now.ledgerIs,
            checking: now.checking,
          },
          ledger: { ...now, qids: now.ledger, freshness: now.ledgerIs },
        }),
      },
      {
        stopped: async (place) => (place === 'garden' ? now.stopped : { state: 'no' }),
      },
      now.at,
    )
    const next = follow(structuredClone(watch), reading, titles, now.at)
    ;({ watch } = next)
    if (next.send?.quiet === false) watch.buzzedAt = now.at
    return next.send
  }
  return { now, step, read: () => reading }
}

it('stays quiet about what waited already, buzzes at once for the first new one, and groups those that follow', async () => {
  const { now, step } = world()
  now.asks = [ask('q-old')]
  now.ledger = ['q-old']
  expect(await step()).toBeNull()
  expect(await step()).toBeNull()

  now.asks = [ask('q-2', { place: 'garden' }), ask('q-old')]
  now.ledger = ['q-2', 'q-old']
  expect(await step()).toMatchObject({ count: 2, quiet: false })
  now.asks = [ask('q-3', { place: null, lane: 'secret-lane' }), ...now.asks]
  now.ledger.push('q-3')
  expect(await step(groupedForMs - 1)).toBeNull()
  expect(await step(1)).toMatchObject({
    title: '3 things need you: Garden, Tools',
    count: 3,
    quiet: false,
    path: '/?waits=all',
  })
  now.asks = [ask('p-1', { permission: { refusedAt: 9 } as never }), ...now.asks]
  expect(await step(1)).toMatchObject({ count: 4, quiet: false })
  expect(await step()).toBeNull()

  now.asks = [ask('q-old', { approval: { categories: ['spending'], action: 'Buy a can' } })]
  expect(await step()).toMatchObject({ title: 'Tools needs an approval', count: 1, quiet: true })
  now.asks = []
  expect(await step()).toMatchObject({ title: 'Nothing needs you', count: 0, quiet: true })
  expect(await step()).toBeNull()
})

it('buzzes for a new to-do, never for one from before it first looked', async () => {
  const { now, step } = world()
  await step()
  now.asks = [ask('t-1', { todo: 'r', at: 5 })]
  expect(await step()).toBeNull()
  now.asks = [ask('t-2', { todo: 'r' })]
  expect(await step()).toMatchObject({ title: 'Tools needs an answer', quiet: false })
})

it('neither clears nor repeats while the ledger, a host or a chat cannot be read', async () => {
  const { now, step } = world()
  await step()
  const inLedger = ask('q-ledger')
  const inTerminal = ask('q-terminal', { laneId: 'l-1', delivery: 'terminal' })
  now.asks = [inLedger, inTerminal]
  now.ledger = ['q-ledger']
  expect(await step()).toMatchObject({ count: 2, quiet: false })

  Object.assign(now, { asks: [inTerminal], ledger: [], ledgerIs: down })
  expect(await step()).toBeNull()
  Object.assign(now, { asks: [inLedger], ledger: ['q-ledger'], ledgerIs: fresh, hostIs: down })
  expect(await step()).toBeNull()
  Object.assign(now, {
    hostIs: fresh,
    unread: [{ place: 'tools', laneId: 'l-1', reason: 'Its chat cannot be read.' }],
  })
  expect(await step()).toBeNull()
  Object.assign(now, { asks: [inLedger, inTerminal], unread: [] })
  expect(await step()).toBeNull()
  expect(await step()).toBeNull()
  now.asks = [inLedger]
  expect(await step()).toMatchObject({ count: 1, quiet: true })
})

it("buzzes once for an Ultimate's question, however often that Ultimate restarts", async () => {
  const { now, step } = world()
  await step()
  const laneId = 'ultimate:tools'
  const asked = ask('u-1', { laneId, lane: '@ultimate' })
  now.lanes = [lane(laneId, { state: 'waiting' })] as unknown as ServerLane[]
  now.asks = [asked]
  expect(await step()).toMatchObject({ title: 'Tools needs an answer', count: 1, quiet: false })

  const unread = [{ place: 'tools', laneId, reason: 'It is restarting.' }]
  for (const during of [{ unread }, { unread, asks: [] }, { unread: [], asks: [asked] }]) {
    Object.assign(now, during)
    expect(await step()).toBeNull()
    expect(await step()).toBeNull()
  }
  Object.assign(now, { asks: [ask('q-same', { laneId })], onBoard: { 'q-same': 'u-1' } })
  expect(await step()).toMatchObject({ count: 1, quiet: true })
  now.asks = [asked]
  expect(await step()).toMatchObject({ count: 1, quiet: true })
  now.asks = []
  expect(await step()).toMatchObject({ title: 'Nothing needs you', quiet: true })
})

it('tells once of a question it cannot read, and a new one in that lane again', async () => {
  const { now, step } = world()
  await step()
  now.unread = [{ place: 'tools', laneId: 'l-1', reason: 'Look in its terminal.' }]
  expect(await step()).toMatchObject({ title: 'Tools needs an answer', quiet: false })
  now.unread = []
  now.asks = [ask('q-1', { laneId: 'l-1', at: now.at - 5000, delivery: 'terminal' })]
  const sameQuestionNowReadable = await step()
  expect(sameQuestionNowReadable).toMatchObject({ quiet: true, count: 1 })
  now.asks = [ask('q-2', { laneId: 'l-1', delivery: 'terminal' })]
  expect(await step()).toMatchObject({ quiet: false, count: 1 })
})

it.each([
  ['rests', { state: 'idle' }, {}, ['closes', 'rings']],
  ['rests while the list is checked', { state: 'idle' }, { checking: true }, ['closes', 'rings']],
  [
    'cannot be told, though the Inbox still names it,',
    { state: 'unknown' },
    {},
    ['nothing', 'nothing'],
  ],
  ['is on a silent computer', { state: 'idle' }, { hostIs: down }, ['nothing', 'nothing']],
])('waits, %s and waits again, and its chat cannot be read', async (_, seen, more, expected) => {
  const { now, step } = world()
  const heard = async () => {
    const [sent, repeated] = [await step(), await step()]
    expect(repeated).toBeNull()
    return sent ? (sent.quiet ? 'closes' : 'rings') : 'nothing'
  }
  await step()
  const waits = now.lanes
  now.unread = [{ place: 'tools', laneId: 'l-1', reason: 'Its chat cannot be read.' }]
  expect(await heard()).toBe('rings')
  Object.assign(now, { lanes: [lane('l-1', seen as never)], ...more })
  const between = await heard()
  Object.assign(now, { lanes: waits, hostIs: fresh, checking: undefined })
  expect([between, await heard()]).toEqual(expected)
})

it('tells once of a card without words that turns out to be the question of its chat', async () => {
  const { now, step } = world()
  await step()
  const permission = { mayBeQuestion: true, refusedAt: null } as never
  now.asks = [ask('permission:box:1', { laneId: 'l-1', permission })]
  expect(await step()).toMatchObject({ title: 'Tools needs an answer', quiet: false })
  expect(await step()).toBeNull()
  now.asks = [ask('q-1', { laneId: 'l-1', delivery: 'terminal' })]
  expect((await step())?.quiet).not.toBe(false)
})

it.each([
  ['the same session', ['s1', 's1', 's1'], [true, false, false]],
  ['another session', ['s1', 's2', 's2'], [true, true, false]],
  ['no session for one look', ['s1', '', 's1', '', 's2'], [true, false, false, false, true]],
  ['a line stored without a session', ['', 's1', 's2'], [true, false, true]],
  ['a session two lanes have', ['s1', 's2 unsure', 's2'], [true, false, true]],
  ['a silent computer', ['s1', 's2 silent', 's1'], [true, false, false]],
  [
    'a /clear whose card rang',
    ['s1', 's1 card s2', 's1', 's2', 's3'],
    [true, true, false, false, true],
  ],
  ['a /clear, a card of another', ['s1', 's1 card s9', 's2'], [true, true, true]],
  ['a /clear whose card was held back', ['s1', 's1 held s2', 's2'], [true, false, true]],
  ['a card that moves along', ['s1 own', 's2 own', 's2', 's3'], [true, false, false, true]],
])('rings once for each wait of a lane it cannot read: %s', async (_, looks, expected) => {
  const { now, step } = world()
  const permission = { mayBeQuestion: true, refusedAt: null } as never
  const own = ask('permission:box:1', { laneId: 'l-1', permission })
  const line = { place: 'tools', laneId: 'l-1', reason: 'Its chat cannot be read.' }
  const rang: boolean[] = []
  await step()
  for (const [claudeSession, does, of] of looks.map((look) => look.split(' '))) {
    const seen = { claudeSession, isSessionUnsure: does === 'unsure' }
    now.lanes = [{ ...lane('l-1', { state: 'waiting' }), ...seen } as unknown as ServerLane]
    now.hostIs = does === 'silent' ? down : fresh
    now.unread = does === 'own' ? [] : [line]
    now.asks = of ? [{ ...chatCard('2', 10_000), chat: `box:${of}:` }] : does === 'own' ? [own] : []
    rang.push((await step(does === 'held' ? 1 : undefined))?.quiet === false)
  }
  expect(rang).toEqual(expected)
})

it.each([
  ['its own words, at once', 0, -5000, false],
  ['its own words after a silence', 70_000, -5000, false],
  ['its own words after a long silence', 7_200_000, -5000, false],
  ['another question after a silence', 70_000, 60_000, true],
  ['another question after a long silence', 7_200_000, 60_000, true],
  ['another question without a silence', 0, 14_000, true],
  ['another question within 10 seconds', 0, 9000, false],
  ['a question without a time', 0, Number.NaN, true],
  ['the card for an account switch', 0, 14_000, false, 'answer' as const],
])('after a line that rang, for %s', async (_, silentMs, askedMs, isLoud, move?) => {
  const { now, step } = world()
  await step()
  now.unread = [{ place: 'tools', laneId: 'l-1', reason: 'Its chat cannot be read.' }]
  expect(await step()).toMatchObject({ quiet: false })
  const about = { laneId: 'l-1', at: now.at + askedMs || 0, delivery: 'terminal' as const }
  Object.assign(now, { unread: [], hostIs: down })
  expect(silentMs ? await step(silentMs) : null).toBeNull()
  Object.assign(now, { hostIs: fresh, asks: [move ? moveAsk(move, about) : ask('q-1', about)] })
  const rang = [(await step())?.quiet === false, (await step())?.quiet === false]
  now.hostIs = down
  rang.push((await step(70_000))?.quiet === false)
  now.hostIs = fresh
  rang.push((await step())?.quiet === false)
  expect(rang).toEqual([isLoud, false, false, false])
})

it('tells again of a lane that rested after a card without words became a line', async () => {
  const { now, step } = world()
  await step()
  const waits = now.lanes
  const permission = { mayBeQuestion: true, refusedAt: null } as never
  now.asks = [ask('permission:box:1', { laneId: 'l-1', permission })]
  expect(await step()).toMatchObject({ quiet: false })
  now.asks = []
  now.unread = [{ place: 'tools', laneId: 'l-1', reason: 'Its chat cannot be read.' }]
  expect(await step()).toBeNull()
  now.lanes = [lane('l-1', { state: 'idle' })] as unknown as ServerLane[]
  expect(await step()).toMatchObject({ count: 0, quiet: true })
  now.lanes = waits
  expect(await step()).toMatchObject({ count: 1, quiet: false })
})

it('tells of each later request of a lane whose card without words it told of', async () => {
  const card = (id: string, more: object = {}) =>
    ask(`permission:box:${id}`, {
      laneId: 'l-1',
      permission: { refusedAt: null, ...more } as never,
    })
  const wordless = (id: string) => card(id, { mayBeQuestion: true })
  const { now, step } = world()
  await step()
  now.asks = [wordless('1')]
  expect(await step()).toMatchObject({ quiet: false, count: 1 })
  now.asks = [wordless('1'), card('9')]
  expect(await step()).toMatchObject({ quiet: false, count: 2 })
  now.asks = [wordless('1')]
  expect(await step()).toMatchObject({ quiet: true, count: 1 })
  now.asks = [wordless('2')]
  expect(await step()).toMatchObject({ quiet: false, count: 1 })
  now.asks = [card('9')]
  expect(await step()).toMatchObject({ quiet: false, count: 1 })
})

it('tells of a main lane that stopped on an error, and not of an answer on its way', async () => {
  const { now, step } = world()
  await step()
  now.asks = [ask('q-sending', { delivery: 'pending' })]
  now.ledger = ['q-sending']
  now.stopped = { state: 'stopped', laneId: 'l-main', at: 5, ranOut: false }
  expect(await step()).toMatchObject({ title: 'Garden stopped on an error', count: 1 })
  now.stopped = { state: 'unknown' }
  expect(await step()).toBeNull()
  now.stopped = { state: 'no' }
  expect(await step()).toMatchObject({ count: 0 })
  now.stopped = { state: 'ended', laneId: 'l-long-gone', at: 6 }
  expect(await step()).toBeNull()
  now.stopped = { state: 'ended', laneId: 'l-main', at: 7 }
  expect(await step()).toMatchObject({ title: 'Garden’s main lane has ended', quiet: false })
})

it('counts a card it cannot read, and still clears the ones that were answered', async () => {
  const { now, step } = world()
  await step()
  now.unreadable = ['q-broken']
  now.asks = [ask('q-good')]
  now.ledger = ['q-good']
  expect(await step()).toMatchObject({ count: 2, quiet: false })
  now.asks = []
  now.ledger = []
  expect(await step()).toMatchObject({ title: 'A lane needs an answer', count: 1, quiet: true })
  expect(await step()).toBeNull()
  now.unreadable = []
  expect(await step()).toMatchObject({ count: 0 })
})

it('corrects the count the page put on the icon when what waited at the start is answered', async () => {
  const { now, step } = world()
  now.asks = [ask('q-1'), ask('q-2')]
  now.ledger = ['q-1', 'q-2']
  expect(await step()).toBeNull()
  expect(await step()).toBeNull()
  now.asks = []
  now.ledger = []
  expect(await step()).toMatchObject({ count: 0, quiet: true })
})

it('keeps the exact words of what may approve, and the subject of an approval', async () => {
  const { now, step, read } = world()
  const [asked] = ask('q').questions
  const questions = [{ ...asked, question: 'Run rm **/*.jpg.\n\nMay `rm **/*.jpg` run?' }]
  now.asks = [
    ask('q-1', { questions, asksApproval: true }),
    ask('q-2', { questions, mayApprove: true }),
    ask('q-3', { questions }),
  ]
  await step()
  expect([...read().askers.values()].map(({ text }) => text)).toEqual([
    questions[0].question,
    'May `rm **/*.jpg` run?',
    'May rm /*.jpg run?',
  ])
  expect(read().items.map(({ kind }) => kind)).toEqual(['approval', 'answer', 'answer'])
})

it('leaves out the stars around bold words, but not those of a terminal question', async () => {
  const { now, step, read } = world()
  const title = '**Shared version**: does everything work as before?'
  const questions = [{ ...ask('q').questions[0], question: title }]
  const app = { port: 4900, conversation: 42 }
  now.asks = [
    ask('q-1', { questions, app, mayApprove: true }),
    ask('q-2', { questions, mayApprove: true }),
  ]
  await step()
  const plain = 'Shared version: does everything work as before?'
  expect([...read().askers.values()].map(({ text }) => text)).toEqual([plain, title])
})

it('buzzes on time after the clock went back', async () => {
  const { now, step } = world()
  await step()
  now.asks = [ask('q-1')]
  expect(await step()).toMatchObject({ count: 1, quiet: false })
  now.asks = [ask('q-2'), ask('q-1')]
  expect(await step(-3_600_000)).toMatchObject({ count: 2, quiet: false })
})

it('buzzes for a question it cannot show beside a card for an account switch, unless that card is about it', async () => {
  const unread = [{ place: 'tools', laneId: 'l-1', reason: 'Its question cannot be read.' }]
  const alerts = async (state: 'answer' | 'tried') => {
    const { now, step } = world()
    await step()
    now.asks = [moveAsk(state)]
    expect(await step()).toMatchObject({ count: 1, quiet: false })
    now.unread = unread
    return await step()
  }
  expect(await alerts('tried')).toMatchObject({ count: 2, quiet: false })
  expect(await alerts('answer')).toBeNull()
})

it('buzzes once for each reason a lane stays, however often its card comes and goes, until it moved', async () => {
  const models = { models: createModels(), registry: createRegistry() }
  const harness = await Harness.open(new MemoryStorage(), models, context)
  onTestFinished(() => harness.close(context))
  await harness.root(context)
  const { now, step } = world()
  await step()
  const buzzes = async (state: string, reason: string, next: string | null) => {
    const progress = { state, reason, asked: 1 }
    const bed = { name: 'bed', agent: 'claude', account: 'moss', progress, next }
    const box = { host: 'box', claude: 'rose', lanes: [bed] }
    const read = { state: 'read', revision: 7, accounts: { claude: [] }, hosts: [box] }
    const restarted = stuckLanes(() => harness)
    await restarted.follow(read as never)
    now.asks = (await restarted.list()).map((move) => ask(move.id, { at: move.at, move }))
    const sent = await step()
    return sent ? (sent.quiet ? 'quiet' : 'buzz') : 'nothing'
  }
  const idle = () => buzzes('asked', 'none', 'card')
  const working = () => buzzes('finishing', 'working', null)
  const turns = [await idle(), await working(), await idle(), await working(), await idle()]
  expect(turns).toEqual(['buzz', 'quiet', 'nothing', 'nothing', 'nothing'])
  expect([await buzzes('answer', 'typed', 'card'), await idle()]).toEqual(['buzz', 'nothing'])
  expect(await buzzes('moved', 'handed_over', null)).toBe('quiet')
  expect(await idle()).toBe('buzz')
})

it('buzzes for questions, approvals and permissions as before beside a card of the same lane', async () => {
  const asks = [
    ask('q-1', { laneId: 'l-1' }),
    ask('q-2', { laneId: 'l-1', approval: { categories: ['spending'], action: 'Buy a can' } }),
    ask('q-3', { laneId: 'l-1', permission: { refusedAt: null } as never }),
  ]
  const alerts = async (...cards: (typeof asks)[number][]) => {
    const { now, step } = world()
    now.asks = cards
    await step()
    const quiet: unknown[] = []
    for (const each of [...asks, ...asks]) {
      now.asks = [each, ...cards]
      quiet.push((await step())?.quiet)
    }
    return quiet
  }
  const alone = await alerts()
  expect(alone).toEqual(Array.from(alone, () => false))
  expect(await alerts(moveAsk('tried'))).toEqual(alone)
})

it('sends nothing when only a told card comes or goes beside a question, and closes when nothing is left', async () => {
  const { now, step } = world()
  await step()
  const sent = async (...asks: (typeof now)['asks']) => {
    now.asks = asks
    return (await step())?.count
  }
  const [question, card] = [ask('q-1'), moveAsk('tried')]
  expect([await sent(question, card), await sent(question), await sent(question, card)]).toEqual([
    2,
    undefined,
    undefined,
  ])
  expect([await sent(card), await sent()]).toEqual([1, 0])
})

it('says the new number when a question is answered as a told card comes back', async () => {
  const { now, step } = world()
  await step()
  const [first, second, card] = [ask('q-1'), ask('q-2'), moveAsk('tried')]
  const sent = async (...asks: (typeof now)['asks']) => {
    now.asks = asks
    return (await step())?.count
  }
  expect(await sent(first, second, card)).toBe(3)
  expect(await sent(first, second)).toBeUndefined()
  expect(await sent(second, card)).toBe(2)
})

it('alerts once that an account is nearly used up, without its name', async () => {
  const { now, step } = world()
  await step()
  const { move } = moveAsk('tried')
  now.asks = [moveAsk('tried', { place: null, move: { ...move!, weekEnds: now.at } })]
  expect(await step()).toMatchObject({ title: 'A Claude account is nearly used up', quiet: false })
  expect(await step()).toBeNull()
})

it('never forgets a card for an account switch that is still open, however many there are', async () => {
  const { now, step } = world()
  await step()
  now.asks = Array.from({ length: 120 }, (_, at) => moveAsk('tried', { qid: `switch:box:${at}` }))
  expect(await step()).toMatchObject({ count: 120, quiet: false })
  expect(await step()).toBeNull()
})

it('buzzes for a card without words beside a question by mail, but not when it may be a question kept from before', async () => {
  const { now, step } = world()
  await step()
  const about = { laneId: 'l-1' }
  const wordless = ask('permission:box:1', {
    ...about,
    permission: { mayBeQuestion: true, refusedAt: null } as never,
  })
  const mailed = ask('box:mail:1', about)
  now.ledger = [mailed.qid]
  now.asks = [mailed]
  expect(await step()).toMatchObject({ quiet: false, count: 1 })
  now.asks = [mailed, wordless]
  expect(await step()).toMatchObject({ quiet: false, count: 2 })
  now.asks = []
  await step()

  const question = ask('q-1', { ...about, delivery: 'terminal' })
  now.ledger = [question.qid]
  now.asks = [question]
  expect(await step()).toMatchObject({ quiet: false, count: 1 })
  now.ledgerIs = down
  now.ledger = []
  now.asks = [wordless]
  expect(await step()).toBeNull()
  now.ledgerIs = fresh
  now.ledger = [question.qid]
  now.asks = [question]
  expect(await step()).toBeNull()
})

it('buzzes once for a permission request after it said that the lane waits, but not for the question behind that', async () => {
  const { now, step } = world()
  await step()
  const line = { place: 'tools', laneId: 'l-1', reason: 'Its question cannot be read.' }
  const waits = async () => {
    Object.assign(now, { asks: [], unread: [line] })
    return await step()
  }
  const shows = async (item: ReturnType<typeof ask>) => {
    Object.assign(now, { asks: [item], unread: [] })
    return await step()
  }
  const request = (id: string) =>
    ask(`permission:box:${id}`, { laneId: 'l-1', permission: { refusedAt: null } as never })
  expect(await waits()).toMatchObject({ quiet: false })
  const itsQuestion = ask('q-1', { laneId: 'l-1', at: now.at - 5000, delivery: 'terminal' })
  expect(await shows(itsQuestion)).toMatchObject({
    title: 'Tools needs an answer',
    quiet: true,
  })
  Object.assign(now, { asks: [] })
  await step()
  expect(await waits()).toMatchObject({ quiet: false })
  const asked = { title: 'Tools needs an approval', count: 1, quiet: false }
  expect(await shows(request('1'))).toMatchObject(asked)
  expect(await shows(request('1'))).toBeNull()
  expect(await waits()).toBeNull()
  expect(await shows(request('1'))).toBeNull()
  expect(await shows(request('2'))).toMatchObject(asked)
})

const chatCard = (id: string, at: number) =>
  ask(`permission:box:${id}`, {
    place: null,
    at,
    chat: 'box:s1:',
    permission: { refusedAt: null } as never,
  })
it.each([
  ['its own question', 9_000, true],
  ['a question opened after the card', 10_001, false],
  ['a question without a time', 0, false],
])('stays quiet only for %s where a card without a project rang', async (_, at, isQuiet) => {
  const { now, step } = world()
  await step()
  now.asks = [chatCard('1', 10_000)]
  expect(await step()).toMatchObject({ quiet: false })
  now.asks = [ask('box:s1:toolu_1', { laneId: 'l-1', at, delivery: 'terminal' })]
  expect(await step()).toMatchObject({ quiet: isQuiet })
})

it('buzzes for a permission request that stood in its lane without words before, also when that card moved there', async () => {
  const { now, step } = world()
  await step()
  const inLane = (more: object) =>
    ask('permission:box:1', { laneId: 'l-1', permission: { refusedAt: null, ...more } as never })
  now.asks = [chatCard('1', 10_000)]
  expect(await step()).toMatchObject({ quiet: false })
  now.asks = [inLane({ mayBeQuestion: true })]
  expect(await step()).toMatchObject({ quiet: true })
  now.asks = [inLane({})]
  expect(await step()).toMatchObject({ title: 'Tools needs an approval', quiet: false })
})

it.each([
  ['its own question', 10_000, 9_500, true],
  ['a question opened after it', 10_000, 3_610_000, false],
  ['a question from long before it', 3_610_000, 10_000, false],
  ['a question when neither has a time', 0, 0, false],
])('after a card without words in its lane, for %s', async (_, cardAt, at, isQuiet) => {
  const { now, step } = world()
  await step()
  const permission = { refusedAt: null, mayBeQuestion: true } as never
  now.asks = [ask('permission:box:1', { laneId: 'l-1', at: cardAt, permission })]
  expect(await step()).toMatchObject({ quiet: false })
  now.asks = [ask('box:s1:toolu_1', { laneId: 'l-1', at, delivery: 'terminal' })]
  expect(await step()).toMatchObject({ quiet: isQuiet })
})

it.each([
  ['its own question', 9_500, false],
  ['a different question', 3_610_000, true],
])(
  'remembers a card without words behind the line that its lane cannot be read, for %s',
  async (_, at, isLoud) => {
    const { now, step } = world()
    await step()
    const permission = { refusedAt: null, mayBeQuestion: true } as never
    now.asks = [ask('permission:box:1', { laneId: 'l-1', at: 10_000, permission })]
    expect(await step()).toMatchObject({ quiet: false })
    now.asks = []
    now.unread = [{ place: 'tools', laneId: 'l-1', reason: 'It cannot be read.' }]
    await step()
    await step()
    now.unread = []
    now.asks = [ask('box:s1:toolu_1', { laneId: 'l-1', at, delivery: 'terminal' })]
    expect((await step())?.quiet === false).toBe(isLoud)
  },
)

it.each([
  ['a card opened after it', 9_000_000, true],
  ['the card that was behind it', 1_020_000, false],
  ['a card without a time', Number.NaN, true],
])(
  'after the line that a lane cannot be read and a silence of two hours, for %s',
  async (_, at, isLoud) => {
    const { now, step } = world()
    await step()
    now.unread = [{ place: 'tools', laneId: 'l-1', reason: 'It cannot be read.' }]
    expect(await step()).toMatchObject({ quiet: false })
    Object.assign(now, { hostIs: down, unread: [] })
    expect(await step(7_200_000)).toBeNull()
    const card = (more: object) =>
      ask('permission:box:1', {
        laneId: 'l-1',
        at,
        permission: { refusedAt: null, ...more } as never,
      })
    Object.assign(now, { hostIs: fresh, asks: [card({ mayBeQuestion: true })] })
    expect((await step())?.quiet === false).toBe(isLoud)
    for (let look = 0; look < 20; look++) expect((await step())?.quiet).not.toBe(false)
    now.asks = [card({})]
    expect(await step()).toMatchObject({ title: 'Tools needs an approval', quiet: false })
  },
)
