import { chmod, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { temp } from './helpers.ts'
import { rootProgram } from '../lib/root-program.ts'

it('refuses a program that someone other than root could have put there', async () => {
  const planted = join(await temp(), 'tailscale')
  await writeFile(planted, '')
  await chmod(planted, 0o777)
  await expect(rootProgram(planted)).rejects.toThrow('writable only by root')
  await expect(rootProgram(`${planted}-missing`)).rejects.toThrow('Install')
})
