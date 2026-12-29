import { splitTrailingAttachments, withAttachments } from '@/sdk/solid'
import { partsOf } from '../cockpit-lane/ui.solid.tsx'
import type { Draft } from './drafts.web.ts'
import { ANSWER_BYTES, COMMENT_LIMIT, TERMINAL_ANSWER } from './limits.shared.ts'
import { sessionOf } from './terminal.shared.ts'

const longestAdded = 160
const indentedByLedger = /[\t-\r\u0085\u2028\u2029]/g
const line =
  /\s*Attached file: `([^`\n]+)` \(([^,)`\n]+), ([^;)`\n]+)[^)`\n]*\) at `([^`\n]*\d{13}-[0-9a-f]{32}\.\w+)`/g

export const wordsIn = (comment: string) => partsOf(comment).text.trim()
export const hasPictures = (comment: string) => partsOf(comment).files.length > 0
export const picturesWord = (comment: string) =>
  partsOf(comment).files.length > 1 ? 'pictures' : 'picture'
export const linesIn = (comment: string) => {
  const ours = new Set(partsOf(comment).files.map(({ id }) => id))
  const { files } = splitTrailingAttachments(comment)
  return withAttachments(
    '',
    files.filter(({ path }) => ours.has(path)),
  )
}

export const sentWordsIn = (comment: string) => comment.replaceAll(line, '').trim()
export const sentLinesIn = (comment: string) =>
  withAttachments(
    '',
    [...comment.matchAll(line)].map(([, name, size, mimeType, path]) => ({
      name,
      size,
      mimeType,
      path,
    })),
  )

export const tooLongBy = (comment: string) =>
  Math.max(0, comment.trim().length + partsOf(comment).files.length * longestAdded - COMMENT_LIMIT)

export function togetherTooLongBy({
  ask,
  picks,
  comments,
}: Pick<Draft, 'ask' | 'picks' | 'comments'>) {
  if (ask.app || !comments.some((text) => text.trim())) return 0
  const isInTerminal = !!sessionOf(ask.qid)
  const whole = (text: string) =>
    isInTerminal ? text.replaceAll(indentedByLedger, '\n      ') : text
  const answers = ask.questions.map(({ question, options }, at) => ({
    question: whole(question),
    selected: picks[at].map((option) => {
      const { label, description } = options[option]
      return isInTerminal ? whole(`${label}\n${description}`) : label
    }),
    other: '',
    notes: (comments[at]?.trim() ?? '').replaceAll(indentedByLedger, '\n    '),
  }))
  const pictures = comments.flatMap((text) => partsOf(text).files).length * longestAdded
  const block = JSON.stringify({ v: 1, answered_by: 'sam-card', answers })
  const rows = JSON.stringify(picks.map((chosen, at) => [...chosen, comments[at]?.trim() ?? '']))
  return Math.max(
    0,
    new TextEncoder().encode(block).length + (ask.hiddenBytes ?? 0) + pictures - ANSWER_BYTES,
    isInTerminal ? rows.length + pictures - TERMINAL_ANSWER : 0,
  )
}

export function toSend(comments: string[]) {
  const parts = comments.map(partsOf)
  return {
    comments: parts.map(({ text }) => text.trim() || null),
    ...(parts.some(({ files }) => files.length) ? { files: parts.map(({ files }) => files) } : {}),
  }
}
