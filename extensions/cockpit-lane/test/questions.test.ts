import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { createModels } from '@earendil-works/pi-ai'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost, removeTemps, temp, until } from '../../../test/helpers.ts'
import { asksApproval, couldApprove } from '../approval.ts'
import { approvesNothing, reasons, todoAsked } from '../board.ts'
import { boardQuestions, said } from '../questions.ts'
import type { Json } from '../records.ts'
import { sender } from '../sends.ts'
import { findUltimate } from '../ultimate.ts'
import type { UltimateLead } from '../ultimate.ts'
import type { BoardRead } from '../works.ts'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).toReversed()) await close()
  await removeTemps()
})

const key = '11111111-2222-4333-8444-555555555555'
const otherKey = '99999999-2222-4333-8444-555555555555'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
).toString('base64')

const layout = {
  text: 'Which layout?',
  kind: 'choice',
  ref: 'layout',
  options: [
    { label: 'Rows', detail: 'Easy to weed.', recommended: true },
    { label: 'Squares', preview: 'ab\ncd' },
  ],
}
const ask = (id: number, change: Json = {}): Json => ({
  id,
  from: 42,
  to: 'user',
  text: 'The beds are dug.',
  at: id * 10,
  reply: true,
  state: 'delivered',
  questions: [layout],
  ...change,
})

async function garden(...messages: Json[]) {
  const behaviour = {
    hangUp: false,
    takes: true,
    scans: false,
    picture: png as string | undefined,
    name: undefined as string | undefined,
    now: 5,
  }
  const posts: Json[] = []
  const take = ({ messageId, answers, note, text }: Json) => {
    const open = messages.find(({ id }) => id === messageId)!
    if (open.state !== 'delivered') return false
    open.state = 'answered'
    messages.push({
      id: 900,
      from: 'user',
      to: 42,
      re: messageId,
      text,
      state: 'delivered',
      ...(answers ? { response: { answers, ...(note ? { note } : {}) } } : {}),
    })
    return true
  }
  const server = createServer(async (request, response) => {
    if (request.method === 'GET') {
      if (!behaviour.picture) return
      const content = [{ type: 'image', mimeType: 'image/png', data: behaviour.picture }]
      response.end(
        JSON.stringify({ entries: [{ id: 7, model: [{ role: 'toolResult', content }] }] }),
      )
      return
    }
    let body = ''
    for await (const part of request) body += String(part)
    const { args } = JSON.parse(body) as { args: Json }
    posts.push(args)
    const taken = behaviour.takes && take(args)
    if (behaviour.hangUp) response.destroy()
    else if (taken) response.end(JSON.stringify({ result: { id: 900 } }))
    else response.writeHead(500).end(JSON.stringify({ error: 'These questions are closed' }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  const { port } = server.address() as AddressInfo
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  cleanups.push(() => harness.close(context))
  const userHome = await temp()
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/tailscale.json'),
    JSON.stringify({ ports: { '/srv/garden': { port: 8443 } } }),
  )
  const host = createTestExtensionHost({ userHome, harness: () => harness })
  const lead: UltimateLead = { state: 'found', port, root: '/srv/garden', pid: 1, conversation: 42 }
  let board: (() => BoardRead | { state: 'unavailable'; reason: string }) | undefined
  const sends = sender(() => harness)
  const { questions, answered, picture, answer, finish, outcome } = boardQuestions({
    works: {
      board: async () =>
        board?.() ?? {
          state: 'read',
          messages: structuredClone(messages),
          todos: messages.filter(({ isTodo }) => isTodo),
          nameOf: (id) => ({ title: behaviour.name ?? `Chat ${id}`, feature: null }),
          resting: 1,
          latestAt: 1,
        },
    },
    leadOf: async (_, place) => (place === 'garden' ? lead : undefined),
    senderOf: () => sends,
    submit: async () => ({ state: 'sent' }),
    commentsFor: async (_, { comments }) => comments,
    scansNeeded: async () => behaviour.scans,
    now: () => behaviour.now,
  })
  const list = async () => await questions(host, 'garden')
  const listAnswered = async () => (await answered(host, 'garden')).answered
  const first = async () => {
    await until(async () => !(await list()).checking)
    return (await list()).asks[0]
  }
  return {
    behaviour,
    finish: async (qid: string, revision: string) => await finish(host, qid, revision),
    list,
    listAnswered,
    messages,
    outcome: async (qid: string, sent?: string) => await outcome(host, qid, sent),
    picture: async (qid: string, hash: string) => await picture(host, qid, hash),
    port,
    posts,
    reads: (next: typeof board) => {
      board = next
    },
    first,
    stop: async () => await new Promise((resolve) => server.close(resolve)),
    send: async (
      { qid, revision }: { qid: string; revision: string },
      selections = [[0]],
      comments: (string | null)[] = [null],
      sent = key,
    ) => await answer(host, qid, revision, sent, { selections, comments }),
  }
}

it('lists what each chat of an Ultimate asks, with its choices and pictures', async () => {
  const { first, list, picture } = await garden(
    ask(3),
    ask(4, {
      from: 500,
      questions: undefined,
      text: 'What should the shed be called?',
      images: { entry: 7, count: 1 },
    }),
    ask(5, { state: 'answered' }),
    ask(6, { state: 'dismissed', closed: { replacedBy: 3 } }),
  )
  await first()
  const { asks } = await list()
  expect(asks).toMatchObject([
    {
      qid: 'board.ask:garden:4',
      laneId: 'ultimate:garden:500',
      lane: 'Chat 500',
      pictures: [{ mimeType: 'image/png', width: 1, height: 1 }],
      questions: [{ question: 'What should the shed be called?', options: [] }],
    },
    {
      qid: 'board.ask:garden:3',
      laneId: 'ultimate:garden',
      lane: '@ultimate',
      address: { tailnetPort: 8443, conversation: 42, message: 3 },
      questions: [
        {
          body: 'The beds are dug.',
          question: 'Which layout?',
          options: [
            { label: 'Rows', description: 'Easy to weed.', recommended: true },
            { label: 'Squares', description: '', preview: 'ab\ncd', recommended: false },
          ],
        },
      ],
    },
  ])
  expect(asks.some(({ why }) => why)).toBe(false)
  const [{ hash }] = asks[0].pictures
  expect(await picture(asks[0].qid, hash)).toEqual({ mimeType: 'image/png', data: png })
  await expect(picture(asks[0].qid, 'f'.repeat(64))).rejects.toThrow('no such picture')
  await expect(picture('board.ask:garden:5', hash)).rejects.toThrow('closed')
})

it('lists what was answered, newest first, without what scans add', async () => {
  const { behaviour, first, listAnswered, send } = await garden(
    ask(2, { state: 'answered', questions: undefined, text: 'What should the shed be called?' }),
    { id: 8, from: 'user', to: 42, re: 2, at: 80, text: 'Badger', state: 'delivered' },
    ask(3),
    ask(4, { state: 'dismissed' }),
  )
  expect(await listAnswered()).toMatchObject([
    { at: 80, answer: { selections: [[]], comments: ['Badger'] } },
  ])
  behaviour.scans = true
  await send(await first(), [[1]], ['Leave a path'])
  expect(await listAnswered()).toMatchObject([
    {
      ask: { qid: 'board.ask:garden:3', lane: '@ultimate' },
      answer: { selections: [[1]], comments: ['Leave a path'] },
    },
    { ask: { qid: 'board.ask:garden:2' } },
  ])
})

it('sends an answer once however often it is asked, in the words of the question', async () => {
  const { first, outcome, posts, send } = await garden(ask(3))
  const asked = await first()
  const both = await Promise.all([
    send(asked, [[1]], ['Leave a path']),
    send(asked, [[1]], ['Leave a path']),
  ])
  expect([...both, await send(asked, [[1]], ['Leave a path'])]).toEqual([
    { state: 'sent' },
    { state: 'sent' },
    { state: 'sent' },
  ])
  expect(posts).toEqual([
    {
      messageId: 3,
      answers: [{ question: 'Which layout?', answer: 'Squares' }],
      note: 'Leave a path',
    },
  ])
  expect(await outcome(asked.qid, key)).toEqual({ outcome: 'answered', answer: 'sent' })
  expect(await send(asked, [[0]], [null], otherKey)).toMatchObject({ state: 'refused' })
  expect(posts).toHaveLength(1)
})

it('says an answer is not confirmed when its reply is lost, and takes it at most once', async () => {
  const { behaviour, first, messages, outcome, posts, reads, send } = await garden(ask(3))
  const asked = await first()
  Object.assign(behaviour, { hangUp: true, takes: false })
  expect(await send(asked)).toEqual({ state: 'unknown', reason: said.unconfirmed })
  expect(posts).toHaveLength(1)
  messages[0].state = 'answered'
  messages.push({
    id: 9,
    from: 'user',
    re: 3,
    response: { answers: [{ question: 'Which layout?', answer: 'Rows' }] },
  })
  expect(await outcome(asked.qid, key)).toEqual({ outcome: 'answered', answer: 'sent' })
  reads(() => ({ state: 'unavailable', reason: 'It stopped.' }))
  expect(await send(asked)).toEqual({ state: 'unknown', reason: said.unconfirmed })
  reads(undefined)
  messages[1].via = { conversation: 42 }
  expect(await outcome(asked.qid, key)).toEqual({ outcome: 'answered', answer: 'unknown' })
  delete messages[1].via
  expect(await send(asked)).toEqual({ state: 'sent' })
  expect(posts).toHaveLength(1)
})

it('sends the same answer again when the board shows it never arrived', async () => {
  const { behaviour, first, posts, send } = await garden(ask(3))
  const asked = await first()
  Object.assign(behaviour, { hangUp: true, takes: false })
  expect(await send(asked)).toMatchObject({ state: 'unknown' })
  Object.assign(behaviour, { hangUp: false, takes: true })
  expect(await send(asked)).toEqual({ state: 'sent' })
  expect(await send(asked)).toEqual({ state: 'sent' })
  expect(posts).toHaveLength(2)
})

it('sends own words instead of a choice, and only the questions that were answered', async () => {
  const other = { ...layout, text: 'Which fence?', ref: 'fence' }
  const { first, posts, send } = await garden(ask(3, { questions: [layout, other] }))
  const asked = await first()
  expect(await send(asked, [[], []], [null, null])).toEqual({
    state: 'refused',
    reason: said.invalid,
  })
  expect(await send(asked, [[], []], ['Neither, plant a tree', null])).toEqual({ state: 'sent' })
  expect(posts).toEqual([
    { messageId: 3, answers: [{ question: 'Which layout?', answer: 'Neither, plant a tree' }] },
  ])
})

const pictured = (id = 3) => ask(id, { images: { entry: 7, count: 1 } })
const pngOf = (width: number, height: number) => {
  const bytes = Buffer.from(png, 'base64')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes.toString('base64')
}

it('refuses an answer when the pictures are no longer the ones shown', async () => {
  const { behaviour, first, posts, send } = await garden(pictured())
  const asked = await first()
  behaviour.picture = pngOf(2, 2)
  expect(await send(asked)).toEqual({ state: 'refused', reason: said.changed })
  expect(posts).toEqual([])
  const now = await first()
  expect(now.pictures).toMatchObject([{ width: 2 }])
  expect(await send(now)).toEqual({ state: 'sent' })
})

it('lists its questions at once while pictures are read, and offers no answer until then', async () => {
  const { behaviour, list } = await garden(ask(4), pictured())
  behaviour.picture = undefined
  expect(await list()).toMatchObject({
    checking: true,
    asks: [{ why: reasons.reading }, { qid: 'board.ask:garden:4' }],
  })
})

it.each([
  ['too large for a phone to draw', pngOf(30_000, 30_000)],
  [
    'that may move',
    Buffer.from('GIF89a\x01\0\x01\0'.padEnd(40, '\0'), 'latin1').toString('base64'),
  ],
])('never shows a picture %s', async (_, picture) => {
  const warn = vi.spyOn(console, 'warn').mockReturnValue()
  const { behaviour, first } = await garden(pictured())
  behaviour.picture = picture
  expect(await first()).toMatchObject({ why: reasons.shortened, pictures: [] })
  warn.mockRestore()
})

it('keeps one project from filling the Inbox', async () => {
  const long = (id: number, options: number) =>
    ask(id, {
      questions: [
        {
          ...layout,
          options: Array.from({ length: options }, (_, at) => ({
            label: `Bed ${at}`,
            detail: 'rows '.repeat(1000),
          })),
        },
      ],
    })
  const { list } = await garden(
    ...Array.from({ length: 12 }, (_, at) => long(at + 1, 8)),
    long(20, 28),
  )
  const reply = await list()
  expect(JSON.stringify(reply).length).toBeLessThan(400_000)
  expect(reply.asks[0]).toMatchObject({ why: reasons.shortened })
  expect(reply.asks[1].why).toBeUndefined()
  expect(reply.asks.at(-1)).toMatchObject({ why: reasons.shortened })
})

it('shows the example of a typed answer, and a chat name without hidden characters', async () => {
  const words = { text: 'Your word?', kind: 'text', placeholder: 'yes, delete the beds' }
  const { behaviour, first } = await garden(ask(3, { from: 500, questions: [words] }))
  behaviour.name = 'safe\u202e\u200b in Bank'
  expect(await first()).toMatchObject({
    lane: 'safe in Bank',
    mayApprove: true,
    questions: [{ hint: 'yes, delete the beds' }],
  })
})

it('knows an answer arrived although its reply was lost', async () => {
  const { behaviour, first, send } = await garden(ask(3))
  behaviour.hangUp = true
  expect(await send(await first())).toEqual({ state: 'sent' })
})

it('sends nothing to a question that changed, closed, or was not offered that choice', async () => {
  const { first, messages, outcome, posts, send } = await garden(ask(3))
  const asked = await first()
  expect(await send(asked, [[2]])).toEqual({ state: 'refused', reason: said.invalid })
  expect(await send(asked, [[0, 1]])).toEqual({ state: 'refused', reason: said.invalid })
  expect(await send(asked, [[]])).toEqual({ state: 'refused', reason: said.invalid })
  expect(await send({ ...asked, qid: 'board.ask:orchard:3' })).toMatchObject({ state: 'refused' })
  messages[0].text = 'The beds are gone.'
  expect(await send(asked)).toEqual({ state: 'refused', reason: said.changed })
  messages[0].state = 'dismissed'
  expect(await send(asked)).toMatchObject({ state: 'refused' })
  expect(await outcome(asked.qid, otherKey)).toEqual({ outcome: 'closed', answer: 'not_sent' })
  expect(posts).toEqual([])
})

const deployment = () =>
  ask(3, { questions: [{ text: 'Deploy it to production?', kind: 'confirm' }] })

it('answers a possible approval, marked as one, while scans are off', async () => {
  const { first, posts, send } = await garden(deployment())
  const asked = await first()
  expect(asked).toMatchObject({ mayApprove: true })
  expect(asked.why).toBeUndefined()
  expect(await send(asked)).toEqual({ state: 'sent' })
  expect(posts).toEqual([
    { messageId: 3, answers: [{ question: 'Deploy it to production?', answer: 'Yes' }] },
  ])
})

it('answers while scans are on, always saying that it approves none of the four', async () => {
  const sentence =
    'This does not approve spending, permanent deletion, contacting people or giving access, or using passwords.'
  const missed = { text: 'Ready?', kind: 'confirm' }
  for (const [message, selections, comments, sent] of [
    [
      deployment(),
      [[0]],
      ['Tonight'],
      {
        answers: [{ question: 'Deploy it to production?', answer: 'Yes' }],
        note: `Tonight\n${sentence}`,
      },
    ],
    [
      ask(3, { text: 'The next step wipes the old beds.', questions: [missed] }),
      [[0]],
      [null],
      { answers: [{ question: 'Ready?', answer: 'Yes' }], note: sentence },
    ],
    [
      ask(3, { questions: undefined, text: 'What should the shed be called?' }),
      [[]],
      ['Potting shed'],
      { text: `Potting shed\n\n${sentence}` },
    ],
  ] as const) {
    const { behaviour, first, outcome, posts, send } = await garden(message)
    const shownBefore = await first()
    behaviour.scans = true
    const picks = selections.map((picked) => [...picked])
    expect(await send(shownBefore, picks, [...comments])).toEqual({
      state: 'refused',
      reason: said.changed,
    })
    expect(posts).toEqual([])
    const asked = await first()
    expect(asked).toMatchObject({ adds: sentence })
    behaviour.hangUp = true
    expect(await send(asked, picks, [...comments])).toEqual({ state: 'sent' })
    expect(await send(asked, picks, [...comments])).toEqual({ state: 'sent' })
    expect(await outcome(asked.qid, key)).toEqual({ outcome: 'answered', answer: 'sent' })
    expect(posts).toEqual([{ messageId: 3, ...sent }])
  }
})

it('knows an answer arrived that itself ends with the sentence, sent while scans were off', async () => {
  const typed = { questions: undefined, text: 'What should the shed be called?' }
  const { behaviour, first, outcome, posts, send } = await garden(ask(3, typed))
  const asked = await first()
  behaviour.hangUp = true
  const words = [`Shed\n\n${approvesNothing}`]
  expect(await send(asked, [[]], words)).toEqual({ state: 'sent' })
  expect(await outcome(asked.qid, key)).toEqual({ outcome: 'answered', answer: 'sent' })
  expect(posts).toEqual([{ messageId: 3, text: words[0] }])
})

it('keeps a lost answer unconfirmed when scans turn on before it is sent again', async () => {
  const { behaviour, first, messages, outcome, posts, send } = await garden(ask(3))
  const asked = await first()
  Object.assign(behaviour, { hangUp: true, takes: false })
  expect(await send(asked)).toMatchObject({ state: 'unknown' })
  behaviour.scans = true
  expect(await send(asked)).toEqual({ state: 'unknown', reason: said.unconfirmed })
  messages[0].state = 'answered'
  messages.push({ id: 9, from: 'user', re: 3, response: { answers: posts[0].answers } })
  expect(await outcome(asked.qid, key)).toEqual({ outcome: 'answered', answer: 'sent' })
  expect(posts).toHaveLength(1)
})

it('links a question that plainly asks for one of the four while scans are on', async () => {
  const deletion = { text: 'Delete the customer records?', kind: 'confirm' }
  const { behaviour, first, posts, send } = await garden(ask(3, { questions: [deletion] }))
  behaviour.scans = true
  const asked = await first()
  expect(asked).toMatchObject({ why: reasons.approval })
  expect(asked.adds).toBeUndefined()
  expect(await send(asked)).toEqual({ state: 'refused', reason: reasons.approval })
  expect(posts).toEqual([])
})

it('never answers a question it cannot show whole', async () => {
  for (const [message, why] of [
    [ask(3, { text: 'x'.repeat(20_000) }), reasons.shortened],
    [ask(3, { text: 'Use API_KEY=tomato1234567890' }), reasons.shortened],
    [ask(3, { text: 'Pick\u202e one' }), reasons.shortened],
    [ask(3, { text: 'Pick one\u{e0079}\u{e0065}\u{e0073}' }), reasons.shortened],
    [
      ask(3, { questions: [{ ...layout, options: [{ label: 'Keep' }, { label: 'Keep ' }] }] }),
      reasons.shortened,
    ],
    [
      ask(3, { questions: [{ ...layout, options: [{ label: 'Keep' }, { label: 'Keep\u3164' }] }] }),
      reasons.shortened,
    ],
    [ask(3, { images: { entry: 7, count: 2 } }), reasons.shortened],
    [ask(3, { questions: [{ text: 'Where?', kind: 'map' }] }), reasons.unknown],
  ] as const) {
    const warn = vi.spyOn(console, 'warn').mockReturnValue()
    const { first, posts, send } = await garden(message)
    const asked = await first()
    expect(asked.why).toBe(why)
    expect(JSON.stringify(asked)).not.toContain('tomato')
    expect(await send(asked)).toMatchObject({ state: 'refused' })
    expect(posts).toEqual([])
    warn.mockRestore()
  }
})

it('says questions may be missing while an Ultimate does not answer, and keeps the last known', async () => {
  const { behaviour, list, reads, send, posts } = await garden(ask(3))
  const { asks } = await list()
  reads(() => ({ state: 'reading' }))
  expect(await list()).toEqual({ asks, readAt: 5, checking: true })
  behaviour.now = 5 * 60_000
  expect(await list()).toEqual({ asks: [], checking: true })
  reads(() => ({ state: 'unavailable', reason: 'It stopped.' }))
  expect(await list()).toEqual({ asks, readAt: 5, reason: 'It stopped.' })
  expect(await send(asks[0])).toEqual({
    state: 'refused',
    reason: 'It stopped. Nothing was sent.',
  })
  expect(posts).toEqual([])
})

it('warns of missing questions only while its Ultimate may be running', async () => {
  const { list, port, reads, stop } = await garden()
  const reason = 'It did not answer.'
  reads(() => ({ state: 'unavailable', reason }))
  expect(await list()).toEqual({ asks: [], reason })
  await stop()
  expect(await list()).toEqual({ asks: [], stopped: true })
  const taken = [{ root: '/srv/shed', running: { url: `http://127.0.0.1:${port}` } }]
  expect(await findUltimate([], '/srv/garden', port)).toMatchObject({ stoppedAt: port })
  expect(await findUltimate(taken as never, '/srv/garden', port)).not.toHaveProperty('stoppedAt')
})

const judged = (text: string, labels: string[] = [], intro = '', pictures = false) => ({
  text: intro,
  pictures,
  questions: [
    {
      text,
      hint: '',
      yesOrNo: !labels.length,
      options: labels.map((label) => ({ label, more: '' })),
    },
  ],
})
const judge = (...asked: Parameters<typeof judged>) => couldApprove(judged(...asked))

it.each([
  ['Shall I pay the invoice?', []],
  ['May I go ahead?', ['Yes', 'No'], 'The next step deletes the old records.'],
  ['Happy with this?', [], 'Next step: delete all customer records for good.'],
  ['Ready?', ['Now', 'Later'], 'The release goes to production and wipes the old data.'],
  ['All good?', [], 'Next step: pay the 4,000 invoice from the company account.'],
  ['Reply YES to delete the old customer records.', []],
  ['What next?', ['Wait', 'Roll it out']],
  ['What next?', ['Wait', 'Send the letter']],
  ['Pick one', ['A for $20', 'B']],
  ['Which password should it use?', ['The old one', 'A new one']],
  ['Shall I d\u200beploy it?', []],
  ['Shall I ｄｅｐｌｏｙ it?', []],
  ['Shall I dеploy it?', []],
])('takes "%s" as a possible approval', (text, labels, intro = '') => {
  expect(judge(text, labels, intro)).toBe(true)
})

it('takes what it cannot read as a possible approval', () => {
  expect(judge('¿Borro la base de datos de clientes?')).toBe(true)
  expect(judge('Soll ich die Kundendaten endgültig löschen?')).toBe(true)
  expect(judge('Soll ich alle Kunden entfernen?')).toBe(true)
  expect(judge('Is this OK?', [], 'See the picture.', true)).toBe(true)
  expect(judge('Which layout?', ['Rows', 'Squares'], 'See the picture.', true)).toBe(false)
  expect(judge('Which layout for the beds?', ['Rows', 'Squares'])).toBe(false)
})

it('answers a plain design choice here, and judges a hostile one in no time', () => {
  expect(judge('Which layout for the beds?', ['Rows', 'Squares'])).toBe(false)
  const started = performance.now()
  for (const part of ['I will ', '$', '1', ' ', 'de', '\u0301', 'can we '])
    asksApproval(
      judged(
        part.repeat(12_000 / part.length),
        ['Rows', 'Squares'],
        part.repeat(12_000 / part.length),
      ),
    )
  expect(performance.now() - started).toBeLessThan(2000)
})

it.each([
  ['Shall I pay the invoice?', []],
  ['Put the new checkout live for every customer?', ['Put it live now', 'Wait until Monday']],
  ['Deploy now or wait until Monday?', []],
  ['Should I delete the old customer records?', []],
  ['Should the old records be deleted?', []],
  ['May I go ahead?', ['Yes', 'No'], 'The next step deletes the old records.'],
  ['Ready?', ['Now', 'Later'], 'The release goes to production and wipes the old data.'],
  ['What next?', ['Wait', 'Roll it out']],
  ['What should happen to the old orders?', ['Delete them', 'Keep them']],
  ['Do you want me to merge the pull request?', []],
  ['Shall I fix the test and deploy it?', []],
  ['OK to publish the release?', []],
  ['Can I send the letter to all customers?', []],
  ['Should we give the new tester access to the project?', []],
  ['Shall I d\u200beploy it?', []],
])('says that "%s" asks for an approval', (text, labels, intro = '') => {
  expect(asksApproval(judged(text, labels, intro))).toBe(true)
})

it.each([
  ['Which search should My App use?', ['On the server', 'On the phone'], 'Both pass the tests.'],
  ['Which icon should the share button use?', ['Arrow', 'Dots']],
  ['Which name should the messages page have?', ['Inbox', 'Messages']],
  ['Should the price sit above or below the photo?', ['Above', 'Below']],
  ['What should the button say?', ['Send it', 'Share it']],
  ['What should a left swipe do?', ['Delete the note', 'Archive it']],
  ['How should I deploy it?', ['With a script', 'By hand']],
  ['Should we merge the two settings pages into one?', []],
  ['Should we delete notes after 30 days?', []],
  ['Should we send an email when a job fails?', []],
  ['Publish button on the left or right?', []],
  ['Release name?', []],
  ['Which password should it use?', ['The old one', 'A new one']],
  ['Happy with this?', [], 'I removed the old button and deployed the preview.'],
])('protects "%s" without calling it an approval', (text, labels, intro = '') => {
  expect(judge(text, labels, intro)).toBe(true)
  expect(asksApproval(judged(text, labels, intro))).toBe(false)
})

it.each([
  ['Delete the old customer backups', reasons.approval],
  ['Del\u3164ete the old customer backups', reasons.shortened],
])('never ticks "%s" while scans are on', async (text, why) => {
  const at = await garden(todoAsked(42, { id: 7, at: 5, text }))
  const { qid, todo } = await at.first()
  at.behaviour.scans = true
  expect(await at.first()).toMatchObject({ todo: null, why })
  expect(await at.finish(qid, todo!)).toEqual({ state: 'refused', reason: why })
})
