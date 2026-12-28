import { readFile, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { ExtensionHost } from '../server/extensions.ts'
import { until } from './helpers.ts'
import { fixture, servers } from './server-fixture.ts'

const gated = (name: string) => `
import { defineExtension } from '@earendil-works/pi-durable'
export const reloadOnSettings = true
export default async (host) => {
  const gate = globalThis.__closeGate
  if (gate) {
    gate.started.push('${name}')
    gate.hosts.set('${name}', host)
    await gate.open
    gate.log.push('${name} built')
    host.onClose(async () => { gate.log.push('${name} closed') })
  }
  return defineExtension({ name: '${name}' })
}`

it('close during a reload finishes the loading facet and skips queued and remaining loads', async () => {
  const { server, options } = await fixture(false, {
    'a-first': gated('a-first'),
    'b-second': gated('b-second'),
  })
  const gate = {
    started: [] as string[],
    log: [] as string[],
    hosts: new Map<string, { reloadExtensions: () => Promise<void> }>(),
    open: undefined as unknown as Promise<void>,
    release: () => {},
  }
  gate.open = new Promise<void>((resolve) => (gate.release = resolve))
  Object.assign(globalThis, { __closeGate: gate })
  try {
    const settings = join(options.projectRoot, '.ultimate/settings.json')
    const value = JSON.parse(await readFile(settings, 'utf8'))
    await writeFile(settings, JSON.stringify({ ...value, touched: true }))
    server.vite.watcher.emit('change', settings)
    await until(() => gate.started.includes('a-first'))
    // A reload that starts tells Vite's resolver that node_modules changed first, so this counts reloads that began.
    // Vite's own change handler also calls watchChange, with the changed file.
    const prepared = vi.fn<(file: string) => Promise<void>>(async () => {})
    for (const environment of Object.values(server.vite.environments))
      vi.spyOn(environment.pluginContainer, 'watchChange').mockImplementation(prepared)
    const queuedBefore = gate.hosts.get('a-first')!.reloadExtensions()
    // The running reload is gated, so a second watcher event queues behind it.
    server.vite.watcher.emit('change', settings)
    let queuedAfter: Promise<void> | undefined
    // The extensions stop watching right after they mark themselves closed.
    const off = server.vite.watcher.off.bind(server.vite.watcher)
    vi.spyOn(server.vite.watcher, 'off').mockImplementation((event, listener) => {
      if (event === 'add') {
        queuedAfter = gate.hosts.get('a-first')!.reloadExtensions()
        gate.release()
      }
      return off(event, listener)
    })
    servers.splice(servers.indexOf(server), 1)
    await server.close()
    await Promise.all([queuedBefore, queuedAfter])
    expect(gate.started).toEqual(['a-first'])
    expect(prepared.mock.calls.filter(([file]) => file.endsWith('/node_modules'))).toEqual([])
    expect(gate.log).toEqual(['a-first built', 'a-first closed'])
  } finally {
    Reflect.deleteProperty(globalThis, '__closeGate')
  }
})

const ask = async (port: number) => {
  const headers = { host: 'box.example.ts.net', 'x-forwarded-for': '100.64.0.2' }
  const { promise, resolve } = Promise.withResolvers<IncomingMessage>()
  get({ host: '127.0.0.1', port, headers }, resolve)
  const answer = await promise
  return answer.statusCode === 403 ? await text(answer) : 'admitted'
}
const calling = (name: string) =>
  `export default (host) => { globalThis.__${name}(host); return { name: '${name}' } }`
const openWay = (own: ExtensionHost) =>
  own.access.allow({ origin: 'https://box.example.ts.net', verify: () => ({ login: 'owner' }) })

it('refuses every device while an extension that guarded them is off or broken', async () => {
  let host!: ExtensionHost
  let door: (own: ExtensionHost) => void = () => {}
  vi.stubGlobal('__way', (own: ExtensionHost) => {
    host = own
    openWay(own)
  })
  vi.stubGlobal('__door', (own: ExtensionHost) => door(own))
  onTestFinished(() => void vi.unstubAllGlobals())
  const { server, options } = await fixture(false, { door: calling('door'), way: calling('way') })
  const turn = async (list: 'enable' | 'disable') => {
    const settings = join(options.projectRoot, '.ultimate/settings.json')
    await writeFile(settings, JSON.stringify({ extensions: { [list]: ['door'] } }))
    await host.reloadExtensions()
    return await ask(server.port)
  }
  expect(await turn('disable')).toBe('admitted')
  door = (own) => own.access.guard(() => {})
  expect(await turn('enable')).toBe('admitted')
  expect(await turn('disable')).toContain('put it back under extensions.enable')
  door = () => {
    throw new Error('broken')
  }
  expect(await turn('enable')).toContain('correct any error it shows')
  door = (own) => own.access.guard(() => {})
  await turn('disable')
  expect(await turn('enable')).toBe('admitted')
})

it.for([
  ['cockpit', 'did not load'],
  ['door', 'admitted'],
])('when %s is on but broken at the start, a device is told: %s', async ([name, told]) => {
  let load: (own: ExtensionHost) => void = () => {
    throw new Error('broken')
  }
  vi.stubGlobal(`__${name}`, (own: ExtensionHost) => load(own))
  vi.stubGlobal('__way', openWay)
  onTestFinished(() => void vi.unstubAllGlobals())
  const { server, options } = await fixture(false, { [name]: calling(name), way: calling('way') })
  expect(await ask(server.port)).toContain(told)
  load = (own) => own.access.guard(() => {})
  server.vite.watcher.emit('change', join(options.ultimateRoot, 'extensions', name, 'server.ts'))
  await until(async () => (await ask(server.port)) === 'admitted')
})
