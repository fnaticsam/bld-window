import { generateKeyPairSync, sign } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { rename, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { admit, createAccess, deviceOf, sourceOf } from '../../../server/request-security.ts'
import { discoverExtensions } from '../../../lib/discovery.ts'
import { writeJson } from '../../../lib/json-file.ts'
import { temp } from '../../../test/helpers.ts'
import {
  assertedBy,
  publicAddressRule,
  readRootKey,
  readSignIn,
  signInFrom,
} from '../public-address.ts'
import { admitOwner, deviceGuard } from '../settings.ts'
import { settings as tailnetOnly } from './fixtures.ts'

const origin = 'https://cockpit.example.com'
const settings = { cockpit: { ...tailnetOnly.cockpit, address: origin } }
const names = {
  header: 'x-cockpit-assertion',
  issuer: 'cockpit-ingress',
  name: 'owner',
  services: ['caddy.service', 'cockpit-auth.service'],
}
const signIn = signInFrom(JSON.stringify(names))
const gate = generateKeyPairSync('ed25519')
const now = Math.floor(Date.now() / 1000)
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

function assertion(change: object = {}, key: KeyObject = gate.privateKey, alg = 'EdDSA') {
  const claims = { iss: 'cockpit-ingress', aud: origin, sub: 'owner', iat: now, exp: now + 10 }
  const input = `${encode({ alg, typ: 'JWT' })}.${encode({ ...claims, ...change })}`
  return `${input}.${sign(null, Buffer.from(input), key).toString('base64url')}`
}
const from = (token: string, more: IncomingHttpHeaders = {}): IncomingHttpHeaders => ({
  host: 'cockpit.example.com',
  'x-forwarded-for': '203.0.113.7',
  'sec-fetch-site': 'same-origin',
  'x-cockpit-assertion': token,
  ...more,
})
const service =
  (cgroup: string | undefined, uid = '995') =>
  async () => ({ uid, cgroup })
const caddy = service('/system.slice/caddy.service')

it('takes only a fresh assertion that the gate signed for this address', () => {
  const isGood = (token: string, at = now) =>
    assertedBy(from(token), origin, gate.publicKey, signIn.header, at * 1000) !== undefined
  expect(isGood(assertion())).toBe(true)
  expect(isGood(assertion(), now + 9)).toBe(true)
  const other = generateKeyPairSync('ed25519').privateKey
  const [header, , signature] = assertion().split('.')
  const refused = [
    assertion({}, other),
    assertion({}, gate.privateKey, 'none'),
    assertion({ aud: 'https://my-app.example.com' }),
    assertion({ exp: now + 3600 }),
    assertion({ iat: now + 1, exp: now + 11 }),
    assertion({ iat: undefined, exp: undefined }),
    `${header}.${encode({ sub: 'owner' })}.${signature}`,
    `${assertion()}.more`,
    `${assertion()}, ${assertion()}`,
    '',
    'a.b.c',
  ]
  expect(refused.filter((token) => isGood(token))).toEqual([])
  expect(isGood(assertion(), now + 10)).toBe(false)
  expect(
    assertedBy({ host: 'cockpit.example.com' }, origin, gate.publicKey, signIn.header),
  ).toBeUndefined()
})

it('counts a signed-in page as the owner, only here and only while the setting stands', async () => {
  let current: typeof tailnetOnly = settings
  const rules = new Set([
    publicAddressRule(
      origin,
      gate.publicKey,
      signIn,
      () => 4780,
      async () => current,
      () => {},
      caddy,
    ),
  ])
  const enters = async (headers: IncomingHttpHeaders) => {
    const isAdmitted = await admit({ headers, method: 'POST', url: '/api/x' }, '4780', rules)
    return isAdmitted ? { device: deviceOf(headers), by: sourceOf(headers) } : undefined
  }
  const page = (await enters(from(assertion(), { origin })))!
  expect(page.device).toMatchObject({ login: 'owner@example.com', signedInAt: origin })
  admitOwner(settings, page, 'write')
  expect(() => admitOwner(tailnetOnly, page, 'read')).toThrow('cockpit.address')

  const agent = (await enters(from(assertion(), { 'x-ultimate-source': 'agent' })))!
  admitOwner(settings, agent, 'read')
  expect(() => admitOwner(settings, agent, 'write')).toThrow('Only the owner')

  const claimed = { 'tailscale-user-login': 'owner@example.com', 'x-forwarded-for': '100.64.0.2' }
  expect(await enters(from('forged', claimed))).toBeUndefined()
  expect(await enters(from(assertion(), { host: 'box.example.ts.net' }))).toBeUndefined()
  expect(await enters(from(assertion(), { origin: 'https://other.example.com' }))).toBeUndefined()
  expect(await enters(from(assertion(), { 'sec-fetch-site': 'same-site' }))).toBeUndefined()
  current = tailnetOnly
  expect(await enters(from(assertion()))).toBeUndefined()
})

it('refuses a real assertion that any program but the ingress sends', async () => {
  const notices: string[] = []
  const ruleFor = (callerOf?: ReturnType<typeof service>) =>
    publicAddressRule(
      origin,
      gate.publicKey,
      signIn,
      () => port,
      async () => settings,
      (message) => notices.push(message),
      callerOf,
    )
  const server = createServer(async (incoming: IncomingMessage, response) => {
    response.end(String(await admit(incoming, String(port), new Set([ruleFor()]))))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => void server.close())
  const { port } = server.address() as AddressInfo
  const answer = await new Promise<string>((resolve, reject) => {
    request({ host: '127.0.0.1', port, headers: from(assertion()), agent: false }, (response) =>
      response.setEncoding('utf8').on('data', resolve),
    )
      .on('error', reject)
      .end()
  })
  expect(answer).toBe('false')
  expect(notices).toEqual([expect.stringContaining('Refused a sign-in')])

  const sentBy = async (callerOf: ReturnType<typeof service>) =>
    await ruleFor(callerOf).verify({ headers: from(assertion()), caller: async () => undefined })
  expect(await sentBy(service('/system.slice/cockpit-auth.service'))).toBeDefined()
  for (const cgroup of [undefined, '/system.slice/other.service', '/user.slice/caddy.service'])
    expect(await sentBy(service(cgroup))).toBeUndefined()
  const headers = from(assertion({ iss: 'my-ingress', sub: 'you' }))
  expect(await ruleFor(caddy).verify({ headers, caller: async () => undefined })).toBeUndefined()
  expect(notices.at(-1)).toContain('/etc/cockpit-ingress/sign-in.json')
})

it('refuses every request from an unlisted tailnet device, and no other request', async () => {
  const path = join(await temp(), 'settings.json')
  await writeFile(path, '{}')
  const access = createAccess()
  access.guards.set('cockpit', deviceGuard(path))
  access.allow({ origin: 'https://box.example.ts.net', verify: () => ({ login: 'owner' }) })
  access.allow({ origin, verify: () => ({ login: 'owner', signedIn: true }) })
  const refusal = async (headers: IncomingHttpHeaders) =>
    (await admit({ headers }, '4780', access.rules)) && (await access.refusal(headers))
  const box = { host: 'box.example.ts.net', 'tailscale-user-login': 'owner' }
  const at = (address: string) => refusal({ ...box, 'x-forwarded-for': address })
  expect(await at('100.64.0.9')).toContain('Set cockpit.owner, cockpit.devices')
  await writeFile(path, JSON.stringify(settings))
  expect(await at('100.64.0.2')).toBeUndefined()
  expect(await at('100.64.0.9')).toContain('does not list this device (100.64.0.9)')
  expect(await refusal(from('signed'))).toBeUndefined()
  const withProgram = (bld: string) =>
    writeFile(path, JSON.stringify({ ...settings, cockpit: { ...settings.cockpit, bld } }))
  await withProgram('/home/you/.local/bin/my-mail')
  expect(await at('100.64.0.9')).toContain('does not list this device (100.64.0.9)')
  await withProgram('/home/you/.local/bin/bld')
  expect(await at('100.64.0.9')).toContain('run: bld phone add')
  await writeFile(path, '{"cockpit":{"devices":[]}}')
  expect(await at('100.64.0.2')).toContain('Set cockpit.devices')
  await writeFile(path, '{')
  expect(await at('100.64.0.2')).toContain('Correct the JSON')
  expect(await access.refusal({ host: '127.0.0.1:4780' })).toBeUndefined()
})

it.for<[string, string | undefined]>([
  ['is missing', undefined],
  ['is an empty object', '{}'],
  ['has no cockpit part', '{"extensions":{"enable":["tailscale","cockpit"]}}'],
  ['has null as its cockpit part', '{"cockpit":null}'],
  ['has a list as its cockpit part', '{"cockpit":[]}'],
  ['has a text as its cockpit part', '{"cockpit":"on"}'],
])('refuses every tailnet device while the settings file %s', async ([, left]) => {
  const path = join(await temp(), 'settings.json')
  if (left !== undefined) await writeFile(path, left)
  const guard = deviceGuard(path)
  const listed = { device: 'phone', login: 'owner', address: '100.64.0.2' }
  const unlisted = { ...listed, address: '100.64.0.9' }
  for (const device of [listed, unlisted])
    await expect(guard(device)).rejects.toThrow('Set cockpit.owner, cockpit.devices')
  await writeFile(path, JSON.stringify(settings))
  await guard(listed)
  await expect(guard(unlisted)).rejects.toThrow('does not list')
})

it('starts without Tailscale when the project file that turned it on is gone', async () => {
  const [project, home] = [await temp(), await temp()]
  const path = join(project, '.ultimate/settings.json')
  await writeJson(join(home, '.ultimate/trust.json'), { [project]: true })
  await writeJson(path, { extensions: { enable: ['tailscale'] } })
  const isOn = async () => {
    const found = await discoverExtensions(process.cwd(), project, home)
    return found.find(({ name }) => name === 'tailscale')?.enabled
  }
  expect(await isOn()).toBe(true)
  await rename(path, `${path}.away`)
  expect(await isOn()).toBe(false)
})

it("reads the gate's key and names only from a place root alone can change", async () => {
  const planted = join(await temp(), 'key.pem')
  await writeFile(planted, gate.publicKey.export({ type: 'spki', format: 'pem' }))
  await expect(readRootKey(planted)).rejects.toThrow('must belong to root')
  const notices: string[] = []
  const read = (path: string) => readSignIn(path, (message) => notices.push(message))
  await expect(read(planted)).rejects.toThrow(`${planted} cannot be used`)
  expect(notices).toEqual([])
  expect(await read('/etc/cockpit-none.json')).toEqual(signIn)
  expect(notices).toEqual([expect.stringContaining('no /etc/cockpit-none.json')])
  const refused: unknown[] = [
    null,
    5,
    [],
    {},
    { name: 'owner' },
    { ...names, sevices: ['x.service'] },
    { ...names, header: 'Host' },
    { ...names, header: ['x-a'] },
    { ...names, issuer: '' },
    { ...names, services: [] },
    { ...names, services: [['caddy.service']] },
    { ...names, services: ['../user.slice/agent.service'] },
  ]
  for (const given of refused)
    expect(() => signInFrom(JSON.stringify(given))).toThrow('it must give')
  await expect(readRootKey('/etc/hostname')).rejects.not.toThrow('must belong to root')
})
