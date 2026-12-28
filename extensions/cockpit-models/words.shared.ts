import type { CodexOff } from './refs.ts'

const almostAYearMs = 300 * 24 * 60 * 60_000

export const dayWords = (at: number, now: number, timeZone?: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    ...(at - now > almostAYearMs ? { year: 'numeric' } : {}),
    timeZone,
  }).format(at)

export const timeWords = (at: number) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(at)

export const codexOffWords = ({ until }: CodexOff, now: number, timeZone?: string) =>
  until === null ? 'Codex is off.' : `Codex is off until ${dayWords(until, now, timeZone)}.`

const efforts: Record<string, string> = { xhigh: 'Extra high' }
export const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
export const effortWords = (effort: string | null) =>
  effort === null ? 'Default' : (efforts[effort] ?? capitalised(effort))
