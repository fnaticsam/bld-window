import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createTestExtensionHost, removeTemps, temp } from '../../../test/helpers.ts'
import { cockpitUse, look } from '../cockpits.ts'

afterEach(removeTemps)

it('calls a damaged or lost trace unknown, and logs no name or path', async () => {
  const home = await temp('secret-')
  const file = join(home, 'trace.sqlite')
  const state = { isWhole: true, isLooking: false }
  const project = { home, root: '/secret', name: 'secret', current: false, conversations: [] }
  const host = createTestExtensionHost({
    harness: () => ({ snapshot: async () => undefined }),
    projects: async () => [project],
    resource: () => state,
  })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => log.mockRestore())
  await writeFile(file, 'not a database '.repeat(100))
  await look(host)
  expect(await cockpitUse(host)).toEqual({ allWholeSince: null, used: [] })
  expect(log).toHaveBeenCalledOnce()
  expect(String(log.mock.calls)).not.toContain('secret')
  state.isWhole = true
  await rm(file)
  await look(host)
  expect(await cockpitUse(host)).toEqual({ allWholeSince: null, used: [] })
})
