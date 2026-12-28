import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { git } from '../../../lib/git.ts'
import { planBatches } from '../batches.ts'

const options = { limit: 2, separate: ['guide'], solo: ['gate'] }
const directories: string[] = []
afterEach(async () => {
  for (const cwd of directories.splice(0)) await rm(cwd, { recursive: true, force: true })
})

async function repo() {
  const cwd = await mkdtemp(join(tmpdir(), 'plan-'))
  directories.push(cwd)
  await git(cwd, 'init', '-b', 'main')
  let revision = 0
  async function add(...paths: string[]) {
    for (const path of paths) await writeFile(join(cwd, path), String(++revision))
    await git(cwd, 'add', '.')
    await git(
      cwd,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '--no-gpg-sign',
      '-m',
      'Update',
    )
    return git(cwd, 'rev-parse', 'HEAD')
  }
  const base = await add('start')
  return { cwd, base, add }
}

it('keeps the first eligible change and fills a batch past overlaps and stale bases', async () => {
  const { cwd, base, add } = await repo()
  const first = await add('one')
  const stale = await add('other')
  async function branch(path: string) {
    await git(cwd, 'switch', '--detach', base)
    return add(path)
  }
  const conflict = await branch('one')
  const docs = await branch('guide')
  const second = await branch('two\nlines')
  const extra = await branch('third')
  const candidates = [stale, first, conflict, docs, second, extra]
  expect(await planBatches(cwd, { ...options, base, candidates })).toEqual({
    base,
    batches: [{ base, kind: 'regular', commits: [first, second] }],
    deferred: [
      { sha: stale, reason: 'different base' },
      { sha: conflict, reason: 'shared path' },
      { sha: docs, reason: 'next batch' },
      { sha: extra, reason: 'next batch' },
    ],
  })
  expect(await git(cwd, 'rev-parse', 'HEAD')).toBe(extra)
  await expect(planBatches(cwd, { ...options, base, candidates: [first, first] })).rejects.toThrow(
    'distinct',
  )
  await expect(planBatches(cwd, { ...options, base: first, tip: extra })).rejects.toThrow('linear')
})

it('preserves stack order and exact bases while separating different verification requirements', async () => {
  const { cwd, base, add } = await repo()
  const first = await add('one'),
    second = await add('two'),
    third = await add('three')
  const doc = await add('guide'),
    gate = await add('gate'),
    tip = await add('four', 'guide')
  await expect(planBatches(cwd, { ...options, base, tip, solo: ['./gate'] })).rejects.toThrow(
    'repository-relative',
  )
  expect((await planBatches(cwd, { ...options, base, tip })).batches).toEqual([
    { base, kind: 'regular', commits: [first, second] },
    { base: second, kind: 'regular', commits: [third] },
    { base: third, kind: 'separate', commits: [doc] },
    { base: doc, kind: 'solo', commits: [gate] },
    { base: gate, kind: 'mixed', commits: [tip] },
  ])
})
