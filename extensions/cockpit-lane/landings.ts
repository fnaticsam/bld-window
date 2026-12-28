import { parseConversationId, parseEntryId } from '../../lib/ids.shared.ts'
import type { LanderEntry, LanderOutcome, LanderStep, WorkspaceIndex } from '../workspaces/types.ts'
import { cut, isObject, stringOf } from './records.ts'

const longestLine = 400
const longestText = 4000
const longestOutput = 8000
const mostLines = 50
const mostSteps = 200

const line = (value: unknown, longest = longestLine) =>
  typeof value === 'string' && value ? cut(value, longest) : undefined
const isNumber = (value: unknown): value is number => Number.isFinite(value)
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0

function given<const Fields extends object>(fields: Fields) {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as {
    [Name in keyof Fields]: Exclude<Fields[Name], undefined>
  }
}

function linesOf(value: unknown) {
  if (!Array.isArray(value)) return undefined
  const more = value.length - mostLines
  return [
    ...value.slice(0, mostLines).map((item) => cut(String(item), longestLine)),
    ...(more > 0 ? [`… and ${more} more`] : []),
  ]
}

function checkOf(value: unknown): LanderStep['check'] | 'unknown' {
  if (value === undefined) return undefined
  const { command, result, summary } = isObject(value) ? value : {}
  if (typeof command !== 'string' || (result !== 'passed' && result !== 'failed')) return 'unknown'
  return given({ command: cut(command, longestLine), result, summary: line(summary) })
}

function stepOf(value: unknown): LanderStep | undefined {
  if (!isObject(value) || typeof value.step !== 'string' || !isNumber(value.at)) return undefined
  const check = checkOf(value.check)
  if (check === 'unknown') return undefined
  return given({ step: cut(value.step, longestLine), at: value.at, runs: line(value.runs), check })
}

export function stepsOf(value: unknown): LanderStep[] | 'unknown' {
  if (!Array.isArray(value)) return 'unknown'
  const steps = value.slice(-mostSteps).map(stepOf)
  return steps.every((step) => step !== undefined) ? steps : 'unknown'
}

function subjectOf(value: unknown) {
  if (!isObject(value)) return undefined
  return given({
    title: line(value.title),
    summary: line(value.summary, longestText),
    feature: line(value.feature),
  })
}

function weightOf(value: unknown) {
  const { added, removed, tokens } = isObject(value) ? value : {}
  return isNumber(added) && isNumber(removed) && isNumber(tokens)
    ? { added, removed, tokens }
    : undefined
}

function outcomeOf(value: Record<string, unknown>): LanderOutcome | undefined {
  const { outcome } = value
  if (outcome !== 'landed' && outcome !== 'failed') return undefined
  const commits = linesOf(value.commits)
  const sha = line(value.sha)
  if (outcome === 'landed' && commits?.length && !sha) return undefined
  return given({
    outcome,
    divergence: line(value.divergence, longestText),
    sha,
    commits,
    refs: linesOf(value.refs),
    weight: weightOf(value.weight),
    pushed: line(value.pushed),
    needsRestart: value.needsRestart === true,
    restartsItself: value.restartsItself === true,
    reason: line(value.reason, longestText),
    output: line(value.output, longestOutput),
    hint: line(value.hint, longestText),
  })
}

export function logEntryOf(data: unknown): LanderEntry | undefined {
  if (!isObject(data)) return undefined
  const { submission, conversationId, tip, target, at, sourceEntry } = data
  if (typeof submission !== 'string' || typeof tip !== 'string' || typeof target !== 'string')
    return undefined
  if (!isId(conversationId) || !isNumber(at)) return undefined
  const did = data.outcome === undefined ? stepOf(data) : outcomeOf(data)
  if (!did) return undefined
  return given({
    ...did,
    submission: cut(submission, longestLine),
    conversationId: parseConversationId(conversationId),
    tip: cut(tip, longestLine),
    target: cut(target, longestLine),
    at,
    sourceEntry: isId(sourceEntry) ? parseEntryId(sourceEntry) : undefined,
    divergence: line(data.divergence, longestText),
    subject: subjectOf(data.subject),
    output: line(data.output, longestOutput),
  })
}

export function reportOf(
  data: unknown,
  reader: number,
): { id: string; outcome: WorkspaceIndex['results'][string] } | undefined {
  if (!isObject(data) || !isObject(data.outcome)) return undefined
  const { target, tip, lander, at, conversationId = reader } = data.outcome
  const did = outcomeOf(data.outcome)
  const steps = stepsOf(data.outcome.steps)
  if (!did || steps === 'unknown' || typeof target !== 'string' || typeof tip !== 'string')
    return undefined
  if (!isId(lander) || !isId(at) || !isId(conversationId)) return undefined
  return {
    id: cut(stringOf(data.id) ?? '', longestLine),
    outcome: given({
      ...did,
      divergence: did.divergence ?? '',
      target: cut(target, longestLine),
      tip: cut(tip, longestLine),
      lander: parseConversationId(lander),
      at: parseEntryId(at),
      conversationId: parseConversationId(conversationId),
      subject: subjectOf(data.outcome.subject),
      steps,
    }),
  }
}
