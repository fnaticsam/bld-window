import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { until } from '../../../test/helpers.ts'
import type { UltimateLead } from '../ultimate.ts'
import { ultimateWorks } from '../works.ts'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).toReversed()) await close()
})

it('waits up to a minute before it connects again to an Ultimate that keeps failing, and tries a new process at once', async () => {
  let opened = 0
  const server = createServer((_, response) => {
    opened++
    response.writeHead(500).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => await new Promise((resolve) => server.close(resolve)))
  let now = 0
  const works = ultimateWorks(() => now)
  cleanups.push(() => works.close())
  const lead: UltimateLead = {
    state: 'found',
    port: (server.address() as AddressInfo).port,
    root: '/srv/garden',
    pid: 1,
    conversation: 42,
  }
  const openedAt: number[] = []
  for (now = 0; now <= 5 * 60_000; now += 30_000) {
    const before = opened
    await until(async () => (await works.work(lead)).state === 'unavailable')
    if (opened > before) openedAt.push(now / 60_000)
  }
  expect(openedAt).toEqual([0, 0.5, 1.5, 2.5, 3.5, 4.5])
  const before = opened
  const restarted = { ...lead, pid: 2 }
  await until(async () => (await works.work(restarted)).state === 'unavailable')
  expect(opened).toBe(before + 1)
  await works.work(restarted)
  expect(opened).toBe(before + 1)
})
