import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { afterEach, expect, it } from 'vitest'
import { removeTemps, temp } from '../../../test/helpers.ts'
import { remoteSessions } from '../remote.ts'
import type { Target } from '../sessions.ts'

afterEach(removeTemps)

const target: Target = { host: 'laptop', lane: 'l-9', lead: 'claude', thread: null }
const range = { length: 1000 }

function laptop() {
  let chat = 'one\n'
  let down = false
  const asked: { after?: number }[] = []
  const run = async (_host: string, argument: string) => {
    const ask = JSON.parse(Buffer.from(argument, 'base64url').toString()) as { after?: number }
    asked.push(ask)
    await Promise.resolve()
    if (down) throw new Error('ssh failed')
    const start = ask.after ?? 0
    return JSON.stringify({
      state: 'read',
      identity: 's-1',
      busy: true,
      size: chat.length,
      start,
      data: deflateSync(chat.slice(start)).toString('base64'),
    })
  }
  return {
    asked,
    run,
    say: (line: string) => (chat += line),
    lose: () => (down = true),
  }
}

it('asks another machine only for what is new, one question at a time, and keeps the last answer', async () => {
  const machine = laptop()
  let now = 0
  const open = remoteSessions(machine.run, () => now)
  const [first, second] = await Promise.all([open(target, range), open(target, range)])
  expect(second).toEqual(first)
  expect(machine.asked).toHaveLength(1)
  machine.say('two\n')
  now = 10_000
  const grown = await open(target, range)
  expect(grown.state === 'read' && grown.slice.bytes.toString()).toBe('one\ntwo\n')
  expect(machine.asked[1]).toMatchObject({ after: 4 })
  expect(await open(target, range)).toEqual(grown)
  expect(machine.asked).toHaveLength(2)
  await open(target, range, true)
  expect(machine.asked).toHaveLength(3)
  machine.lose()
  now = 20_000
  expect(await open(target, range)).toMatchObject({
    state: 'read',
    staleSince: 10_000,
    reason: 'laptop did not answer.',
  })
  expect(await open({ ...target, lane: 'l-8' }, range)).toMatchObject({ state: 'failed' })
})

it('never hands ssh a host that could be an option', async () => {
  const machine = laptop()
  const open = remoteSessions(machine.run)
  expect(await open({ ...target, host: '-oProxyCommand=x' }, range)).toMatchObject({
    state: 'unavailable',
  })
  expect(machine.asked).toEqual([])
})

it('reads through the program in the settings, whose words stay whole, and says when that fails', async () => {
  const program = join(await temp(), 'lane-chat')
  const install = async (body: string) =>
    await writeFile(program, `#!/usr/bin/env node\n${body}`, { mode: 0o700 })
  const machine = laptop()
  const read = async (lane: string, host = 'laptop', check?: string) =>
    await remoteSessions(machine.run)({ ...target, lane, host }, range, false, program, check)
  await install(`const { deflateSync } = require('node:zlib')
    const data = deflateSync(JSON.stringify(process.argv.slice(2))).toString('base64')
    console.log(JSON.stringify({ state: 'read', identity: 's', size: 1, start: 0, data }))`)
  const odd = '--x; $(touch y) "z'
  const got = await read(odd)
  const words = JSON.parse(got.state === 'read' ? got.slice.bytes.toString() : '[]') as string[]
  expect(words).toEqual(['laptop', expect.stringMatching(/^eyJ[\w-]+=*$/)])
  expect(JSON.parse(Buffer.from(words[1], 'base64url').toString())).toMatchObject({ lane: odd })
  for (const host of ['-x', 'two words'])
    expect(await read('l-9', host)).toMatchObject({ state: 'unavailable' })
  await install('process.exit(255)')
  expect(await read('l-9')).toEqual({ state: 'failed', reason: 'laptop does not answer.' })
  await install('process.exit(1)')
  expect(await read('l-9')).toMatchObject({ reason: expect.stringContaining('bld check') })
  const own = await read('l-9', 'laptop', 'my-check')
  expect(own).toMatchObject({ reason: expect.stringContaining('Run my-check on') })
  expect(machine.asked).toEqual([])
})
