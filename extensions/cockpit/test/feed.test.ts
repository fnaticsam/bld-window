import { chmod, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { removeTemps, temp } from '../../../test/helpers.ts'
import type { CockpitService } from '../api.ts'
import { feedOf, feedReader, lanesOf, parseFeed, withOther } from '../feed.ts'
import { withMain } from '../mains.ts'
import { actions } from '../server.ts'
import { isOld } from '../state.web.ts'
import { commandOf, placesOf } from '../settings.ts'
import { settings } from './fixtures.ts'

afterEach(removeTemps)

const now = Date.parse('2026-01-05T10:00:00Z')
const thread = '01234567-89ab-cdef-0123-456789abcdef'
const old = {
  id: 'l-1',
  host: 'box',
  name: 'lane-tools',
  project: 'tools',
  agent: 'codex',
  state: 'blocked',
  task: 'Rake\u202e the leaves',
  questions: null,
  last_activity: '2026-01-05T09:59:00Z',
  session: 'lane-tools',
  socket: 'lanes',
  thread_id: thread,
  rc: null,
}
const oldWorker = {
  id: 'w-1',
  lane_id: 'l-1',
  host: 'box',
  name: 'dig',
  kind: 'packet',
  agent: 'claude',
  state: 'blocked',
  last_activity: null,
}
const feed = (change: JsonObject = {}) =>
  JSON.stringify({
    v: 1,
    generated_at: '2026-01-05T10:00:00Z',
    stale: [],
    hosts: { box: { checked_at: '2026-01-05T09:59:58Z' }, laptop: { checked_at: null } },
    lanes: [old],
    workers: [],
    ...change,
  })
const places = placesOf(settings)
const [garden, tools] = places

it('makes a lane closable only when the feed says that nothing holds it open', () => {
  const read = (row: JsonObject, change: JsonObject = {}) =>
    parseFeed(feed({ lanes: [{ ...old, ...row }], ...change }), now)
  const free = read({ held: null })
  expect(free.lanes[0].closable).toBe(true)
  const main = { lane: 'l-1', host: 'box', name: 'tools', lead: 'codex' as const, session: null }
  const lanes = free.lanes.map((lane) => ({ ...lane, place: 'tools' }))
  expect(withMain(tools, lanes, free.hosts, main).lanes[0]).not.toHaveProperty('closable')
  for (const held of [
    read({}),
    read({ held: 'workers' }),
    read({ held: null, session: null }),
    read({ held: null }, { stale: ['box'] }),
  ])
    expect(held.lanes[0]).not.toHaveProperty('closable')
})

it('reads the older feed, leaving what it does not say unknown', () => {
  const { hosts, lanes } = parseFeed(feed(), now)
  expect(hosts.map(({ freshness }) => freshness.state)).toEqual(['fresh', 'unavailable'])
  expect(lanes[0]).toMatchObject({
    state: 'waiting',
    task: 'Rake  the leaves',
    questions: null,
    prs: null,
    workers: null,
    workersComplete: false,
    thread,
  })
  const secret = `${'x'.repeat(230)} API_KEY=tomato`
  expect(parseFeed(feed({ lanes: [{ ...old, task: secret }] }), now).lanes[0].task).not.toContain(
    'tom',
  )
  const { workers } = parseFeed(feed({ workers: [oldWorker] }), now).lanes[0]
  expect(workers).toMatchObject([{ parent: null, state: 'unknown', startedAt: null }])
})

it('calls a lane silent only when it rests over old mail or messages cannot reach it', () => {
  const silent = (row: JsonObject, change: JsonObject = {}) =>
    parseFeed(
      feed({
        lanes: [{ ...old, state: 'idle', last_activity: '2026-01-05T08:00:00Z', ...row }],
        ...change,
      }),
      now,
    ).lanes[0].silent
  const mail = { since: '2026-01-05T08:59:00Z' }
  const since = Date.parse(mail.since)
  expect(silent({ mail, hook: true })).toEqual({ since, unreachable: false })
  expect(silent({ mail, state: 'working', hook: false })).toEqual({
    since: null,
    unreachable: true,
  })
  expect(silent({ mail }, { stale: ['box'] })).toBeUndefined()
  const fine: JsonObject[] = [
    {},
    { mail: null, hook: null },
    { mail: { since: null }, hook: true },
    { mail: { since: '2026-01-05T09:30:00Z' } },
    { mail, state: 'working' },
    { mail, last_activity: '2026-01-05T09:55:00Z' },
  ]
  for (const row of fine) expect(silent(row)).toBeUndefined()
})

it('reads pull requests, worker results and exact parents, and counts a worker once', () => {
  const worker = { ...oldWorker, state: 'idle', result: 'stopped', parent_id: 'w-0', link: 'exact' }
  const lane = {
    ...old,
    prs: [{ repo: 'example/tools', number: 7, last_action: 'opened' }],
    workers: { status: 'complete', older: 4 },
  }
  const read = parseFeed(
    feed({
      lanes: [lane, { ...lane, id: 'l-2', agent: 'other', workers: { status: 'unknown' } }],
      workers: [worker, worker, { ...worker, id: 'w-2', link: 'project' }],
    }),
    now,
  ).lanes
  expect(read[0]).toMatchObject({
    prs: [{ repo: 'example/tools', number: 7, action: 'opened' }],
    workersComplete: true,
    workersOlder: 4,
  })
  expect(read[0].workers?.map(({ id, parent, state }) => [id, parent, state])).toEqual([
    ['w-1', 'w-0', 'stopped'],
    ['w-2', null, 'stopped'],
  ])
  expect(read[1]).toMatchObject({ lead: null, workers: null, workersComplete: false })
  expect(parseFeed(feed({ lanes: [lane] }), now).lanes[0].workers).toEqual([])
  expect(() => parseFeed(feed({ v: 2 }), now)).toThrow('Update the command that lists the lanes')
})

it('shares one read, and keeps the last lanes and their identity while a host is stale', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  let at = now
  const hidden = { ...old, session: null, socket: null, thread_id: null }
  const fetch = vi
    .fn<() => Promise<string>>()
    .mockResolvedValueOnce(feed())
    .mockResolvedValueOnce(feed({ stale: ['box'], lanes: [hidden] }))
    .mockRejectedValueOnce(new Error('timed out'))
  const read = feedReader(fetch, () => at)
  await Promise.all([read(), read()])
  expect(fetch).toHaveBeenCalledTimes(1)
  for (let turn = 0; turn < 2; turn++) {
    at += 15_000
    const { hosts, lanes } = await read()
    expect(hosts[0].freshness).toMatchObject({ state: 'stale', at: now - 2000 })
    expect(lanes[0]).toMatchObject({
      tmux: { socket: 'lanes', session: 'lane-tools' },
      thread,
    })
  }
})

it('marks a session that two lanes have, so that a request of it counts for none', () => {
  const claude = { ...old, agent: 'claude', session_id: thread }
  const lanes = [claude, { ...claude, id: 'l-2' }]
  const sessions = (all: JsonObject[]) =>
    parseFeed(feed({ lanes: all }), now).lanes.map((lane) => [
      lane.claudeSession,
      !!lane.isSessionUnsure,
    ])
  expect(sessions(lanes)).toEqual([
    [thread, true],
    [thread, true],
  ])
  expect(sessions([claude])).toEqual([[thread, false]])
})

it('calls no lane silent once the feed no longer answers', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  let at = now
  const lane = { ...old, last_activity: '2026-01-05T08:00:00Z', hook: false }
  const fetch = vi
    .fn<() => Promise<string>>()
    .mockResolvedValueOnce(feed({ lanes: [lane] }))
    .mockRejectedValueOnce(new Error('timed out'))
  const read = feedReader(fetch, () => at)
  expect((await read()).lanes[0].silent).toBeDefined()
  at += 15_000
  expect((await read()).lanes[0]).not.toHaveProperty('silent')
})

it('checks a first stale reading again before a lane counts as last known', async () => {
  let at = now
  const fetch = vi.fn<() => Promise<string>>().mockResolvedValue(feed({ stale: ['box'] }))
  const read = feedReader(fetch, () => at)
  const isLastKnown = async () => (await read()).hosts.map(({ freshness }) => isOld(freshness))[0]
  expect(await isLastKnown()).toBe(false)
  at += 2500
  expect(await isLastKnown()).toBe(true)
  at += 10_000
  expect(await isLastKnown()).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(2)
  at += 75_000
  expect(await isLastKnown()).toBe(false)
})

it('calls a computer off only while another one still answers', () => {
  const at = { checked_at: '2026-01-05T09:59:58Z' }
  const read = (stale: string[], hosts: JsonObject = { box: at, laptop: at }) =>
    parseFeed(feed({ stale, hosts }), now).hosts.map(({ freshness }) => 'off' in freshness)
  expect(read(['box'])).toEqual([true, false])
  expect(read(['box', 'laptop'])).toEqual([false, false])
  expect(read(['box'], { box: at })).toEqual([false])
  const [here] = hostname().split(/[.-]/)
  expect(read([here], { [here]: at, box: at })).toEqual([false, false])
})

it('runs only a lane list command that nobody else can change', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(() => commandOf({ cockpit: { laneList: 'my-lanes' } }, 'laneList')).toThrow(
    'Set cockpit.laneList to an absolute path',
  )
  const command = join(await temp(), 'my-lanes')
  await writeFile(command, `#!/bin/sh\n[ "$1" = --json ] && echo '${feed()}'\n`)
  await chmod(command, 0o777)
  const [box] = (await feedOf(command)()).hosts
  expect(box.freshness).toMatchObject({ state: 'unavailable', reason: /chmod go-w/ })
  await chmod(command, 0o700)
  expect((await feedOf(command)(true)).lanes).toMatchObject([{ id: 'l-1' }])
})

it('passes a chosen data folder on to the lane list command', async () => {
  vi.stubEnv('BLD_HOME', '/my/data')
  const command = join(await temp(), 'my-lanes')
  await writeFile(command, `#!/bin/sh\n[ "$BLD_HOME" = /my/data ] && echo '${feed()}'\n`)
  await chmod(command, 0o700)
  expect((await feedOf(command)()).lanes).toMatchObject([{ id: 'l-1' }])
})

it('gives each place its own lanes, an @ultimate lead without calling it, and says when the feed is down', async () => {
  const read = () => Promise.resolve(parseFeed(feed(), now))
  expect((await lanesOf(tools, places, read)).lanes.map(({ id }) => id)).toEqual(['l-1'])
  expect(await lanesOf(garden, places, read)).toMatchObject({
    lanes: [{ id: 'ultimate:garden', state: 'unknown', port: 4999, workers: null }],
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const down = await lanesOf(
    tools,
    places,
    feedReader(() => Promise.reject(new Error('gone'))),
  )
  expect(down).toMatchObject({ lanes: [], hosts: [{ freshness: { state: 'unavailable' } }] })
})

it('shows lanes that match no project under Other, and Other only while there are some', async () => {
  const stray = [
    { ...old, id: 'l-2', project: null },
    { ...old, id: 'l-3', project: 'other' },
  ]
  const read = async () => parseFeed(feed({ lanes: [old, ...stray] }), now)
  const all = withOther(places, await read())
  expect(all.map(({ id }) => id)).toEqual(['garden', 'tools', 'other'])
  const shown = async (id: string) =>
    (
      await lanesOf(
        all.find((place) => place.id === id)!,
        all,
        read,
      )
    ).lanes.map((lane) => lane.id)
  expect(await shown('other')).toEqual(['l-2', 'l-3'])
  expect(await shown('tools')).toEqual(['l-1'])
  expect(withOther(places, parseFeed(feed(), now))).toEqual(places)
  expect(withOther(all, await read())).toEqual(all)
})

it('never sends the browser a tmux session, socket, thread, session id or port', async () => {
  const claude = { ...old, agent: 'claude', session_id: thread, pid: 4321 }
  const read = () => Promise.resolve(parseFeed(feed({ lanes: [claude] }), now))
  expect((await read()).lanes[0]).toMatchObject({ claudeSession: thread, pid: 4321 })
  for (const pid of ['4321', 1, 4.5, -3])
    expect(parseFeed(feed({ lanes: [{ ...claude, pid }] }), now).lanes[0]).not.toHaveProperty('pid')
  const cockpit: Pick<CockpitService, 'admit' | 'lanes' | 'places'> = {
    admit: () => Promise.resolve(),
    places: async () => places,
    lanes: async (id) => {
      const place = places.find((item) => item.id === id)!
      const { lanes, hosts } = await lanesOf(place, places, read)
      return { ...withMain(place, lanes, hosts, undefined), hosts }
    },
  }
  const harness = () => ({ snapshot: async () => ({ since: 0, places: {} }) })
  const ctx = { host: { need: () => cockpit, harness } } as unknown as ActionContext
  for (const place of ['tools', 'garden']) {
    const result = await actions.lanes({ place }, ctx)
    expect(result.lanes).toHaveLength(1)
    for (const key of [
      'tmux',
      'thread',
      'claudeSession',
      'pid',
      'port',
      'ended',
      'socket',
      'session',
      'project',
    ])
      expect(result.lanes[0]).not.toHaveProperty(key)
    expect(JSON.stringify(result)).not.toContain(thread)
  }
})
