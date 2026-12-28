import type { JSX } from '@solidjs/web'
import type { SystemRead, Token, TokenGroup } from './refs.ts'

export const own = (value: string) => value.replaceAll(/var\(\s*--/g, 'var(--ds-')
const tokensIn = (groups: TokenGroup[]) => groups.flatMap(({ tokens }) => tokens)

export const tokenVar = (name: string) => `var(--ds-${name})`

export const tokenStyle = (
  { tokens }: Pick<SystemRead, 'tokens'>,
  photo?: string,
): JSX.CSSProperties => ({
  ...Object.fromEntries(
    tokensIn(tokens?.groups ?? []).map(({ name, value }) => [`--ds-${name}`, own(value)]),
  ),
  ...(photo ? { '--ds-photo': `url("${photo}")` } : {}),
})

const subjects = [
  ['colour', /^colour$/],
  ['type', /^(?:font|size)$/],
  ['space', /^space$/],
  ['radii', /^radius$/],
  ['shadows', /^shadow$/],
  ['glass', /^glass/],
  ['motion', /^(?:ease|duration)$/],
] as const

export function subjectsOf(groups: TokenGroup[]) {
  const tokens = tokensIn(groups)
  const found = subjects
    .filter(([, kind]) => tokens.some((token) => kind.test(token.kind)))
    .map(([name]) => name)
  const text = [found.slice(0, -1).join(', '), ...found.slice(-1)].filter(Boolean).join(' and ')
  return text && `${text.charAt(0).toUpperCase()}${text.slice(1)}.`
}

const channels = (hex: string) =>
  (hex.length === 4
    ? hex
        .slice(1)
        .match(/./g)!
        .map((digit) => digit + digit)
    : hex.slice(1).match(/../g)!
  )
    .slice(0, 3)
    .map((pair) => Number.parseInt(pair, 16))

export function leadColours(groups: TokenGroup[]): string[] {
  const solid = tokensIn(groups).filter(({ value }) => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value))
  const isLead = ({ name }: Token) => /accent|brand|primary/.test(name) && !/google/.test(name)
  const chosen: { name: string; rgb: number[] }[] = []
  for (const { name, value } of solid.toSorted((a, b) => Number(isLead(b)) - Number(isLead(a)))) {
    const rgb = channels(value)
    const apart = chosen.every(
      (other) => other.rgb.reduce((sum, part, at) => sum + Math.abs(part - rgb[at]), 0) > 72,
    )
    if (apart) chosen.push({ name, rgb })
    if (chosen.length === 6) break
  }
  return chosen.map(({ name }) => name)
}

export const photoAddress = (data: string) => `data:image/jpeg;base64,${data}`
