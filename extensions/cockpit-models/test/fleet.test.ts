import { chmod, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createModels } from '@earendil-works/pi-ai'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { afterEach, expect, it, onTestFinished } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost, removeTemps, temp, until } from '../../../test/helpers.ts'
import { CockpitApi } from '../../cockpit/api.ts'
import {
  countWords,
  listed,
  needsAttention,
  needsNothing,
  outcomeOf,
  unsureWords,
  whatHappens,
} from '../fleet-words.shared.ts'
import type { Change, LaneRef } from '../refs.ts'
import { actions } from '../server.ts'
import { stuckLanes } from '../stuck.ts'
import { fleetStatus } from './fixtures.ts'

afterEach(removeTemps)

type Row = { target: string; result: string; note: string }
const everywhere: Row[] = ['box', 'laptop'].map((target) => ({ target, result: 'saved', note: '' }))

async function fleet({ status = {}, results = everywhere, isHeld = false } = {}) {
  const userHome = await temp()
  const at = (name: string) => join(userHome, name)
  await writeFile(at('status.json'), JSON.stringify({ ...fleetStatus(), ...status }))
  await writeFile(at('results.json'), JSON.stringify({ v: 1, results }))
  await writeFile(at('calls'), '')
  if (!isHeld) await writeFile(at('go'), '')
  await writeFile(
    at('accounts'),
    `#!/bin/sh
cd '${userHome}'
[ "$1" = status ] && exec cat status.json
[ "$1" = check ] && exec cat check.json
echo "$@" >> calls
while [ ! -e go ]; do sleep 0.01; done
exec cat results.json
`,
    { mode: 0o700 },
  )
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  onTestFinished(() => harness.close(context))
  const refuses = { write: false }
  const set: { accounts?: object } = { accounts: { command: at('accounts'), project: 'garden' } }
  const host = createTestExtensionHost({
    userHome,
    harness: () => harness,
    need: (api) => {
      if (api !== CockpitApi) throw new Error(`Not expected: ${api.name}`)
      return {
        admit: async (_: unknown, to: 'read' | 'write') => {
          if (to === 'write' && refuses.write) throw new Error('Only the owner may do this.')
        },
        setting: async () => set.accounts,
        places: async () => [{ id: 'garden', title: 'Garden' }],
      }
    },
  })
  const ctx = { host, signal: new AbortController().signal } as unknown as ActionContext
  const read = async () => {
    const now = await actions.fleet(null, ctx)
    if (now.state !== 'read') throw new Error(now.reason)
    return now
  }
  const last = async () => (await actions.lastSwitch(null, ctx)).last
  return {
    read,
    harness,
    refuses,
    set,
    command: at('accounts'),
    now: async () => await actions.fleet(null, ctx),
    last,
    calls: async () => (await readFile(at('calls'), 'utf8')).split('\n').filter(Boolean),
    check: async (hosts: object) => {
      await writeFile(at('check.json'), JSON.stringify({ v: 1, hosts }))
      return (await actions.check({ account: 'fern' }, ctx)).hosts!
    },
    release: async () => await writeFile(at('go'), ''),
    again: async (lane?: LaneRef) =>
      await actions.askAgain({ revision: 7, ...(lane && { lane }) }, ctx),
    start: async (change: Change, revision = 7) => await actions.switch({ change, revision }, ctx),
    ended: async () => {
      await until(async () => (await last())?.state !== 'running')
      const now = await last()
      if (!now || now.state === 'running') throw new Error('It never ended')
      return now
    },
  }
}

it('passes the chosen account and the revision the page showed, and nothing else', async () => {
  const { calls, ended, start } = await fleet()
  expect(await start({ kind: 'claude', to: 'fern' })).toEqual({ state: 'started' })
  expect(await ended()).toMatchObject({ state: 'ended', results: everywhere })
  expect(await calls()).toEqual(['claude fern --expect 7 --json'])
  expect(await start({ kind: 'claude', to: 'ivy' })).toMatchObject({ state: 'refused' })
  await expect(start({ kind: 'claude', to: '--expect' })).rejects.toThrow('name of an account')
  expect(await start({ kind: 'claude', to: 'fern' }, 6)).toEqual({
    state: 'refused',
    reason: 'This changed meanwhile. Check it and choose again.',
  })
  expect(await calls()).toHaveLength(1)
})

it('says that a switch is not everywhere yet when a target did not follow', async () => {
  const { ended, read, start } = await fleet({
    results: [
      { target: 'box', result: 'saved', note: '' },
      { target: 'laptop', result: 'unanswered', note: 'laptop did not answer.' },
      { target: 'workers', result: 'waiting', note: 'box: workers still start on Rose.' },
    ],
  })
  await start({ kind: 'claude', to: 'fern' })
  expect(outcomeOf(await ended(), await read())).toMatchObject({
    headline: 'Saved, but not everywhere yet.',
    more: ['Background workers were still on Rose.'],
    again: true,
  })
})

it('says that background workers wait when the account they switched to has no quota', async () => {
  const note = 'box: Claude account fern has no fresh usable quota; new Claude workers hold'
  const { ended, read, start } = await fleet({
    results: [...everywhere, { target: 'workers', result: 'waiting', note }],
  })
  await start({ kind: 'claude', to: 'fern' })
  expect(outcomeOf(await ended(), await read()).more).toEqual([
    'New background workers wait: the account they use has no quota left.',
  ])
})

it('does not say saved when the command gave no answer', async () => {
  const { ended, read, start } = await fleet({ results: [] })
  await start({ kind: 'claude', to: 'fern' })
  const { headline } = outcomeOf(await ended(), await read())
  expect(headline).toContain('It isn’t known whether it was saved.')
})

it('ends a dated rule only when that was confirmed', async () => {
  const rule = new Date(Date.now() + 86_400_000).toISOString()
  const { calls, ended, start } = await fleet({ status: { mode: 'claude-only', until: rule } })
  expect(await start({ kind: 'mode', to: 'claude-first' })).toMatchObject({ state: 'refused' })
  expect(await calls()).toEqual([])
  await start({ kind: 'mode', to: 'claude-first', liftRule: true })
  await ended()
  expect(await calls()).toEqual(['use claude-first --lift-rule --expect 7 --json'])
})

it('refuses a change from anyone but the owner', async () => {
  const { calls, last, refuses, start } = await fleet()
  refuses.write = true
  await expect(start({ kind: 'claude', to: 'fern' })).rejects.toThrow('Only the owner')
  expect([await calls(), await last()]).toEqual([[], null])
})

it('switches nothing without cockpit.accounts, or through a command others can write', async () => {
  const { calls, command, now, set, start } = await fleet()
  await chmod(command, 0o777)
  expect(await now()).toMatchObject({ state: 'unavailable', reason: /chmod go-w/ })
  delete set.accounts
  expect(await now()).toMatchObject({ state: 'off' })
  expect(await start({ kind: 'claude', to: 'fern' })).toMatchObject({ state: 'refused' })
  set.accounts = { command: 'accounts', project: 'garden' }
  await expect(now()).rejects.toThrow('cockpit.accounts.command')
  expect(await calls()).toEqual([])
})

it('refuses a second change while one runs', async () => {
  const { calls, ended, release, start } = await fleet({ isHeld: true })
  await start({ kind: 'claude', to: 'fern' })
  expect(await start({ kind: 'mode', to: 'claude-only' })).toEqual({
    state: 'refused',
    reason: 'Another switch is still running.',
  })
  await release()
  await ended()
  expect(await calls()).toEqual(['claude fern --expect 7 --json'])
})

const lanesOn = (...switches: (object | undefined)[]) => {
  const lane = { agent: 'claude', account: 'fern', move: 'asked' }
  const lanes = switches.map((at, index) => ({ ...lane, lane: `bed-${index}`, switch: at }))
  return { hosts: { box: { ...fleetStatus().hosts.box, lanes } } }
}

it('asks a lane once however often it is tapped, and only a lane the fleet named', async () => {
  const status = { quota_at: null, ...lanesOn({ state: 'tried', reason: 'closed', next: 'card' }) }
  const { again, calls, refuses, release } = await fleet({ status, isHeld: true })
  expect(await again({ host: 'box', name: '--due' })).toMatchObject({ state: 'refused' })
  const first = again({ host: 'box', name: 'bed-0' })
  await until(async () => (await calls()).length === 1)
  expect(await again({ host: 'box', name: 'bed-0' })).toMatchObject({ state: 'refused' })
  await release()
  expect(await first).toMatchObject({ state: 'answered' })
  refuses.write = true
  await expect(again()).rejects.toThrow('Only the owner')
  expect(await calls()).toEqual(['ask-moves --again --lane box:bed-0 --expect 7 --json'])
})

it('says that it doesn’t know a reason, and reads an older fleet as before without asking it', async () => {
  const { again, calls, read } = await fleet({
    status: lanesOn({ state: 'tried', reason: 'new_code', next: null }, undefined),
  })
  expect(listed(await read(), null).map(({ words }) => words)).toEqual([
    'The switch didn’t work, so the old session goes on. The reason isn’t known.',
    'Asked to switch.',
  ])
  expect(await again()).toMatchObject({ state: 'refused' })
  expect(await calls()).toEqual([])
})

it('judges a lane by the choice of its own computer, and calls none moved that is not on the chosen account', async () => {
  const { accounts, hosts } = fleetStatus()
  const [rose, fern] = accounts.claude
  const run = 'cd /srv/moss && my-account fern'
  const missing = { laptop: [{ kind: 'folder', folder: '/srv/moss', lanes: ['moss'], run }] }
  const lane = { agent: 'claude', account: 'fern', move: 'none' }
  const lanes = [
    { ...lane, lane: 'pond', switch: { state: 'moved', reason: 'handed_over' } },
    {
      ...lane,
      lane: 'moss',
      account: 'rose',
      switch: { state: 'not_asked', reason: 'folder', next: 'card' },
    },
  ]
  const claude = [
    { ...rose, hosts: ['box'] },
    { ...fern, missing },
  ]
  const { read } = await fleet({
    status: {
      accounts: { ...accounts, claude },
      hosts: { ...hosts, laptop: { ...hosts.laptop, claude: 'fern', lanes } },
    },
  })
  const now = await read()
  const all = listed(now, null)
  expect(all).toMatchObject([
    {
      name: 'moss',
      group: 'needs',
      run,
      words: /^Fern may not work/,
      card: { words: /^laptop uses Fern, but/ },
    },
    { name: 'pond', group: 'stays', words: 'Runs on Fern, the account laptop uses.' },
  ])
  expect(countWords(all)).toBe('1 needs you')
  expect(needsAttention(now)).toContain('laptop keeps Claude on Fern: Rose has no login there.')
})

it('says that an account needs nothing only when it is signed in and set up on every computer', async () => {
  const { accounts } = fleetStatus()
  const claude = accounts.claude.map((each) => ({ ...each, ready: { box: false } }))
  const set = await fleet({ status: { quota_at: null } })
  const unset = await fleet({ status: { quota_at: null, accounts: { ...accounts, claude } } })
  const fine = { state: 'read', signin: { state: 'ok' }, missing: [], lanes: [] }
  const run = 'my-account fern login'
  const out = { ...fine, signin: { state: 'ended', run } }
  const says = async (on: typeof set, laptop: object) => {
    const fleetNow = await on.read()
    const hosts = await on.check({ box: fine, laptop })
    const said = [
      ...whatHappens({ kind: 'claude', to: 'fern' }, fleetNow, hosts),
      ...unsureWords(hosts, 'Fern'),
    ].join(' ')
    return { nothing: needsNothing(hosts, fleetNow, 'fern'), open: hosts[1].open, said }
  }
  expect(await says(set, fine)).toMatchObject({ nothing: true, open: [] })
  expect(await says(unset, fine)).toMatchObject({ nothing: false })
  expect(await says(set, out)).toMatchObject({ nothing: false, open: [{ kind: 'sign_in', run }] })
  expect(await says(set, { ...fine, signin: { state: 'unknown' } })).toMatchObject({
    nothing: false,
    said: /signed in on laptop isn’t known/,
  })
  expect(await says(set, { ...fine, missing: null })).toMatchObject({
    nothing: false,
    said: /still needs on laptop couldn’t be read/,
  })
  const both = accounts.claude.map((each) => ({ ...each, ready: { laptop: false } }))
  const neither = await fleet({
    status: { quota_at: null, accounts: { ...accounts, claude: both } },
  })
  expect(await says(neither, out)).toMatchObject({
    open: [{ kind: 'sign_in' }],
    said: /needs a one-time setup on laptop/,
  })
})

it('raises one card for a lane and switch, also after a restart, and withdraws it once the lane moved', async () => {
  const card = { state: 'tried', reason: 'closed', next: 'card' }
  const { harness, read } = await fleet({ status: lanesOn(card, { ...card, next: 'ask' }) })
  const now = await read()
  await stuckLanes(() => harness).follow(now)
  const restarted = stuckLanes(() => harness)
  const [first, ...others] = await restarted.list()
  expect(others).toEqual([])
  expect(first).toMatchObject({
    id: 'switch:box:claude:bed-0:rose',
    title: '{lane} still uses your Fern account',
  })
  await until(() => Date.now() > first.at)
  await restarted.follow(now)
  await restarted.follow({ state: 'unavailable', reason: '' })
  await restarted.follow({ ...now, hosts: [{ ...now.hosts[0], lanes: null }] })
  expect(await restarted.list()).toEqual([first])
  const [box] = now.hosts
  await restarted.leave(first)
  await restarted.follow(now)
  expect(await stuckLanes(() => harness).list()).toEqual([])
  const reason = { state: 'answer' as const, reason: 'typed', asked: null }
  const other = box.lanes!.map((lane) => ({ ...lane, progress: reason }))
  await restarted.follow({ ...now, hosts: [{ ...box, lanes: other }] })
  expect(await restarted.list()).toMatchObject([{ id: first.id, cause: 'answer/typed' }])
  const lanes = box.lanes!.map((lane) => ({ ...lane, next: null }))
  await restarted.follow({ ...now, hosts: [{ ...box, lanes }] })
  expect(await restarted.list()).toEqual([])
})

it('raises a card only where the owner can do something, and says when a lane does not work on', async () => {
  const at = (state: string, reason: string) => ({ state, reason, next: 'card' })
  const { harness, read } = await fleet({
    status: lanesOn(
      ...['not_cc', 'no_mailbox', 'fleet_lock', 'account_unknown'].map((why) => at('cannot', why)),
      at('not_asked', 'no_login'),
      at('finishing', 'unknown'),
      at('answer', 'typed'),
      at('answer', 'dialog'),
      at('finishing', 'starting'),
    ),
  })
  const now = await read()
  const stuck = stuckLanes(() => harness)
  const words = async (left: number, isSignedIn = true) => {
    const signIns = isSignedIn ? [{ host: 'box', ended: false, ends: null, run: null }] : []
    const week = { left, weekEnds: now.at + 1e6, signIns }
    const claude = now.accounts.claude.map((each) => ({ ...each, ...week }))
    const accounts = { ...now.accounts, claude }
    await stuck.follow({ ...now, leftAt: now.at, accounts })
    return (await stuck.list()).filter(({ weekEnds }) => !weekEnds)
  }
  expect(await words(40)).toMatchObject([
    { cause: 'answer/typed', words: /keeps working on Fern/ },
    { cause: 'answer/dialog', words: /stands still until you answer/ },
    { cause: 'finishing/starting', words: /Whether it still works isn’t known\.$/ },
  ])
  expect(await words(0)).toMatchObject([{ words: /Fern is used up/ }, {}, {}])
  expect(await words(40, false)).toMatchObject([{ words: /It stays on Fern meanwhile/ }, {}, {}])
  expect(countWords(listed(now, null))).toBe('3 need you, 1 finishing')
})

it('keeps one card for a Claude lane beside a Codex lane of the same name', async () => {
  const { harness, read } = await fleet({
    status: lanesOn({ state: 'tried', reason: 'closed', next: 'card' }),
  })
  const now = await read()
  const [box] = now.hosts
  const [claude] = box.lanes!
  const codex = { ...claude, agent: 'codex' as const, progress: null, next: null }
  const both = { ...now, hosts: [{ ...box, codex: box.claude, lanes: [claude, codex] }] }
  const lanes = stuckLanes(() => harness)
  await lanes.follow(both)
  await lanes.follow(both)
  expect(await lanes.list()).toHaveLength(1)
})

it('raises one card a week when little is left, and an old or missing reading changes nothing', async () => {
  const { harness, read } = await fleet()
  const [now, at] = [await read(), Date.now()]
  const kept = () => stuckLanes(() => harness)
  const day = 86_400_000
  const follow = async (left: number | null, change: object = {}, weekEnds = at + day) => {
    const claude = now.accounts.claude.map((each) => ({
      ...each,
      weekEnds,
      left: each.name === 'rose' ? left : 68,
    }))
    const accounts = { ...now.accounts, claude }
    await kept().follow({ ...now, leftAt: at, accounts, ...change })
    return (await kept().list()).map(({ title }) => title)
  }
  const old = { leftAt: at - 3_600_000 }
  expect([await follow(16), await follow(12, old), await follow(null)]).toEqual([[], [], []])
  const low = ['Rose is nearly used up: 12% left']
  expect([await follow(12), await follow(60, old), await follow(null)]).toEqual([low, low, low])
  const [card, ...others] = await kept().list()
  expect([card.to, card.words, others]).toEqual(['fern', 'Fern has most left: 68%.', []])
  await kept().leave(card)
  expect(await follow(9)).toEqual([])
  expect(await follow(9, {}, at + 8 * day)).toEqual(['Rose is nearly used up: 9% left'])
  const [box, ...rest] = now.hosts
  expect(await follow(9, { ...old, hosts: [{ ...box, claude: 'fern' }, ...rest] })).toEqual([])
})

const stuckWith = async () => {
  const card = { state: 'answer', reason: 'dialog', next: 'card' }
  const { harness, read } = await fleet({ status: lanesOn(card) })
  const now = await read()
  const stuck = stuckLanes(() => harness)
  const follow = async (change: object = {}) => {
    const [box] = now.hosts
    const lanes = box.lanes!.map((lane) => ({ ...lane, ...change }))
    await stuck.follow({ ...now, hosts: [{ ...box, lanes }] })
    return await stuck.list()
  }
  return { follow, stuck }
}

it('keeps a card while the fleet lists its lane without saying how far it is', async () => {
  const { follow } = await stuckWith()
  const cards = await follow()
  expect(cards).toHaveLength(1)
  expect(await follow({ progress: null, next: null })).toEqual(cards)
})
it('raises a card again when a lane had arrived after its card was left', async () => {
  const { follow, stuck } = await stuckWith()
  const [card] = await follow()
  await stuck.leave(card)
  expect(await follow({ next: null })).toEqual([])
  expect(await follow()).toEqual([])
  const progress = { state: 'moved', reason: 'handed_over', asked: null }
  expect(await follow({ progress, next: null })).toEqual([])
  expect(await follow()).toMatchObject([{ id: card.id }])
})

it('gives the time of the last mail as a number, for the clock of whoever reads the card', async () => {
  const { follow } = await stuckWith()
  const [card] = await follow({ progress: { state: 'asked', reason: 'command', asked: 5 } })
  expect(card.asked).toBe(5)
  expect(card.words).toMatch(/Claude still notes a command/)
})
