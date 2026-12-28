import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { exec } from '../../../lib/exec.ts'
import { removeTemps, temp } from '../../../test/helpers.ts'
import { iconOf } from '../icons.ts'

afterEach(removeTemps)

it('takes the committed icon of a project byte for byte, and none that is too large or missing', async () => {
  const repo = await temp()
  const git = async (...args: string[]) =>
    await exec('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: repo,
    })
  const commit = async (path: string, bytes: Buffer) => {
    await mkdir(join(repo, path, '..'), { recursive: true })
    await writeFile(join(repo, path), bytes)
    await git('add', '.')
    await git('commit', '-qm', path)
  }
  await git('init', '-q')
  await commit('app/icon.svg', Buffer.alloc(70_000))
  expect(await iconOf(repo)).toBeUndefined()
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0xfe])
  await commit('apps/app/assets/icon.png', png)
  expect(await iconOf(repo)).toBe(`data:image/png;base64,${png.toString('base64')}`)
})
