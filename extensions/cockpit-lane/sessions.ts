import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import { errnoCode, ignoring, isExitCode, isMissing } from '../../lib/errors.shared.ts'
import { exec } from '../../lib/exec.ts'
import { readSlice } from './files.ts'
import type { Range, Slice } from './files.ts'
import { gone } from './processes.ts'
import type { Processes } from './processes.ts'
import { isObject, stringOf } from './records.ts'
import type { Json } from './records.ts'

export type Target = {
  host: string
  lane: string
  lead: 'claude' | 'codex' | 'gemini'
  thread: string | null
  worker?: string
  ended?: string
  session?: string
  pid?: number
  tmux?: { socket: string; session: string } | null
}
export type Missing = { state: 'unavailable'; reason: string; noSession?: true; noAnswer?: true }
export type Read = {
  state: 'read'
  identity: string
  busy: boolean | undefined
  isIdle?: boolean
  slice: Slice
}
export type Places = {
  home: string
  processes: Processes
  panes?: (socket: string) => Promise<string>
}

type Fresh = { path: null; identity: string; busy: boolean | undefined }
type Found = { path: string; identity: string; busy: boolean | undefined }

export const nothingSaid: Slice = { size: 0, start: 0, bytes: Buffer.alloc(0) }

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)

export const endedId = (identity: string) => identity.split(':', 1)[0]

const feedId = (kind: 'l-' | 'w-', ...parts: string[]) =>
  kind + createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 16)
export const laneId = (host: string, socket: string, session: string) =>
  feedId('l-', host, socket, session)
export const workerId = (host: string, kind: string, run: string) => feedId('w-', host, kind, run)

export const unavailable = (reason: string): Missing => ({ state: 'unavailable', reason })
export const noSession = (reason: string): Missing => ({ ...unavailable(reason), noSession: true })
export const missing = {
  none: 'No session record here says it is this lane. Restart Claude Code in it to write one.',
  several: 'More than one session here matches this lane. Close all but one.',
  transcript: 'This session has no saved chat yet.',
  worker: 'This worker’s chat cannot be opened from here.',
  thread: 'The feed does not say which Codex chat it is. Send it a message there first.',
}

const isNotFolder = (error: unknown) => errnoCode(error) === 'ENOTDIR'
const list = async (path: string) => (await readdir(path).catch(gone)) ?? []

const noTmuxServer = isExitCode(1)

async function livePanes(socket: string) {
  const format = '#{pane_id} #{pane_pid} #{session_name}'
  const listed = await exec('tmux', ['-S', socket, 'list-panes', '-a', '-F', format], {
    timeout: 4000,
  }).catch(ignoring(noTmuxServer))
  return listed?.stdout ?? ''
}

const mostAncestors = 30

async function runsIn(
  { processes, panes = livePanes }: Places,
  pid: number,
  { socket, session, pane }: { socket: string; session: string; pane?: string },
) {
  const roots = new Set(
    (await panes(socket)).split('\n').flatMap((line) => {
      const [, id, root, name] = /^(%\d+) (\d+) (.+)$/.exec(line) ?? []
      return (pane === undefined || id === pane) && name === session ? [Number(root)] : []
    }),
  )
  let current: number | undefined = pid
  for (let step = 0; roots.size && current && step < mostAncestors; step++) {
    if (roots.has(current)) return true
    current = (await processes.of(current))?.parent
  }
  return false
}

function parseRecord(text: string | undefined): Json | undefined {
  try {
    const value: unknown = JSON.parse(text ?? 'null')
    return isObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

async function claudeFolders(home: string, name: 'sessions' | 'projects') {
  const profiles = join(home, '.claude-profiles')
  const folders = [
    join(home, '.claude', name),
    ...(await list(profiles)).map((profile) => join(profiles, profile, name)),
  ]
  const real = await Promise.all(folders.map((folder) => realpath(folder).catch(gone)))
  return [...new Set(real.filter((folder) => folder !== undefined))]
}

async function claudeSessions(
  { host, lane, session: known, pid: named, tmux }: Target,
  places: Places,
) {
  const { home, processes } = places
  const isInNamedTmux = async (pid: number) => {
    if (!tmux) return true
    const socket = await processes.tmuxSocket(pid)
    return (
      socket !== undefined &&
      basename(socket) === tmux.socket &&
      (await runsIn(places, pid, { socket, session: tmux.session }))
    )
  }
  const folders = await claudeFolders(home, 'sessions')
  const files = await Promise.all(
    folders.map(async (folder) =>
      (await list(folder))
        .filter((name) => /^\d+\.json$/.test(name))
        .map((name) => join(folder, name)),
    ),
  )
  const matches = await Promise.all(
    files.flat().map(async (file) => {
      const record = parseRecord(await readFile(file, 'utf8').catch(gone))
      if (record?.entrypoint !== 'cli' || record.kind !== 'interactive') return undefined
      const { pid, sessionId, procStart } = record
      if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || !isUuid(sessionId))
        return undefined
      const started = (stringOf(procStart) ?? '').split(/\s+/).join(' ')
      if (!started || (await processes.of(pid))?.started !== started) return undefined
      const [, session, pane] = /^(.+):@\d+\.(%\d+)$/.exec(stringOf(record.tmux) ?? '') ?? []
      const socket = session && (await processes.tmuxSocket(pid))
      const inLane =
        laneId(host, '', `terminal-${pid}`) === lane ||
        (socket &&
          laneId(host, basename(socket), session) === lane &&
          (await runsIn(places, pid, { socket, session, pane })))
      const isNamed = sessionId === known
      const isExact = isNamed && pid === named
      const isOnlyNamed = isNamed && named === undefined && !record.tmux
      return isExact || inLane || (isOnlyNamed && (await isInNamedTmux(pid)))
        ? {
            sessionId,
            identity: `${sessionId}:${pid}:${started}`,
            busy: record.status === 'busy',
            isExact,
            inLane: !!inLane,
            isNamed,
          }
        : undefined
    }),
  )
  const found = matches.filter((match) => match !== undefined)
  const ofLane = found.filter(({ inLane }) => inLane)
  const ofBoth = ofLane.filter(({ isNamed }) => isNamed)
  const exact = ofBoth.filter(({ isExact }) => isExact)
  const best = [exact, ofBoth, ofLane, found].find(({ length }) => length) ?? []
  return [
    ...new Map(
      best.map(({ sessionId, identity, busy }) => [identity, { sessionId, identity, busy }]),
    ).values(),
  ]
}

async function newestInside(roots: string[], paths: string[]) {
  const inside = await Promise.all(roots.map(async (root) => `${await realpath(root)}${sep}`))
  const files = await Promise.all(
    paths.map(async (path) => {
      const real = await realpath(path).catch(gone)
      if (!real || !inside.some((root) => real.startsWith(root))) return undefined
      const info = await stat(real).catch(gone)
      return info?.isFile() ? { path: real, at: info.mtimeMs } : undefined
    }),
  )
  return files.filter((file) => file !== undefined).toSorted((a, b) => b.at - a.at)[0]?.path
}

const isThere = async (path: string) =>
  (await lstat(path).catch(ignoring(isMissing, isNotFolder))) !== undefined

async function claudeFile(target: Target, places: Places): Promise<Found | Fresh | Missing> {
  const sessions =
    target.ended === undefined
      ? await claudeSessions(target, places)
      : [{ sessionId: endedId(target.ended), identity: target.ended, busy: false }]
  if (!sessions.length) return noSession(missing.none)
  if (sessions.length > 1) return unavailable(missing.several)
  const [{ sessionId, ...found }] = sessions
  if (!isUuid(sessionId)) return unavailable(missing.transcript)
  const roots = await claudeFolders(places.home, 'projects')
  const projects = (
    await Promise.all(
      roots.map(async (root) => (await list(root)).map((project) => join(root, project))),
    )
  ).flat()
  if (target.worker === undefined) {
    const files = projects.map((project) => join(project, `${sessionId}.jsonl`))
    const path = await newestInside(roots, files)
    if (path) return { ...found, path }
    const isFresh =
      target.ended === undefined && !(await Promise.all(files.map(isThere))).includes(true)
    return isFresh ? { ...found, path: null } : unavailable(missing.transcript)
  }
  const helpers = await Promise.all(
    projects.map(async (project) => {
      const direct = join(project, sessionId, 'subagents')
      const flows = join(direct, 'workflows')
      const folders = [direct, ...(await list(flows)).map((flow) => join(flows, flow))]
      const files = await Promise.all(
        folders.map(async (folder) => (await list(folder)).map((name) => join(folder, name))),
      )
      return files.flat()
    }),
  )
  const path = await newestInside(
    roots,
    helpers.flat().filter((file) => {
      const helper = /^agent-(.+)\.jsonl$/.exec(basename(file))?.[1]
      return (
        helper !== undefined &&
        workerId(target.host, 'claude-agent', `${sessionId}/${helper}`) === target.worker
      )
    }),
  )
  return path ? { ...found, path } : unavailable(missing.worker)
}

async function rollouts(root: string) {
  const deeper = async (folders: string[]) =>
    (
      await Promise.all(
        folders.map(async (folder) =>
          (await list(folder))
            .filter((name) => /^\d+$/.test(name))
            .map((name) => join(folder, name)),
        ),
      )
    ).flat()
  const days = await deeper(await deeper(await deeper([root])))
  const files = await Promise.all(
    days.map(async (day) => (await list(day)).map((name) => join(day, name))),
  )
  return files.flat().flatMap((path) => {
    const thread = /^rollout-.+-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/.exec(
      basename(path),
    )?.[1]
    return thread ? [{ path, thread }] : []
  })
}

async function codexFile(
  { host, thread, worker }: Target,
  { home }: Places,
): Promise<Found | Missing> {
  if (worker === undefined && !isUuid(thread)) return noSession(missing.thread)
  const profiles = join(home, '.codex-profiles')
  const roots = [
    join(home, '.codex'),
    ...(await list(profiles)).map((name) => join(profiles, name)),
  ]
  const found = await Promise.all(
    roots.map(async (profile) => {
      const root = join(profile, 'sessions')
      const matches = (await rollouts(root)).filter((file) =>
        worker === undefined
          ? file.thread === thread
          : workerId(host, 'codex-agent', file.thread) === worker,
      )
      const path = matches.length
        ? await newestInside(
            [root],
            matches.map((file) => file.path),
          )
        : undefined
      return path ? [{ path, thread: matches[0].thread, at: (await stat(path)).mtimeMs }] : []
    }),
  )
  const [newest] = found.flat().toSorted((a, b) => b.at - a.at)
  if (!newest) return unavailable(worker === undefined ? missing.transcript : missing.worker)
  return { path: newest.path, identity: newest.thread, busy: undefined }
}

export function localSessions(places: Places, now = () => Date.now()) {
  const threadFiles = new Map<string, { at: number; found: Found }>()
  const threadFilesKeptMs = 30_000
  async function find(target: Target) {
    if (target.lead === 'claude') return await claudeFile(target, places)
    const key = `${target.lane} ${target.thread} ${target.worker}`
    const kept = threadFiles.get(key)
    if (kept && now() - kept.at < threadFilesKeptMs) return kept.found
    const found = await codexFile(target, places)
    if ('path' in found) threadFiles.set(key, { at: now(), found })
    return found
  }
  return (target: Target) => {
    let kept: Found | undefined
    return async (range: Range): Promise<Read | Missing> => {
      if (target.lead === 'gemini') return unavailable(missing.transcript)
      const found = kept ?? (await find(target))
      if (!('path' in found)) return found
      if (found.path === null) {
        const { identity, busy } = found
        return { state: 'read', identity, busy, slice: nothingSaid }
      }
      kept = found
      const slice = await readSlice(found.path, range)
      return { state: 'read', identity: found.identity, busy: found.busy, slice }
    }
  }
}
