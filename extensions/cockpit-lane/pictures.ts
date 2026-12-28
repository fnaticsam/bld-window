import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, statfs, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { JsonValue } from '@earendil-works/chord/json'
import { exec } from '../../lib/exec.ts'
import { ignoring, inProcess, isExitCode, isMissing } from '../../lib/errors.shared.ts'
import { spawn } from '../../lib/spawn.ts'
import { pace } from '../../lib/timers.shared.ts'
import { largestPicture } from './pictures-job.ts'
import type { Job } from './pictures-job.ts'
import { keptPictures } from './pictures-kept.ts'
import type { Branch } from './pictures-kept.ts'
import { saidBy } from './pictures-said.ts'
import type { Drawn } from './pictures-said.ts'
import { modulesIn, unitCommand, unitMemoryGb, unitSeconds } from './pictures-unit.ts'
import type { Unit } from './pictures-unit.ts'
import { cut, isObject } from './records.ts'
import type { PicturedEntry, PicturesJob } from './refs.ts'

const gb = 1024 ** 3
const mostEntries = 80
const mostWaiting = 5
const freeDiskGb = 8
const largestTarGb = 1
const notLoaded = 5
const stopAgainMs = 500

export type PictureSetting = {
  app: string
  installs: string
  chromium: string
  leaveOut: string[]
}
export type Commits = Branch & {
  repo: string
  commit: string
  base: string
  uncommitted: number | null
}

const isAbsolute = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('/')
const isInside = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[\w@.-]+(?:\/[\w@.-]+)*$/.test(value) &&
  !/(^|\/)\.\.?(\/|$)/.test(value)

export function pictureSetting(value: JsonValue | undefined, place: string) {
  if (value === undefined) return undefined
  if (!isObject(value)) throw new Error('Set cockpit.pictures to places and how to draw them.')
  if (!Object.hasOwn(value, place)) return undefined
  const { app, installs, chromium, leaveOut = [] } = isObject(value[place]) ? value[place] : {}
  if (
    !isInside(app) ||
    !isAbsolute(chromium) ||
    !isAbsolute(installs) ||
    !Array.isArray(leaveOut) ||
    !leaveOut.every(isInside)
  )
    throw new Error(
      `Set cockpit.pictures.${place} to app, installs and chromium, as extensions/cockpit-lane/README.md shows.`,
    )
  return { app, installs, chromium, leaveOut } satisfies PictureSetting
}

type Git = (args: string[], signal?: AbortSignal) => Promise<string>
const gitIn =
  (cwd: string, own: Record<string, string> = {}): Git =>
  async (args, signal) => {
    const limits = [`--fsize=${largestTarGb * gb}`, 'git', '--no-replace-objects']
    const running = exec('prlimit', [...limits, ...args], {
      cwd,
      env: {
        PATH: process.env.PATH,
        LC_ALL: 'C',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_NO_LAZY_FETCH: '1',
        GIT_OPTIONAL_LOCKS: '0',
        ...own,
      },
      maxBuffer: 16 * 1024 * 1024,
      timeout: 60_000,
      signal,
    })
    try {
      return (await running).stdout
    } catch (error) {
      if (isObject(error) && error.signal === 'SIGXFSZ')
        throw new Error(`Its files are over ${largestTarGb} GB, too many to draw.`, {
          cause: error,
        })
      throw error
    }
  }

async function gitWithoutItsSettings(repo: string, folder: string, commit: string) {
  const objects = await gitIn(repo)([
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'objects',
  ])
  const format = commit.length === 40 ? 'sha1' : 'sha256'
  await gitIn(folder)(['init', '-q', '--bare', '--template=', `--object-format=${format}`, '.'])
  return gitIn(folder, { GIT_DIR: folder, GIT_OBJECT_DIRECTORY: objects.trimEnd() })
}

export async function headIn(repo: string, path: string) {
  const listed = await gitIn(repo)(['worktree', 'list', '--porcelain', '-z'])
  const found = listed.split('\0\0').find((each) => each.split('\0')[0] === `worktree ${path}`)
  return /\0HEAD ([0-9a-f]{40,64})/.exec(found ?? '')?.[1]
}

const lockfile = 'pnpm-lock.yaml'
const lockOf = async (git: Git, commit: string) =>
  (await git(['rev-parse', '--verify', `${commit}:${lockfile}`])).trim()

async function installWith(lock: string, installs: string) {
  const install = await realpath(join(installs, lock)).catch(ignoring(isMissing))
  if (install) return install
  throw new Error(
    'Its dependencies are not installed here. If main has them, run pictures-install.ts, as extensions/cockpit-lane/README.md shows.',
  )
}

async function refuseWhenFull(folder: string) {
  const { bavail, bsize } = await statfs(folder)
  if (bavail * bsize < freeDiskGb * gb) throw new Error('This machine is low on disk space.')
  const memory = await readFile('/proc/meminfo', 'utf8')
  const kb = (name: string) => Number(new RegExp(`^${name}: +(\\d+)`, 'm').exec(memory)?.[1])
  if (kb('MemAvailable') * 1024 - unitMemoryGb * gb < kb('MemTotal') * 1024 * 0.1)
    throw new Error('This machine is low on memory. Try again later.')
}

function reasonOf(code: number | null, complaint: string) {
  const result = /Finished with result: ([\w-]+)/.exec(complaint)?.[1]
  if (result === 'timeout') return `It took longer than ${unitSeconds / 60} minutes.`
  if (result === 'oom-kill') return `It needed more than ${unitMemoryGb} GB of memory.`
  const ours = /^ *(Finished with|Main processes|Service runtime|CPU time|Memory peak|Running as)/
  const lines = complaint.split('\n').filter((line) => line.trim() && !ours.test(line))
  const why = lines.findLast((line) => /error/i.test(line)) ?? lines.at(-1)
  return `The gallery did not build: ${cut(why?.trim() ?? `it ended with ${code}`, 300)}`
}

export type Run = (
  unit: Unit,
  signal: AbortSignal,
) => { output: AsyncIterable<Buffer>; ended: Promise<void> }

const stop = async (name: string) => {
  await exec('systemctl', ['--user', 'stop', `${name}.service`]).catch(
    ignoring(isExitCode(notLoaded)),
  )
}

const unitName = (home: string) =>
  `cockpit-pictures-${createHash('sha256').update(home).digest('hex').slice(0, 12)}`

export const runUnit: Run = (unit, signal) => {
  const child = spawn('systemd-run', unitCommand(unit), { stdio: ['ignore', 'pipe', 'pipe'] })
  let complaint = ''
  child.stderr.on('data', (data: Buffer) => {
    complaint = (complaint + data.toString()).slice(-16_384)
  })
  const its = { isOver: false }
  const stopUntilOver = async () => {
    while (!its.isOver) {
      await stop(unit.name)
      await pace(stopAgainMs)
    }
  }
  const cancel = () => inProcess('the unit ends by itself in minutes', stopUntilOver())
  if (signal.aborted) cancel()
  else signal.addEventListener('abort', cancel, { once: true })
  const ended = new Promise<void>((resolve, reject) => {
    child.on('error', (error) => {
      its.isOver = true
      reject(error)
    })
    child.on('close', (code) => {
      its.isOver = true
      signal.removeEventListener('abort', cancel)
      if (code === 0) resolve()
      else reject(new Error(reasonOf(code, complaint)))
    })
  })
  return { output: child.stdout, ended }
}

function entriesOf(ids: string[], drawn: Drawn[], rows: Map<string, number | null>) {
  return ids.map((id): PicturedEntry => {
    const shot = (side: Drawn['side'], size: Drawn['size']) => {
      const found = drawn.find((each) => each.id === id && each.side === side && each.size === size)
      return found ? { high: found.high, cut: found.cut } : null
    }
    const view = (size: Drawn['size']) => {
      const [before, after] = [shot('before', size), shot('after', size)]
      const row = rows.get(JSON.stringify([id, size]))
      return { before, after, changedAt: row ?? null, same: row === null }
    }
    return { id, phone: view('phone'), desktop: view('desktop') }
  })
}

type Asked = Commits & { setting: PictureSetting; home: string }
type Working = { asked: Asked; job: PicturesJob; stop: AbortController }

async function make(
  { setting, home, ...asked }: Asked,
  { run, now }: { run: Run; now: () => number },
  { step, signal }: { step: (step: 'building' | 'drawing') => void; signal: AbortSignal },
) {
  const { repo, commit, base, uncommitted } = asked
  const folder = await mkdtemp(join(tmpdir(), 'cockpit-branch-'))
  try {
    await refuseWhenFull(folder)
    const [input, bare] = [join(folder, 'in'), join(folder, 'git')]
    await Promise.all([mkdir(input), mkdir(bare)])
    const git = await gitWithoutItsSettings(repo, bare, commit)
    const lock = await lockOf(git, commit)
    const install = await modulesIn(await installWith(lock, setting.installs))
    const hasBefore = (await lockOf(git, base)) === lock
    const wanted = hasBefore ? (['before', 'after'] as const) : (['after'] as const)
    for (const side of wanted)
      await git(
        [
          'archive',
          '--format=tar',
          `--output=${join(input, `${side}.tar`)}`,
          `${side === 'after' ? commit : base}^{tree}`,
          '--',
          '.',
          ...setting.leaveOut.map((path) => `:(exclude,literal)${path}`),
        ],
        signal,
      )
    const changed = await git(
      [
        'diff',
        '--name-only',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        '-z',
        base,
        commit,
        '--',
      ],
      signal,
    )
    const job: Job = {
      app: setting.app,
      changed: changed.split('\0').filter(Boolean),
      before: hasBefore,
      most: mostEntries,
      largest: largestPicture,
    }
    await writeFile(join(input, 'job.json'), JSON.stringify(job))
    const name = unitName(home)
    await stop(name)
    const unit: Unit = {
      name,
      input,
      sides: wanted,
      install,
      chromium: await realpath(setting.chromium),
      playwright: dirname(
        await realpath(createRequire(import.meta.url).resolve('playwright-core/package.json')),
      ),
    }
    signal.throwIfAborted()
    const { output, ended } = run(unit, signal)
    const drawn: Drawn[] = []
    const rows = new Map<string, number | null>()
    let covered: { ids: string[]; more: number } | undefined
    let noBefore = hasBefore ? null : 'No before: the branch changed the dependencies.'
    let isDone = false
    const listen = async () => {
      try {
        for await (const said of saidBy(output, mostEntries))
          if (said.kind === 'step') step(said.step)
          else if (said.kind === 'covered') covered = said
          else if (said.kind === 'compared')
            rows.set(JSON.stringify([said.id, said.size]), said.row)
          else if (said.kind === 'picture') drawn.push(said)
          else if (said.kind === 'noBefore')
            noBefore = 'No before: the gallery did not build where the branch began.'
          else isDone = true
      } catch (error) {
        await stop(name)
        throw error
      }
    }
    const [heard, finished] = await Promise.allSettled([listen(), ended])
    signal.throwIfAborted()
    if (heard.status === 'rejected') throw heard.reason
    if (finished.status === 'rejected') throw finished.reason
    if (!covered || !isDone) throw new Error('The unit ended before it was done.')
    const isNeeded = ({ id, side, size }: Drawn) =>
      side === 'after' || rows.get(JSON.stringify([id, size])) !== null
    await keptPictures(home).save(
      asked,
      {
        commit,
        at: now(),
        uncommitted,
        noBefore,
        more: covered.more,
        entries: entriesOf(covered.ids, drawn, rows),
      },
      drawn.filter(isNeeded),
    )
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

const keyOf = ({ place, conversation }: Branch) => JSON.stringify([place, conversation])

export function pictureMaker({ run = runUnit, now }: { run?: Run; now: () => number }) {
  const jobs = new Map<string, Working>()
  const failed = new Map<string, { reason: string; commit: string }>()
  let underway: Promise<void> | undefined

  async function work(first?: () => Promise<void>) {
    try {
      await first?.()
      for (let next = jobs.values().next(); !next.done; next = jobs.values().next()) {
        const working = next.value
        const { asked, stop: stopping } = working
        const key = keyOf(asked)
        const step = (doing: PicturesJob['step']) => {
          working.job = { state: 'working', step: doing }
        }
        step('preparing')
        try {
          await make(asked, { run, now }, { step, signal: stopping.signal })
        } catch (error) {
          if (!stopping.signal.aborted)
            failed.set(key, {
              commit: asked.commit,
              reason: cut(error instanceof Error ? error.message : String(error), 400),
            })
        } finally {
          if (jobs.get(key) === working) jobs.delete(key)
        }
      }
    } finally {
      underway = undefined
    }
  }

  return {
    stopLeftOver(home: string) {
      underway ??= work(() => stop(unitName(home)))
      inProcess('the next pictures stop it too', underway)
    },
    ask(asked: Asked) {
      const key = keyOf(asked)
      if (jobs.has(key)) return
      if (jobs.size > mostWaiting) throw new Error('Too many branches wait for pictures already.')
      failed.delete(key)
      jobs.set(key, {
        asked,
        job: { state: 'queued', step: 'waiting' },
        stop: new AbortController(),
      })
      underway ??= work()
      inProcess('the button makes them again', underway)
    },
    job: (branch: Branch) => jobs.get(keyOf(branch))?.job,
    failure: (branch: Branch) => failed.get(keyOf(branch))?.reason,
    stop(branch: Branch) {
      const key = keyOf(branch)
      const found = jobs.get(key)
      found?.stop.abort()
      if (found?.job.state === 'queued') jobs.delete(key)
    },
    async stopAll() {
      for (const { stop: stopping } of jobs.values()) stopping.abort()
      jobs.clear()
      await underway
    },
  }
}
export type PictureMaker = ReturnType<typeof pictureMaker>
