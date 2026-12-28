export function wordsOf(ask: { app?: object }, question: { question: string }) {
  const parts = question.question.split('\n\n')
  const mayBeTitle = (part: string) => !!part.trim() && !/^\s*(?:[|>]|```)/.test(part)
  const asks = (part: string) => mayBeTitle(part) && /\?[\s*_)"'”’]*$/.test(part)
  const last = parts.at(-1)!
  const asked = ask.app ? -1 : parts.findLastIndex(asks)
  const at = asked < 0 && !mayBeTitle(last) ? parts.findIndex(mayBeTitle) : asked
  return { title: parts.at(at)!, body: parts.toSpliced(at, 1).join('\n\n') }
}

export const oneLine = (text: string) =>
  text
    .split('\n')
    .filter((line) => !/^\s*\|[\s|:-]+$/.test(line))
    .map((line) =>
      /^\s*\|/.test(line)
        ? line
            .split('|')
            .map((cell) => cell.trim())
            .filter(Boolean)
            .join(' · ')
        : line.replace(/^\s*(?:(?:>|#{1,6}(?=\s))\s*)+/, ''),
    )
    .join(' ')

export const plainWords = (text: string) => oneLine(text).replaceAll(/\*\*|`/g, '')

const marks =
  /(?<![\p{L}\p{N}`$])(`[^`\n]+`)(?![\p{L}\p{N}`])|(?<=^|[\s(])\*\*(?=(?:\d[\d.,]*[.)]? )?["'“‘(]?\p{L})([^*`\n]*[\p{L}\p{N}.,:;!?)"'”’%])\*\*(?=$|[\s.,:;!?)])/gu

export type Part = { text: string; as: 'text' | 'bold' | 'code' }

const startsLine = /^\s*(?:[-*•]\s+)?$/
const countsThings = /^\d(?!\d?[.)] )/
const onlyAtStart = /^(?:\d{1,2}[.)] |[\p{L}\p{N}_-]+$)/u

export function partsOf(line: string, isTitle?: true): Part[] {
  const parts: Part[] = []
  let from = 0
  for (const found of line.matchAll(marks)) {
    const words = found[2] ?? ''
    const isLone = onlyAtStart.test(words) && !startsLine.test(line.slice(0, found.index))
    if (!isTitle && (isLone || countsThings.test(words))) continue
    parts.push({ text: line.slice(from, found.index), as: 'text' })
    parts.push(
      found[1] === undefined ? { text: found[2], as: 'bold' } : { text: found[1], as: 'code' },
    )
    from = found.index + found[0].length
  }
  return [...parts, { text: line.slice(from), as: 'text' }]
}

export const withoutStars = (title: string) =>
  partsOf(title, true)
    .map((part) => part.text)
    .join('')
