import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it } from 'vitest'
import { getClaudeStatus, useSpawn } from '@earendil-works/pi-claude-code/src/claude-cli.ts'

// Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/claude-cli.ts — drop with the matching patch when status
// waits for close, keeps both output streams private and requires a boolean loggedIn.
type Spawn = Parameters<typeof useSpawn>[0]

function answer(stdout: string) {
  useSpawn((() => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      // No pid: the provider ends a process with process.kill(-pid), and -1 is every process of the user (#562356).
      pid: undefined,
      exitCode: null as number | null,
      signalCode: null,
    })
    queueMicrotask(() => {
      child.exitCode = 0
      child.emit('exit', 0, null)
      queueMicrotask(() => {
        child.stderr.end('private diagnostic')
        child.stdout.end(stdout)
        child.stdout.once('end', () => child.emit('close', 0, null))
      })
    })
    return child
  }) as unknown as Spawn)
}

const env = { PI_CLAUDE_CODE_COMMAND: process.execPath }

it('waits for the status output delivered after process exit', async () => {
  answer('{"loggedIn":true,"subscriptionType":"max"}')
  expect(await getClaudeStatus(env)).toMatchObject({ loggedIn: true, subscription: true })
})

it('keeps both streams private when status is unreadable', async () => {
  answer('{"loggedIn": true, "email": "private@example.test", "subscri')
  const status = await getClaudeStatus(env)
  expect(status).toMatchObject({ loggedIn: false, diagnostic: true })
  expect(status.detail).not.toContain('private@example.test')
  expect(status.detail).not.toContain('private diagnostic')
})

it('reads a status without a boolean loggedIn as no answer', async () => {
  answer('{}')
  expect(await getClaudeStatus(env)).toMatchObject({ loggedIn: false, diagnostic: true })
})
