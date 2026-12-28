import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { acquireLock } from '../../../lib/lock.ts'
import { projectHome } from '../../../lib/project-paths.ts'
import { keepGate } from '../../../lib/start-switches.ts'
import { prepareFauxServer, temp } from '../../../test/helpers.ts'
import { pairingGate } from '../pairing/gate.ts'
import { refuseUnsafeStart } from '../settings.ts'

it('lets in only a vouched login with the cookie of a device that is still paired', async () => {
  const secret = 's'.repeat(43)
  let [paired, time] = [true, 0]
  const { gate } = pairingGate(
    async (verb, asked) => {
      if (verb === 'pair') return JSON.stringify(asked).includes('1234') ? { secret } : { left: 4 }
      return { name: paired && JSON.stringify(asked).includes(secret) ? 'phone' : null }
    },
    () => {},
    () => time,
  )
  const server = createServer(async (request, response) => {
    const device = { device: 'phone', login: request.headers['x-login'] as string | undefined }
    if (!(await gate(request, response, device))) response.end('cockpit')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => void server.close())
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const ask = async (path: string, headers: Record<string, string>, body?: string) =>
    await fetch(at + path, { headers, body, method: body && 'POST', redirect: 'manual' })
  const [login, cookie] = [{ 'x-login': 'owner' }, `__Host-cockpit-device=${secret}`]
  const local = await ask('/api/bld-asks', { cookie })
  const wordsThatBldReads = 'Open this at its https address, on a paired device.'
  expect([local.status, await local.text()]).toEqual([403, wordsThatBldReads])
  for (const path of ['/', '/api/events']) expect((await ask(path, login)).status).toBe(401)
  expect((await ask('/pair', login, 'code=9')).headers.get('set-cookie')).toBeNull()
  const set = (await ask('/pair', login, 'code=1234')).headers.get('set-cookie')
  expect(set).toMatch(/^__Host-cockpit-device=s{43}; Path=\/; .*HttpOnly; Secure; SameSite=Strict$/)
  expect(await (await ask('/', { ...login, cookie })).text()).toBe('cockpit')
  ;[paired, time] = [false, 20_000]
  expect((await ask('/', { ...login, cookie })).status).toBe(401)
  refuseUnsafeStart({}, {}, 'darwin', true)
  expect(() => refuseUnsafeStart({}, {}, 'darwin', false)).toThrow('Linux')
  expect(() => refuseUnsafeStart({}, {}, 'win32', true)).toThrow('Linux')
})

it('lets unknown cookies wait in line, and a known device past a full one', async () => {
  const waiting: ((answer: Record<string, unknown> | Error) => void)[] = []
  let known: string[] = []
  const open = (before: string[]) =>
    pairingGate(
      () =>
        new Promise((resolve, reject) =>
          waiting.push((answer) => (answer instanceof Error ? reject(answer) : resolve(answer))),
        ),
      () => {},
      () => 0,
      before,
      (keys) => (known = keys),
    ).gate
  const ask = async (gate: ReturnType<typeof open>, name: string) => {
    const headers = { host: 'garden', cookie: `__Host-cockpit-device=${name.padStart(43, 'x')}` }
    const response = Object.assign(new EventEmitter(), {
      status: 200,
      writeHead: (status: number) => (response.status = status),
      end: () => {},
    })
    const request = { headers, method: 'GET', url: '/' } as unknown as IncomingMessage
    await gate(request, response as unknown as ServerResponse, { device: 'phone', login: 'owner' })
    return response.status
  }
  const first = ask(open([]), 'phone')
  await vi.waitFor(() => waiting.pop()!({ name: 'phone' }))
  expect(await first).toBe(200)
  const gate = open(known)
  const flood = Array.from({ length: 44 }, (_, i) => ask(gate, `f${i}`))
  await vi.waitFor(() => expect(waiting).toHaveLength(4))
  expect(await ask(gate, 'one-more')).toBe(503)
  const phone = ask(gate, 'phone')
  await vi.waitFor(() => waiting[4]({ name: 'phone' }))
  expect(await phone).toBe(200)
  for (let i = 0; i < 45; i++) await vi.waitFor(() => waiting[i](new Error('bld failed')))
  expect(new Set(await Promise.all(flood))).toEqual(new Set([503]))
  const again = ask(gate, 'f1')
  await vi.waitFor(() => waiting[45]({ name: 'phone' }))
  expect(await again).toBe(200)
})

it('keeps the exact words that bld reads from an open window and from the refusals to start', async () => {
  const [home, projectRoot] = [await temp('words-'), await temp('words-project-')]
  const server = await prepareFauxServer({
    home,
    userHome: home,
    projectRoot,
    ultimateRoot: process.cwd(),
    port: 0,
  })
  onTestFinished(() => server.close())
  await server.go()
  const open = await fetch(`${server.url}/api/bld-asks`)
  expect([open.status, await open.text()]).toEqual([404, '{"error":"Unknown endpoint"}'])
  const start = () => keepGate({ home, projectRoot })
  onTestFinished(() => void vi.unstubAllEnvs())
  vi.stubEnv('ULTIMATE_REQUIRE_GATE', '')
  await expect(start()).rejects.toThrow(/^ULTIMATE_REQUIRE_GATE must be /)
  vi.stubEnv('ULTIMATE_REQUIRE_GATE', '1')
  vi.stubEnv('ULTIMATE_USER_HOME', home)
  const path = join(projectHome(projectRoot, home), 'ultimate.lock')
  await mkdir(dirname(path), { recursive: true })
  const lock = await acquireLock(path, { pid: process.ppid })
  await expect(start()).rejects.toThrow(/^This project is already open without paired devices/)
  await lock.close()
  await start()
  vi.stubEnv('ULTIMATE_REQUIRE_GATE', undefined)
  await expect(start()).rejects.toThrow(/^This project opens only to paired devices/)
})
