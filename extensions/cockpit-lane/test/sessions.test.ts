import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { removeTemps, temp } from '../../../test/helpers.ts'
import { linuxProcesses, macProcesses } from '../processes.ts'
import type { Processes } from '../processes.ts'
import { isHere } from '../../../lib/is-here.ts'
import { laneId, localSessions, workerId } from '../sessions.ts'
import type { Target } from '../sessions.ts'

afterEach(removeTemps)

const sessionId = '11111111-2222-4333-8444-555555555555'
const otherId = '99999999-2222-4333-8444-555555555555'

async function machine() {
  const root = await temp()
  const home = join(root, 'home')
  const proc = join(root, 'proc')
  const panes = new Map<string, string>()
  const put = async (path: string, text: string) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }
  const places = (processes: Processes) =>
    localSessions({ home, processes, panes: async (socket) => panes.get(socket) ?? '' })
  const sessions = places(linuxProcesses(proc))
  return {
    home,
    put,
    places,
    panes,
    open: async (lane: Target, range: { length: number }) => await sessions(lane)(range),
    running: async (pid: number, started: string, tmux?: string) => {
      const fields = ['S', ...Array.from({ length: 18 }, () => '0'), started, '0']
      await put(join(proc, `${pid}/stat`), `${pid} (a (b) c) ${fields.join(' ')}\n`)
      await put(join(proc, `${pid}/environ`), tmux ? `A=1\0TMUX=${tmux},1,0\0` : 'A=1\0')
    },
    session: async (pid: number, change: object = {}) =>
      await put(
        join(home, `.claude/sessions/${pid}.json`),
        JSON.stringify({
          pid,
          sessionId,
          procStart: '100',
          entrypoint: 'cli',
          kind: 'interactive',
          status: 'busy',
          ...change,
        }),
      ),
    chat: async (id: string, text: string) =>
      await put(join(home, `.claude/projects/-srv-garden/${id}.jsonl`), text),
  }
}
const target = (lane: string, change: Partial<Target> = {}): Target => ({
  host: 'box',
  lane,
  lead: 'claude',
  thread: null,
  ...change,
})
const range = { length: 1000 }

it('opens the chat of a tmux lane and of a terminal lane, and ignores an agent’s own record', async () => {
  const box = await machine()
  await box.running(10, '100', '/tmp/tmux-1/lanes')
  box.panes.set('/tmp/tmux-1/lanes', '%2 10 garden\n%3 12 shed\n')
  await box.session(10, { tmux: 'garden:@1.%2' })
  await box.running(11, '100')
  await box.session(11, { sessionId: otherId })
  await box.running(12, '100', '/tmp/tmux-1/lanes')
  await box.session(12, { tmux: 'shed:@1.%3', entrypoint: 'pi-agent' })
  await box.chat(sessionId, 'tmux\n')
  await box.chat(otherId, 'terminal\n')
  const open = async (lane: string) => {
    const read = await box.open(target(lane), range)
    return read.state === 'read' ? read.slice.bytes.toString() : read.state
  }
  expect(await open(laneId('box', 'lanes', 'garden'))).toBe('tmux\n')
  expect(await open(laneId('box', '', 'terminal-11'))).toBe('terminal\n')
  expect(await open(laneId('box', 'lanes', 'shed'))).toBe('unavailable')
  expect(await open(laneId('box', 'default', 'garden'))).toBe('unavailable')
  expect(await open(laneId('laptop', 'lanes', 'garden'))).toBe('unavailable')
})

it('refuses a session whose tmux lane was renamed and whose old name another lane took', async () => {
  const box = await machine()
  const lane = target(laneId('box', 'lanes', 'garden'))
  await box.running(10, '100', '/tmp/tmux-1/lanes')
  for (const folder of ['.claude', '.claude-profiles/second']) {
    await box.put(
      join(box.home, folder, 'sessions/10.json'),
      JSON.stringify({
        pid: 10,
        sessionId,
        procStart: '100',
        entrypoint: 'cli',
        kind: 'interactive',
        tmux: 'garden:@1.%2',
      }),
    )
    await box.chat(sessionId, 'chat\n')
    box.panes.set('/tmp/tmux-1/lanes', '%2 10 garden\n')
    expect(await box.open(lane, range)).toMatchObject({ state: 'read' })
    box.panes.set('/tmp/tmux-1/lanes', '%2 10 orchard\n%5 20 garden\n')
    expect(await box.open(lane, range)).toMatchObject({ state: 'unavailable' })
    box.panes.set('/tmp/tmux-1/lanes', '%2 20 garden\n')
    expect(await box.open(lane, range)).toMatchObject({ state: 'unavailable' })
    await rm(join(box.home, folder, 'sessions'), { recursive: true })
  }
})

it('opens a session that runs under another Claude profile, and none when two claim one lane', async () => {
  const box = await machine()
  const profile = (path: string) => join(box.home, '.claude-profiles/second', path)
  const record = { pid: 10, procStart: '100', entrypoint: 'cli', kind: 'interactive' }
  const lane = target(laneId('box', 'lanes', 'garden'))
  const claim = (id: string) =>
    box.put(
      profile('sessions/10.json'),
      JSON.stringify({ ...record, sessionId: id, tmux: 'garden:@1.%2' }),
    )
  await box.running(10, '100', '/tmp/tmux-1/lanes')
  box.panes.set('/tmp/tmux-1/lanes', '%2 10 garden\n')
  await claim(sessionId)
  await box.put(profile(`projects/-srv-garden/${sessionId}.jsonl`), 'second\n')
  expect(await box.open(lane, range)).toMatchObject({
    state: 'read',
    identity: `${sessionId}:10:100`,
  })
  await box.session(10, { tmux: 'garden:@1.%2' })
  expect(await box.open(lane, range)).toMatchObject({ state: 'read' })
  await claim(otherId)
  expect(await box.open(lane, range)).toMatchObject({ state: 'unavailable' })
})

it('opens the session the feed names whatever its lane is called, and only while it runs', async () => {
  const box = await machine()
  await box.running(10, '100')
  await box.session(10)
  await box.chat(sessionId, 'named\n')
  await box.running(11, '100')
  await box.session(11, { sessionId: otherId })
  const open = async (session: string) => await box.open(target('l-any', { session }), range)
  expect(await open(sessionId)).toMatchObject({ state: 'read', identity: `${sessionId}:10:100` })
  const left = { session: sessionId, tmux: { socket: 'lanes', session: 'garden' } }
  expect(await box.open(target('l-any', left), range)).toMatchObject({ state: 'unavailable' })
  await box.session(11)
  expect(await open(sessionId)).toMatchObject({ state: 'unavailable' })
  const terminal = laneId('box', '', 'terminal-11')
  expect(await box.open(target(terminal, { session: sessionId }), range)).toMatchObject({
    identity: `${sessionId}:11:100`,
  })
  await box.session(11, { sessionId: otherId })
  await box.running(12, '100', '/tmp/tmux-1/lanes')
  await box.session(12, { sessionId: otherId, tmux: 'garden:@1.%2' })
  box.panes.set('/tmp/tmux-1/lanes', '%2 12 garden\n')
  await box.chat(otherId, 'other\n')
  const garden = target(laneId('box', 'lanes', 'garden'), { session: otherId })
  expect(await box.open(garden, range)).toMatchObject({ identity: `${otherId}:12:100` })
  await box.running(11, '200')
  expect(await open(otherId)).toMatchObject({ state: 'unavailable' })
  await box.running(10, '200')
  expect(await open(sessionId)).toMatchObject({ state: 'unavailable' })
  expect(await box.open(target(terminal, { session: sessionId }), range)).toMatchObject({
    state: 'unavailable',
  })
})

it('opens the session that runs in the lane when the feed still names one that moved elsewhere', async () => {
  const box = await machine()
  await box.running(10, '100')
  await box.session(10, { sessionId: otherId })
  await box.chat(otherId, 'of the lane\n')
  await box.running(11, '100')
  await box.session(11)
  await box.chat(sessionId, 'moved elsewhere\n')
  const lane = target(laneId('box', '', 'terminal-10'), { session: sessionId })
  expect(await box.open(lane, range)).toMatchObject({ identity: `${otherId}:10:100` })
})

it('opens the session the feed names when two run in one lane, and none when it names neither', async () => {
  const box = await machine()
  for (const [pid, id] of [
    [10, sessionId],
    [11, otherId],
  ] as const) {
    await box.running(pid, '100', '/tmp/tmux-1/lanes')
    await box.session(pid, { sessionId: id, tmux: `garden:@1.%${pid}` })
    await box.chat(id, 'one\n')
  }
  box.panes.set('/tmp/tmux-1/lanes', '%10 10 garden\n%11 11 garden\n')
  const open = async (session?: string) =>
    await box.open(target(laneId('box', 'lanes', 'garden'), { session }), range)
  expect(await open(sessionId)).toMatchObject({ identity: `${sessionId}:10:100` })
  expect(await open(otherId)).toMatchObject({ identity: `${otherId}:11:100` })
  expect(await open()).toMatchObject({ state: 'unavailable' })
})

it('opens the session the feed names with its process, in any tmux and outside it, and no other', async () => {
  const box = await machine()
  await box.running(10, '100', '/Users/you/any tmux')
  await box.session(10, { tmux: 'main:@1.%2' })
  await box.running(11, '100')
  await box.session(11, { sessionId: otherId })
  await box.chat(sessionId, 'chat\n')
  await box.chat(otherId, 'other\n')
  const open = async (session: string | undefined, pid?: number) =>
    (await box.open(target('l-own', { session, pid }), range)).state
  expect(await open(sessionId, 10)).toBe('read')
  expect(await open(otherId, 11)).toBe('read')
  expect(await open(sessionId)).toBe('unavailable')
  expect(await open(undefined, 10)).toBe('unavailable')
  expect(await open(sessionId, 11)).toBe('unavailable')
  expect(await open(otherId, 10)).toBe('unavailable')
  await box.running(10, '200')
  expect(await open(sessionId, 10)).toBe('unavailable')
})

it('keeps to the session in the lane when the feed names the process of another lane', async () => {
  const box = await machine()
  await box.running(10, '100', '/tmp/tmux-1/lanes')
  await box.session(10, { tmux: 'garden:@1.%2' })
  await box.running(11, '100', '/tmp/tmux-1/lanes')
  await box.session(11, { sessionId: otherId, tmux: 'shed:@2.%3' })
  box.panes.set('/tmp/tmux-1/lanes', '%2 10 garden\n%3 11 shed\n')
  await box.chat(sessionId, 'garden\n')
  await box.chat(otherId, 'shed\n')
  const garden = target(laneId('box', 'lanes', 'garden'), { session: otherId, pid: 11 })
  expect(await box.open(garden, range)).toMatchObject({ identity: `${sessionId}:10:100` })
})

it('takes the start of a process on a Mac from ps, to the second', async () => {
  const box = await machine()
  const start = 'Tue Dec  1 15:07:45 2026'
  await box.session(10, { tmux: 'garden:@1.%2', procStart: start })
  await box.chat(sessionId, 'chat\n')
  const open = async (state: string, at: string) => {
    const mac = macProcesses(async () => `   10     9 ${state}   ${at}    \n`)
    const lane = target('l-own', { session: sessionId, pid: 10 })
    return (await box.places(mac)(lane)(range)).state
  }
  expect(await open('S+', start)).toBe('read')
  expect(await open('S+', 'Tue Dec  1 16:07:45 2026')).toBe('unavailable')
  expect(await open('Z', start)).toBe('unavailable')
  expect(await open('S+', 'Tue Dec  1 15:07:46 2026')).toBe('unavailable')
})

it('refuses a process ID another process took over, and a session ID that is a path', async () => {
  const box = await machine()
  const lane = target(laneId('box', '', 'terminal-10'))
  await box.running(10, '200')
  await box.session(10)
  await box.chat(sessionId, 'chat\n')
  expect(await box.open(lane, range)).toMatchObject({ state: 'unavailable' })
  await box.put(join(box.home, 'secret.jsonl'), 'secret\n')
  await box.session(10, { procStart: '200', sessionId: '../../../secret' })
  expect(await box.open(lane, range)).toMatchObject({ state: 'unavailable' })
})

it('refuses a chat file that leads out of the folder of chats', async () => {
  const box = await machine()
  await box.running(10, '100')
  await box.session(10)
  await box.put(join(box.home, 'secret.jsonl'), 'secret\n')
  await box.chat(otherId, '')
  await symlink(
    join(box.home, 'secret.jsonl'),
    join(box.home, `.claude/projects/-srv-garden/${sessionId}.jsonl`),
  )
  expect(await box.open(target(laneId('box', '', 'terminal-10')), range)).toMatchObject({
    state: 'unavailable',
  })
})

it('opens a worker of the lane, and a Codex chat by its thread', async () => {
  const box = await machine()
  await box.running(10, '100')
  await box.session(10)
  await box.put(
    join(box.home, `.claude/projects/-srv-garden/${sessionId}/subagents/agent-a1.jsonl`),
    'worker\n',
  )
  const lane = laneId('box', '', 'terminal-10')
  const worker = workerId('box', 'claude-agent', `${sessionId}/a1`)
  expect(await box.open(target(lane, { worker }), range)).toMatchObject({ state: 'read' })
  expect(await box.open(target(lane, { worker: 'w-other' }), range)).toMatchObject({
    state: 'unavailable',
  })
  await box.put(
    join(box.home, `.codex/sessions/2026/01/05/rollout-2026-01-05T10-00-00-${otherId}.jsonl`),
    'codex\n',
  )
  expect(await box.open(target('l-any', { lead: 'codex', thread: otherId }), range)).toMatchObject({
    state: 'read',
    identity: otherId,
  })
  expect(
    await box.open(target('l-any', { lead: 'codex', thread: `../${otherId}` }), range),
  ).toMatchObject({ state: 'unavailable' })
})

it('opens the last chat of a lane that has ended, and only by a session ID', async () => {
  const box = await machine()
  await box.chat(sessionId, 'over\n')
  const lane = laneId('box', 'lanes', 'garden')
  const ended = `${sessionId}:10:100`
  expect(await box.open(target(lane, { ended }), range)).toMatchObject({
    state: 'read',
    identity: ended,
    busy: false,
  })
  expect(await box.open(target(lane, { ended: '../../secret:1' }), range)).toMatchObject({
    state: 'unavailable',
  })
})

it('knows this computer by its name in any capitals', () => {
  expect(isHere('Garden-Mac.local', 'Garden-Mac.local')).toBe(true)
  expect(isHere('garden-mac', 'Garden-Mac.local')).toBe(true)
  expect(isHere('Shop-Mac.local', 'Garden-Mac.local')).toBe(false)
})
