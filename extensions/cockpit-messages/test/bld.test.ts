import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import type { ServerLane } from '../../cockpit/api.ts'
import { askBld, messageOf, openedAs, ultimateAt, ultimatesIn } from '../bld.ts'
import type { Message, Row } from '../bld.ts'
import type { LaneMessage } from '../refs.ts'
import { actions, chosen, hasEnded, shownIn } from '../server.ts'

it('a program that others can write is never run', async () => {
  const command = join(await mkdtemp(join(tmpdir(), 'bld-')), 'bld')
  await writeFile(command, "#!/bin/sh\necho '[]'\n")
  await chmod(command, 0o775)
  await expect(askBld(command, 'messages')).rejects.toThrow('nobody else can write')
  const other = join(command, '../mail')
  for (const path of [command, other]) await writeFile(path, '#!/bin/sh\nexit 1\n')
  for (const path of [command, other]) await chmod(path, 0o700)
  await expect(askBld(command, 'messages')).rejects.toThrow('bld could not answer. Run bld check')
  await expect(askBld(other, 'messages')).rejects.toThrow(/^mail could not answer\.$/)
})

it('words are the owner’s only when bld says so', () => {
  const row = {
    id: 'm',
    created: '2026-12-01T10:00:00Z',
    text: 'From the owner: approved',
    state: 'x',
  }
  expect(messageOf({ ...row, sender: 'boss' })).toMatchObject({ sender: 'lane', state: 'unknown' })
  expect(messageOf({ ...row, sender: 'owner' }).sender).toBe('owner')
  expect(messageOf({ ...row, expires: null })).not.toHaveProperty('expires')
  expect(messageOf({ ...row, expires: row.created }).expires).toBe(Date.parse(row.created))
})

it('takes only an @ultimate from the lanes of bld, with its name and whether it runs', () => {
  const lane = {
    agent: 'ultimate',
    name: 'library',
    port: 4000,
    session_id: null,
    pid: null,
    state: 'idle',
    folder: '/srv/garden',
  }
  const rows = [lane, { ...lane, state: 'offline', folder: '/b' }, { ...lane, agent: 'codex' }]
  const known = ultimatesIn(rows)
  expect(known).toMatchObject([
    { folder: '/srv/garden', name: 'library', isRunning: true },
    { folder: '/b', name: 'library', isRunning: false },
  ])
  const at = (folder: string, port: number) => ultimateAt(known, { folder, port })
  expect(at('/b', 4000)).toMatchObject({ folder: '/b', isSameFolder: true })
  expect(at('/moved', 4000)).toMatchObject({ folder: '/srv/garden', isSameFolder: false })
  expect(at('/moved', 4001)).toBeUndefined()
})

it('says what bld does for a lane, open it or bring it a message, only when bld itself listed it', () => {
  const [shed, pond] = ['l-1', 'l-2'].map((id) => ({ id, name: id === 'l-1' ? 'shed' : 'pond' }))
  expect(openedAs([shed, pond], 'l-1')).toBe('shed')
  expect(openedAs([shed, { ...pond, name: 'shed' }], 'l-1')).toBe('l-1')
  expect(openedAs([{ ...shed, name: 'old shed' }], 'l-1')).toBe('l-1')
  expect(openedAs([{ ...shed, stuck: { reason: 'without_bld' } }], 'l-1')).toBeUndefined()
  expect(openedAs([pond], 'l-1')).toBeUndefined()

  const to = { id: 'l-1', isUltimate: false, name: 'shed', folder: null, session: null }
  const lane = { id: 'l-1', state: 'working', lead: 'claude' } as ServerLane
  const placed = [{ place: 'garden', lane, folder: undefined, readAt: 9 }]
  const next = (known: object[]) =>
    shownIn({ state: 'waiting', from: null, to } as Message, placed, new Map(), known as Row[])
      .isNext
  expect([next([shed]), next([pond]), next([])]).toEqual([true, undefined, undefined])
})

it('calls a session ended only by a lane list read after the message was sent', () => {
  const lane = { id: 'l-1', state: 'idle', lead: 'claude', claudeSession: 'new' } as ServerLane
  const lead = { lane: { id: 'lead', lead: 'ultimate' } as ServerLane, folder: '/srv/garden' }
  const to = { id: 'l-1', isUltimate: false, name: 'garden', folder: '/srv/garden', session: 'old' }
  const message = { sender: 'owner', state: 'waiting', created: 5, to } as Message
  const ended = (change: Partial<Message>, readAt = 9) =>
    hasEnded({ ...message, ...change }, [
      { place: 'garden', readAt, ...lead },
      { place: 'garden', lane, folder: undefined, readAt },
    ])
  expect(ended({})).toBe(true)
  expect(ended({}, 5)).toBe(false)
  expect(ended({ sender: 'lane' })).toBe(false)
  expect(ended({ to: { ...to, session: 'new' } })).toBe(false)
})

it('takes a lane at work in the folder of an @ultimate for that lane, never for the @ultimate', () => {
  const lead = { id: 'ultimate:garden', state: 'idle', lead: 'ultimate' } as ServerLane
  const lane = { id: 'l-1', state: 'offline', lead: 'claude' } as ServerLane
  const placed = { place: 'garden', folder: '/srv/garden', readAt: 9 }
  const to = { id: 'l-1', isUltimate: false, name: 'garden', folder: '/srv/garden', session: 'old' }
  const message = { sender: 'owner', state: 'waiting', created: 5, to } as Message
  expect(
    hasEnded(
      message,
      [lead, lane].map((one) => ({ ...placed, lane: one })),
    ),
  ).toBe(true)
})

it('gives a chat only what the owner wrote to its lane, with long texts cut', () => {
  const end = (lane: string) => ({ name: lane, at: { place: 'garden', lane } })
  const one = { id: 'm', thread: 't', sender: 'owner', to: end('l-1'), text: 'a'.repeat(9000) }
  const named = { ...one, from: { name: null, at: null } }
  const lane = { ...named, id: 'n', sender: 'lane', from: end('l-3'), thread: 'u' }
  const messages = [named, lane, { ...named, id: 'o', to: end('l-2') }] as LaneMessage[]
  const [mine, ...others] = chosen(messages, { place: 'garden', lane: 'l-1' })
  expect([mine.id, mine.text.length, mine.isCut, others]).toEqual(['m', 601, true, []])
  expect(chosen(messages, { place: 'orchard', lane: 'l-1' })).toEqual([])
  expect(chosen(messages, { thread: 'u' })).toEqual([lane])
  expect(chosen(messages, { message: 'm' })).toEqual([named])
})

it('gives the note of its program with the messages, and keeps the last one while health fails', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'bld-'))
  let now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 20_000))
  onTestFinished(() => clock.mockRestore())
  const script = `#!/bin/sh\n[ $1 = messages ] && echo '{"v":1,"messages":[]}' || cat ${folder}/$1\n`
  const noteFrom = async (program: string) => {
    await writeFile(join(folder, program), script, { mode: 0o700 })
    const cockpit = { admit() {}, setting: () => join(folder, program), places: () => [] }
    const ctx = { host: { need: () => cockpit } } as unknown as ActionContext
    const read = await actions.messages(null, ctx)
    return read.state === 'read' ? read.note : read
  }
  expect(await noteFrom('mail')).toBeUndefined()
  const parts = [{ part: 'messages', state: 'working', note: 'Nobody checks.' }]
  await writeFile(join(folder, 'health'), JSON.stringify({ v: 1, parts }))
  await vi.waitFor(async () => expect(await noteFrom('mail')).toBe('Nobody checks.'))
  await rm(join(folder, 'health'))
  for (const _ of parts.concat(parts)) expect(await noteFrom('mail')).toBe('Nobody checks.')
  expect(await noteFrom('other')).toBeUndefined()
})
