import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import type { CodexOff } from './refs.ts'

const exactTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

type Rule = { until?: unknown; rule?: { until?: unknown } | null }

export const exactly = (until: unknown) =>
  typeof until === 'string' && exactTime.test(until) ? Date.parse(until) : NaN

function endsIn(text: string) {
  try {
    const { until, rule } = JSON.parse(text) as Rule
    return { until: exactly(until), kept: exactly(rule?.until) }
  } catch {
    return { until: NaN, kept: NaN }
  }
}

const ruleFile = async (userHome: string) =>
  await readFile(join(userHome, '.config/fleet/no-codex.json'), 'utf8').catch(ignoring(isMissing))

export async function keptRule(userHome: string, now: number): Promise<number | null> {
  const text = await ruleFile(userHome)
  const kept = text === undefined ? NaN : endsIn(text).kept
  return now < kept ? kept : null
}

export async function codexOff(userHome: string, now: number): Promise<CodexOff | undefined> {
  const text = await ruleFile(userHome)
  if (text === undefined) return undefined
  const { until } = endsIn(text)
  if (Number.isNaN(until)) return { until: null }
  return now < until ? { until } : undefined
}

export const isClaude = (ref: string) => /(^|[/.])claude-[^/]*$/.test(ref)
export const isCodex = (ref: string) => /^openai|codex/.test(ref)
