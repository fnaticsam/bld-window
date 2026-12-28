import { execFile } from 'node:child_process'
import { chmod, lstat, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { removeTemps, temp } from '../../../../test/helpers.ts'
import { attachedFiles } from '../../attach.ts'
import { keptMs } from '../../attach.shared.ts'
import { copyTo } from '../../attach-far.ts'
import type { FarRun } from '../../attach-far.ts'

afterEach(async () => {
  vi.unstubAllEnvs()
  await removeTemps()
})

const day = 24 * 60 * 60 * 1000

const onThisMachineAs =
  (far: string): FarRun =>
  (_, command, input) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        '/bin/sh',
        ['-c', command],
        { env: { PATH: process.env.PATH, HOME: far } },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      )
      child.stdin!.on('error', reject)
      input.pipe(child.stdin!)
    })

it('copies a file to another machine, privately, and deletes it there when its time is over', async () => {
  const far = await temp()
  const asked: string[] = []
  const run: FarRun = async (host, ...rest) => {
    asked.push(host)
    return await onThisMachineAs(far)(host, ...rest)
  }
  const home = await temp()
  const now = Date.now()
  const files = attachedFiles({ run, now: () => now })
  const bytes = Buffer.from('bed,crop\n1,basil')
  const { id } = await files.upload(home, {
    upload: '11111111-2222-4333-8444-555555555555',
    name: 'beds.csv',
    size: bytes.length,
    offset: 0,
    data: bytes.toString('base64'),
  })
  const sent = { id: id!, name: 'beds.csv' }
  const folder = join(far, '.local/state/cockpit-files')
  const text = await files.forTerminal(home, 'laptop', { text: 'Read', files: [sent] })
  expect(text).toContain(`at \`${join(folder, sent.id)}\``)
  expect(await readFile(join(folder, sent.id), 'utf8')).toBe('bed,crop\n1,basil')
  expect((await lstat(folder)).mode & 0o777).toBe(0o700)
  expect((await lstat(join(folder, sent.id))).mode & 0o777).toBe(0o600)
  const old = `${now - keptMs - day}-${'a'.repeat(32)}.txt`
  await writeFile(join(folder, old), 'old')
  await writeFile(join(folder, 'notes.txt'), 'mine')
  await files.sweep(home)
  await files.sweep(home)
  expect((await readdir(folder)).toSorted()).toEqual([sent.id, 'notes.txt'].toSorted())
  expect(asked).toEqual(['laptop', 'laptop'])
})

it('writes through no link on the other machine', async () => {
  const far = await temp()
  const elsewhere = await temp()
  const files = [{ id: `${Date.now()}-${'a'.repeat(32)}.txt`, size: 1, path: '/dev/null' }]
  await mkdir(join(far, '.local/state'), { recursive: true })
  await symlink(elsewhere, join(far, '.local/state/cockpit-files'))
  await expect(copyTo('laptop', files, onThisMachineAs(far))).rejects.toThrow('a real folder')
  expect(await readdir(elsewhere)).toEqual([])
})

it('says why the other machine refused, also when it stops reading a large file', async () => {
  const [bin, far] = [await temp(), await temp()]
  const standIn = `#!/bin/sh
while [ "$1" != -- ]; do shift; done
HOME=${far} exec /bin/sh -c "$3"
`
  await writeFile(join(bin, 'ssh'), standIn, { mode: 0o755 })
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
  const folder = join(far, '.local/state/cockpit-files')
  await mkdir(folder, { recursive: true })
  await chmod(folder, 0o755)
  const files = [{ id: `${Date.now()}-${'a'.repeat(32)}.txt`, size: 8_000_001, path: '/dev/zero' }]
  await expect(copyTo('laptop', files)).rejects.toThrow('a real folder')
})
