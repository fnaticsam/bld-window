import type { Token, TokenGroup, TokenKind } from './refs.ts'

export const isTokenFile = (path: string) =>
  /(?:^|\/)(?:design-)?(?:tokens?|variables|theme|globals?)\.css$/i.test(path)

const root = /^(?::root(?::has\([^{}]*\))?|html|@theme(?:\s+\w+)*)$/
const functions = new Set(
  [
    'rgb rgba hsl hsla lab lch oklab oklch color-mix var min max clamp',
    'linear-gradient radial-gradient conic-gradient',
    'repeating-linear-gradient repeating-radial-gradient',
    'blur saturate brightness contrast cubic-bezier steps',
  ]
    .join(' ')
    .split(' '),
)

function balanced(value: string) {
  let depth = 0
  for (const char of value) {
    if (char === '(') depth++
    if (char === ')' && --depth < 0) return false
  }
  return depth === 0
}

export const isSafeValue = (value: string) =>
  value !== '' &&
  value.length <= 600 &&
  /^(?:[\w\s#%.,()/+*-]|"[\w .-]+"|'[\w .-]+')+$/.test(value) &&
  balanced(value) &&
  [...value.matchAll(/([\w-]*)\(/g)].every(([, name]) => !name || functions.has(name)) &&
  !/(?<![#\w.-])\d{5,}/.test(value)

function rootBodies(css: string) {
  const bodies: string[] = []
  const open: { selector: string; layered: boolean }[] = []
  let text = ''
  for (const [part] of css.matchAll(/\/\*[^]*?(?:\*\/|$)|[{}]|[^{}/]+|\//g)) {
    if (part === '{') {
      const parent = open.at(-1)
      const selector = text.replaceAll(/\/\*[^]*?(?:\*\/|$)/g, ' ').split(';')
      open.push({
        selector: selector.at(-1)!.trim(),
        layered: !parent || (parent.layered && /^@layer\b/.test(parent.selector)),
      })
      text = ''
    } else if (part === '}') {
      const block = open.pop()
      if (block?.layered && root.test(block.selector)) bodies.push(text)
      text = ''
    } else text += part
  }
  return bodies
}

function titleOf(comment: string) {
  if (/^\s*colou?r \(derived/i.test(comment)) return 'Derived colours'
  const title = comment
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .split(/[(:;\n]| [—–] |[─━═]/)[0]
    .trim()
    .slice(0, 60)
  return title.charAt(0).toUpperCase() + title.slice(1)
}

type Declared = { name: string; value: string; heading: string }

function declared(css: string) {
  const found = new Map<string, Declared>()
  for (const body of rootBodies(css)) {
    let heading = ''
    let end = 0
    for (const match of body.matchAll(
      /\/\*([^]*?)(?:\*\/|$)|(?<![\w-])--([\w-]{1,80})\s*:([^;]*)(?:;|$)/g,
    )) {
      const [, comment, name, value] = match
      if (comment !== undefined) {
        const between = body.slice(end, match.index).split('\n')
        if ((!end || between.length > 1) && !between.at(-1)!.trim()) heading = titleOf(comment)
      } else
        found.set(name, {
          name,
          value: value.trim().replaceAll(/\s+/g, ' '),
          heading: found.get(name)?.heading || heading,
        })
      end = match.index + match[0].length
    }
  }
  return found
}

const colour =
  /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$|(?:rgb|hsl|oklch|oklab|lch|lab)a?\(|color-mix\(|(?:repeating-)?(?:linear|radial|conic)-gradient\(|(?:white|black|transparent)$)/i
const length = /^-?(?:\d+\.?\d*|\.\d+)(?:px|rem|em)$/
const shadow = /^(?:inset )?(?:-?[\d.]+(?:px|rem)? ){2,4}(?:rgb|hsl|oklch|#|color-mix|var)/
const border = /^[\d.]+px (?:solid|dashed|dotted) /
const typeDetail =
  /^(?:lh|ls|leading|tracking|letter-spacing|line-height)-|-(?:lh|ls|leading|tracking|weight)$/

function kindOf(name: string, value: string): TokenKind {
  const glass = /(?:^|-)glass(?:-|$)/.test(name)
  if (/^(?:blur|saturate|brightness|contrast)\(/.test(value)) return 'glass-blur'
  if (border.test(value)) return glass ? 'glass-border' : 'plain'
  if (shadow.test(value)) return glass ? 'glass-shadow' : 'shadow'
  if (colour.test(value)) return glass && !value.startsWith('#') ? 'glass' : 'colour'
  if (/^cubic-bezier\(|^(?:ease|ease-in|ease-out|ease-in-out|linear)$/.test(value)) return 'ease'
  if (/^\d*\.?\d+m?s$/.test(value)) return 'duration'
  if (/\b(?:sans-serif|serif|monospace|system-ui)$/.test(value)) return 'font'
  if (typeDetail.test(name)) return 'plain'
  if (!length.test(value)) return 'plain'
  if (/^(?:fs|text|font-size)-|^font-.+-size$/.test(name)) return 'size'
  if (/^r-|radius|rounded/.test(name)) return 'radius'
  return 'space'
}

const kindTitles: Record<TokenKind, string> = {
  colour: 'Colour',
  glass: 'Glass',
  'glass-blur': 'Glass',
  'glass-border': 'Glass',
  'glass-shadow': 'Glass',
  font: 'Type',
  size: 'Type',
  space: 'Space',
  radius: 'Radii',
  shadow: 'Shadows',
  ease: 'Motion',
  duration: 'Motion',
  plain: 'Other values',
}

export function tokensOf(css: string): { groups: TokenGroup[]; left: string[] } {
  const all = declared(css)
  const left = [...all.values()].filter(({ value }) => !isSafeValue(value)).map(({ name }) => name)
  for (const name of left) all.delete(name)
  const resolved = (value: string, depth = 0): string => {
    const next = /^var\(\s*--([\w-]+)\s*\)$/.exec(value)?.[1]
    const target = next && all.get(next)
    if (target && depth < 6) return resolved(target.value, depth + 1)
    return value.replace(/^var\(\s*--([\w-]+)\s*\), /, '')
  }
  const groups = new Map<string, Token[]>()
  const used = new Set<string>()
  const tokens = [...all.values()].map(({ name, value, heading }) => {
    const kind = kindOf(name, resolved(value))
    const token: Token = { name, value, kind }
    if (kind === 'size') {
      const step = /^(?:fs|text|font-size)-(.+)$|^font-(.+)-size$/.exec(name)
      const of = (...names: string[]) => names.find((key) => all.has(key))
      const key = step?.[1] ?? step?.[2] ?? ''
      const line = of(`lh-${key}`, `leading-${key}`, `line-height-${key}`, `font-${key}-lh`)
      const tracking = of(`ls-${key}`, `tracking-${key}`, `letter-spacing-${key}`)
      const weight = of(`font-${key}-weight`)
      for (const [part, found] of Object.entries({ line, tracking, weight }))
        if (found) {
          used.add(found)
          Object.assign(token, { [part]: all.get(found)!.value })
        }
    }
    return { token, heading }
  })
  for (const { token, heading } of tokens) {
    if (used.has(token.name)) continue
    const title = heading || kindTitles[token.kind]
    const group = groups.get(title)
    if (group) group.push(token)
    else groups.set(title, [token])
  }
  return { groups: [...groups].map(([title, list]) => ({ title, tokens: list })), left }
}
