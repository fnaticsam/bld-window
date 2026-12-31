import { execFile, spawn } from 'node:child_process'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { promisify } from 'node:util'
import { afterEach, expect, it } from 'vitest'
import { removeTemps, temp } from '../../../../test/helpers.ts'
import { laneId } from '../../sessions.ts'

afterEach(removeTemps)

const program = fileURLToPath(new URL('../../remote.py', import.meta.url))
const sessionId = '11111111-2222-4333-8444-555555555555'

it('finds the live session of a lane on its machine, and refuses one whose process ID was reused', async () => {
  const home = await temp()
  const stat = await readFile('/proc/self/stat', 'utf8')
  const procStart = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  const record: { pid: number; tmux?: string } & Record<string, unknown> = {
    pid: process.pid,
    sessionId,
    entrypoint: 'cli',
    kind: 'interactive',
  }
  const folder = join(home, '.claude/projects/-srv-garden')
  await mkdir(join(home, '.claude/sessions'), { recursive: true })
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, `${sessionId}.jsonl`), 'one\ntwo\n')
  const ask = async (started: string, change: object = {}) => {
    await writeFile(
      join(home, `.claude/sessions/${process.pid}.json`),
      JSON.stringify({ ...record, procStart: started }),
    )
    const question = {
      host: 'box',
      lane: laneId('box', '', `terminal-${process.pid}`),
      lead: 'claude',
      thread: null,
      length: 1000,
      ...change,
    }
    const argument = Buffer.from(JSON.stringify(question)).toString('base64')
    const { stdout } = await promisify(execFile)('python3', ['-I', program, argument], {
      env: { PATH: process.env.PATH, HOME: home },
    })
    return JSON.parse(stdout) as { state: string; identity: string; data: string }
  }
  const read = await ask(procStart)
  expect(inflateSync(Buffer.from(read.data, 'base64')).toString()).toBe('one\ntwo\n')
  const added = await ask(procStart, { identity: read.identity, after: 4 })
  expect(inflateSync(Buffer.from(added.data, 'base64')).toString()).toBe('two\n')
  expect(await ask('1')).toEqual({ state: 'none' })
  expect(await ask('1', { ended: read.identity })).toMatchObject({
    state: 'read',
    identity: read.identity,
    data: read.data,
  })
  expect(await ask('1', { ended: '*:1:1' })).toEqual({ state: 'missing' })
  expect(await ask(procStart, { lane: laneId('box', 'lanes', 'garden') })).toEqual({
    state: 'none',
  })
  expect(await ask(procStart, { lane: 'l-any', session: sessionId })).toMatchObject({
    state: 'read',
  })
  const left = { lane: 'l-any', session: sessionId, tmux: { socket: 'lanes', session: 'garden' } }
  expect(await ask(procStart, left)).toEqual({ state: 'none' })
  const elsewhere = '99999999-2222-4333-8444-555555555555'
  const second = spawn('sleep', ['60'], { stdio: 'ignore' })
  const secondStat = await readFile(`/proc/${second.pid}/stat`, 'utf8')
  const secondStart = secondStat.slice(secondStat.lastIndexOf(')') + 2).split(' ')[19]
  const secondRecord = join(home, `.claude/sessions/${second.pid}.json`)
  await writeFile(
    secondRecord,
    JSON.stringify({ ...record, pid: second.pid, procStart: secondStart, sessionId: elsewhere }),
  )
  await writeFile(join(folder, `${elsewhere}.jsonl`), 'moved elsewhere\n')
  expect(await ask(procStart, { lane: 'l-any', session: elsewhere })).toMatchObject({
    identity: expect.stringContaining(elsewhere),
  })
  expect(await ask(procStart, { session: elsewhere })).toMatchObject({
    state: 'read',
    identity: read.identity,
  })
  second.kill()
  await rm(secondRecord)
  record.tmux = 'garden:@1.%2'
  expect(await ask(procStart, { lane: 'l-any', session: sessionId })).toEqual({ state: 'none' })
  delete record.tmux
  const profile = join(home, '.claude-profiles/second')
  await ask(procStart)
  await mkdir(profile, { recursive: true })
  await rename(join(home, '.claude/sessions'), join(profile, 'sessions'))
  await rename(join(home, '.claude/projects'), join(profile, 'projects'))
  await mkdir(join(home, '.claude/sessions'))
  const other = '99999999-2222-4333-8444-555555555555'
  expect(await ask('1')).toMatchObject({ state: 'read', identity: read.identity, data: read.data })
  await writeFile(
    join(profile, `sessions/${process.pid}.json`),
    JSON.stringify({ ...record, procStart, sessionId: other }),
  )
  expect(await ask(procStart)).toEqual({ state: 'several' })
})
