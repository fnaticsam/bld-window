import { splitTrailingAttachments, withAttachments } from '@/sdk/solid'
import { partsOf } from '../cockpit-lane/ui.solid.tsx'
import { COMMENT_LIMIT } from './limits.shared.ts'

const longestAdded = 160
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

export function toSend(comments: string[]) {
  const parts = comments.map(partsOf)
  return {
    comments: parts.map(({ text }) => text.trim() || null),
    ...(parts.some(({ files }) => files.length) ? { files: parts.map(({ files }) => files) } : {}),
  }
}
