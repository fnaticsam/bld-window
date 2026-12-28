import { git } from '../../lib/git.ts'
import type { BatchPlan, BatchRequest } from './refs.ts'

function paths(input: unknown) {
  if (
    !Array.isArray(input) ||
    !input.every(
      (p) =>
        typeof p === 'string' &&
        !p.includes('\0') &&
        p
          .replace(/\/$/, '')
          .split('/')
          .every((part) => part && part !== '.' && part !== '..'),
    )
  )
    throw new Error('Supply repository-relative paths, using a trailing slash for directories')
  return (file: string) => input.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p))
}

function commit(id: unknown): id is string {
  return typeof id === 'string' && /^[a-f0-9]{40}$/.test(id)
}

function parents(path: string) {
  const dirs: string[] = []
  for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) dirs.push(path.slice(0, i))
  return dirs
}

async function changes(cwd: string, revisions: string[]) {
  const log = await git(
    cwd,
    '--no-lazy-fetch',
    '--no-replace-objects',
    'log',
    '--no-show-signature',
    '--no-notes',
    '--no-decorate',
    '--no-ext-diff',
    '--no-renames',
    '--no-relative',
    '--ignore-submodules=none',
    '--format=%x00%H%x00%P',
    '-z',
    '--name-only',
    ...revisions,
    '--',
  )
  if (!log) return []
  return log
    .slice(1, -1)
    .split('\0\0')
    .map((record) => {
      const [sha, parent, ...files] = record.split('\0')
      if (!commit(sha) || !commit(parent) || !files[0]?.startsWith('\n'))
        throw new Error(
          'Use nonempty commits with one parent each. Inspect merges and empty changes separately',
        )
      files[0] = files[0].slice(1)
      return { sha, parent, files }
    })
}

export async function planBatches(cwd: string, input: unknown): Promise<BatchPlan> {
  const { base, tip, candidates, limit, separate, solo } = (input ?? {}) as BatchRequest
  if (!commit(base) || (tip === undefined) === (candidates === undefined))
    throw new Error(
      'Supply the full base SHA and either an integration tip or independent candidates',
    )
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error('Supply the project’s maximum commits per batch as a positive integer')
  const separated = paths(separate)
  const alone = paths(solo)
  const batches: BatchPlan['batches'] = []
  const deferred: BatchPlan['deferred'] = []
  const touched = new Set<string>()
  const directories = new Set<string>()
  let previous = base
  let revisions: string[]
  if (candidates !== undefined) {
    if (
      !Array.isArray(candidates) ||
      candidates.length > 100 ||
      !candidates.every(commit) ||
      new Set(candidates).size !== candidates.length
    )
      throw new Error('Supply at most 100 distinct full candidate SHAs in priority order')
    if (!candidates.length) return { base, batches, deferred }
    revisions = ['--no-walk=unsorted', ...candidates]
  } else {
    if (!commit(tip)) throw new Error('Resolve the integration tip to its full SHA')
    revisions = ['--reverse', base + '..' + tip]
  }
  const commits = await changes(cwd, revisions)
  if (
    candidates &&
    (commits.length !== candidates.length || commits.some(({ sha }, i) => sha !== candidates[i]))
  )
    throw new Error('Resolve each candidate to a commit and recheck the order')
  for (const { sha, parent, files } of commits) {
    const kind = files.some(alone)
      ? 'solo'
      : files.every(separated)
        ? 'separate'
        : files.some(separated)
          ? 'mixed'
          : 'regular'
    const last = batches.at(-1)
    const append =
      kind !== 'solo' && kind !== 'mixed' && last?.kind === kind && last.commits.length < limit
    if (candidates) {
      if (parent !== base) deferred.push({ sha, reason: 'different base' })
      else if (last && !append) deferred.push({ sha, reason: 'next batch' })
      else if (
        files.some(
          (file) =>
            directories.has(file) ||
            touched.has(file) ||
            parents(file).some((dir) => touched.has(dir)),
        )
      )
        deferred.push({ sha, reason: 'shared path' })
      else {
        for (const file of files) {
          touched.add(file)
          for (const dir of parents(file)) directories.add(dir)
        }
        if (last) last.commits.push(sha)
        else batches.push({ base, kind, commits: [sha] })
      }
    } else {
      if (parent !== previous)
        throw new Error('Refresh the base and use a linear stack starting at that exact revision')
      if (append) last.commits.push(sha)
      else batches.push({ base: previous, kind, commits: [sha] })
      previous = sha
    }
  }
  if (tip && previous !== tip)
    throw new Error(
      'The target moved or is ahead of this stack. Refresh both revisions and plan again',
    )
  return { base, batches, deferred }
}
