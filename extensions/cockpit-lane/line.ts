import type { EntryRecord } from '@earendil-works/pi-durable'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import type { LaneLine } from '../cockpit/refs.ts'
import { bullet, isAside, isTableOrRule, linesOutsideCode } from './asked.shared.ts'
import { isMessage } from './messages.shared.ts'

const longestLine = 400
const link = /\[([^\]\n]{1,500})\]\([^)\n]{0,2000}\)/g
const marks = /[*`~]{1,3}|(?<![\p{L}\p{N}])_{1,3}|_{1,3}(?![\p{L}\p{N}])/gu

function plain(text: string) {
  const lines = linesOutsideCode(text).filter((line) => !isAside(line) && !isTableOrRule(line))
  const said = lines.map((line) => line.replace(bullet, '')).join(' ')
  const shown = hideSecrets(said.replaceAll(link, '$1').replaceAll(marks, ''))
  return shown.length > longestLine
    ? `${shown.slice(0, longestLine).replace(/\s+\S*$/, '')}…`
    : shown
}

export function lineOf(entries: readonly EntryRecord[], latest?: LaneLine): LaneLine | undefined {
  const answer = entries.findLast(
    (entry) => entry.model?.[0]?.role === 'assistant' && isMessage(entry),
  )?.model?.[0]
  const isAnswer = answer?.role === 'assistant' && answer.timestamp > (latest?.at ?? 0)
  const line = isAnswer
    ? {
        text: answer.content
          .flatMap((part) => (part.type === 'text' ? [part.text] : []))
          .join('\n\n'),
        at: answer.timestamp,
      }
    : latest
  const text = line && plain(line.text)
  return text ? { ...line, text } : undefined
}
