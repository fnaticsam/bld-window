import { request } from 'node:http'
import { expect, it, vi } from 'vitest'
import { until } from './helpers.ts'
import { fixture } from './server-fixture.ts'

it('ends only a signed-in stream after a while, so that the page signs in again', async () => {
  const { server } = await fixture(false, {
    access: `import { defineExtension } from '@earendil-works/pi-durable'
export default host => {
  const allow = (origin, signedIn) => host.access.allow({ origin, verify: async ({ headers }) => headers.ended ? undefined : { login: 'owner', signedIn } })
  allow('https://cockpit.example.com', true)
  allow('https://den.example.ts.net', undefined)
  return defineExtension({ name: 'access' })
}`,
  })
  const open = (host: string, more = {}) =>
    new Promise<{ status?: number; closed: boolean }>((resolve) => {
      request(`${server.url}/api/events`, { headers: { host, ...more } }, (response) => {
        const page = { status: response.statusCode, closed: false }
        response.on('error', () => {}).on('close', () => (page.closed = true))
        response.resume()
        resolve(page)
      }).end()
    })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const [signedIn, tailnet] = [await open('cockpit.example.com'), await open('den.example.ts.net')]
  await vi.advanceTimersByTimeAsync(4 * 60_000 - 1000)
  expect(signedIn).toEqual({ status: 200, closed: false })
  await vi.advanceTimersByTimeAsync(61_000)
  vi.useRealTimers()
  await until(() => signedIn.closed)
  expect(tailnet.closed).toBe(false)
  expect((await open('cockpit.example.com')).status).toBe(200)
  expect((await open('cockpit.example.com', { ended: '1' })).status).toBe(403)
})
