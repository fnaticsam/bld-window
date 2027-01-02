import { createModels } from '@earendil-works/pi-ai'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { context } from '../../../server/harness.ts'
import type { CockpitService, ServerLane } from '../api.ts'
import { chosenMain, eachOnce, rememberSession, withMain } from '../mains.ts'
import type { Freshness } from '../refs.ts'
import { actions } from '../server.ts'
import { admitOwner } from '../settings.ts'
import { lane, settings } from './fixtures.ts'

const hidden = { tmux: null, thread: null, port: null, ended: null }
const place = { id: 'tools', title: 'Tools' }
const person = { source: 'person' as const }

it('opens only the lane the owner chose, and keeps it with its session when it ends', async () => {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  let lanes: ServerLane[] = [{ ...lane('l-1', { name: 'tools' }), ...hidden }]
  let freshness: Freshness = { state: 'fresh', at: 1 }
  const read = async () => {
    const hosts = [{ host: 'box', freshness }]
    return { ...withMain(place, lanes, hosts, await chosenMain(harness, 'tools')), hosts }
  }
  const cockpit: Partial<CockpitService> = {
    admit: async (ctx, to) => admitOwner(settings, ctx, to),
    lanes: read,
  }
  const choose = async (login: string, id: string) =>
    await actions.chooseMain({ place: 'tools', lane: id }, {
      by: person,
      device: { device: 'phone', login, address: '100.64.0.2' },
      host: { need: () => cockpit, harness: () => harness },
    } as unknown as ActionContext)

  expect((await read()).main.state).toBe('choose')
  await expect(choose('other@example.com', 'l-1')).rejects.toThrow('owner')
  await expect(choose('owner@example.com', 'l-9')).rejects.toThrow('no longer')
  expect((await read()).main.state).toBe('choose')
  expect((await choose('owner@example.com', 'l-1')).main).toMatchObject({
    state: 'set',
    lane: 'l-1',
  })

  await rememberSession(harness, 'tools', 'l-2', 'other')
  await rememberSession(harness, 'tools', 'l-1', 'session-1')
  lanes = [{ ...lane('l-2'), ...hidden }]
  expect(await read()).toMatchObject({
    main: { state: 'ended', lane: 'l-1' },
    lanes: [{ id: 'l-1', name: 'tools', state: 'offline', ended: 'session-1' }, { id: 'l-2' }],
  })
  freshness = { state: 'unavailable', reason: 'box has not been read yet.' }
  expect(await read()).toMatchObject({
    main: { state: 'set', lane: 'l-1' },
    lanes: [{ id: 'l-1', state: 'unknown', ended: null }, { id: 'l-2' }],
  })
  await harness.close(context)
})

it('lists a chosen lane that moved to another project once, where it runs', () => {
  const moved = { ...lane('l-1', { place: 'garden' }), ...hidden }
  const hosts = [{ host: 'box', freshness: { state: 'fresh' as const, at: 1 } }]
  const chosen = { lane: 'l-1', host: 'box', name: 'tools', lead: 'claude' as const, session: 's' }
  const { lanes } = withMain(place, [], hosts, chosen)
  expect(eachOnce([...lanes, moved])).toEqual([moved])
  expect(eachOnce([moved, ...lanes])).toEqual([moved])
  const unread = { ...moved, state: 'unknown' as const }
  expect(eachOnce([...lanes, unread])).toEqual([unread])
  expect(eachOnce([unread, ...lanes])).toEqual([unread])
})

it('never reopens a Codex thread from a former main lane', () => {
  const hosts = [{ host: 'box', freshness: { state: 'fresh' as const, at: 1 } }]
  const chosen = { lane: 'l-1', host: 'box', name: 'tools', lead: 'codex' as const, session: 's' }
  expect(withMain(place, [], hosts, chosen).lanes[0].ended).toBeNull()
})
