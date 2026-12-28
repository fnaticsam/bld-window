import type { Harness } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { leadNameFrom } from '../lead-name.ts'
import { calledIn } from '../server.ts'
import { settings } from './fixtures.ts'

it('takes a short plain name for the lead agent, and its own name back for none', () => {
  expect(leadNameFrom('  Boss   man ')).toBe('Boss man')
  expect(leadNameFrom(' ')).toBe('Ultimate')
  for (const name of ['x'.repeat(25), '<b>Boss</b>', 'Boss\u202eman'])
    expect(() => leadNameFrom(name)).toThrow(/characters|letters/)
})

it('calls a lead what the owner chose, also the default word, and else what bld says', async () => {
  const called = async (doc?: { name: string; isCleared?: boolean }) => {
    const harness = { snapshot: async () => doc } as unknown as Harness
    const host = { harness: () => harness, projectSettings: async () => settings }
    return await calledIn(host, async () => 'library', 'garden')
  }
  expect(await called({ name: 'Ultimate' })).toBe('Ultimate')
  expect([await called(), await called({ name: 'Ultimate', isCleared: true })]).toEqual([
    'library',
    'library',
  ])
})
