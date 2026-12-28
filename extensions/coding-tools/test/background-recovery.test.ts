import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { temp } from '../../../test/helpers.ts'
import { sweepEarlierProcesses } from '../background.ts'

it('reports interrupted jobs past a gallery and leaves unrelated background results intact', async () => {
  const home = await temp()
  const root = join(home, 'background')
  const dir = join(root, '42')
  const gallery = join(dir, 'timing-gallery')
  await mkdir(gallery, { recursive: true })
  await writeFile(join(gallery, 'result.tsv'), 'ok')
  await writeFile(join(dir, 'measurements.log'), 'keep')
  await writeFile(join(dir, '2026-results.tsv'), 'keep')
  const name = `1234567-${randomUUID()}`
  const stale = `1234567-${randomUUID()}.log`
  await writeFile(join(dir, stale), 'old log')
  await writeFile(join(dir, `${name}.cmd`), 'run the checks')
  await writeFile(join(dir, `${name}.log`), 'last output')
  const notices: string[] = []
  const restart = () =>
    sweepEarlierProcesses(
      home,
      () => false,
      async ({ command, log }) => {
        if (!log) throw new Error('Expected the interrupted job log')
        notices.push(`${command}: ${await readFile(log, 'utf8')}`)
      },
    )
  await restart()
  expect(notices).toEqual(['run the checks: last output'])
  expect(await readdir(dir)).not.toContain(stale)
  await restart()
  expect(notices).toHaveLength(1)
  expect((await readdir(dir)).toSorted()).toEqual([
    '2026-results.tsv',
    'measurements.log',
    'timing-gallery',
  ])
  expect(await readFile(join(gallery, 'result.tsv'), 'utf8')).toBe('ok')
})

it('only reads regular process files inside conversation directories', async () => {
  const home = await temp()
  const root = join(home, 'background')
  const dir = join(root, '42')
  const other = join(home, 'results')
  await mkdir(dir, { recursive: true })
  await mkdir(other)
  const file = `1234567-${randomUUID()}.cmd`
  await writeFile(join(other, file), 'other data')
  await symlink(other, join(root, '43'))
  await symlink(join(other, file), join(dir, file))
  await writeFile(join(root, 'index.tsv'), 'keep')
  await writeFile(join(dir, 'notes.cmd'), 'keep')
  const interrupted = `1234567-${randomUUID()}`
  await writeFile(join(dir, `${interrupted}.cmd`), 'check')
  await mkdir(join(dir, `${interrupted}.log`))
  const read: [string, string | undefined][] = []
  await sweepEarlierProcesses(
    home,
    () => false,
    async ({ command, log }) => {
      read.push([command, log])
    },
  )
  expect(read).toEqual([['check', undefined]])
  expect(await readdir(join(dir, `${interrupted}.log`))).toEqual([])
  expect(await readFile(join(dir, file), 'utf8')).toBe('other data')
  expect(await readFile(join(dir, 'notes.cmd'), 'utf8')).toBe('keep')
})

it('preserves empty PID records and still reports other interrupted commands once', async () => {
  const home = await temp()
  const directory = join(home, 'background', '42')
  await mkdir(directory, { recursive: true })
  const orphan = '1234567-' + randomUUID()
  const uncertain = '1234567-' + randomUUID()
  const valid = '1234567-' + randomUUID()
  for (const name of [orphan, uncertain]) {
    for (const suffix of ['.pid', '.pid.start', '.log'])
      await writeFile(join(directory, name + suffix), '')
  }
  await writeFile(join(directory, uncertain + '.cmd'), 'unknown owner')
  await writeFile(join(directory, valid + '.cmd'), 'recover me')
  const files = (await readdir(directory)).filter((file) => !file.startsWith(valid)).toSorted()
  const notices: string[] = []
  const restart = () =>
    sweepEarlierProcesses(
      home,
      () => false,
      async ({ command }) => {
        notices.push(command)
      },
    )
  await expect(restart()).rejects.toThrow(orphan)
  await expect(restart()).rejects.toThrow(uncertain)
  expect(notices).toEqual(['recover me'])
  expect((await readdir(directory)).toSorted()).toEqual(files)
})

it('retains unresolved jobs while retiring records for successfully recovered work', async () => {
  const home = await temp()
  const directory = join(home, 'background', '42')
  await mkdir(directory, { recursive: true })
  const current = '1234567-' + randomUUID()
  const uncertain = '2345678-' + randomUUID()
  const recovered = '3456789-' + randomUUID()
  await writeFile(join(directory, uncertain + '.pid'), '2147483647')
  await writeFile(join(directory, uncertain + '.cmd'), 'do not announce')
  await writeFile(join(directory, recovered + '.cmd'), 'ready')
  const notices: string[] = []
  let retained: string[] = []
  await expect(
    sweepEarlierProcesses(
      home,
      (name) => name.startsWith(current),
      async (group) => {
        notices.push(group.command)
      },
      async (keep) => {
        retained = [current, uncertain, recovered].filter((name) => keep(name, '42'))
      },
    ),
  ).rejects.toThrow(uncertain)
  expect(notices).toEqual(['ready'])
  expect(retained).toEqual([current, uncertain])
  expect((await readdir(directory)).toSorted()).toEqual([uncertain + '.cmd', uncertain + '.pid'])
})

it('retains a nonregular PID and a failed notice without blocking later reports', async () => {
  const home = await temp()
  const directory = join(home, 'background', '42')
  await mkdir(directory, { recursive: true })
  const broken = '1234567-' + randomUUID()
  const failed = '2345678-' + randomUUID()
  const good = '3456789-' + randomUUID()
  await mkdir(join(directory, broken + '.pid'))
  await writeFile(join(directory, failed + '.cmd'), 'retry')
  await writeFile(join(directory, good + '.cmd'), 'ready')
  const reported: string[] = []
  let retained: string[] = []
  await expect(
    sweepEarlierProcesses(
      home,
      () => false,
      async (group) => {
        if (group.name === failed) throw new Error('Log unavailable')
        reported.push(group.name)
      },
      async (keep) => {
        retained = [broken, failed, good].filter((name) => keep(name, '42'))
      },
    ),
  ).rejects.toThrow('Log unavailable')
  expect(reported).toEqual([good])
  expect(retained).toEqual([broken, failed])
  expect((await readdir(directory)).toSorted()).toEqual([broken + '.pid', failed + '.cmd'])
})
