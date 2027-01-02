import { createModels } from '@earendil-works/pi-ai'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import type { ActionContext } from '../../../server/actions.ts'
import { until } from '../../../test/helpers.ts'
import { context } from '../../../server/harness.ts'
import { keepAnswered } from '../kept.ts'
import type { Answered, Ask } from '../refs.ts'
import { ask as shownAsk } from './fixtures.ts'
import { expect, it, vi } from 'vitest'
import type { PlaceSetting, ServerLane } from '../../cockpit/api.ts'
import { lane } from '../../cockpit/test/fixtures.ts'
import { replies as scanReplies } from '../../cockpit-confirm/replies.ts'
import { actorOf } from '../../../lib/actor.ts'
import { createAnswerer, createPreparer, messages, parseAnswer } from '../answer.ts'
import {
  createLedgerMemory,
  createReader,
  createTerminalReader,
  pageFreshness,
  placed,
  readHosts,
  withTerminals,
} from '../asks.ts'
import { withMoves } from '../move.shared.ts'
import { withPickers } from '../terminal.shared.ts'
import { decodeCards, readCards, readAnswered, readPicture } from '../ledger.ts'
import type { Ledger } from '../ledger.ts'
import { actions } from '../server.ts'
import { withUltimates } from '../ultimates.ts'
import type { CockpitLaneService, UltimateAsk, Waiting } from '../../cockpit-lane/api.ts'

const served = vi.hoisted(() => ({ ledger: vi.fn<Ledger>() }))
vi.mock('../ledger.ts', async (original) => ({
  ...(await original<typeof import('../ledger.ts')>()),
  ledgerAt: () => served.ledger,
}))

const hash = '1'.repeat(64)
const revision = 'a'.repeat(64)
const png = Buffer.from('\x89PNG\r\n\x1a\nrows', 'latin1').toString('base64')
const qid = 'box:mail-1:ask'

const card = (change: object = {}) => ({
  qid,
  host: 'box',
  lane: 'tools',
  tmux: null,
  cwd: '/work/tools',
  opened_at: '2026-01-05T10:00:00.000000Z',
  truncated: false,
  delivery: 'ready',
  revision,
  approval: null,
  comments: true,
  prototype: { id: 'garden-planner', version: null },
  questions: [
    {
      header: 'Beds',
      question: 'Which layout?',
      multiSelect: false,
      pictures: [],
      options: [
        {
          label: 'Rows',
          description: 'Easy to weed.',
          recommended: true,
          picture: { hash, type: 'image/png', size: 12, width: 390, height: 760, alt: 'Rows' },
        },
        { label: 'Squares', description: 'Fits more.', recommended: false, picture: null },
      ],
    },
  ],
  ...change,
})
const v3 = (...cards: object[]) => ({ v: 3, cards })
const v2 = {
  v: 2,
  cards: [
    {
      ...card(),
      questions: [
        {
          header: 'Beds',
          question: 'Which layout?',
          multiSelect: false,
          options: [
            { label: 'Rows', description: 'Recommended. Easy to weed.' },
            { label: 'Squares', description: 'Fits more.' },
          ],
        },
      ],
    },
  ],
}
const commentsOn: CockpitLaneService['commentsOn'] = async (_, { comments }) => comments
const scans = { ...scanReplies, commentsOn }
const ledgerOf = (replies: Record<string, unknown>) => {
  const run = vi.fn<Ledger>(async (verb) => replies[verb])
  return { run, reader: createReader(run) }
}
const answer = (change: object = {}) =>
  parseAnswer({
    qid,
    revision,
    key: '12345678-1234-4234-8234-123456789012',
    selections: [[0]],
    comments: ['Leave a path'],
    ...change,
  })
const actor = actorOf('owner@example.com')

it('refuses an answer with a picture that is not uploaded yet', () => {
  const id = `${'0'.repeat(13)}-${'a'.repeat(32)}.png`
  const notYet = /not uploaded yet, so nothing was sent/
  expect(() =>
    answer({ comments: [`Attached file: \`a.png\` (1 KB, image/png) at \`${id}\``] }),
  ).toThrow(notYet)
  expect(() => answer({ files: [[{ id, name: 'a.png' }]] })).toThrow(notYet)
})

it('says why a question takes no answer here, also for a reason it does not know', () => {
  const locked = { delivery: 'terminal', revision: null, host: 'box' }
  const whyOf = (more: object) => decodeCards(v3(card({ ...locked, ...more }))).asks[0].why
  expect(whyOf({ terminal_only: 'not_allowed' })).toMatch(/^box lets this window look, but not/)
  expect(whyOf({ terminal_only: 'from_next_year' })).toMatch(/^This takes no answer from here\./)
  for (const none of [{}, { terminal_only: null }]) expect(whyOf(none)).toBeUndefined()
})

it('reads v3 cards, and v2 cards from a ledger that is older or refuses v3', async () => {
  const [ask] = decodeCards(v3(card(), card({ qid: 'bad', opened_at: 'soon' }))).asks
  expect(ask).toMatchObject({ comments: true, prototype: { id: 'garden-planner', version: null } })
  expect(ask.questions[0].options[0]).toMatchObject({ recommended: true, picture: { hash } })
  expect(decodeCards(v3(card({ truncated: true }))).asks[0]).toMatchObject({
    delivery: 'terminal',
    revision: null,
  })

  const older = async (_verb: string, _args: string[], request?: object) =>
    request && 'v' in request && request.v === 2 ? v2 : { v: 2, error: 'invalid_request' }
  const reading = await readCards(older)
  expect(reading).toMatchObject({ version: 2, asks: [{ comments: false, prototype: null }] })
  expect(reading.asks[0].questions[0].options[0]).toEqual({
    label: 'Rows',
    description: 'Easy to weed.',
    recommended: true,
    picture: null,
  })
})

it('keeps the last questions as stale when a read fails, and has none before the first', async () => {
  let now = 0
  let reply: unknown = { v: 9 }
  const reader = createReader(
    async () => reply,
    () => now,
  )
  expect(await reader.shared()).toMatchObject({ asks: [], freshness: { state: 'unavailable' } })
  reply = v3(card())
  expect((await reader.shared()).asks).toEqual([])
  now = 15_000
  expect(await reader.shared()).toMatchObject({ freshness: { state: 'fresh', at: 15_000 } })
  now = 30_000
  reply = { v: 9 }
  expect(await reader.shared()).toMatchObject({
    asks: [{ qid }],
    freshness: { state: 'stale', at: 15_000 },
  })
})

it('stays fresh beside a card it cannot read, names that card, and tells the page', async () => {
  const { reader } = ledgerOf({ cards: v3(card(), card({ qid: 'bad', questions: [] })) })
  const { asks, freshness, unreadable } = await reader.shared()
  expect(asks).toHaveLength(1)
  expect(freshness.state).toBe('fresh')
  expect(unreadable).toEqual(['bad'])
  expect(pageFreshness(freshness, unreadable)).toMatchObject({
    state: 'stale',
    reason: '1 more cannot be shown here. Answer in the lane that asked.',
  })
})

it('sends one confirmed answer, shares a repeat of the same key and refuses a changed question', async () => {
  const { run, reader } = ledgerOf({
    cards: v3(card()),
    answer: { v: 2, decision: 'accepted' },
    'close-key': { closed: true },
  })
  const send = createAnswerer(run, reader, scans)
  const both = await Promise.all([send(answer(), actor), send(answer(), actor)])
  expect(both).toEqual([{ sent: true }, { sent: true }])
  const sent = run.mock.calls.filter(([verb]) => verb === 'answer')
  expect(sent).toHaveLength(1)
  expect(sent[0][2]).toEqual({ v: 3, ...answer(), actor, confirmed: true })

  expect(await send(answer({ revision: 'b'.repeat(64) }), actor)).toEqual({
    sent: false,
    message: messages.changed,
    newKey: true,
  })
  expect(await send(answer({ selections: [[2]] }), actor)).toMatchObject({
    message: messages.invalidChoice,
  })
  expect(await send(answer({ selections: [[]], comments: [null] }), actor)).toMatchObject({
    message: messages.invalidChoice,
  })
  expect(run.mock.calls.filter(([verb]) => verb === 'answer')).toHaveLength(1)
  expect(() => answer({ comments: ['x'.repeat(8001)] })).toThrow('form')
  expect(() => actorOf(undefined)).toThrow('signed in')
})

it('sends own words where no choice fits, and never for an approval', async () => {
  const words = answer({ selections: [[]], comments: ['I have one already'] })
  const plain = ledgerOf({ cards: v3(card()), answer: { v: 2, decision: 'accepted' } })
  expect(await createAnswerer(plain.run, plain.reader, scans)(words, actor)).toEqual({ sent: true })
  const approval = ledgerOf({
    cards: v3(card({ approval: { categories: ['deploy'], action: 'Deploy it' } })),
  })
  expect(await createAnswerer(approval.run, approval.reader, scans)(words, actor)).toMatchObject({
    message: messages.invalidChoice,
  })
})

it('sends a picture as the line its lane can open, and none with an approval or a failed copy', async () => {
  const file = { id: `1760000000000-${'b'.repeat(32)}.png`, name: 'bed.png' }
  const alone = answer({ selections: [[]], comments: [null], files: [[file]] })
  const line = `Attached file: \`bed.png\` (1 KB, image/png) at \`/there/${file.id}\``
  const copied = vi.fn<typeof commentsOn>(async () => [line])
  const from = { ...scans, commentsOn: copied }
  const accepted = { v: 2, decision: 'accepted' }
  const plain = ledgerOf({ cards: v3(card()), answer: accepted })
  expect(await createAnswerer(plain.run, plain.reader, from)(alone, actor)).toEqual({ sent: true })
  expect(copied).toHaveBeenCalledWith(card().host, { comments: [null], files: [[file]] })
  expect(plain.run.mock.calls.at(-1)![2]).toMatchObject({ comments: [line] })

  const asked = card({ approval: { categories: ['deploy'], action: 'Deploy it' } })
  const approval = ledgerOf({ cards: v3(asked), answer: accepted })
  const chosen = { ...alone, selections: [[0]] }
  expect(await createAnswerer(approval.run, approval.reader, from)(chosen, actor)).toMatchObject({
    message: messages.noPictures,
  })
  expect(copied).toHaveBeenCalledTimes(1)

  copied.mockRejectedValue(new Error('The files could not be copied to box.'))
  const failed = ledgerOf({ cards: v3(card()), answer: accepted })
  expect(await createAnswerer(failed.run, failed.reader, from)(alone, actor)).toEqual({
    sent: false,
    message: 'The files could not be copied to box.',
  })
  expect(failed.run.mock.calls.map(([verb]) => verb)).not.toContain('answer')
})

it('hides a secret in what a question shows, and still sends the choice the ledger knows', async () => {
  const secret = 'API_KEY=banana'
  const option = { label: secret, description: secret, recommended: false, picture: null }
  const [question] = card().questions
  const asked = card({
    approval: { categories: ['spending'], action: secret },
    questions: [{ ...question, header: secret, question: secret, options: [option, option] }],
  })
  const { run, reader } = ledgerOf({
    cards: v3(asked),
    answer: { v: 2, decision: 'accepted' },
  })
  const { asks } = await reader.shared()
  const shown = placed(asks[0], [])
  expect(JSON.stringify(shown)).not.toContain('banana')
  expect(shown).toMatchObject({ qid, revision, questions: [{ options: [{}, {}] }] })
  expect(asks[0].questions[0].options[1].label).toBe(secret)
  const second = answer({ selections: [[1]] })
  expect(await createAnswerer(run, reader, scans)(second, actor)).toEqual({ sent: true })
  expect(run).toHaveBeenLastCalledWith('answer', [], { v: 3, ...second, actor, confirmed: true })
})

it('counts a hidden secret no shorter than an answer carries it', async () => {
  const secret = `-----BEGIN PRIVATE KEY-----\n${'abcd\n'.repeat(40)}-----END PRIVATE KEY-----`
  const [question] = card().questions
  const { reader } = ledgerOf({
    cards: v3(card({ questions: [{ ...question, question: secret }] })),
  })
  const shown = placed((await reader.shared()).asks[0], [])
  const sent = (text: string) =>
    Buffer.byteLength(JSON.stringify(text.replaceAll('\n', '\n      ')))
  expect(shown.questions[0].question).not.toContain('abcd')
  expect(shown.hiddenBytes).toBeGreaterThanOrEqual(sent(secret) - sent(shown.questions[0].question))
})

it('replays a lost answer after the question left the list, and explains a refusal', async () => {
  const accepted = ledgerOf({ cards: v3(), answer: { v: 2, decision: 'accepted' } })
  expect(await createAnswerer(accepted.run, accepted.reader, scans)(answer(), actor)).toEqual({
    sent: true,
  })
  for (const [reply, message] of [
    [{ error: 'forbidden' }, messages.forbidden.message],
    [{ decision: 'refused', code: 'host_unavailable' }, messages.delegationOff('bld answers on')],
    [
      {
        decision: 'refused',
        code: 'already_settled',
        settlement: { route: 'terminal', reason: 'cancelled' },
      },
      messages.withdrawn.message,
    ],
  ] as const) {
    const { run, reader } = ledgerOf({ cards: v3(card()), answer: reply })
    expect(await createAnswerer(run, reader, scans)(answer(), actor)).toMatchObject({ message })
  }
  const old = ledgerOf({ cards: v2 })
  expect(await createAnswerer(old.run, old.reader, scans)(answer(), actor)).toMatchObject({
    message: messages.noComments,
  })
})

it('says an answer was sent when it was recorded just before the ledger timed out', async () => {
  const run = vi.fn<Ledger>(async (verb) => {
    if (verb === 'answer') throw new Error('The question ledger took too long. Try again.')
    return verb === 'cards' ? v3(card()) : { v: 2, ...outcome }
  })
  let outcome: object = { admission: 'admitted' }
  const send = createAnswerer(run, createReader(run), scans)
  expect(await send(answer(), actor)).toEqual({ sent: true })
  expect(run).toHaveBeenLastCalledWith('close-key', [actor, answer().key])
  expect(run.mock.calls.filter(([verb]) => verb === 'answer')).toHaveLength(1)

  const notRecorded = { sent: false, message: messages.unrecorded, newKey: true }
  outcome = { admission: 'not_admitted', closed: true }
  expect(await send(answer(), actor)).toEqual(notRecorded)
  for (outcome of [{ admission: 'not_admitted' }, { error: 'unavailable' }])
    expect(await send(answer(), actor)).toEqual({
      sent: false,
      message: messages.unconfirmed,
      lost: true,
    })
  const closed = ledgerOf({ cards: v3(card()), answer: { v: 2, error: 'key_closed' } })
  expect(await createAnswerer(closed.run, closed.reader, scans)(answer(), actor)).toEqual(
    notRecorded,
  )
})

it('says after a refused try what became of its key, for every word of the ledger', async () => {
  const tried = async (error: string, closing: object) => {
    const { run, reader } = ledgerOf({ cards: v3(card()), answer: { error }, 'close-key': closing })
    return await createAnswerer(run, reader, scans)(answer(), actor)
  }
  for (const word of ['capacity', 'forbidden', 'invalid_request', 'unknown_qid']) {
    expect(await tried(word, { admission: 'admitted' })).toEqual({ sent: true })
    const { onlyThisTry, ...told } = { onlyThisTry: false, ...(await tried(word, {})) }
    expect(onlyThisTry).toBe(true)
    expect(await tried(word, { closed: true })).toEqual(told)
  }
  expect(await tried('key_conflict', {})).toEqual({ sent: false, message: messages.conflict })
})

it('asks what became of the key also for a refusal it makes itself or does not know', async () => {
  const [changed, unlisted] = [{ revision: 'b'.repeat(64) }, { selections: [[2]] }]
  const tried = async (change: object, closing: object) => {
    const reply = { decision: 'refused', code: 'new_word' }
    const { run, reader } = ledgerOf({ cards: v3(card()), answer: reply, 'close-key': closing })
    return await createAnswerer(run, reader, scans)(answer(change), actor)
  }
  for (const [change, message] of [
    [changed, messages.changed],
    [unlisted, messages.invalidChoice],
    [{}, messages.rejected],
  ] as const) {
    const said = typeof message === 'string' ? { message } : message
    const told = { sent: false, ...said, newKey: true }
    expect(await tried(change, { admission: 'admitted' })).toEqual({ sent: true })
    expect(await tried(change, { closed: true })).toEqual(told)
    expect(await tried(change, {})).toEqual({ ...told, onlyThisTry: true })
  }
})

it('names why a scan cannot be prepared, with and without the claim that nothing was sent', async () => {
  for (const [reply, reason] of [
    [{ code: 'confirm_broken' }, 'The scan setup on box needs repair.'],
    [{ error: 'forbidden' }, messages.forbidden.reason],
  ] as const) {
    const { run, reader } = ledgerOf({ cards: v3(card()), confirm: reply })
    const told = await createPreparer(run, reader, scanReplies)(answer(), actor)
    expect(told).toMatchObject({ message: expect.stringMatching(/nothing was sent/i), reason })
  }
  expect(messages.forbidden.reason).not.toMatch(/nothing was sent/i)
})

it('closes a key only for a check after a send, and never while its answer is taken', async () => {
  const [taken, looked] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let admission = 'not_admitted'
  served.ledger.mockImplementation(async (verb) => {
    if (verb === 'cards') return v3(card())
    if (verb === 'state') return { v: 2, state: 'open' }
    if (verb === 'close-key') return { v: 2, admission: 'not_admitted', closed: true }
    const found = { v: 2, admission, decision: 'accepted' }
    await (verb === 'answer' ? taken : looked).promise
    if (verb === 'answer') admission = 'admitted'
    return found
  })
  const { comments: _, ...given } = answer()
  const cockpit = { admit: async () => {}, setting: async () => undefined }
  const pickerOutcome = vi.fn<CockpitLaneService['pickerOutcome']>(async () => 'unknown')
  const host = { need: () => ({ ...cockpit, ...scans, pickerOutcome }), userHome: '/nowhere' }
  const ctx = { host, device: { login: 'owner@example.com' } } as unknown as ActionContext
  const asked = { qid, key: given.key }
  const running = actions.answer({ ...given, comments: [null] }, ctx)
  const during = actions.outcome({ ...asked, close: true }, ctx)
  const isAsked = (verb: string) => served.ledger.mock.calls.some(([each]) => each === verb)
  await until(() => isAsked('answer') && isAsked('admission'))
  taken.resolve()
  expect(await running).toEqual({ sent: true })
  looked.resolve()
  expect((await during).answer).toBe('unknown')
  expect((await actions.outcome(asked, ctx)).answer).toBe('sent')
  admission = 'not_admitted'
  expect((await actions.outcome(asked, ctx)).answer).toBe('unknown')
  expect(isAsked('close-key')).toBe(false)
  expect((await actions.outcome({ ...asked, close: true }, ctx)).answer).toBe('not_sent')
  const inTerminal = 'far:11111111-2222-4333-8444-555555555555:toolu_1'
  await actions.outcome({ ...asked, qid: inTerminal }, ctx)
  await actions.outcome({ ...asked, qid: inTerminal, close: true }, ctx)
  expect(pickerOutcome.mock.calls).toEqual([
    [given.key, undefined],
    [given.key, actor],
  ])
})

it('offers no Send on a question it only keeps, also when nothing says its computer is off', async () => {
  served.ledger.mockImplementation(async () => ({ v: 3, cards: [] }))
  const session = '11111111-2222-4333-8444-555555555555'
  const questions = [{ header: '', question: 'Which bed?', multiSelect: false, options: [] }]
  const asking = { qid: `far:${session}:t1`, host: 'far', lane: 'orchard', at: 1, questions }
  const orchard = { id: 'l-2', host: 'far', name: 'orchard', lead: 'claude', state: 'waiting' }
  const freshness = { state: 'stale', at: 1, reason: 'The lane feed did not answer.' }
  const picker = { host: 'far', lane: 'l-2', session, prompt: 'p', revision, questions }
  const services = {
    admit: async () => {},
    setting: async () => undefined,
    places: async () => [{ id: 'garden', title: 'Garden', lanes: [] }],
    lanes: async () => ({ lanes: [orchard], hosts: [{ host: 'far', freshness }] }),
    waiting: async () => [{ laneId: 'l-2', asking, kept: 'It cannot be read.' }],
    strays: async () => [],
    questions: async () => ({ asks: [] }),
    asked: async () => ({ asked: [], unread: [] }),
    pickers: async () => [picker],
    needed: async () => false,
    ...scans,
  }
  const host = { need: () => services, want: () => undefined, userHome: '/nowhere' }
  const ctx = { host } as unknown as ActionContext
  await actions.asks(null, ctx)
  await until(async () => (await actions.asks(null, ctx)).asks.length === 1)
  expect((await actions.asks(null, ctx)).asks).toMatchObject([
    { qid: asking.qid, delivery: 'terminal', revision: null },
  ])
})

it('gives a picture only for a hash an open question names, and only of its own type', async () => {
  const { asks } = decodeCards(v3(card()))
  const ledger = (data: string): Ledger => vi.fn<Ledger>(async () => ({ v: 3, data }))
  const good = ledger(png)
  expect(await readPicture(good, asks, qid, hash)).toEqual({ mimeType: 'image/png', data: png })
  await expect(readPicture(good, asks, qid, '2'.repeat(64))).rejects.toThrow('No open question')
  await expect(readPicture(good, asks, 'box:mail-2:ask', hash)).rejects.toThrow('No open question')
  expect(good).toHaveBeenCalledOnce()
  const drawing = Buffer.from('<svg onload="alert(1)"/>').toString('base64')
  await expect(readPicture(ledger(drawing), asks, qid, hash)).rejects.toThrow('not the type')
})

it('ties a question to a lane only when exactly one fits on its own host', () => {
  const server = (id: string, change: Partial<ServerLane>): ServerLane => ({
    ...lane(id),
    tmux: null,
    thread: null,
    port: null,
    ended: null,
    ...change,
  })
  const tools: PlaceSetting = {
    id: 'tools',
    title: 'Tools',
    color: '#2f7d5b',
    lanes: ['tools', 'ultimate-tools'],
    prototypes: [],
  }
  const lanes = [
    server('l-1', { name: 'lane-tools' }),
    server('l-2', { name: 'lane-tools', host: 'laptop' }),
    server('ultimate:tools', { name: '@ultimate', lead: 'ultimate' }),
  ]
  const [ask] = decodeCards(v3(card())).asks
  const tie = (change: object, on = lanes) =>
    (({ project, laneId, lead }) => [project, laneId, lead])(
      placed({ ...ask, ...change }, [{ place: tools, lanes: on }]),
    )
  expect(tie({})).toEqual(['Tools', 'l-1', 'claude'])
  const codex = server('l-3', { name: 'tools', lead: 'codex' })
  expect(tie({}, [codex])[1]).toBeUndefined()
  expect(tie({}, [...lanes, codex])).toEqual(['Tools', 'l-1', 'claude'])
  expect(tie({ askedBy: codex.id }, [codex])[1]).toBeUndefined()
  expect(tie({ lane: 'ultimate-tools' })).toEqual(['Tools', 'ultimate:tools', 'ultimate'])
  expect(tie({}, [...lanes, server('l-3', { name: 'tools' })])).toEqual([
    'Tools',
    undefined,
    'claude',
  ])
  expect(tie({ lane: 'orchard' })).toEqual([undefined, undefined, null])
  expect(tie(decodeCards(v3(card({ lane_id: 'l-2' }))).asks[0])).toEqual(['Tools', undefined, null])
  expect(
    tie({ lane: 'orchard', tmux: 'shed' }, [
      server('l-4', { tmux: { socket: 'default', session: 'shed' } }),
    ]),
  ).toEqual(['Tools', 'l-4', 'claude'])
})

it('adds a question open only in a terminal, once, and names the lanes whose question is missing', () => {
  const asking = {
    qid: 'far:session:call',
    host: 'far',
    lane: 'shed',
    at: 1,
    questions: [{ header: '', question: 'Which gate?', multiSelect: false, options: [] }],
  }
  const waiting = [
    {
      place: 'garden',
      title: 'Garden',
      lanes: [
        { laneId: 'l-1', asking },
        { laneId: 'l-2', reason: 'It cannot be read.' },
      ],
    },
  ]
  const both = withTerminals([], waiting)
  expect(both).toMatchObject({
    asks: [
      { qid: asking.qid, place: 'garden', project: 'Garden', laneId: 'l-1', delivery: 'terminal' },
    ],
    unread: [{ place: 'garden', laneId: 'l-2', reason: 'It cannot be read.' }],
  })
  const known = [{ ...both.asks[0], laneId: 'l-2' }]
  expect(withTerminals(known, waiting)).toEqual({ asks: known, unread: [] })
  const remembered = createLedgerMemory()
  const [{ place, title }] = waiting
  const kept = [{ place, title, lanes: [{ laneId: 'l-1', asking, kept: 'far is silent.' }] }]
  expect(remembered([], kept)).toEqual(kept)
  const asBefore = [{ place, title, lanes: [{ laneId: 'l-1', reason: 'far is silent.' }] }]
  expect(remembered([asking.qid], kept)).toEqual(asBefore)
  expect(remembered([], [])).toEqual([])
  expect(remembered([], kept)).toEqual(asBefore)
})

it('sends a lane it cannot read apart when that lane shows something else, but not beside its terminal question', () => {
  const line = { laneId: 'l-2', reason: 'far does not answer.', cannotRead: 'far' }
  const permission = { id: '01P', at: 5, tool: 'Bash', fields: [] } as never
  const request = { laneId: 'l-2', lane: 'shed', host: 'far', permission }
  const told = (known: string | undefined, ...lanes: Waiting[]) => {
    const asks = known ? [{ qid: known, laneId: 'l-2', at: 1 } as Ask] : []
    const { unread, behind } = withTerminals(asks, [{ place: 'garden', title: 'Garden', lanes }])
    return [unread, behind]
  }
  const behind = [{ place: 'garden', ...line }]
  expect(told('far:mail:1', line)).toEqual([[], behind])
  expect(told(undefined, request, line)).toEqual([[], behind])
  expect(told('far:11111111-2222-4333-8444-555555555555:t1', line)).toEqual([[], undefined])
})

it('shows a request whose lane is in no list, unless its question is there already', () => {
  const session = '11111111-2222-4333-8444-555555555555'
  const permission = { id: '01P', at: 5, tool: 'Bash', fields: [], onlyThere: 'Not here.' } as never
  const stray = { host: 'box', session, permission }
  const { asks } = withTerminals([], [], [stray])
  expect(asks).toMatchObject([{ place: null, host: 'box', delivery: 'terminal', permission }])
  const wordless = { ...stray, permission: { id: '01Q', at: 5, tool: 'terminal' } as never }
  const [known] = decodeCards(v3(card({ qid: `box:${session}:toolu_1` }))).asks.map((each) =>
    placed(each, []),
  )
  expect(withTerminals([known], [], [wordless]).asks).toEqual([known])
  expect(withTerminals([], [], [wordless]).asks).toHaveLength(1)
  const asking = { ...known, lane: 'shed', questions: [] }
  const chats = [{ place: 'garden', title: 'Garden', lanes: [{ laneId: 'l-1', asking }] }]
  expect(withTerminals([], chats, [wordless]).asks).toMatchObject([{ qid: known.qid }])
})

it('knows of no request without a project while a list of lanes was never read', () => {
  const on = (host: string, state: 'fresh' | 'stale' | 'unavailable') => ({
    host,
    freshness: { state, at: 1, reason: 'It failed.' },
  })
  const first = { hosts: [on('box', 'unavailable'), on('far', 'stale')] }
  expect([...readHosts([first])]).toEqual(['far'])
  expect([...readHosts([first, { hosts: [] }])]).toEqual([])
})

it('takes an answer to a terminal question only while its session holds exactly that one', async () => {
  const session = '11111111-2222-4333-8444-555555555555'
  const inTerminal = card({
    qid: `box:${session}:toolu_1`,
    delivery: 'terminal_only',
    revision: null,
  })
  const [ask] = decodeCards(v3(inTerminal)).asks.map((each) => placed(each, []))
  const option = { label: 'Rows', description: 'Easy to weed.' }
  const question = {
    header: 'Beds',
    question: 'Which layout?',
    multiSelect: false,
    options: [option],
  }
  const open = { host: 'box', session, prompt: 'p1', revision, questions: [question] }
  const [ready] = withPickers([ask], [open])
  expect(ready).toMatchObject({ place: null, delivery: 'ready', revision, mayApprove: true })
  expect(ready.comments).toBe(true)
  const otherWords = { ...open, questions: [{ ...question, question: 'Which shed?' }] }
  for (const other of [{ ...open, host: 'far' }, { ...open, session: 'other' }, otherWords])
    expect(withPickers([ask], [other])).toEqual([ask])
  const why = 'It has a quotation mark in it.'
  const [kept] = withPickers([ask], [{ ...open, questions: [], onlyThere: why }])
  expect(kept).toEqual({ ...ask, why })
})

it('never holds up the questions for a first or an old reading of the terminals', async () => {
  let now = 0
  const read = createTerminalReader(() => now)
  const found = [
    { place: 'tools', title: 'Tools', lanes: [{ laneId: 'l-1', reason: 'Look in its terminal.' }] },
  ]
  const slow = Promise.withResolvers<typeof found>()
  expect(await read(() => slow.promise)).toMatchObject({ terminals: [], checking: true })
  slow.resolve(found)
  await slow.promise
  await Promise.resolve()
  expect(await read(async () => found)).toEqual({ terminals: found })
  now = 5 * 60_000
  const old = await read(() => new Promise(() => {}))
  expect(old).toEqual({ terminals: found, oldSince: 0, checking: true })
})

const boardAsk = (change: Partial<UltimateAsk> = {}): UltimateAsk => ({
  qid: 'board.ask:garden:3',
  revision,
  place: 'garden',
  laneId: 'ultimate:garden',
  lane: '@ultimate',
  at: 5,
  address: { port: 4900, conversation: 42, message: 3 },
  pictures: [],
  questions: [
    {
      body: 'The beds are dug.',
      question: 'Which layout?',
      multiSelect: false,
      options: [
        { label: 'Rows', description: '', recommended: true },
        { label: 'Squares', description: '', recommended: false },
      ],
    },
  ],
  ...change,
})
const said = {
  laneId: 'l-1',
  lane: 'tools',
  host: 'box',
  lead: 'claude' as const,
  at: 4,
  since: 0,
  text: 'Shall I water it?',
}
const readOf = (change: object = {}) => ({
  place: 'garden',
  title: 'Garden',
  host: 'box',
  questions: { asks: [boardAsk()] },
  chats: { asked: [said], unread: [] },
  ...change,
})

it('adds the questions of an Ultimate to an empty ledger, and what lanes asked in words', () => {
  const merged = withUltimates({ asks: [], unread: [] }, [readOf()])
  expect(merged).toMatchObject({
    asks: [{ qid: 'board.ask:garden:3', delivery: 'ready', host: 'box', approval: null }],
    said: [{ place: 'garden', laneId: 'l-1' }],
    unread: [],
  })
  expect(
    withUltimates({ asks: [], unread: [] }, [
      readOf({ questions: { asks: [boardAsk({ mayApprove: true })] } }),
    ]).asks,
  ).toMatchObject([{ delivery: 'ready', mayApprove: true, project: 'Garden' }])
  const linked = withUltimates({ asks: [], unread: [] }, [
    readOf({
      questions: { asks: [boardAsk({ why: 'It could be an approval.' })], reason: 'It stopped.' },
    }),
  ])
  expect(linked).toMatchObject({
    asks: [{ delivery: 'chat', revision: null, why: 'It could be an approval.' }],
    unread: [
      {
        laneId: 'ultimate:garden',
        reason: 'Garden: newer questions may be missing.',
        detail: 'It stopped.',
      },
    ],
  })
  const address = boardAsk().address
  expect(linked.asks[0].app).toEqual(address)
  expect(
    withUltimates({ asks: [], unread: [] }, [readOf({ app: 'https://garden.example.com' })]).asks[0]
      .app,
  ).toEqual({ ...address, origin: 'https://garden.example.com' })
})

it('counts a question once that the ledger has too, and a lane with a card once', () => {
  const [ask] = decodeCards(v3(card())).asks
  const [question] = ask.questions
  const inLedger = {
    ...placed(ask, []),
    place: 'garden',
    lane: 'ultimate-garden',
    laneId: 'l-1',
    questions: [
      {
        ...question,
        question: 'The beds are dug.\n\nWhich layout?',
        options: question.options.map((option) => ({ ...option, description: '' })),
      },
    ],
  }
  const { asks, said: words } = withUltimates({ asks: [inLedger], unread: [] }, [readOf()])
  expect(asks.map((item) => item.qid)).toEqual([qid])
  expect(words).toEqual([])
  const about = (body: string) => [
    { ...inLedger.questions[0], question: `${body}\n\nWhich layout?` },
  ]
  for (const other of [
    { ...inLedger, questions: about('The pond is full.') },
    { ...inLedger, lane: 'shed' },
  ])
    expect(withUltimates({ asks: [other], unread: [] }, [readOf()]).asks).toHaveLength(2)
})

it('does not ask again in chat what the same turn asked on a card, answered or not', async () => {
  const { reader } = ledgerOf({ cards: v3(card()) })
  const askOfLane = placed((await reader.fresh()).asks[0], [])
  const at = 1_000_000_000
  const read = readOf()
  const inChat = (when: number, since = at - 1) => ({
    ...read,
    questions: { asks: [] },
    chats: {
      asked: [
        {
          laneId: 'l-1',
          lane: 'shed',
          host: 'box',
          lead: 'claude' as const,
          at: when,
          since,
          text: 'Which?',
        },
      ],
      unread: [],
    },
  })
  const lastCards = new Map<string, number>()
  const onCard = { ...askOfLane, place: 'garden', laneId: 'l-1', at }
  expect(withUltimates({ asks: [onCard], unread: [] }, [inChat(at)], lastCards).said).toEqual([])
  const answered = { asks: [], unread: [] }
  expect(withUltimates(answered, [inChat(at + 60_000)], lastCards).said).toEqual([])
  expect(withUltimates(answered, [{ ...inChat(at), place: 'b' }], lastCards).said).toHaveLength(1)
  expect(withUltimates(answered, [inChat(at + 3_600_000)], lastCards).said).toHaveLength(1)

  const after = at + 60_000
  const afterRequest = new Map<string, number>()
  const request = { ...onCard, permission: { id: '01P', tool: 'Bash' } as never }
  withUltimates({ asks: [request], unread: [] }, [inChat(at)], afterRequest)
  const laterTurn = withUltimates(answered, [inChat(after, at + 1)], lastCards).said
  const afterPermission = withUltimates(answered, [inChat(after)], afterRequest).said
  expect([laterTurn.length, afterPermission.length]).toEqual([1, 1])
})

it('reads the answers the ledger kept, and names a ledger that keeps none', async () => {
  const sent = {
    qid,
    host: 'box',
    lane: 'shed',
    at: '2026-12-22T10:00:00Z',
    answers: [
      { question: 'Which layout?', selected: ['Rows'], other: '', notes: 'Leave a path' },
      { question: 'Which tree?', selected: [], other: 'No tree' },
    ],
  }
  const [read] = await readAnswered(async () => ({ v: 1, answered: [sent] }))
  expect(read).toMatchObject({
    ask: { qid, lane: 'shed', questions: [{ options: [{ label: 'Rows' }] }, { options: [] }] },
    picks: [[0], []],
    comments: ['Leave a path', 'No tree'],
    sentAt: Date.parse(sent.at),
  })
  await expect(readAnswered(async () => ({ v: 2, error: 'invalid_request' }))).rejects.toThrow(
    'Update it on this host',
  )
})

it('keeps answers an Ultimate no longer lists, newest first', async () => {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  try {
    const given = (id: string, sentAt: number) => ({
      ask: { ...shownAsk('q'), qid: id },
      picks: [[0]],
      comments: [''],
      sentAt,
    })
    const shown = async (...read: Answered[]) =>
      (await keepAnswered(harness, read)).map(({ ask }) => ask.qid)
    expect(await shown(given('q-1', 1), given('q-2', 2))).toEqual(['q-2', 'q-1'])
    expect(await shown(given('q-3', 3))).toEqual(['q-3', 'q-2', 'q-1'])
    expect(await shown()).toEqual(['q-3', 'q-2', 'q-1'])
  } finally {
    await harness.close(context)
  }
})

it('raises no second card for a lane whose open question has one, but does for another reason', () => {
  const nothing = { tmux: null, thread: null, port: null, ended: null }
  const place = { id: 'tools', title: 'Tools', color: '', lanes: [], prototypes: [] }
  const places = [{ place, lanes: [{ ...lane('tools'), ...nothing }] }]
  const words = {
    title: '{lane} can’t move',
    words: '',
    help: null,
    run: null,
    asked: null,
    askAgain: null,
  }
  const stuck = { ...words, id: 'switch:box:tools:fern', host: 'box', name: 'tools', at: 1 }
  const shown = (state: 'answer' | 'tried', asks = [shownAsk('q', { laneId: 'tools' })]) =>
    withMoves(asks, [{ ...stuck, state, cause: state }], places, placed).map(({ qid: id }) => id)
  expect(shown('answer')).toEqual(['q'])
  expect(shown('tried')).toEqual(['q', stuck.id])
  expect(shown('answer', [])).toEqual([stuck.id])
})
