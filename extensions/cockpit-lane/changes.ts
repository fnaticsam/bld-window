import type { BranchDiff, DiffFile } from '../diff/refs.ts'
import { hideSecrets, hideSecretsInLines, hidden } from '../../lib/hide-secrets.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import { cut, isObject } from './records.ts'
import { askUltimate, UltimateRefusal } from './stream.ts'
import type { UltimateLead } from './ultimate.ts'

const longestPatch = 200 * 1024
const longestPatches = 2 * 1024 * 1024
const longestLine = 2000
const longestName = 1000
const longestImage = 7 * 1024 * 1024
const mostFiles = 2000
const sharedForMs = 5000
const keptForMs = 60_000
const mostKept = 4

export type Changes = { diff: BranchDiff; from: DiffFile[] }
type Branch = Pick<UltimateLead, 'port' | 'root' | 'pid'>

export const isSha = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{7,64}$/.test(value)
const isPath = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const statuses = new Set<unknown>(['added', 'deleted', 'modified', 'renamed', 'copied'])
const unknownShape = () =>
  new Error('This Ultimate gives them in a shape the cockpit does not know. Update both.')

const shortLine = (line: string) =>
  line.length > longestLine
    ? `${line.slice(0, longestLine)} [${line.length - longestLine} more characters]`
    : line

function shownHunk([header, ...lines]: string[]): string[] {
  const view = (without: string) => {
    const own = lines.flatMap((line, index) =>
      line.startsWith(without) || line.startsWith('\\') ? [] : [index],
    )
    const shown = hideSecretsInLines(own.map((index) => lines[index].slice(1)))
    return new Map(own.map((index, at) => [index, shown[at]]))
  }
  const [before, after] = [view('+'), view('-')]
  const shownLine = (line: string, index: number) => {
    if (line === '' || line.startsWith('\\')) return line
    const own = line.slice(1)
    const views = [before.get(index), after.get(index)].filter((each) => each !== undefined)
    const [changed = own, other = changed] = views.filter((each) => each !== own)
    return line[0] + shortLine(changed === other ? changed : hidden)
  }
  return [shortLine(hideSecrets(header)), ...lines.map(shownLine)]
}

export function shownPatch(patch: string) {
  const hunks: string[][] = []
  for (const line of patch.split('\n'))
    if (line.startsWith('@@ ')) hunks.push([line])
    else hunks.at(-1)?.push(line)
  return hunks.flatMap(shownHunk).join('\n')
}

function fileOf(value: unknown): DiffFile {
  if (!isObject(value)) throw unknownShape()
  const { path, oldPath, status, additions, deletions, patch } = value
  if (
    !isPath(path) ||
    (oldPath !== undefined && !isPath(oldPath)) ||
    !statuses.has(status) ||
    !isCount(additions) ||
    !isCount(deletions) ||
    (patch !== undefined && typeof patch !== 'string')
  )
    throw unknownShape()
  const flags = (['binary', 'tooLarge', 'typeChanged', 'symlink'] as const).filter(
    (flag) => value[flag] === true,
  )
  return {
    path,
    ...(oldPath === undefined ? {} : { oldPath }),
    status: status as DiffFile['status'],
    additions,
    deletions,
    ...(patch === undefined ? {} : { patch }),
    ...Object.fromEntries(flags.map((flag) => [flag, true])),
  }
}

const shownName = (path: string) => cut(path, longestName)

export function changesFrom(answer: unknown): Changes | null {
  if (answer === null) return null
  if (!isObject(answer) || !Array.isArray(answer.files)) throw unknownShape()
  const { state, target, base, head } = answer
  if (
    (state !== 'working' && state !== 'landed') ||
    typeof target !== 'string' ||
    !isSha(base) ||
    (state === 'landed' ? !isSha(head) : head !== undefined)
  )
    throw unknownShape()
  if (answer.files.length > mostFiles)
    throw new Error(`it changed ${answer.files.length} files, and at most ${mostFiles} fit here.`)
  const from = answer.files.map(fileOf)
  let left = longestPatches
  let truncated = answer.truncated === true
  const files = from.map(({ patch, ...file }) => {
    const shown = { ...file, path: shownName(file.path) }
    if (file.oldPath !== undefined) shown.oldPath = shownName(file.oldPath)
    if (patch === undefined) return shown
    const bytes = Buffer.byteLength(patch)
    if (bytes > longestPatch) return { ...shown, tooLarge: true }
    if (bytes > left) {
      truncated = true
      return { ...shown, tooLarge: true }
    }
    left -= bytes
    return { ...shown, patch: shownPatch(patch) }
  })
  return {
    diff: {
      state,
      target: shownName(target),
      base,
      ...(isSha(head) ? { head } : {}),
      files,
      ...(truncated ? { truncated: true as const } : {}),
    },
    from: from.map(({ patch: _patch, ...file }) => file),
  }
}

export function imageIn({ diff, from }: Changes, path: string, side: 'before' | 'after') {
  const [file, ...sameName] = from.filter((_, index) => diff.files[index].path === path)
  if (sameName.length) return undefined
  if (!file?.binary || file.status === (side === 'before' ? 'added' : 'deleted')) return undefined
  if (side === 'before') return { path: file.oldPath ?? file.path, rev: diff.base }
  return { path: file.path, ...(diff.head ? { rev: diff.head } : {}) }
}

const ask = async (...request: Parameters<typeof askUltimate>) => {
  try {
    return await askUltimate(...request)
  } catch (error) {
    if (error instanceof UltimateRefusal && error.status === 404)
      throw new Error('This Ultimate is too old to share them. Update it.', { cause: error })
    throw error
  }
}

export function branchChanges(now: () => number) {
  type Read = { last: string; at?: number; changes: Promise<Changes | null>; drop: () => void }
  const reads = new Map<string, Read>()

  return {
    async read(
      { port, root, pid }: Branch,
      conversation: number,
      { last, signal }: { last: string; signal: AbortSignal },
      kept: boolean,
    ) {
      const key = JSON.stringify([port, root, pid, conversation])
      const known = reads.get(key)
      const isRecent = known && (known.at === undefined || kept || now() - known.at < sharedForMs)
      if (known?.last === last && isRecent) return await known.changes
      known?.drop()
      const drop = () => {
        expire()
        if (reads.get(key) === read) reads.delete(key)
      }
      const expire = deadline(keptForMs, drop, { unref: true })
      const read: Read = {
        last,
        drop,
        changes: ask(port, ['diff', 'branch'], { conversation }, signal).then(changesFrom),
      }
      reads.set(key, read)
      for (const oldest of reads.values()) if (reads.size > mostKept) oldest.drop()
      try {
        const changes = await read.changes
        read.at = now()
        return changes
      } catch (error) {
        drop()
        throw error
      }
    },

    async image(
      { port }: Branch,
      conversation: number,
      at: { path: string; rev?: string },
      signal: AbortSignal,
    ) {
      const src = await ask(port, ['diff', 'image'], { conversation, ...at }, signal)
      if (src === null) return null
      if (typeof src !== 'string' || !/^data:image\/[a-z-]{1,20};base64,/.test(src))
        throw unknownShape()
      if (src.length > longestImage) throw new Error('it is over 5 MB.')
      return src
    },
  }
}
