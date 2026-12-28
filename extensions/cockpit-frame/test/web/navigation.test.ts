import { expect, it } from 'vitest'
import type { Page } from '../../../cockpit/ui.solid.tsx'
import { lane, places, worker } from '../../../cockpit/test/fixtures.ts'
import { usage } from '../../../cockpit-system/test/fixtures.ts'
import { limitsOf, newsOf, workerTree } from '../../lanes.web.ts'
import type { Branch } from '../../lanes.web.ts'
import { hrefOf, resolveTarget, targetOf } from '../../address.web.ts'

it.each<Page>([
  { page: 'agent' },
  { page: 'agent', lane: 'ultimate:garden', worker: 'w-1' },
  { page: 'inbox', question: 'a/b?c#d&e=f+g%' },
  { page: 'docs', path: 'docs/über uns.md' },
  { page: 'docs', path: 'docs/plan.md', at: 'section:how-to-read' },
  { page: 'design', prototype: 'Beds', version: 3 },
  { page: 'design', section: 'tokens' },
  { page: 'main' },
  { page: 'lanes' },
  { page: 'system' },
  { page: 'system', part: 'storage' },
])('puts %o in the address and reads it back', (page) => {
  expect(targetOf(hrefOf('tools', page))).toEqual({ place: 'tools', page })
})

it('opens the last place, the first for an address it cannot read, and never another than the address names', () => {
  const agent = { page: 'agent' }
  expect(resolveTarget('', places, 'tools')).toEqual({ place: 'tools', page: agent })
  const start = { page: 'lanes' } as const
  expect(resolveTarget('', places, 'tools', start)).toEqual({ place: 'tools', page: start })
  for (const [hash, last] of [
    ['', 'gone'],
    ['#/tools/gone', 'tools'],
    ['#/%E0%A4%A', 'tools'],
  ])
    expect(resolveTarget(hash, places, last)).toEqual({ place: 'garden', page: agent })
  expect(resolveTarget('#/gone/inbox', places, 'tools')?.place).toBe('gone')
})

it('hangs every worker once, also with a missing parent or a cycle', () => {
  const names = (branches: Branch[]): unknown[] =>
    branches.map(({ worker: { id }, children }) => [id, ...names(children)])
  expect(
    names(
      workerTree([
        worker('a', null),
        worker('b', 'a'),
        worker('c', 'gone'),
        worker('d', 'e'),
        worker('e', 'd'),
        worker('f', 'f'),
      ]),
    ),
  ).toEqual([['a', ['b']], ['c'], ['d', ['e']], ['f']])
})

it('calls only a deployed change live, and still names the last live one when newer ones only merged', () => {
  const landed = Object.fromEntries(
    [1, 2, 3, 4, 5].map((number) => [
      `example/tools/${number}`,
      { title: `Change ${number}`, at: number * 1000, live: number === 1 ? 1500 : null },
    ]),
  )
  const prs = [1, 5, 4, 3, 2, 99].map((number) => ({
    repo: 'Example/Tools',
    number,
    action: 'merged',
  }))
  expect(newsOf(lane('l-1', { prs }), landed).map(({ word, at }) => [word, at])).toEqual([
    ['Merged', 5000],
    ['Merged', 4000],
    ['Merged', 3000],
    ['Live', 1500],
  ])
  expect(newsOf(lane('l-1', { prs: null }), landed)).toEqual([])
})

it('gives a limit only when it is known to be reached', () => {
  const [claude] = usage.providers
  const spent = { ...claude.accounts[0], left: 0 }
  const full = { host: 'box', free: 3e9, total: 960e9, memory: 93, at: 0 }
  const limits = (accounts: typeof claude.accounts, storage = usage.storage) =>
    limitsOf(lane('l-1'), { providers: [{ ...claude, accounts }], storage })
  expect(limits([spent, claude.accounts[1]])).toEqual([])
  expect(limits([spent])).toHaveLength(1)
  expect(limits([], [full])).toHaveLength(2)
  expect(limits([], [{ ...full, free: null, memory: null }])).toEqual([])
})
