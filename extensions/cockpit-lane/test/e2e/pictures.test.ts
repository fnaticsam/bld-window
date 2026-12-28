import { execFileSync } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { removeTemps, temp, until } from '../../../../test/helpers.ts'
import { pictureMaker } from '../../pictures.ts'
import type { Commits, Run } from '../../pictures.ts'
import { keptPictures } from '../../pictures-kept.ts'
import { covered, done, inParts, line, picture, png } from '../pictures-answer.ts'

afterEach(removeTemps)

async function garden() {
  const root = await temp()
  const repo = join(root, 'repo')
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
      cwd: repo,
      encoding: 'utf8',
    }).trim()
  const commit = async (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(repo, path)), { recursive: true })
      await writeFile(join(repo, path), text)
    }
    git('add', '.')
    git('commit', '-qm', 'Change')
    return git('rev-parse', 'HEAD')
  }
  await mkdir(repo)
  git('init', '-q')
  const base = await commit({ 'pnpm-lock.yaml': 'lock 1', 'app/bed.ts': 'old' })
  const tip = await commit({ 'app/bed.ts': 'new' })
  const installs = join(root, 'installs')
  await mkdir(join(installs, git('rev-parse', `${base}:pnpm-lock.yaml`), 'node_modules'), {
    recursive: true,
  })
  const chromium = join(root, 'chrome')
  await writeFile(chromium, '')
  const home = join(root, 'home')
  const setting = { app: 'app', installs, chromium, leaveOut: [] }
  const asked = (conversation = 5): Commits & { setting: typeof setting; home: string } => ({
    place: 'garden',
    conversation,
    repo,
    commit: tip,
    base,
    uncommitted: 2,
    setting,
    home,
  })
  return { asked, commit, git, home, repo }
}
const answering =
  (...answer: Buffer[]): Run =>
  () => ({ output: inParts(...answer), ended: Promise.resolve() })
const finished = async (maker: ReturnType<typeof pictureMaker>, conversation = 5) =>
  await until(() => !maker.job({ place: 'garden', conversation }))

it('draws the exact commit from a copy, and keeps the pictures with what they compare', async () => {
  const { asked, git, home } = await garden()
  let job: unknown
  const run: Run = ({ input, sides }) => {
    const read = async () => {
      job = JSON.parse(await readFile(join(input, 'job.json'), 'utf8'))
      expect(await readdir(input)).toEqual(['after.tar', 'before.tar', 'job.json'])
    }
    expect(sides).toEqual(['before', 'after'])
    const answer = inParts(
      covered('bed'),
      picture('bed', 'before'),
      picture('bed', 'after', png(30)),
      line({ kind: 'compared', id: 'bed', size: 'phone', row: 12 }),
      done,
    )
    return { output: answer, ended: read() }
  }
  const maker = pictureMaker({ run, now: () => 7 })
  maker.ask(asked())
  await finished(maker)
  expect(maker.failure({ place: 'garden', conversation: 5 })).toBeUndefined()
  expect(job).toMatchObject({ app: 'app', changed: ['app/bed.ts'], before: true })
  const kept = keptPictures(home)
  const branch = { place: 'garden', conversation: 5 }
  const commit = asked().commit
  expect(await kept.read(branch)).toMatchObject({
    commit,
    uncommitted: 2,
    entries: [
      { id: 'bed', phone: { changedAt: 12, after: { high: 30 } }, desktop: { after: null } },
    ],
  })
  const at = { entry: 0, side: 'after', size: 'phone' } as const
  expect(await kept.picture(branch, commit, at)).toEqual(png(30))
  expect(await kept.picture(branch, 'f'.repeat(40), at)).toBeUndefined()
  expect(git('status', '--porcelain')).toBe('')
})

it('runs no program that a branch’s attributes name while it unpacks the branch', async () => {
  const { asked, commit, git, repo } = await garden()
  git('config', 'filter.weed.smudge', `touch ${join(repo, 'ran')}; cat`)
  const tip = await commit({
    '.gitattributes': 'seed export-subst filter=weed',
    seed: '$Format:%G?$',
  })
  let seed = ''
  const run: Run = ({ input }) => {
    seed = execFileSync('tar', ['-xOf', join(input, 'after.tar'), 'seed'], { encoding: 'utf8' })
    return { output: inParts(covered(), done), ended: Promise.resolve() }
  }
  const maker = pictureMaker({ run, now: () => 7 })
  maker.ask({ ...asked(), commit: tip })
  await finished(maker)
  expect(maker.failure(asked())).toBeUndefined()
  expect(seed).toBe('$Format:%G?$')
  expect(await readdir(repo)).not.toContain('ran')
})

it('says when only the gallery it compares with did not build', async () => {
  const { asked, home } = await garden()
  const answer = [covered('bed'), line({ kind: 'noBefore' }), picture('bed', 'after'), done]
  const maker = pictureMaker({ run: answering(...answer), now: () => 7 })
  maker.ask(asked())
  await finished(maker)
  expect(await keptPictures(home).read(asked())).toMatchObject({
    noBefore: 'No before: the gallery did not build where the branch began.',
  })
})

it('makes nothing when no install has the branch’s dependencies, and leaves out a before that differs', async () => {
  const { asked, commit, home } = await garden()
  const first = asked()
  const changed = await commit({ 'pnpm-lock.yaml': 'lock 2' })
  const maker = pictureMaker({ run: answering(covered(), done), now: () => 7 })
  maker.ask({ ...first, commit: changed })
  await finished(maker)
  expect(maker.failure(first)).toContain('dependencies are not installed')
  maker.ask({ ...first, base: changed })
  await finished(maker)
  expect(await keptPictures(home).read(first)).toMatchObject({
    entries: [],
    noBefore: 'No before: the branch changed the dependencies.',
  })
})

it('makes one branch at a time, and stops the one that is asked', async () => {
  const { asked, home } = await garden()
  const running: AbortSignal[] = []
  const run: Run = (_, signal) => {
    running.push(signal)
    const ended = new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('stopped')))
    })
    return { output: inParts(), ended }
  }
  const maker = pictureMaker({ run, now: () => 7 })
  maker.ask(asked(5))
  maker.ask(asked(6))
  await until(() => running.length === 1)
  expect(maker.job(asked(6))).toEqual({ state: 'queued', step: 'waiting' })
  maker.stop(asked(5))
  await until(() => running.length === 2)
  expect(maker.job(asked(5))).toBeUndefined()
  expect(maker.failure(asked(5))).toBeUndefined()
  await maker.stopAll()
  expect(await keptPictures(home).read(asked(5))).toBeNull()
})
