import { expect, it } from 'vitest'
import { runDirectChild } from '../../lib/direct-child.ts'

it('stops at its time limit when the command ended but a process it left holds its output', async () => {
  const left =
    "process.stdout.write(''); require('node:child_process').spawn('sleep', ['6'], { stdio: 'inherit' }).unref()"
  const run = await runDirectChild(process.execPath, ['-e', left], {
    timeoutMs: 1000,
    maxBytes: 100,
  })
  expect(run).toEqual({ stopped: 'took too long' })
})
