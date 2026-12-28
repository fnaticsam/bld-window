import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { exec } from '../lib/exec.ts'
import { sshReadOptions } from '../lib/ssh.ts'
import { removeTemps, temp } from './helpers.ts'

afterEach(removeTemps)

const settingsOf = async (config: string, host: string, folder: string) =>
  (await exec('ssh', ['-G', '-F', config, ...sshReadOptions(host, folder), '--', host])).stdout

it('passes on no login and shares no connection, whatever the user’s own ssh settings say', async () => {
  const config = join(await temp(), 'config')
  const hostile = [
    'ForwardAgent yes',
    'ForwardX11 yes',
    'GSSAPIDelegateCredentials yes',
    'PermitLocalCommand yes',
    'LocalCommand touch /tmp/ran',
    'RemoteCommand other',
    'ControlMaster auto',
    'ControlPath /tmp/shared',
    'ProxyJump gate',
  ]
  await writeFile(config, hostile.join('\n'))
  const settings = async (folder: string) => await settingsOf(config, 'box', folder)
  const own = await settings('/run/me')
  const alone = await settings('')
  for (const read of [own, alone]) {
    for (const kept of [
      'forwardagent no',
      'forwardx11 no',
      'permitlocalcommand no',
      'gssapidelegatecredentials no',
    ])
      expect(read).toContain(`\n${kept}\n`)
    expect(read).not.toContain('remotecommand other')
    expect(read).not.toContain('/tmp/shared')
    expect(read).toContain('\nproxyjump gate\n')
  }
  expect(own).toMatch(/\ncontrolpath \/run\/me\/ultimate-2-/)
  expect(alone).toContain('\ncontrolmaster false\n')
})

it('keeps one connection per name asked for and per address, with a path that fits', async () => {
  const config = join(await temp(), 'config')
  const kept = async (host: string, address: string) => {
    const behind = (name: string) => `Host ${name}\nProxyCommand to ${name}\nHostName ${address}\n`
    await writeFile(config, behind('one') + behind('two'))
    const read = await settingsOf(config, host, '/run/user/1000')
    return /^controlpath (.+)$/m.exec(read)![1]
  }
  const one = await kept('one', '10.0.0.5')
  expect(await kept('one', '10.0.0.5')).toBe(one)
  expect(await kept('two', '10.0.0.5')).not.toBe(one)
  expect(await kept('one', '10.0.0.6')).not.toBe(one)
  const sshAddsWhileOpening = 17
  const longestOnMac = 103
  expect(one.length + sshAddsWhileOpening).toBeLessThanOrEqual(longestOnMac)
})
