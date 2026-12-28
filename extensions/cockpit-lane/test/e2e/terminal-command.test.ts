import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { replies } from '../../../cockpit-confirm/replies.ts'
import { terminalMessages } from '../../terminal.ts'

const actor = 'ultimate:owner@example.com'
let folder: string
let command: string

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'cockpit-command-'))
  command = join(folder, 'messages')
  const answers = '#!/bin/sh\necho \'{"code":"invalid_request","reason":"on"}\'\n'
  for (const path of [command, join(folder, 'lane-question')])
    await writeFile(path, answers, { mode: 0o755 })
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(folder, { recursive: true })
})

it('runs only a command nobody else can change, and never logs who asked', async () => {
  const warned = vi.spyOn(console, 'warn').mockReturnValue()
  const state = async (path = command) =>
    (await terminalMessages(path, replies).ready(actor, 'box')).state
  expect(await state()).toBe('ready')
  const link = join(folder, 'link')
  await symlink(command, link)
  expect(await state(link)).toBe('unavailable')
  await chmod(join(folder, 'lane-question'), 0o775)
  expect(await state()).toBe('unavailable')
  await chmod(join(folder, 'lane-question'), 0o755)
  await chmod(command, 0o644)
  expect(await state()).toBe('unavailable')
  expect(warned).toHaveBeenCalledTimes(3)
  expect(JSON.stringify(warned.mock.calls)).not.toContain('owner@example.com')
})
