import { chmod, link, mkdir, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openProfile, validateProfileName } from '../server/codex-profile.ts'
import { temp } from './helpers.ts'

it('isolates Codex credentials and logout by profile', async () => {
  const home = await temp()
  const directory = join(home, '.ultimate/codex-profiles/team-1')
  const auth = join(directory, 'auth.json')
  await openProfile(home, 'team-1')
  expect((await stat(directory)).mode & 0o777).toBe(0o700)
  expect((await stat(auth)).mode & 0o777).toBe(0o600)
  const provider = 'openai-codex'
  const credential = {
    type: 'oauth',
    access: 'synthetic',
    refresh: 'unused',
    expires: Date.now() + 3600000,
  }
  await writeFile(auth, JSON.stringify({ [provider]: credential }))
  const team = await openProfile(home, 'team-1')
  expect(team.isUsingOAuth(provider)).toBe(true)
  const other = await openProfile(home, 'other')
  expect(other.isUsingOAuth(provider)).toBe(false)
  await other.logout(provider)
  expect((await openProfile(home, 'team-1')).isUsingOAuth(provider)).toBe(true)
  await team.logout(provider)
  expect((await openProfile(home, 'team-1')).isUsingOAuth(provider)).toBe(false)
})

it('rejects reserved and unsafe Codex profile names', () => {
  for (const name of ['', 'default', '.', '..', '../other', '/tmp', 'a/b', 'a'.repeat(65)]) {
    expect(() => validateProfileName(name)).toThrow('Choose a Codex profile')
  }
})

it('refuses linked or exposed credentials before opening a profile', async () => {
  const home = await temp()
  const profiles = join(home, '.ultimate/codex-profiles')
  await openProfile(home, 'one')
  await symlink(join(profiles, 'one'), join(profiles, 'two'))
  await expect(openProfile(home, 'two')).rejects.toThrow('private directory')
  const auth = join(profiles, 'one/auth.json')
  await chmod(auth, 0o644)
  await expect(openProfile(home, 'one')).rejects.toThrow('private file')
  await chmod(auth, 0o600)
  await mkdir(join(profiles, 'three'), { mode: 0o700 })
  await link(auth, join(profiles, 'three/auth.json'))
  await expect(openProfile(home, 'three')).rejects.toThrow('private file')
})
