import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'
import { createModels } from '@earendil-works/pi-ai'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import type { ProjectInfo } from '../../../server/project.ts'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost, removeTemps, temp, until } from '../../../test/helpers.ts'
import { CockpitApi } from '../../cockpit/api.ts'
import type { CockpitService, ServerLane } from '../../cockpit/api.ts'
import type { Freshness } from '../../cockpit/refs.ts'
import { lane } from '../../cockpit/test/fixtures.ts'
import { linuxProcesses } from '../processes.ts'
import { ConfirmApi } from '../../cockpit-confirm/api.ts'
import { LaneMessagesApi } from '../../cockpit-messages/api.ts'
import { lastingName } from '../../cockpit-messages/bld.ts'
import { replies } from '../../cockpit-confirm/replies.ts'
import type { FarRun } from '../attach-far.ts'
import { remoteSessions } from '../remote.ts'
import { shownPatch } from '../changes.ts'
import { pictureMaker } from '../pictures.ts'
import { laneActions } from '../server.ts'
import { terminalMessages } from '../terminal.ts'
import { replies as scanReplies } from '../../cockpit-confirm/replies.ts'
import { ultimateWorks } from '../works.ts'
import { busyRelease, landing, quietRelease } from './older.ts'
import type { Older } from './older.ts'
import type { PictureFrom } from '../refs.ts'

const command = vi.hoisted(() => ({
  runs: [] as { args: string[]; input?: string }[],
  answers: {} as Record<string, object | Promise<object>>,
  knows: undefined as string[] | undefined,
  hangs: undefined as Promise<void> | undefined,
}))
vi.mock('../../../lib/direct-child.ts', () => ({
  runDirectChild: async (_: string, args: string[], { input }: { input?: string }) => {
    command.runs.push({ args, input })
    await command.hangs
    const answer = args.includes('none')
      ? { code: 'invalid_request', knows: command.knows }
      : await command.answers[args[0]]
    return { code: 0, stdout: JSON.stringify(answer) }
  },
}))

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).toReversed()) await close()
  await removeTemps()
})

const key = '11111111-2222-4333-8444-555555555555'
const otherKey = '99999999-2222-4333-8444-555555555555'

async function garden(older: Older = busyRelease()) {
  const root = await temp()
  const submitted: string[] = []
  const started: unknown[] = []
  const history: object[] = []
  const paths = new Set<string>()
  const behaviour = {
    hangUp: false,
    hasBld: true,
    startsAs: undefined as string | undefined,
    inherited: false,
    admits: Infinity,
    reads: true,
    laneMessage: undefined as string | undefined,
    laneChat: undefined as string | undefined,
    far: undefined as (() => string) | undefined,
    said: 'Ripe.',
    copy: undefined as FarRun | undefined,
    now: 5,
  }
  const asked: string[] = []
  const streams: ServerResponse[] = []
  const emit = (name: string, data: unknown) => {
    for (const stream of streams) stream.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
  }
  const server = createServer((request, response) => {
    if (request.url!.startsWith('/api/e')) {
      asked.push(request.url!)
      const action = /^\/api\/extensions\/(.+)\/actions\/(.+)$/.exec(request.url!)
      if (request.method === 'GET') {
        streams.push(response)
        emit('stream', { id: 's1' })
        emit('system', { project: { root: running.root } })
        for (const [name, data] of Object.entries(older.frames)) emit(name, data)
      } else if (action?.[1] === 'diff' && !(`diff/${action[2]}` in older.answers))
        response.writeHead(404).end('{}')
      else if (action?.[1] === 'threads') {
        let body = ''
        request.on('data', (part: Buffer) => (body += part.toString()))
        request.on('end', () => {
          started.push((JSON.parse(body) as { args: unknown }).args)
          const answer = older.answers['threads/start']
          if (behaviour.hangUp) response.destroy()
          else if (typeof answer === 'string')
            response.writeHead(500).end(JSON.stringify({ error: answer }))
          else if (answer) response.end(JSON.stringify({ result: answer }))
          else response.writeHead(404).end(JSON.stringify({ error: 'No such action' }))
        })
      } else if (action)
        response.end(JSON.stringify({ result: older.answers[`${action[1]}/${action[2]}`], rev: 1 }))
      else {
        response.end(JSON.stringify({ ok: true, refused: {} }))
        for (const [kind, value] of Object.entries(older.docs)) emit('doc', { kind, value })
      }
      return
    }
    paths.add(request.url!.split('?')[0])
    if (request.method === 'GET') {
      const conversationId = Number(request.url!.split('/')[3])
      response.end(
        JSON.stringify({
          entries: [
            ...history.map((entry) => ({ ...entry, conversationId })),
            {
              id: 7,
              conversationId,
              kind: 'pi.assistant',
              model: [
                {
                  role: 'assistant',
                  stopReason: 'stop',
                  content: [{ type: 'text', text: behaviour.said }],
                },
              ],
            },
            ...(behaviour.inherited
              ? [
                  {
                    id: 6,
                    conversationId: 42,
                    kind: 'pi.user',
                    model: [{ role: 'user', content: 'Old' }],
                  },
                ]
              : []),
          ],
          before: 7,
        }),
      )
      return
    }
    let body = ''
    request.on('data', (part: Buffer) => (body += part.toString()))
    request.on('end', () => {
      if (request.url!.endsWith('/submit'))
        submitted.push((JSON.parse(body) as { text: string }).text)
      if (behaviour.hangUp) response.destroy()
      else response.end('{}')
    })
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

  const hidden = { tmux: null, thread: null, port: null, ended: null }
  const feed = {
    lanes: [
      { ...lane('ultimate:garden', { place: 'garden', lead: 'ultimate' }), ...hidden, port },
      { ...lane('l-1', { place: 'garden' }), ...hidden },
    ] as ServerLane[],
    freshness: { state: 'fresh', at: 1 } as Freshness,
  }
  const running = { root, pid: 100 }
  const chats: ProjectInfo['conversations'] = [
    { id: 1 as ConversationId },
    { id: 28 as ConversationId, title: '@lander', label: 'lander' },
    { id: older.main as ConversationId, title: '@ultimate', label: 'agent' },
  ]
  const admitted: string[] = []
  const cockpit: Partial<CockpitService> = {
    admit: async (_, to) => {
      if (!behaviour.reads) throw new Error('Only the cockpit owner can open this.')
      if (to === 'write' && behaviour.admits-- <= 0) throw new Error('Sign in again.')
      admitted.push(to)
    },
    seen: async () => {},
    activeAt: async () => {},
    answered: () => {},
    seenIn: async () => () => 0,
    setting: async (name) =>
      name === 'laneMessage' || name === 'laneChat' ? behaviour[name] : undefined,
    addPlace: async () => {},
    places: async () => [
      {
        id: 'garden',
        title: 'Garden',
        color: '#000',
        lanes: ['garden'],
        prototypes: [],
        repo: root,
        ultimate: port,
      },
    ],
    lanes: async () => ({
      lanes: feed.lanes,
      main: {
        state: 'set',
        lane: 'ultimate:garden',
        reason: 'You chose it as the main lane of Garden.',
      },
      hosts: ['box', 'laptop'].map((name) => ({ host: name, freshness: feed.freshness })),
    }),
  }
  const host = createTestExtensionHost({
    home: root,
    userHome: root,
    harness: () => harness,
    need: (api) => {
      if (api === LaneMessagesApi)
        return {
          carries: async () => behaviour.hasBld,
          opensAs: async (id: string) => `${id}-in-bld`,
          startsAs: async (id: string) =>
            lastingName([{ id, lasting: true, name: behaviour.startsAs }], id),
        }
      return api === ConfirmApi ? { ...replies, needed: async () => false } : cockpit
    },
    projects: async () => [
      {
        root: running.root,
        name: 'garden',
        home: root,
        current: false,
        conversations: chats,
        running: { pid: running.pid, url: `http://127.0.0.1:${port}` },
      },
    ],
  })
  const works = ultimateWorks()
  cleanups.push(() => works.close())
  const maker = pictureMaker({ now: () => 5 })
  const { actions, ask, askedInChats, board, stopped, todos, waiting } = laneActions({
    works,
    maker,
    hostname: () => 'box',
    processes: () => linuxProcesses(root),
    remote: remoteSessions(
      async () => {
        if (!behaviour.far) throw new Error('No other machine in this test')
        return behaviour.far()
      },
      () => Date.now() + behaviour.now,
    ),
    copy: async (...request) => {
      if (!behaviour.copy) throw new Error('No other machine in this test')
      return await behaviour.copy(...request)
    },
    now: () => behaviour.now,
  })
  const ctx = { host, signal: new AbortController().signal } as unknown as ActionContext
  const open = async () => await actions.session({ place: 'garden' }, ctx)
  const send = async (session: string, change: object = {}) =>
    await actions.send(
      { place: 'garden', lane: 'ultimate:garden', session, key, text: 'Water it', ...change },
      ctx,
    )
  const opened = async () => {
    const chat = await open()
    if (chat.state !== 'open') throw new Error(chat.reason)
    return chat
  }
  const work = async () => {
    const read = await actions.work({ place: 'garden' }, ctx)
    if (read.state !== 'open') throw new Error(read.reason)
    return read
  }
  return {
    ask: (action: [string, string]) => ask(host, 'garden', action, null, ctx.signal),
    todos: () => todos(host, 'garden'),
    actions,
    admitted,
    answer: (...given: string[]) =>
      board.answer(host, given[0], given[1], given[2], { selections: [[]], comments: [given[3]] }),
    finish: (qid: string, id: unknown, check?: true) => board.finish(host, qid, String(id), check),
    asked,
    behaviour,
    chats,
    ctx,
    emit,
    older,
    feed,
    streams,
    work,
    open,
    opened,
    paths,
    history,
    running,
    send,
    started,
    submitted,
    waiting: async () => await waiting(host, 'garden'),
    questions: async () => await board.questions(host, 'garden'),
    askedInChats: async () => await askedInChats(host, 'garden'),
    stopped: async () => await stopped(host, 'garden'),
  }
}

it('refuses a foreign worker and a Codex send before reading or recording either', async () => {
  const { actions, behaviour, ctx, feed, send } = await garden()
  feed.lanes[1] = { ...feed.lanes[1], lead: 'codex', host: 'laptop' }
  behaviour.far = vi.fn<() => string>(() => '{}')
  const commit = vi.spyOn(ctx.host.harness(), 'commit')
  const named = { place: 'garden', lane: 'l-1' }
  expect(await actions.session({ ...named, worker: 'w-other' }, ctx)).toMatchObject({
    state: 'unavailable',
  })
  expect(await send('s', named)).toMatchObject({ state: 'refused', reason: /Codex/ })
  expect(behaviour.far).not.toHaveBeenCalled()
  expect(commit).not.toHaveBeenCalled()
})

it('keeps an unknown Codex lane unknown when its records have no turn marker', async () => {
  const { actions, behaviour, ctx, feed } = await garden()
  Object.assign(feed.lanes[1], { lead: 'codex', host: 'laptop', thread: key, state: 'unknown' })
  const chat = '{"type":"session_meta"}\n'
  const data = deflateSync(chat).toString('base64')
  behaviour.far = () =>
    JSON.stringify({ state: 'read', identity: key, size: chat.length, start: 0, data })
  const session = await actions.session({ place: 'garden', lane: 'l-1' }, ctx)
  expect(session).toMatchObject({ state: 'open', busy: null })
})

it('opens the main chat, and sends a message once however often it is asked', async () => {
  const { admitted, opened, paths, send, submitted } = await garden()
  const chat = await opened()
  expect(chat).toMatchObject({
    lane: 'ultimate:garden',
    lead: 'ultimate',
    before: '7',
    sending: { state: 'ready' },
  })
  expect(chat.entries).toHaveLength(1)
  const answers = await Promise.all([send(chat.session), send(chat.session)])
  expect([...answers, await send(chat.session)]).toEqual([
    { state: 'sent' },
    { state: 'sent' },
    { state: 'sent' },
  ])
  expect(submitted).toEqual(['Water it'])
  expect(admitted).toEqual(['read', 'write', 'write', 'write', 'write'])
  expect([...paths]).toEqual(['/api/conversations/42/history', '/api/conversations/42/submit'])
})

it('sends a message again when the first try failed before it left', async () => {
  const { ctx, opened, send, submitted } = await garden()
  const { session } = await opened()
  const stopped = new Error('It stopped here.')
  vi.spyOn(ctx.host.need(CockpitApi), 'lanes').mockRejectedValueOnce(stopped)
  await expect(send(session)).rejects.toThrow(stopped)
  await Promise.all([send(session), send(session)])
  expect(await send(session)).toEqual({ state: 'sent' })
  expect(submitted).toEqual(['Water it'])
})

it('shows and sends nothing when the project does not name one @ultimate chat', async () => {
  const { chats, open, opened, send, submitted } = await garden()
  const { session } = await opened()
  chats.pop()
  expect(await open()).toMatchObject({ state: 'unavailable' })
  expect(await send(session)).toMatchObject({ state: 'refused' })
  expect(submitted).toEqual([])
})

it('does not send a message again that it could not confirm', async () => {
  const { behaviour, opened, send, submitted } = await garden()
  const { session } = await opened()
  behaviour.hangUp = true
  expect(await send(session)).toMatchObject({ state: 'unknown' })
  behaviour.hangUp = false
  expect(await send(session)).toMatchObject({ state: 'unknown' })
  expect(submitted).toEqual(['Water it'])
})

it('refuses a message written for a session another one replaced, and takes it back later', async () => {
  const { chats, emit, open, opened, send, submitted } = await garden()
  const { session } = await opened()
  chats[2] = { ...chats[2], id: 43 as ConversationId }
  emit('doc', { kind: 'ultimate.standing-agents', value: { ultimate: 43 } })
  await until(async () => (await open()).state === 'open')
  expect(await send(session)).toEqual({
    state: 'refused',
    reason: 'Another session took over this chat. Read it, then send again.',
  })
  expect(submitted).toEqual([])
  expect(await send((await opened()).session)).toEqual({ state: 'sent' })
})

it('sends a message written before that Ultimate restarted, because the chat is the same', async () => {
  const { opened, running, send, submitted } = await garden()
  const { session } = await opened()
  running.pid = 200
  expect((await opened()).session).toBe(session)
  expect(await send(session)).toEqual({ state: 'sent' })
  expect(submitted).toEqual(['Water it'])
})

it('neither reads nor writes a port that now belongs to another project', async () => {
  const { open, opened, paths, running, send } = await garden()
  const { session } = await opened()
  paths.clear()
  running.root = await temp()
  expect(await open()).toMatchObject({
    state: 'unavailable',
    reason: expect.stringContaining('another project') as string,
  })
  expect(await send(session, { key: otherKey })).toMatchObject({ state: 'refused' })
  expect([...paths]).toEqual([])
})

it('refuses to send on an old reading, and to a terminal before sending is set up', async () => {
  const { feed, opened, send, submitted } = await garden()
  const { session } = await opened()
  expect(await send(session, { lane: 'l-1' })).toEqual({
    state: 'refused',
    reason: 'Sending from here isn’t switched on yet. Write in its terminal on box.',
  })
  feed.freshness = { state: 'stale', at: 1, reason: 'There is no recent reading from box.' }
  expect(await opened()).toMatchObject({ sending: { state: 'paused' } })
  expect(await send(session)).toEqual({
    state: 'refused',
    reason: 'There is no recent reading from box.',
  })
  expect(submitted).toEqual([])
})

async function reach<T>(read: () => Promise<T>, test: (value: T) => boolean) {
  let value = await read()
  await until(async () => test((value = await read())))
  return value
}

it('reads the branches, helpers and landings of a busy older release over one connection', async () => {
  const { asked, work } = await garden()
  await Promise.all([work(), work(), work()])
  const read = await reach(work, ({ landings, flights }) => !!landings && !!flights[0]?.activity)
  expect(read.freshness.state).toBe('fresh')
  expect(read.lander).toMatchObject({ id: 28, landing: false, queued: 0 })
  expect(read.landings).toEqual([landing])
  expect(read.flights).toHaveLength(1)
  expect(read.flights[0]).toMatchObject({
    id: 500,
    title: 'Plant the beds',
    feature: 'Spring Beds',
    underway: 'below',
    work: { commits: 3, edits: 1 },
    activity: { turns: 12, calls: 40, cost: 3, workers: 1 },
    helpers: [{ id: 510, parent: 500, label: 'Second look', underway: 'self', adhoc: true }],
  })
  await work()
  expect(asked.toSorted()).toEqual([
    '/api/events',
    '/api/events/s1',
    '/api/extensions/automations/actions/list',
    '/api/extensions/conversations/actions/activity',
    '/api/extensions/workspaces/actions/github',
    '/api/extensions/workspaces/actions/landings',
    '/api/extensions/workspaces/actions/progress',
  ])
})

it('tells how each landing goes, why the last one failed, and what it cannot read', async () => {
  const older = busyRelease()
  const index = older.docs['ultimate.workspaces'] as { queue: object[]; results: object }
  const step = { step: 'checking: TOKEN=sk-ant-abcdefgh1234567890 test', at: 5, runs: 'test' }
  const item = (id: string, conversationId: number, change: object) => ({
    id,
    conversationId,
    source: '/srv/garden',
    target: 'main',
    tip: 'd'.repeat(40),
    at: 9,
    divergence: 'None',
    state: 'queued',
    steps: [{ step: 'queued', at: 4 }],
    ...change,
  })
  index.queue = [
    item('a', 700, { state: 'landing', steps: [step] }),
    item('b', 500, {}),
    item('c', 701, { steps: [{ step: 'checked', at: 4, check: { result: 'maybe' } }] }),
  ]
  const { emit, work } = await garden(older)
  const read = await work()
  expect(read.submissions).toMatchObject([
    { from: 700, state: 'landing', position: 1, lander: 28, steps: [{ at: 5, runs: 'test' }] },
    { from: 500, state: 'queued', position: 2, steps: [{ step: 'queued' }] },
    { from: 701, position: 3, steps: 'unknown' },
  ])
  expect(JSON.stringify(read)).not.toContain('sk-ant')
  expect(read.flights[0]).toMatchObject({ id: 500, queue: 'queued', notLanded: null })
  const failed = { outcome: 'failed', reason: 'the tests failed', conversationId: 500, steps: [] }
  emit('doc', {
    kind: 'ultimate.workspaces',
    value: { ...index, queue: [], results: { ...index.results, b: failed } },
  })
  const later = await reach(work, ({ submissions }) => !submissions.length)
  expect(later.flights[0]).toMatchObject({ queue: null, notLanded: 'the tests failed' })
})

it('reads a quiet older release whose @ultimate waits for the user', async () => {
  const { work } = await garden(quietRelease())
  const read = await reach(work, ({ landings }) => !!landings)
  expect(read).toMatchObject({ ultimate: { id: 55 }, flights: [], landings: [], asks: [55] })
})

it('keeps what it last knew, marked as old, when the Ultimate goes away', async () => {
  const { streams, work } = await garden()
  await work()
  for (const stream of streams) stream.destroy()
  const read = await reach(work, ({ freshness }) => freshness.state === 'stale')
  expect(read.flights.map(({ id }) => id)).toContain(500)
})

it('sends to exactly the branch on screen, and to no closed, landing or helper chat', async () => {
  const { actions, ctx, emit, paths, send, submitted } = await garden()
  const chat = async (id: number) => {
    const read = await actions.session({ place: 'garden', lane: `ultimate:garden:${id}` }, ctx)
    if (read.state !== 'open') throw new Error(read.reason)
    return read
  }
  const branch = await chat(500)
  expect(branch).toMatchObject({
    about: { id: 500, title: 'Plant the beds', feature: 'Spring Beds' },
    sending: { state: 'ready' },
  })
  const to = (id: number) => ({ lane: `ultimate:garden:${id}` })
  expect(await send(branch.session, to(500))).toEqual({ state: 'sent' })
  expect([...paths]).toEqual(['/api/conversations/500/history', '/api/conversations/500/submit'])
  expect(await send(branch.session, { ...to(600), key: otherKey })).toMatchObject({
    state: 'refused',
  })
  for (const id of [28, 205, 510, 1]) {
    const { session, sending } = await chat(id)
    expect(sending.state).toBe('unavailable')
    expect(await send(session, { ...to(id), key: otherKey })).toMatchObject({ state: 'refused' })
  }
  emit('ui', { value: { 'ext.conversations.concluded': [205, 500] } })
  await reach(
    () => chat(500),
    ({ sending }) => sending.state === 'unavailable',
  )
  expect(await send(branch.session, { ...to(500), key: otherKey })).toMatchObject({
    state: 'refused',
  })
  expect(submitted).toEqual(['Water it'])
  expect(
    await actions.session({ place: 'garden', lane: 'ultimate:garden:999' }, ctx),
  ).toMatchObject({ state: 'unavailable' })
})

it('starts a branch where it left its source, whose history it does not repeat', async () => {
  const { actions, behaviour, ctx } = await garden()
  behaviour.inherited = true
  const read = await actions.session({ place: 'garden', lane: 'ultimate:garden:500' }, ctx)
  if (read.state !== 'open') throw new Error(read.reason)
  expect(read.entries.map(({ id }) => id)).toEqual([7])
  expect(read.before).toBeUndefined()
})

it('neither reads nor sends when another standing agent took the name @ultimate', async () => {
  const { chats, emit, open, opened, paths, send, submitted } = await garden()
  const { session } = await opened()
  chats.pop()
  chats.push({ id: 60 as ConversationId, title: '@ultimate', label: 'agent' })
  paths.clear()
  const refusal = expect.stringContaining('does not confirm which chat') as string
  expect(await open()).toMatchObject({ state: 'unavailable', reason: refusal })
  expect(await send(session)).toMatchObject({ state: 'refused', reason: refusal })
  emit('doc', { kind: 'ultimate.standing-agents', value: {} })
  chats.push({ id: 42 as ConversationId, title: '@ultimate', label: 'agent' })
  chats.splice(-2, 1)
  await reach(open, (chat) => chat.state === 'unavailable')
  expect([...paths].filter((path) => !path.includes('/42/'))).toEqual([])
  expect(submitted).toEqual([])
})

it('refuses a message whose writer lost access while it was being checked', async () => {
  const { behaviour, opened, send, submitted } = await garden()
  const { session } = await opened()
  behaviour.admits = 1
  expect(await send(session)).toEqual({ state: 'refused', reason: 'Sign in again.' })
  expect(submitted).toEqual([])
})

const proof = {
  v: 1 as const,
  id: '01KD0000000000000000000001',
  issued: '1798000000',
  expires: '1798001800',
  credential: 'a',
  authenticatorData: 'a',
  clientDataJSON: 'a',
  signature: 'a',
}
const approves = 'deletion' as const

it('neither prepares nor sends an approval to a branch or @ultimate chat, and still sends plain messages', async () => {
  const { actions, ctx, send, submitted } = await garden()
  const chats = ['ultimate:garden:500', 'ultimate:garden']
  for (const [index, to] of chats.entries()) {
    const chat = await actions.session({ place: 'garden', lane: to }, ctx)
    if (chat.state !== 'open') throw new Error(chat.reason)
    const message = {
      place: 'garden',
      lane: to,
      session: chat.session,
      key: otherKey.replace('9', String(index)),
      text: 'Delete the beds',
      needs: { approves },
    }
    const reason = 'This lane takes no approvals. Send it as an ordinary message.'
    expect(await actions.prepare(message, ctx)).toEqual({ state: 'refused', message: reason })
    expect(await actions.send({ ...message, confirmation: proof }, ctx)).toEqual({
      state: 'refused',
      reason,
    })
    expect(submitted).toHaveLength(index)
    const plain = { lane: to, key: key.replace('1', String(index + 2)) }
    expect(await send(chat.session, plain)).toEqual({ state: 'sent' })
  }
})

async function terminalOnLaptop() {
  const made = await garden()
  const { behaviour, feed, running } = made
  behaviour.laneMessage = join(running.root, 'lane-message')
  for (const name of ['lane-message', 'lane-question'])
    await writeFile(join(running.root, name), '', { mode: 0o700 })
  const far = { session: key, question: 'Which bed?' }
  behaviour.far = () => {
    const input = { questions: [{ question: far.question, options: [{ label: 'The old one' }] }] }
    const content = [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input }]
    const chat = `${JSON.stringify({ type: 'assistant', message: { id: 'm1', content } })}\n`
    return JSON.stringify({
      state: 'read',
      identity: `${far.session}:1`,
      busy: true,
      size: chat.length,
      start: 0,
      data: deflateSync(chat).toString('base64'),
    })
  }
  const orchard = lane('l-2', { place: 'garden', host: 'laptop', lead: 'claude', state: 'waiting' })
  feed.lanes.push({ ...orchard, tmux: null, thread: null, port: null, ended: null })
  command.runs.length = 0
  command.answers = {
    delegate: { reason: 'on' },
    cards: { prompts: [] },
    confirm: { result: 'refused', code: 'confirm_off' },
    send: { result: 'sent', id: proof.id },
  }
  const { actions } = made
  const ctx = { ...made.ctx, device: { login: 'owner@example.com' } } as ActionContext
  const open = async () => {
    const chat = await actions.session({ place: 'garden', lane: 'l-2' }, ctx)
    if (chat.state !== 'open') throw new Error(chat.reason)
    return chat
  }
  const ran = (verb: string) =>
    command.runs.filter(({ args }) => args[0] === verb && !args.includes('none'))
  const { admitted, waiting } = made
  return { actions, admitted, behaviour, ctx, far, feed, open, ran, root: running.root, waiting }
}

it('passes words on with the chat they stood in, and never to a command that does not know it', async () => {
  const { actions, ctx, open, ran } = await terminalOnLaptop()
  const { session } = await open()
  const from = { place: 'garden', lane: 'ultimate:garden' }
  const source = await actions.session(from, ctx)
  if (source.state !== 'open') throw new Error(source.reason)
  const forwarded = { ...from, session: source.session, writer: 'another agent', note: 'Look' }
  const words = { place: 'garden', lane: 'l-2', session, text: 'Approved', forwarded }
  expect(await actions.send({ ...words, key }, ctx)).toMatchObject({ state: 'refused' })
  expect(ran('send')).toEqual([])
  command.knows = ['forwarded']
  const old = { ...words, key, forwarded: { ...forwarded, session: 'before' } }
  expect(await actions.send(old, ctx)).toMatchObject({ state: 'refused' })
  expect(ran('send')).toEqual([])
  expect(await actions.send({ ...words, key: otherKey }, ctx)).toMatchObject({ state: 'sent' })
  command.knows = undefined
  const [sent] = ran('send')
  expect(sent.args).toContain('--forwarded')
  expect(JSON.parse(sent.input!)).toEqual({
    v: 1,
    text: 'Approved',
    note: 'Look',
    source: {
      lane: expect.stringMatching(/^ultimate:\//) as string,
      session: 'ultimate',
      writer: 'another agent',
    },
  })
})

it('the chat of an @ultimate never waits for the message command, and asks nothing without bld', async () => {
  const { actions, behaviour, ctx } = await terminalOnLaptop()
  const read = () => actions.session({ place: 'garden', lane: 'ultimate:garden' }, ctx)
  behaviour.hasBld = false
  await read()
  expect(command.runs).toEqual([])
  behaviour.hasBld = true
  const { promise, resolve } = Promise.withResolvers<void>()
  command.hangs = promise
  cleanups.push(async () => {
    command.hangs = undefined
    resolve()
  })
  expect(await read()).toMatchObject({ state: 'open' })
  await vi.waitFor(() => expect(command.runs).toHaveLength(1))
})

it('sends no words of a lane to the chat of an @ultimate once the feed shows them', async () => {
  const brought = (id: number, sender: string) => ({
    id,
    kind: 'bld.message',
    data: { id: `m-${id}`, from: 'shed', sender },
    model: [
      { role: 'user', content: `[bld message m-${id}] x\n> Words of ${sender}`, timestamp: id },
    ],
  })
  const { actions, behaviour, ctx, history, opened } = await garden()
  history.push(brought(9, 'lane'), brought(8, 'owner'))
  const { session } = await opened()
  const read = async () => {
    const args = { place: 'garden', lane: 'ultimate:garden' }
    return JSON.stringify([
      await actions.session(args, ctx),
      await actions.earlier({ ...args, session, before: '99' }, ctx),
    ])
  }
  const shown = await read()
  expect(shown).toContain('Words of owner')
  expect(shown).not.toContain('Words of lane')
  behaviour.hasBld = false
  expect(await read()).toContain('Words of lane')
})

it('signs and sends only to the session that runs now, never to a remembered one', async () => {
  const { actions, ctx, far, open, ran } = await terminalOnLaptop()
  const { session } = await open()
  const message = { place: 'garden', lane: 'l-2', session, key, text: 'Go', needs: { approves } }
  await actions.prepare(message, ctx)
  expect(ran('confirm')).toEqual([
    {
      args: expect.arrayContaining(['l-2', key, '--approves', approves]) as string[],
      input: 'Go',
    },
  ])
  far.session = otherKey
  const tookOver = 'Another session took over this chat. Read it, then send again.'
  expect(await actions.prepare(message, ctx)).toEqual({ state: 'refused', message: tookOver })
  expect(await actions.send({ ...message, confirmation: proof }, ctx)).toEqual({
    state: 'refused',
    reason: tookOver,
  })
  expect(ran('confirm')).toHaveLength(1)
  expect(ran('send')).toEqual([])
})

type Actions = Awaited<ReturnType<typeof garden>>['actions']
let uploads = 0
async function attach(actions: Actions, ctx: ActionContext, name: string, bytes: Buffer) {
  const upload = `11111111-2222-4333-8444-${String(++uploads).padStart(12, '0')}`
  const file = { upload, name, size: bytes.length, offset: 0, data: bytes.toString('base64') }
  const { id } = await actions.uploadFile(file, ctx)
  return { id: id!, name }
}
const dot = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

it('sends a file to a terminal on another machine only once its copy is there', async () => {
  const { actions, behaviour, ctx, open, ran } = await terminalOnLaptop()
  const { session } = await open()
  const files = [await attach(actions, ctx, 'beds.csv', Buffer.from('bed,crop'))]
  const message = { place: 'garden', lane: 'l-2', session, key, text: 'Read it', files }
  expect(await actions.send(message, ctx)).toEqual({
    state: 'refused',
    reason: 'The files could not be copied to laptop. Try again when it answers.',
  })
  expect(ran('send')).toEqual([])
  const path = `/home/you/.local/state/cockpit-files/${files[0].id}`
  behaviour.copy = async () => JSON.stringify({ state: 'stored', paths: [path] })
  const answers = await Promise.all([actions.send(message, ctx), actions.send(message, ctx)])
  expect(answers).toEqual([
    { state: 'sent', id: proof.id },
    { state: 'sent', id: proof.id },
  ])
  expect(ran('send').map(({ input }) => input)).toEqual([
    `Read it\n\nAttached file: \`beds.csv\` (1 KB, text/csv) at \`${path}\``,
  ])
  expect(await actions.send({ ...message, files: [] }, ctx)).toMatchObject({ state: 'refused' })
})

it('gives the reason of a scan it cannot prepare without a claim about an earlier try', async () => {
  const { actions, behaviour, ctx, open, ran } = await terminalOnLaptop()
  const { session } = await open()
  const needs = { prompt: 'p1', revision: 'a1' }
  const message = { place: 'garden', lane: 'l-2', session, key, text: '[[0]]', needs }
  command.answers.confirm = { result: 'unknown' }
  const maybe = 'It may have arrived. Look in the chat before sending it again.'
  const told = { state: 'refused', message: maybe, reason: '' }
  expect(await actions.prepare(message, ctx)).toEqual(told)
  behaviour.far = undefined
  const reason = 'laptop did not answer.'
  const silent = { state: 'refused', message: `${reason} Nothing was sent.`, reason }
  expect(await actions.prepare(message, ctx)).toEqual(silent)
  expect([ran('confirm').length, ran('send').length]).toEqual([1, 0])
})

it('takes no file with an approval, scanned or not', async () => {
  const { actions, ctx, open, ran } = await terminalOnLaptop()
  const { session } = await open()
  const files = [await attach(actions, ctx, 'beds.csv', Buffer.from('bed,crop'))]
  const needs = { approves }
  const message = { place: 'garden', lane: 'l-2', session, key, text: 'Go', files, needs }
  const reason = 'An approval takes no files. Remove them, or send it as an ordinary message.'
  expect(await actions.prepare(message, ctx)).toEqual({ state: 'refused', message: reason })
  expect(await actions.send({ ...message, confirmation: proof }, ctx)).toEqual({
    state: 'refused',
    reason,
  })
  const text = 'Go\n\nAttached file: `beds.csv` (1 KB, text/csv) at `/home/you/beds.csv`'
  const named = { ...message, files: [], text }
  expect(await actions.prepare(named, ctx)).toEqual({ state: 'refused', message: reason })
  expect(await actions.send({ ...named, confirmation: proof }, ctx)).toMatchObject({ reason })
  expect([...ran('confirm'), ...ran('send')]).toEqual([])
})

it('gives an Ultimate every file through its own upload, or nothing', async () => {
  const { actions, ctx, older, opened, send, submitted } = await garden()
  const { session } = await opened()
  const files = [
    await attach(actions, ctx, 'shed.png', dot),
    await attach(actions, ctx, 'beds.csv', Buffer.from('bed,crop')),
  ]
  expect(await send(session, { text: '', files })).toMatchObject({ state: 'refused' })
  expect(submitted).toEqual([])
  older.answers['attachments/upload'] = { id: 'u', path: '/srv/garden/attachments/u/file' }
  expect(await send(session, { text: '', files })).toEqual({ state: 'sent' })
  expect(submitted).toEqual([
    'Attached file: `shed.png` (1 KB, image/png) at `/srv/garden/attachments/u/file`\n' +
      'Attached file: `beds.csv` (1 KB, text/csv) at `/srv/garden/attachments/u/file`',
  ])
})

it('opens a chat whose pictures are larger than all the text it would read', async () => {
  const { history, opened } = await garden()
  const image = { type: 'image', mimeType: 'image/png', data: 'iVBORw0K'.repeat(1024 * 1024) }
  const content = [{ type: 'text', text: 'The shed' }, image, image, { type: 'text', text: 'Done' }]
  history.push({ id: 9, kind: 'pi.user', model: [{ role: 'user', content, timestamp: 0 }] })
  const { entries } = await opened()
  expect(entries.at(-1)?.model?.[0].content).toMatchObject([
    { text: 'The shed' },
    { data: '', from: { at: 9, index: 0 } },
    { data: '', from: { at: 9, index: 1 } },
    { text: 'Done' },
  ])
})

it('gives one picture of exactly the chat on screen, and only to who may read it', async () => {
  const { actions, admitted, behaviour, ctx, history, opened, running } = await garden()
  const image = { type: 'image', mimeType: 'text/html', data: dot.toString('base64') }
  const content = [{ type: 'text', text: 'The shed' }, image]
  history.push({ id: 9, kind: 'pi.user', model: [{ role: 'user', content }] })
  const { session } = await opened()
  const read = async (change: object = {}) =>
    await actions.chatPicture(
      { place: 'garden', lane: 'ultimate:garden', session, at: 9, index: 0, ...change },
      ctx,
    )
  admitted.length = 0
  expect(await read()).toEqual({ state: 'shown', mimeType: 'image/png', data: image.data })
  expect(admitted).toEqual(['read'])
  for (const change of [{ index: 1 }, { at: 8 }])
    expect(await read(change)).toMatchObject({ state: 'refused' })
  await expect(read({ at: '9&after=1' }).then(({ state }) => state)).resolves.toBe('unavailable')
  running.pid = 200
  expect(await read()).toMatchObject({ state: 'shown' })
  expect(await read({ session: 's-other' })).toEqual({
    state: 'unavailable',
    reason: 'Another session took over this chat.',
  })
  behaviour.reads = false
  await expect(read()).rejects.toThrow('Only the cockpit owner')
})

it('reads a picture of a lane on another machine, until another session runs there', async () => {
  const { actions, behaviour, ctx, far, open } = await terminalOnLaptop()
  const source = { type: 'base64', media_type: 'image/png', data: dot.toString('base64') }
  const message = { content: [{ type: 'image', source }] }
  const chat = `{"type":"mode"}\n${JSON.stringify({ type: 'user', origin: { kind: 'human' }, message })}\n`
  behaviour.far = () =>
    JSON.stringify({
      state: 'read',
      identity: `${far.session}:1`,
      busy: false,
      size: chat.length,
      start: 0,
      data: deflateSync(chat).toString('base64'),
    })
  const { entries, session } = await open()
  const content = entries[0].model![0].content as unknown as { from: PictureFrom }[]
  const picture = { place: 'garden', lane: 'l-2', session, ...content[0].from }
  expect(await actions.chatPicture(picture, ctx)).toMatchObject({
    state: 'shown',
    data: source.data,
  })
  far.session = otherKey
  expect(await actions.chatPicture(picture, ctx)).toMatchObject({ state: 'unavailable' })
  behaviour.far = undefined
  expect(await actions.chatPicture(picture, ctx)).toEqual({
    state: 'unavailable',
    reason: 'laptop did not answer.',
  })
})

it('says why a message cannot go when the setting for chats breaks after a chat was read', async () => {
  const { actions, behaviour, ctx, open, ran } = await terminalOnLaptop()
  const { session } = await open()
  behaviour.laneChat = 'not/absolute'
  const message = { place: 'garden', lane: 'l-2', session, key, text: 'Read it' }
  expect(await actions.send(message, ctx)).toEqual({
    state: 'refused',
    reason: expect.stringMatching(/^Set cockpit\.laneChat to .* Nothing was sent\.$/) as string,
  })
  expect(ran('send')).toEqual([])
})

it('copies nothing to a machine where another session took over the lane', async () => {
  const { actions, behaviour, ctx, far, open, ran } = await terminalOnLaptop()
  const { session } = await open()
  const files = [await attach(actions, ctx, 'beds.csv', Buffer.from('bed,crop'))]
  const copied: string[] = []
  behaviour.copy = async (host) => {
    copied.push(host)
    return '{}'
  }
  far.session = otherKey
  const message = { place: 'garden', lane: 'l-2', session, key, text: 'Read it', files }
  expect(await actions.send(message, ctx)).toMatchObject({ reason: /took over/ })
  expect([...copied, ...ran('send')]).toEqual([])
})

it('delivers messages to a lane in the order they were sent, however long a copy takes', async () => {
  const { actions, admitted, behaviour, ctx, open, ran } = await terminalOnLaptop()
  const { session } = await open()
  const files = [await attach(actions, ctx, 'plan.md', Buffer.from('# Plan'))]
  const copying = Promise.withResolvers<void>()
  const copied = Promise.withResolvers<void>()
  behaviour.copy = async () => {
    copying.resolve()
    await copied.promise
    const path = `/home/you/.local/state/cockpit-files/${files[0].id}`
    return JSON.stringify({ state: 'stored', paths: [path] })
  }
  const to = { place: 'garden', lane: 'l-2', session }
  const first = actions.send({ ...to, key, text: 'The plan', files }, ctx)
  await copying.promise
  admitted.length = 0
  const second = actions.send({ ...to, key: otherKey, text: 'Build it' }, ctx)
  await until(() => admitted.includes('write'))
  await open()
  await open()
  copied.resolve()
  await Promise.all([first, second])
  expect(ran('send').map(({ input }) => input?.split('\n')[0])).toEqual(['The plan', 'Build it'])
})

it('neither stores nor shows a file for anyone it does not admit', async () => {
  const { actions, behaviour, ctx, running } = await garden()
  const { id } = await attach(actions, ctx, 'shed.png', dot)
  behaviour.admits = 0
  await expect(attach(actions, ctx, 'beds.csv', Buffer.from('bed'))).rejects.toThrow('Sign in')
  expect(await readdir(join(running.root, 'cockpit-files'))).toEqual([id])
  behaviour.reads = false
  await expect(actions.attachedPicture({ id }, ctx)).rejects.toThrow('Only the cockpit owner')
})

it('offers to answer a terminal question only when the command holds the same one', async () => {
  const { far, open, ran } = await terminalOnLaptop()
  const revision = 'c'.repeat(64)
  const prompt = (question: string) => ({
    prompts: [{ id: proof.id, session: far.session, revision, questions: [{ question }] }],
  })
  command.answers.cards = prompt('Which shed?')
  await open()
  await until(async () => ran('cards').length === 1)
  const other = await open()
  expect(other.asking?.questions[0].question).toBe('Which bed?')
  expect(other.picker).toBeUndefined()
  const same = await terminalOnLaptop()
  command.answers.cards = prompt('Which bed?')
  const { picker } = await reach(same.open, (chat) => !!chat.picker)
  expect(picker).toMatchObject({ prompt: proof.id, revision })
})

it('lists what a helper asks beside the question its lane has open', async () => {
  const { waiting } = await terminalOnLaptop()
  const helper = {
    id: '01H',
    lane: 'l-2',
    host: 'laptop',
    fields: [],
    terminal_only: 'helper',
    fleet_warning: 'It deletes.',
  }
  command.answers.cards = { prompts: [], permissions: [helper] }
  await until(async () => (await waiting()).length === 2)
  expect(await waiting()).toMatchObject([
    {
      permission: {
        id: '01H',
        onlyThere: expect.stringContaining('open in the terminal') as string,
        warningKnown: false,
        ourWarning: 'It deletes.',
      },
    },
    { asking: { questions: [{ question: 'Which bed?' }] } },
  ])
})

it('keeps what a computer without a yes for answers asks, and whatever reason it gives', async () => {
  const { behaviour, feed, open, waiting } = await terminalOnLaptop()
  const read = { state: 'read', identity: `${key}:1`, busy: true, size: 0, start: 0 }
  behaviour.far = () => JSON.stringify({ ...read, data: deflateSync('').toString('base64') })
  Object.assign(feed.lanes.at(-1)!, { state: 'working', claudeSession: key })
  const about = { session: key, host: 'laptop', revision: 'a1' }
  const fields = [{ name: 'command', text: 'ls' }]
  command.answers.cards = {
    prompts: [],
    permissions: [{ ...about, id: '01P', lane: 'l-2', fields, terminal_only: 'not_allowed' }],
    in_terminal: [{ ...about, id: '01Q', terminal_only: 'from_next_year' }],
  }
  await until(async () => (await waiting()).length === 2)
  const words = (text: string) => expect.stringContaining(text) as string
  expect(await waiting()).toMatchObject([
    {
      permission: { id: '01P', fields, onlyThere: words('laptop lets this window look, but not') },
    },
    { permission: { id: '01Q', onlyThere: words('This takes no answer from here.') } },
  ])
  expect(await open()).toMatchObject({ asksPermission: true })
})

it('takes an entry without words for the question its chat shows, read anew when it has to', async () => {
  const { behaviour, feed, waiting } = await terminalOnLaptop()
  const withQuestion = behaviour.far!
  const read = { state: 'read', identity: `${key}:1`, busy: true, size: 0, start: 0 }
  behaviour.far = () => JSON.stringify({ ...read, data: deflateSync('').toString('base64') })
  Object.assign(feed.lanes.at(-1)!, { claudeSession: key })
  const entry = { id: '01Q', session: key, host: 'laptop', revision: 'a1', terminal_only: 'quotes' }
  command.answers.cards = { prompts: [], in_terminal: [entry] }
  await until(async () => (await waiting()).length === 1)
  expect(await waiting()).toMatchObject([{ permission: { id: '01Q', mayBeQuestion: true } }])
  behaviour.far = withQuestion
  expect(await waiting()).toMatchObject([{ asking: { questions: [{ question: 'Which bed?' }] } }])
  let reads = 0
  behaviour.far = () => {
    reads++
    throw new Error('It hangs.')
  }
  await waiting()
  expect(reads).toBe(1)
})

it('keeps a request without words beside the question of the same session', async () => {
  const { feed, waiting } = await terminalOnLaptop()
  Object.assign(feed.lanes.at(-1)!, { claudeSession: key })
  const about = { session: key, host: 'laptop', revision: 'a1' }
  const prompt = { ...about, id: '01A', lane: 'l-2', questions: [{ question: 'Which bed?' }] }
  const entry = { ...about, id: '01H', terminal_only: 'too_long' }
  command.answers.cards = { prompts: [prompt], in_terminal: [entry] }
  await until(async () => (await waiting()).length === 2)
  const [request, question] = await waiting()
  expect(request).toMatchObject({ permission: { id: '01H' } })
  expect(request).not.toHaveProperty('permission.mayBeQuestion')
  expect(question).toHaveProperty('asking')
})

it('says that nothing was sent only once the command closed the key, and only a check closes one', async () => {
  const { actions, ctx, open, ran, root } = await terminalOnLaptop()
  const { session } = await open()
  command.answers.status = { id: null, state: 'unknown' }
  command.answers.send = { result: 'unknown', id: null }
  const message = { place: 'garden', lane: 'l-2', session, key, text: 'Water it' }
  expect(await actions.send(message, ctx)).toMatchObject({ state: 'unknown' })
  expect((await actions.receipts({ keys: [key] }, ctx)).receipts[key].state).toBe('unknown')
  const terminal = terminalMessages(join(root, 'lane-message'), scanReplies)
  expect(await terminal.pickerOutcome(otherKey)).toBe('unknown')
  expect(ran('close')).toEqual([])
  const actor = 'ultimate:owner@example.com'
  const permission = { id: '01P', revision: 'a1', key: otherKey, answer: 'yes', check: true }
  const checks = async () => [
    (await actions.checkMessage({ key, age: 0 }, ctx)).state,
    (await actions.answerPermission(permission, ctx)).state,
    await terminal.pickerOutcome(otherKey, actor),
  ]
  command.answers.close = { result: 'unknown', id: null }
  expect(await checks()).toEqual(['unknown', 'unknown', 'unknown'])
  command.answers.close = { id: proof.id, state: 'refused', closed: true }
  expect(await checks()).toEqual(['refused', 'refused', 'closed'])
  command.answers.status = { id: proof.id, state: 'refused' }
  expect(await terminal.pickerOutcome(otherKey, actor)).toBe('closed')
  expect(ran('close')[0].args).toEqual(['close', '--key', key, '--actor', actor])
})

it('asks again what became of a second scan after the first one was refused', async () => {
  const { actions, ctx, open, ran } = await terminalOnLaptop()
  const { session } = await open()
  const needs = { approves: 'deletion' }
  const approval = { place: 'garden', lane: 'l-2', session, key, text: 'Clear it', needs }
  const send = () => actions.send({ ...approval, confirmation: proof }, ctx)
  command.answers.send = { result: 'refused', id: null, code: 'confirm_failed' }
  expect(await send()).toMatchObject({ state: 'refused', scan: true })
  const look = async () => (await actions.receipts({ keys: [key] }, ctx)).receipts[key].state
  const { promise, resolve } = Promise.withResolvers<object>()
  command.answers.status = promise
  const lookedBefore = look()
  await until(async () => ran('status').length === 1)
  command.answers.send = { result: 'unknown', id: proof.id }
  expect(await send()).toMatchObject({ state: 'unknown' })
  resolve({ id: null, state: 'unknown' })
  expect(await lookedBefore).toBe('unknown')
  command.answers.status = { id: proof.id, state: 'queued' }
  expect(await look()).toBe('queued')
})

it('sends no answer to a permission request that changed or closed', async () => {
  const { actions, ctx, ran } = await terminalOnLaptop()
  const fields = [{ name: 'command', text: 'rm -rf ./old' }]
  const card = { id: '01P', revision: 'a1', session: key, lane: 'l-2', host: 'laptop', fields }
  const ended = [{ id: '01G', how: 'timed_out' }]
  command.answers.cards = { prompts: [], permissions: [card], ended }
  command.answers.status = { id: proof.id, state: 'read' }
  const answer = (id: string, revision: string) =>
    actions.answerPermission({ id, revision, key: crypto.randomUUID(), answer: 'yes' }, ctx)
  expect(await answer('01P', 'b2')).toMatchObject({ state: 'refused' })
  expect(await answer('01G', 'a1')).toEqual({ state: 'ended', ending: 'refused' })
  expect(ran('send')).toEqual([])
  expect(await answer('01P', 'a1')).toEqual({ state: 'used' })
  expect(ran('send')[0].args.join(' ')).toContain('--permission 01P --revision a1')
})

it('keeps the request of a computer that no longer answers as last seen, without a way to answer', async () => {
  const { actions, ctx, ran, waiting } = await terminalOnLaptop()
  const card = { id: '01P', revision: 'a1', session: key, lane: 'l-2', host: 'laptop', fields: [] }
  const blocked = { ...card, id: '01Q', blocks_at: new Date(Date.now() + 90_000).toISOString() }
  command.answers.cards = { prompts: [], permissions: [card, blocked] }
  const shown = async () =>
    (await waiting()).flatMap((item) => ('permission' in item ? [item.permission] : []))
  await until(async () => (await shown()).length === 2)
  const later = Date.now() + 120_000
  vi.spyOn(Date, 'now').mockImplementation(() => later)
  command.answers.cards = { prompts: [], permissions: [], unreachable: ['laptop'] }
  expect(await shown()).toMatchObject([{ id: '01P', onlyThere: 'laptop does not answer now.' }])
  const asked = { id: '01P', revision: 'a1', key: crypto.randomUUID(), answer: 'yes' }
  expect((await actions.answerPermission(asked, ctx)).state).toBe('refused')
  expect(ran('send')).toEqual([])
  vi.mocked(Date.now).mockRestore()
})

it('keeps one entry of a silent computer, with the words it had', async () => {
  const { root } = await terminalOnLaptop()
  let time = 3000
  const scans = { prepared: () => undefined, refusal: () => undefined }
  const terminal = terminalMessages(join(root, 'lane-message'), scans, () => time)
  const about = { id: '01P', session: key, host: 'laptop', revision: 'a1' }
  const fields = [{ name: 'command', text: 'ls' }]
  command.answers.cards = { prompts: [], permissions: [{ ...about, lane: 'l-2', fields }] }
  await terminal.permissions()
  const entry = { ...about, terminal_only: 'no_answer' }
  command.answers.cards = { prompts: [], in_terminal: [entry], unreachable: ['laptop'] }
  for (let n = 0; n < 4; n++) {
    time += 3000
    expect(await terminal.permissions()).toMatchObject([
      { lane: 'l-2', shown: { fields, onlyThere: 'laptop does not answer now.' } },
    ])
  }
})

it('keeps a permission without a way to answer when reading requests fails', async () => {
  const { root, ran } = await terminalOnLaptop()
  let time = 3000
  const scans = { prepared: () => undefined, refusal: () => undefined }
  const terminal = terminalMessages(join(root, 'lane-message'), scans, () => time)
  const card = { id: '01P', revision: 'a1', session: key, host: 'laptop', lane: 'l-2', fields: [] }
  command.answers.cards = { prompts: [], permissions: [card] }
  expect((await terminal.permissions())[0].shown.onlyThere).toBeUndefined()
  command.answers.cards = {}
  time += 61_000
  const onlyThere = 'This takes no answer from here. Answer in its terminal on laptop.'
  expect(await terminal.permissions()).toMatchObject([{ shown: { id: card.id, onlyThere } }])
  const asked = { ...card, key: crypto.randomUUID(), answer: 'yes' as const }
  expect(await terminal.answerPermission('owner', asked)).toEqual({
    state: 'refused',
    reason: `${onlyThere} Nothing was sent.`,
  })
  expect(ran('send')).toEqual([])
  command.answers.cards = { prompts: [] }
  expect(await terminal.permissions()).toEqual([])
})

it('gives an entry without words to no project only when every lane there has another session', async () => {
  const { root } = await terminalOnLaptop()
  const scans = { prepared: () => undefined, refusal: () => undefined }
  const terminal = terminalMessages(join(root, 'lane-message'), scans, () => 3000)
  const entry = { id: '01Q', session: key, host: 'laptop', revision: 'a1', terminal_only: 'quotes' }
  command.answers.cards = { prompts: [], in_terminal: [entry] }
  const on = { id: 'l-2', host: 'laptop', lead: 'claude' as const, state: 'idle' as const }
  const other = { ...on, id: 'l-3', claudeSession: otherKey }
  expect(await terminal.strays([other])).toMatchObject([{ session: key }])
  expect(await terminal.strays([other, on])).toEqual([])
  expect(await terminal.strays([other, { ...on, state: 'offline' }])).toHaveLength(1)
  const mine = { ...on, claudeSession: key }
  expect(await terminal.strays([other, mine])).toEqual([])
  const unsure = { ...lane('l-2', on), ...mine, isSessionUnsure: true } as ServerLane
  expect(await terminal.strays([other, unsure])).toEqual([])
  expect(terminal.asksPermission(unsure)).toBe(false)
})

it('keeps the question of a silent computer until a fresh reading shows it answered', async () => {
  const { behaviour, feed, waiting } = await terminalOnLaptop()
  const asked = [{ laneId: 'l-2', asking: { questions: [{ question: 'Which bed?' }] } }]
  const orchard = feed.lanes.at(-1)!
  orchard.claudeSession = otherKey
  expect(await waiting()).toMatchObject(asked)
  behaviour.far = () => {
    throw new Error('It does not answer.')
  }
  const reason = 'laptop does not answer.'
  feed.freshness = { state: 'stale', at: 1, reason, off: true }
  expect(await waiting()).toMatchObject(asked)
  feed.freshness = { state: 'fresh', at: 2 }
  expect(await waiting()).toMatchObject(asked)
  orchard.claudeSession = otherKey.replace('9', '8')
  expect(await waiting()).toMatchObject([{ cannotRead: 'laptop' }])
  orchard.claudeSession = key
  expect(await waiting()).toMatchObject(asked)
  feed.lanes.at(-1)!.state = 'working'
  expect(await waiting()).toEqual([])
  feed.lanes.at(-1)!.state = 'waiting'
  feed.freshness = { state: 'stale', at: 2, reason, off: true }
  expect(await waiting()).toMatchObject([{ reason: expect.stringContaining(reason) as string }])
})

it('says beside a request that the chat of its lane cannot be read', async () => {
  const { behaviour, ctx, feed, waiting } = await terminalOnLaptop()
  behaviour.far = undefined
  const about = { session: key, lane: 'l-2', host: 'laptop' }
  const helper = { ...about, id: '01P', revision: 'a1', fields: [] }
  command.answers.cards = { prompts: [], permissions: [helper] }
  expect(await waiting()).toMatchObject([{ permission: { id: '01P' } }, { cannotRead: 'laptop' }])
  const cockpit = ctx.host.need(CockpitApi)
  vi.spyOn(cockpit, 'places').mockResolvedValue([{ id: 'garden' }, { id: 'orchard' }] as never)
  const over = [{ ...feed.lanes.at(-1)!, state: 'offline' as const }]
  const here = { ...(await cockpit.lanes('garden')), lanes: over }
  vi.spyOn(cockpit, 'lanes').mockResolvedValueOnce(here)
  expect(await waiting()).toEqual([])
})

it('keeps no question of a lane on this computer, whose chat can still be read', async () => {
  const { behaviour, feed, root, waiting } = await terminalOnLaptop()
  const orchard = feed.lanes.at(-1)!
  Object.assign(orchard, { host: 'box', claudeSession: key, pid: 77 })
  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  const fields = Array.from({ length: 30 }, (_, at) => (at === 18 ? '777' : '1'))
  await write('77/stat', `77 (claude) S ${fields.join(' ')}`)
  const record = { pid: 77, procStart: '777', sessionId: key, entrypoint: 'cli' }
  await write('.claude/sessions/77.json', JSON.stringify({ ...record, kind: 'interactive' }))
  const read = JSON.parse(behaviour.far!()) as { data: string }
  const chat = inflateSync(Buffer.from(read.data, 'base64')).toString()
  await write(`.claude/projects/p/${key}.jsonl`, chat)
  expect(await waiting()).toMatchObject([{ asking: { questions: [{ question: 'Which bed?' }] } }])
  feed.freshness = { state: 'stale', at: 1, reason: 'The lane feed did not answer.' }
  const [shown] = await waiting()
  expect(shown).toHaveProperty('reason')
  expect(shown).not.toHaveProperty('asking')
  expect(shown).not.toHaveProperty('cannotRead')
})

it('hides that a lane is paused after an answer from here, until a newer lane list says so', async () => {
  const { actions, behaviour, ctx, feed, waiting } = await terminalOnLaptop()
  const read = { state: 'read', identity: `${key}:1`, busy: false, size: 0, start: 0 }
  const data = deflateSync('').toString('base64')
  behaviour.far = () => JSON.stringify({ ...read, data })
  const about = { session: key, lane: 'l-2', host: 'laptop', fields: [] }
  const answer = async (id: string, ...others: string[]) => {
    const permissions = [id, ...others].map((name) => ({ ...about, id: name, revision: 'a1' }))
    command.answers.cards = { prompts: [], permissions }
    command.answers.status = { id: proof.id, state: 'read' }
    const asked = { id, revision: 'a1', key: crypto.randomUUID(), answer: 'yes' }
    expect(await actions.answerPermission(asked, ctx)).toEqual({ state: 'used' })
    command.answers.cards = { prompts: [], permissions: [] }
  }
  feed.lanes.at(-1)!.tmux = { socket: 'lanes', session: 'orchard' }
  const paused = [{ laneId: 'l-2', reason: expect.stringContaining('bld open l-2-in-bld') }]
  await answer('01P')
  expect(await waiting()).toEqual([])
  feed.freshness = { state: 'fresh', at: Date.now() + 1 }
  expect(await waiting()).toEqual(paused)
  feed.freshness = { state: 'fresh', at: 1 }
  await answer('01Q', '01R')
  expect(await waiting()).toEqual(paused)
})

it('knows when a question was answered from here, until something else is open', async () => {
  const { root } = await terminalOnLaptop()
  const start = Date.now()
  let time = start
  const scans = { prepared: () => undefined, refusal: () => undefined }
  const terminal = terminalMessages(join(root, 'lane-message'), scans, () => time)
  const about = { session: key, lane: 'l-2', host: 'laptop', revision: 'a1' }
  const questions = [{ question: 'Which bed?', options: [{ label: 'The old one' }] }]
  command.answers.cards = { prompts: [{ ...about, id: proof.id, questions }] }
  command.answers.status = { id: proof.id, state: 'read' }
  let whileSending: number | undefined
  Object.defineProperty(command.answers, 'send', {
    get() {
      whileSending = terminal.answeredAt('l-2')
      time = start + 1
      return { id: proof.id, result: 'sent' }
    },
  })
  const { lane: _lane, ...open } = about
  const answer = { ...open, key: otherKey, selections: [[0]], comments: [null] }
  expect(await terminal.answerPicker('owner@example.com', answer)).toEqual({ state: 'sent' })
  expect(whileSending).toBe(start)
  expect(terminal.answeredAt('l-2')).toBe(start + 1)
  command.answers.cards = { prompts: [], permissions: [{ ...about, id: '01P', fields: [] }] }
  await terminal.sweep()
  expect(terminal.answeredAt('l-2')).toBeUndefined()
})

it('says a main lane stopped on an error only while it rests on one', async () => {
  const failing = quietRelease()
  const overview = failing.docs['ultimate.conversation-overview'] as {
    conversations: Record<string, { runState: string }>
  }
  overview.conversations[failing.main].runState = 'error'
  expect(await (await garden(failing)).stopped()).toMatchObject({
    state: 'stopped',
    laneId: 'ultimate:garden',
  })
  expect(await (await garden(quietRelease())).stopped()).toEqual({ state: 'no' })
  const { running, stopped } = await garden(quietRelease())
  running.root = '/elsewhere'
  expect(await stopped()).toEqual({ state: 'unknown' })
})

it('says a question may be missing when the chat of a waiting lane cannot be read', async () => {
  const { feed, waiting } = await garden()
  expect(await waiting()).toEqual([])
  feed.lanes[1].state = 'waiting'
  expect(await waiting()).toEqual([
    {
      laneId: 'l-1',
      reason: expect.stringMatching(
        /^l-1 on box waits for you, but its question cannot be read/,
      ) as string,
    },
  ])
})

const patchOf = (...lines: string[]) =>
  ['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1,2 +1,3 @@', ...lines].join('\n')
const edited = { status: 'modified', additions: 1, deletions: 1 }
const branchDiff = {
  state: 'working',
  target: 'main',
  base: 'a'.repeat(40),
  files: [
    { ...edited, path: 'beds.ts', patch: patchOf(' const beds = 2', '-old', '+new') },
    { ...edited, path: 'new.png', oldPath: 'old.png', status: 'renamed', binary: true },
  ],
}

async function changed(diff: unknown = branchDiff) {
  const older = busyRelease()
  older.answers['diff/branch'] = diff
  older.answers['diff/image'] = 'data:image/png;base64,AAAA'
  const made = await garden(older)
  const branch = { place: 'garden', conversation: 500 }
  return {
    ...made,
    reads: () => made.asked.filter((path) => path.includes('/diff/')).length,
    changes: async (more: object = {}) =>
      await made.actions.changes({ ...branch, ...more }, made.ctx),
    image: async (path: string, side: 'before' | 'after') =>
      await made.actions.changedImage({ ...branch, path, side }, made.ctx),
  }
}

it('shows the changes of a branch, read once for all pages, and again after it commits', async () => {
  const { changes, emit, image, reads } = await changed()
  const [first] = await Promise.all([changes(), changes()])
  expect(first).toMatchObject({
    state: 'open',
    diff: { target: 'main', files: [{ path: 'beds.ts' }, { path: 'new.png', binary: true }] },
  })
  expect(reads()).toBe(1)
  expect(await image('new.png', 'before')).toEqual({
    state: 'open',
    src: 'data:image/png;base64,AAAA',
  })
  expect(reads()).toBe(2)
  const committed = { id: 9, kind: 'event.coding-tools.committed', data: { conversation: 500 } }
  emit('doc', { kind: 'ultimate.event-feed', value: { events: [committed] } })
  await until(async () => (await changes()) && reads() === 3)
})

it('refuses changes and images to anyone it does not admit, before asking that Ultimate', async () => {
  const { asked, behaviour, changes, image } = await changed()
  behaviour.reads = false
  await expect(changes()).rejects.toThrow('Only the cockpit owner')
  await expect(image('new.png', 'after')).rejects.toThrow('Only the cockpit owner')
  expect(asked).toEqual([])
})

it('shows no button without a setting, and makes pictures only for an owner who may write', async () => {
  const { actions, admitted, asked, behaviour, ctx } = await changed()
  const branch = { place: 'garden', conversation: 500 }
  expect(await actions.pictures(branch, ctx)).toEqual({ state: 'off' })
  expect(await actions.makePictures(branch, ctx)).toMatchObject({ state: 'unavailable' })
  expect(admitted).toEqual(['read', 'write'])
  behaviour.admits = 0
  await expect(actions.makePictures(branch, ctx)).rejects.toThrow('Sign in again')
  await expect(actions.stopPictures(branch, ctx)).rejects.toThrow('Sign in again')
  behaviour.reads = false
  await expect(actions.pictures(branch, ctx)).rejects.toThrow('Only the cockpit owner')
  await expect(actions.branchPicture(branch, ctx)).rejects.toThrow('Only the cockpit owner')
  expect(asked).toEqual([])
})

it('reads only branches of that Ultimate, and only images its changes list', async () => {
  const { changes, image, reads } = await changed()
  expect(await changes({ conversation: 77 })).toMatchObject({ state: 'unavailable' })
  await expect(changes({ conversation: '500' })).rejects.toThrow('the number of a branch')
  await expect(changes({ landing: '--output=x' })).rejects.toThrow('the commit')
  expect(reads()).toBe(0)
  for (const path of ['../../etc/logo.png', 'other.png', 'old.png', 'beds.ts'])
    expect(await image(path, 'after')).toMatchObject({ state: 'unavailable' })
  expect(reads()).toBe(1)
})

it('says why there are no changes to show, never that there are none', async () => {
  const reason = async ({ changes }: Awaited<ReturnType<typeof changed>>) => {
    const read = await changes()
    return read.state === 'unavailable' ? read.reason : undefined
  }
  expect(await reason(await changed(null))).toContain('closed without landing')
  expect(await reason(await changed({ files: [] }))).toContain('Update both')
  const old = await changed()
  delete old.older.answers['diff/branch']
  expect(await reason(old)).toContain('too old')
})

it('shows a landing only while it is the last one of its branch', async () => {
  const head = 'c'.repeat(40)
  const { changes } = await changed({ ...branchDiff, state: 'landed', head })
  expect(await changes({ landing: head })).toMatchObject({ state: 'open', diff: { head } })
  expect(await changes({ landing: 'd'.repeat(40) })).toMatchObject({ state: 'unavailable' })
})

it('hides secrets in a patch without moving its line numbers', () => {
  const label = 'PRIVATE KEY'
  const body = 'Ab3dEf6hIj9kLm2nOp5q'.repeat(3)
  const shown = shownPatch(
    patchOf(
      ` -----BEGIN ${label}-----`,
      `-${body}`,
      `+${body.toLowerCase()}`,
      ` -----END ${label}-----`,
      '+DB_PASSWORD=tomato',
      ' last',
    ),
  )
  expect(shown.split('\n')).toEqual([
    '@@ -1,2 +1,3 @@',
    ' [hidden]',
    '-[hidden]',
    '+[hidden]',
    ' [hidden]',
    '+DB_PASSWORD=[hidden]',
    ' last',
  ])
})

it('passes on what another Ultimate answers or says against it, without its secrets', async () => {
  const older = busyRelease()
  older.answers['plan/list'] = { notes: 'api_key=sk-ant-REDACTED' }
  const { ask } = await garden(older)
  expect(await ask(['plan', 'list'])).toEqual({
    state: 'answered',
    answer: { notes: expect.not.stringContaining('abcdefghij') },
  })
  expect(await ask(['diff', 'gone'])).toMatchObject({ state: 'unavailable' })
})

it('lists only the open to-dos', async () => {
  const older = busyRelease()
  older.docs.todos = {
    next: 4,
    items: [
      { id: 1, kind: 'todo', text: 'Choose the roses', owner: 'user' },
      { id: 2, kind: 'todo', text: 'Dig', owner: 'ultimate', done: 5 },
      { id: 3, kind: 'notice', text: 'Raining', owner: 'user' },
    ],
  }
  const { todos } = await garden(older)
  expect(await todos()).toEqual({
    state: 'known',
    todos: [{ id: 1, text: 'Choose the roses', owner: 'user' }],
  })
})

it('answers a to-do once, quoting it, ticks it only after that arrived, and says done only when it shows', async () => {
  const older = busyRelease()
  const item = { id: 7, text: 'Choose the roses', owner: 'user', at: 5 }
  older.docs.todos = { items: [item, { ...item, id: 8, owner: 'ultimate' }] }
  const { answer, asked, behaviour, emit, finish, questions, submitted } = await garden(older)
  const ticks = () => asked.filter((url) => url.endsWith('/inbox/actions/done')).length
  await until(async () => (await questions()).asks.length === 1)
  const [{ qid, revision, todo = '' }] = (await questions()).asks
  behaviour.hangUp = true
  expect(await answer(qid, revision, key, 'Red')).toMatchObject({ state: 'unknown' })
  behaviour.hangUp = false
  expect(await answer(qid, revision, key, 'Red')).toMatchObject({ state: 'unknown' })
  expect([submitted.length, ticks()]).toEqual([1, 0])
  expect(await answer(qid, revision, otherKey, 'White')).toEqual({ state: 'sent', open: true })
  expect(submitted[1]).toBe('> To-do #7: Choose the roses\n\nWhite')
  emit('doc', { kind: 'todos', value: { items: [{ ...item, done: 9 }] } })
  await until(async () => (await finish(qid, todo, true)).state === 'done')
  emit('doc', { kind: 'todos', value: { items: [{ ...item, text: 'Choose the tulips' }] } })
  await until(async () => JSON.stringify(await finish(qid, todo)).includes('to-do changed'))
  expect(ticks()).toBe(1)
})

it('sends one answer when two devices answer the same to-do at once', async () => {
  const older = busyRelease()
  older.docs.todos = { items: [{ id: 7, text: 'Choose the roses', owner: 'user', at: 5 }] }
  older.answers['inbox/done'] = { id: 7, done: 9 }
  const { answer, questions, submitted } = await garden(older)
  await until(async () => (await questions()).asks.length === 1)
  const [{ qid, revision }] = (await questions()).asks
  const both = [answer(qid, revision, key, 'Red'), answer(qid, revision, otherKey, 'White')]
  expect(await Promise.all(both)).toMatchObject([{ state: 'sent' }, { state: 'refused' }])
  expect(submitted).toHaveLength(1)
})

it('finds the question on the board of an Ultimate, which no other list has', async () => {
  const { questions, waiting } = await garden(quietRelease())
  expect(await questions()).toEqual({ asks: [], checking: true })
  await until(async () => (await questions()).asks.length === 1)
  expect((await questions()).asks[0].laneId).toMatch(/^ultimate:garden/)
  expect(await waiting()).toEqual([])
})

it('lists what the idle @ultimate asked in plain words until the user replies', async () => {
  const { askedInChats, behaviour, questions } = await garden()
  behaviour.said = 'The hose is mended. Shall I water it?'
  await until(async () => !(await questions()).checking)
  await until(async () => (await askedInChats()).asked.length === 1)
  expect((await askedInChats()).asked).toMatchObject([
    { laneId: 'ultimate:garden', text: 'The hose is mended. Shall I water it?' },
  ])
})

it('remembers that a lane asked while its computer or chat gives no answer', async () => {
  const { askedInChats, behaviour, feed } = await garden()
  const idle: ServerLane = { ...feed.lanes[1], id: 'l-2', host: 'laptop', state: 'idle' }
  feed.lanes.splice(0, 2, idle, { ...idle, id: 'l-3', host: 'box' })
  const says = (text: string) => () => {
    const message = { id: 'm1', stop_reason: 'end_turn', content: [{ type: 'text', text }] }
    const chat = `${JSON.stringify({ type: 'assistant', message })}\n`
    const data = deflateSync(chat).toString('base64')
    const read = { state: 'read', busy: false, size: chat.length, start: 0, data }
    return JSON.stringify({ ...read, identity: `${key}:${text}` })
  }
  const becomes = async (expected: string) => {
    behaviour.now += 6 * 60_000
    const shown = async () =>
      (await askedInChats()).asked.map((of) => `${of.laneId}${of.isOld ? ' old' : ''}`).join()
    await until(async () => (await shown()) === expected)
    expect(await shown()).toBe(expected)
  }
  behaviour.far = says('Shall I water it?')
  await becomes('l-2')
  feed.freshness = { state: 'stale', at: 1, reason: 'No recent reading.' }
  await becomes('l-2 old')
  feed.freshness = { state: 'fresh', at: 2 }
  behaviour.far = undefined
  await becomes('l-2 old')
  behaviour.far = says('It is watered.')
  await becomes('')
})

function withThreads() {
  const older = busyRelease()
  const { conversations } = older.frames as { conversations: object[] }
  const thread = (id: number, title: string, more: object = {}) => ({
    id,
    label: 'thread',
    title,
    branchOf: { conversationId: 42, at: 40 },
    inputAt: id,
    answerAt: id + 1,
    busy: false,
    ...more,
  })
  conversations.push(
    thread(700, 'Which roses?', { busy: true }),
    thread(710, 'How deep?'),
    thread(715, 'Look Attached file: `beds.csv` (1 KB, text/csv) at `/srv/ga…'),
    thread(716, 'Attached file: `beds.csv` (1 KB, text/csv) at `/srv/garden/…'),
    thread(720, 'Closed one'),
    { ...thread(730, 'A helper'), label: 'worker', parentConversationId: 700, ownerTaskId: 7 },
  )
  older.frames.ui = {
    value: {
      'ext.conversations.concluded': [205, 720],
      'ext.conversations.seen': { 700: 1000 },
      'ext.conversations.seenSince': 1,
    },
  }
  const { conversations: overview } = older.docs['ultimate.conversation-overview'] as {
    conversations: Record<number, object>
  }
  overview[700] = { runState: 'working' }
  overview[710] = { runState: 'answered', feature: 'Beds' }
  overview[715] = { runState: 'queued' }
  return older
}
const inThread = (id: number) => ({ lane: `ultimate:garden:${id}` })

it('lists the open threads of @ultimate, and sends to exactly the one on screen', async () => {
  const { actions, ctx, emit, older, paths, send, submitted, work } = await garden(withThreads())
  const read = await work()
  expect(read.threads).toMatchObject([
    { id: 716, title: 'beds.csv' },
    { id: 715, title: 'Look', runState: 'idle', underway: null },
    { id: 710, title: 'How deep?', feature: 'Beds', from: null, underway: null, unseen: true },
    { id: 700, title: 'Which roses?', underway: 'self', unseen: false },
  ])
  expect(read.threads).toHaveLength(4)
  const chat = async (id: number) => {
    const opened = await actions.session({ place: 'garden', ...inThread(id) }, ctx)
    if (opened.state !== 'open') throw new Error(opened.reason)
    return opened
  }
  const { session, sending } = await chat(710)
  expect(sending.state).toBe('ready')
  older.answers['attachments/upload'] = { id: 'u', path: '/srv/garden/attachments/u/file' }
  const files = [await attach(actions, ctx, 'beds.csv', Buffer.from('bed,crop'))]
  paths.clear()
  expect(await send(session, { ...inThread(700), key: otherKey })).toMatchObject({
    state: 'refused',
  })
  expect(await send(session, { ...inThread(710), files })).toEqual({ state: 'sent' })
  expect([...paths]).toEqual(['/api/conversations/710/submit'])
  expect(submitted).toHaveLength(1)
  expect(submitted[0]).toContain('/srv/garden/attachments/u/file')
  expect((await chat(720)).sending).toEqual({
    state: 'unavailable',
    reason: 'This thread has closed. Its conversation stays here.',
  })
  emit('ui', { value: { 'ext.conversations.concluded': [710, 720] } })
  await reach(work, ({ threads }) => threads.length === 3)
  expect(await send(session, { ...inThread(710), key: otherKey })).toMatchObject({
    state: 'refused',
  })
})

it('starts one thread from @ultimate however often it is asked, and never from another chat', async () => {
  const { actions, admitted, ctx, older, opened, send, started, submitted } = await garden()
  const { session } = await opened()
  const start = (change: object = {}) => send(session, { thread: true, ...change })
  expect(await start()).toEqual({
    state: 'refused',
    reason: 'This Ultimate cannot start threads. Update it, then try again.',
  })
  older.answers['threads/start'] = '#42 has no finished turn to fork yet'
  expect(await start()).toEqual({
    state: 'refused',
    reason: 'No thread was started: #42 has no finished turn to fork yet',
  })
  older.answers['threads/start'] = { id: 900 }
  started.length = 0
  admitted.length = 0
  expect(await start()).toEqual({ state: 'sent', thread: 900 })
  expect(admitted[0]).toBe('write')
  expect(await start()).toEqual({ state: 'sent', thread: 900 })
  expect(await actions.receipts({ keys: [key] }, ctx)).toEqual({
    receipts: { [key]: { state: 'sent', thread: 900 } },
  })
  expect(await send(session)).toMatchObject({ state: 'refused' })
  expect(started).toEqual([{ source: 42, text: 'Water it' }])
  const branch = await actions.session({ place: 'garden', ...inThread(500) }, ctx)
  if (branch.state !== 'open') throw new Error(branch.reason)
  expect(await send(branch.session, { ...inThread(500), key: otherKey, thread: true })).toEqual({
    state: 'refused',
    reason: 'Only an @ultimate can start a thread. Open its chat.',
  })
  expect(started).toHaveLength(1)
  expect(submitted).toEqual([])
})

it('does not start a thread again that it could not confirm', async () => {
  const { behaviour, older, opened, send, started } = await garden()
  const { session } = await opened()
  behaviour.hangUp = true
  expect(await send(session, { thread: true })).toMatchObject({ state: 'unknown' })
  behaviour.hangUp = false
  expect(await send(session, { thread: true })).toMatchObject({ state: 'unknown' })
  expect(started).toHaveLength(1)
  older.answers['threads/start'] = 'Session is closed'
  const closing = { thread: true, key: otherKey }
  expect(await send(session, closing)).toMatchObject({ state: 'unknown' })
  expect(await send(session, closing)).toMatchObject({ state: 'unknown' })
  expect(started).toHaveLength(2)
})

it('stops only the running conversation on screen, and says when nothing ran or none answered', async () => {
  const { actions, admitted, behaviour, ctx, opened, paths, running } = await garden(withThreads())
  const chat = async (id: number) => {
    const read = await actions.session({ place: 'garden', ...inThread(id) }, ctx)
    if (read.state !== 'open') throw new Error(read.reason)
    return read
  }
  const stop = async (of: string, session: string) =>
    await actions.stop({ place: 'garden', lane: of, session }, ctx)
  const main = await opened()
  const thread = await chat(700)
  const idle = await chat(710)
  const helper = await chat(510)
  expect(thread.canStop).toBe(true)
  for (const { canStop } of [main, idle, helper]) expect(canStop).toBeUndefined()
  expect(await chat(715)).toMatchObject({
    waits: true,
    busy: false,
    about: { title: 'Look' },
  })
  for (const { waits } of [main, thread, idle]) expect(waits).toBeUndefined()
  paths.clear()
  admitted.length = 0
  expect(await stop(thread.lane, thread.session)).toEqual({ state: 'stopped' })
  expect(admitted).toEqual(['write'])
  expect([...paths]).toEqual(['/api/conversations/700/abort'])
  paths.clear()
  expect(await stop(idle.lane, idle.session)).toEqual({ state: 'idle' })
  expect(await stop(main.lane, main.session)).toEqual({ state: 'idle' })
  expect(await stop(helper.lane, helper.session)).toMatchObject({ state: 'refused' })
  expect(await stop(thread.lane, idle.session)).toMatchObject({ state: 'refused' })
  expect(await stop('l-1', thread.session)).toMatchObject({
    state: 'refused',
    reason: expect.stringContaining('in its terminal') as string,
  })
  expect([...paths]).toEqual([])
  behaviour.hangUp = true
  expect(await stop(thread.lane, thread.session)).toMatchObject({ state: 'unknown' })
  behaviour.hangUp = false
  running.pid = 200
  expect(await stop(thread.lane, thread.session)).toEqual({ state: 'stopped' })
  behaviour.admits = 0
  await expect(stop(thread.lane, thread.session)).rejects.toThrow('Sign in again')
  expect([...paths]).toEqual(['/api/conversations/700/abort'])
})

it('offers no Stop for a branch that only waits for the Lander', async () => {
  const older = busyRelease()
  const index = older.docs['ultimate.workspaces'] as { queue: object[] }
  const item = { id: 'a', conversationId: 500, source: '/srv/garden', target: 'main', at: 9 }
  index.queue = [{ ...item, tip: 'd'.repeat(40), state: 'queued', steps: [] }]
  const { actions, ctx } = await garden(older)
  const read = await actions.session({ place: 'garden', ...inThread(500) }, ctx)
  expect(read).toMatchObject({ state: 'open', busy: true })
  expect(read).not.toHaveProperty('canStop')
})

it('says that a lane has ended and what starts it, and doubts only one that runs', async () => {
  const { behaviour, feed, actions, ctx } = await garden()
  const reason = async (state: 'offline' | 'idle', startsAs?: string) => {
    behaviour.startsAs = startsAs
    feed.lanes[1] = { ...feed.lanes[1], lead: 'claude', state }
    return await actions.session({ place: 'garden', lane: 'l-1' }, ctx)
  }
  const ended = 'This lane has ended.'
  expect(await reason('offline')).toEqual({ state: 'unavailable', reason: ended })
  expect(await reason('offline', 'garden')).toMatchObject({
    reason: `${ended} Start it with: bld start garden`,
  })
  expect(await reason('offline', "a b's")).toMatchObject({ reason: ended })
  expect(await reason('idle', 'garden')).toMatchObject({
    reason: expect.stringContaining('No session record here'),
  })
})

it('closes a lane once, for the owner, and only while nothing needs it', async () => {
  const { behaviour, feed, running, actions, ctx: base } = await garden()
  const ctx = { ...base, device: { login: 'owner@example.com' } } as ActionContext
  behaviour.laneMessage = join(running.root, 'lane-message')
  await writeFile(join(running.root, 'lane-close'), '', { mode: 0o700 })
  const session = 'a'.repeat(64)
  const hidden = { tmux: null, thread: null, port: null, ended: null }
  const old = lane('l-9', { place: 'garden', state: 'offline', closable: true })
  const named = { place: 'garden', lane: 'l-9', host: 'box', session }
  const close = (change: object = {}) => actions.closeLane({ ...named, ...change }, ctx)
  const setLane = (change: object) =>
    (feed.lanes = [feed.lanes[0], { ...old, ...hidden, ...change }])
  command.runs.length = 0
  command.answers = {
    look: { result: 'open', session, since: null, agent: null, reopens: null },
    close: { result: 'closed' },
    check: { result: 'refused', reason: 'It did not close.' },
  }

  setLane({ closable: undefined })
  expect(await actions.lookToClose(named, ctx)).toMatchObject({ state: 'refused' })
  expect(await close()).toMatchObject({ state: 'refused' })
  expect(await close({ lane: 'ultimate:garden' })).toMatchObject({ state: 'refused' })
  setLane({ state: 'idle' })
  expect(await close()).toMatchObject({ state: 'refused' })
  setLane({})
  feed.freshness = { state: 'stale', at: 1, reason: 'box is away.' }
  expect(await close()).toMatchObject({ state: 'refused' })
  expect(command.runs).toEqual([])

  feed.freshness = { state: 'fresh', at: 1 }
  expect(await actions.lookToClose(named, ctx)).toMatchObject({ state: 'open', agentEnded: true })
  const both = await Promise.all([close(), close()])
  expect(both).toMatchObject([{ state: 'closed' }, { state: 'closed' }])
  const flags = ['--actor', 'ultimate:owner@example.com', '--host', 'box', '--lane', 'l-9']
  expect(command.runs.map(({ args }) => args)).toEqual([
    ['look', ...flags],
    ['close', ...flags, '--session', session],
  ])
  command.answers.close = {}
  expect(await close()).toEqual({ state: 'unknown' })
  expect(await close({ check: true })).toEqual({ state: 'refused', reason: 'It did not close.' })
  behaviour.admits = 0
  await expect(close()).rejects.toThrow('Sign in again')
  await expect(actions.lookToClose(named, ctx)).rejects.toThrow('Sign in again')
})

it('reopens a closed lane once, by its record alone, and only for the owner', async () => {
  const { behaviour, feed, running, actions, ctx: base } = await garden()
  const ctx = { ...base, device: { login: 'owner@example.com' } } as ActionContext
  behaviour.laneMessage = join(running.root, 'lane-message')
  await writeFile(join(running.root, 'lane-close'), '', { mode: 0o700 })
  const named = { host: 'box', lane: `l-${'9'.repeat(16)}`, record: 'b'.repeat(64) }
  const shown = { ...named, name: 'garden', reason: null, mail: true }
  const row = { ...shown, agent: 'claude', at: new Date(1).toISOString() }
  const reopen = (change: object = {}) =>
    actions.reopenLane({ place: 'garden', ...named, at: 1, ...change }, ctx)
  command.runs.length = 0
  command.answers = {
    closed: { result: 'list', lanes: [row, { ...row, project: 'shed' }], unread: [] },
    reopen: { result: 'opened', lane: named.lane },
    opened: { result: 'starting', lane: named.lane, reason: 'It asks something.' },
  }
  feed.lanes = [lane(named.lane, { place: 'garden' }) as (typeof feed.lanes)[0]]
  feed.freshness = { state: 'fresh', at: 2 }
  const listed = { lanes: [{ ...shown, lead: 'claude', at: 1 }], unread: [] }
  expect(await actions.closedLanes({ place: 'garden' }, ctx)).toEqual(listed)
  const twice = await Promise.all([reopen({ folder: '/etc' }), reopen()])
  expect(twice).toMatchObject([{ state: 'opened' }, { state: 'opened' }])
  const actor = ['--actor', 'ultimate:owner@example.com']
  const flags = [...actor, '--host', 'box', '--lane', named.lane, '--record', named.record]
  const runs = command.runs.map(({ args }) => args)
  expect(runs).toEqual([
    ['closed', ...actor],
    ['reopen', ...flags],
  ])
  expect(await reopen({ check: true })).toEqual({ state: 'starting', reason: 'It asks something.' })
  for (const bad of [{ host: '-x' }, { lane: '--record' }, { record: 'B'.repeat(64) }])
    await expect(reopen(bad)).rejects.toThrow('Name a closed lane')
  behaviour.admits = 0
  await expect(reopen()).rejects.toThrow('Sign in again')
  await expect(actions.closedLanes({ place: 'garden' }, ctx)).rejects.toThrow('Sign in again')
  expect(command.runs).toHaveLength(3)
})

it('starts a lane once per request, only for the owner, and a check that is refused ends nothing', async () => {
  const { behaviour, running, actions, ctx: base } = await garden()
  const ctx = { ...base, device: { login: 'owner@example.com' } } as ActionContext
  behaviour.laneMessage = join(running.root, 'lane-message')
  await writeFile(join(running.root, 'lane-start'), '', { mode: 0o700 })
  const { request } = await actions.newLaneRequest({}, ctx)
  const named = { request, host: 'box', project: 'garden', kind: 'project' as const }
  command.runs.length = 0
  command.answers = { started: { result: 'refused', code: 'not_shown', reason: 'No.' } }
  await Promise.all([actions.startLane(named, ctx), actions.startLane(named, ctx)])
  expect(command.runs.map(({ args }) => args[0])).toEqual(['start'])
  const checked = await actions.startLane({ ...named, check: true }, ctx)
  expect(checked).toEqual({ state: 'unknown', reason: 'No.' })
  behaviour.admits = 0
  await expect(actions.startLane(named, ctx)).rejects.toThrow('Sign in again')
})

it('offers only the listed projects when the program creates none, and no closed lanes without lane-close', async () => {
  const { behaviour, running, actions, ctx: base } = await garden()
  const ctx = { ...base, device: { login: 'owner@example.com' } } as ActionContext
  behaviour.laneMessage = join(running.root, 'lane-message')
  await writeFile(join(running.root, 'lane-start'), '', { mode: 0o700 })
  const project = { name: 'My Garden', host: 'box', color: '#5b8def', repo: null, open: null }
  const list = {
    result: 'list',
    computers: [{ id: 'box', name: 'box', reason: null }],
    projects: [{ ...project, asks: false, reason: null }],
    unfinished: [],
  }
  command.answers = { list: { ...list, creates: false }, closed: { result: 'refused' } }
  expect(await actions.newLaneChoices({}, ctx)).toMatchObject({
    creates: false,
    projects: [{ name: 'My Garden', reason: null }],
    closed: [],
  })
  expect(await actions.closedOffered(null, ctx)).toEqual({ offered: false })
  command.answers.list = list
  expect(await actions.newLaneChoices({}, ctx)).toMatchObject({ creates: true, projects: [] })
  await writeFile(join(running.root, 'lane-close'), '', { mode: 0o700 })
  expect(await actions.closedOffered(null, ctx)).toEqual({ offered: true })
  await expect(actions.newLaneChoices({}, ctx)).rejects.toThrow('closed lanes could not be read')
})
