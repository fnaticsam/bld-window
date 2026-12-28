export type Piece = { text: string; as: 'text' | 'stars' | 'bold' }

const hidden = /[^\P{C}\n\t]|[^\P{DI}\uFE0F]|[\p{Zl}\p{Zp}]/u
const code = /`[^`\n]+`/g
const pairs =
  /`[^`]+`|(?<=^|[\s("'“‘])\*\*(?![\s\p{M}/])(?=[^*]*[\p{L}\p{N}])((?:[^*`“”]|`[^*`]+`)+)(?<!\s)\*\*(?=$|[\s.,:;!?)"'”’])/gu
const bullet = /^\s*\* /

function piecesOf(line: string): Piece[] {
  if (line.replaceAll(pairs, '-').replace(bullet, '').includes('*'))
    return [{ text: line, as: 'text' }]
  const pieces: Piece[] = []
  let from = 0
  for (const { 0: whole, 1: words, index } of line.matchAll(pairs)) {
    if (words === undefined) continue
    pieces.push(
      { text: line.slice(from, index), as: 'text' },
      { text: '**', as: 'stars' },
      { text: words, as: 'bold' },
      { text: '**', as: 'stars' },
    )
    from = index + whole.length
  }
  return [...pieces, { text: line.slice(from), as: 'text' }]
}

export function starsIn(text: string, whole = text): Piece[] {
  if (hidden.test(whole) || whole.replaceAll(code, '').includes('`')) return [{ text, as: 'text' }]
  return text
    .split('\n')
    .flatMap((line, at) => [
      ...(at ? [{ text: '\n', as: 'text' } as const] : []),
      ...piecesOf(line),
    ])
}
