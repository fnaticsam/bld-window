import { basename } from 'node:path'
import { runDirectChild } from '../../lib/direct-child.ts'
import { isMissing } from '../../lib/errors.shared.ts'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import { onlyOursToChange } from '../../lib/own-command.ts'
import type { HealthPart } from '../cockpit/refs.ts'
import type { LaneMessage } from './refs.ts'

export type Row = Record<string, unknown>
export type BldLane = {
  id: string
  isUltimate: boolean
  name: string | null
  folder: string | null
  session: string | null
}
export type Message = Omit<LaneMessage, 'from' | 'to' | 'isNext'> & {
  from: BldLane | null
  to: BldLane | null
}

const longestText = 20_000
const limits = { timeoutMs: 10_000, maxBytes: 8 * 1024 * 1024 }
const senders = ['lane', 'owner', 'owner_answer', 'forwarded'] as const
const healthParts: readonly HealthPart[] = ['lanes', 'messages', 'answers']
const holds = ['paused', 'not_listening'] as const
const types = ['note', 'question', 'result'] as const
const states = [
  'waiting',
  'woken',
  'read',
  'answered',
  'sent',
  'expired',
  'refused',
  'unknown',
] as const

const oneOf = <T extends string>(known: readonly T[], value: unknown) =>
  known.find((item) => item === value)
export const words = (value: unknown, longest = 200) => {
  if (typeof value !== 'string') return null
  const shown = hideSecrets(value)
    .replace(/[^\P{Cc}\n\t]|[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, '\ufffd')
    .trim()
  return shown.length > longest ? `${shown.slice(0, longest)}…` : shown || null
}

export function commandOf(setting: unknown) {
  if (setting === undefined) return undefined
  if (typeof setting === 'string' && setting.startsWith('/')) return setting
  throw new Error(
    'Set cockpit.bld to the absolute path of the bld program in the cockpit project .ultimate/settings.json.',
  )
}

const isRow = (row: unknown): row is Row => typeof row === 'object' && row !== null
function rowsIn(program: string, output: string, name: 'messages' | 'parts' | 'lanes') {
  let cause: unknown
  try {
    const answer: unknown = JSON.parse(output)
    const rows = name === 'lanes' ? answer : isRow(answer) && answer.v === 1 && answer[name]
    if (Array.isArray(rows) && rows.every(isRow)) return rows
  } catch (error) {
    cause = error
  }
  throw new Error(`${program} answered in a shape this cockpit does not read. Update ${program}.`, {
    cause,
  })
}

export async function askBld(
  command: string,
  part: 'messages' | 'health' | 'lanes',
): Promise<Row[]> {
  await onlyOursToChange(command).catch((error: unknown) => {
    if (!isMissing(error)) throw error
    throw new Error(`There is no program at ${command}. Install it, or correct cockpit.bld.`, {
      cause: error,
    })
  })
  const run = await runDirectChild(command, [part, '--json'], limits)
  const program = basename(command)
  const advice = program === 'bld' ? ' Run bld check in a terminal to see why.' : ''
  if ('stopped' in run) throw new Error(`${program} ${run.stopped}.${advice}`)
  if (run.code !== 0) throw new Error(`${program} could not answer.${advice}`)
  return rowsIn(program, run.stdout, part === 'health' ? 'parts' : part)
}

function laneNamedIn(text: string, known: Row[]) {
  const [, name, folder, id] = /^lane "([^"]+)" in "([^"]+)"(?: \((\S+)\))? /.exec(text) ?? []
  if (name === undefined) return undefined
  const same = known.filter((lane) =>
    id === undefined
      ? lane.name === name && typeof lane.folder === 'string' && basename(lane.folder) === folder
      : lane.id === id,
  )
  return same.length === 1 ? words(same[0].id) : undefined
}

export function troubleOf(row: Row, known: Row[]) {
  const part = oneOf(healthParts, row.part)
  const text = words(row.text, 500)
  if (!part || !text || row.state === 'working') return []
  const off = row.state === 'off' ? { isOff: true as const } : {}
  const lane = laneNamedIn(text, known)
  return [{ part, text, fix: words(row.fix, 500), ...off, ...(lane ? { lane } : {}) }]
}

export const answeringIn = (rows: Row[]) =>
  words(rows.find(({ part, state }) => part === 'answers' && state === 'working')?.text, 500)

export const noteIn = (rows: Row[]) =>
  words(rows.find(({ part, note }) => part === 'messages' && note)?.note, 500)

export type BldUltimate = {
  folder: string
  port: unknown
  name: string | null
  isRunning: boolean
}
export const ultimatesIn = (rows: Row[]): BldUltimate[] =>
  rows.flatMap(({ agent, state, folder, name, port }) =>
    agent === 'ultimate' && typeof folder === 'string'
      ? [{ folder, port, name: words(name), isRunning: state !== 'offline' }]
      : [],
  )

const startable = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,39}$/u
const typable = (name: unknown) =>
  typeof name === 'string' && startable.test(name) && name === words(name) ? name : undefined
export const lastingName = (rows: Row[], lane: string) =>
  typable(rows.find(({ id, lasting }) => id === lane && lasting === true)?.name)

export const servedBy = (rows: Row[], lane: string) =>
  rows.find(({ id, stuck }) => id === lane && !(isRow(stuck) && stuck.reason === 'without_bld'))

export function openedAs(rows: Row[], lane: string) {
  const found = servedBy(rows, lane)
  if (!found) return undefined
  const isAlone = rows.every(({ id, name }) => id === lane || name !== found.name)
  return (isAlone && typable(found.name)) || lane
}

export function ultimateAt(
  known: BldUltimate[],
  { folder, port }: { folder: string | undefined; port: number | undefined },
) {
  const same = known.find((lane) => lane.folder === folder)
  if (same) return { ...same, isSameFolder: true }
  const here = known.find((lane) => lane.isRunning && port !== undefined && lane.port === port)
  return here && { ...here, isSameFolder: false }
}

function laneIn(value: unknown): BldLane | null {
  if (!isRow(value) || typeof value.lane !== 'string') return null
  const { lane, name, folder, session } = value
  return {
    id: lane,
    isUltimate: value.provider === 'ultimate',
    name: words(name),
    folder: typeof folder === 'string' ? folder : null,
    session: typeof session === 'string' ? session : null,
  }
}

export function messageOf(row: Row): Message {
  const held = oneOf(holds, row.reason)
  const note = words(row.note, longestText)
  const { id, created } = row
  const at = Date.parse(String(created))
  const expires = Date.parse(String(row.expires))
  if (typeof id !== 'string' || !id || Number.isNaN(at))
    throw new Error(
      'A message came without its id or time. Update the program that cockpit.bld names.',
    )
  return {
    id,
    thread: typeof row.thread === 'string' && row.thread ? row.thread : id,
    sender: oneOf(senders, row.sender) ?? 'lane',
    from: laneIn(row.sender === 'forwarded' ? row.source : row.from),
    to: laneIn(row.to),
    type: oneOf(types, row.type) ?? 'note',
    text: words(row.text, longestText) ?? '',
    ...(note ? { note } : {}),
    state: oneOf(states, row.state) ?? 'unknown',
    created: at,
    ...(Number.isNaN(expires) ? {} : { expires }),
    ...(held ? { held } : {}),
  }
}
