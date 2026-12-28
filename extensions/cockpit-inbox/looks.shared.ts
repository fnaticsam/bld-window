import { mayBeApproval } from './approval.shared.ts'
import type { Ask, Option } from './refs.ts'
import { oneLine, plainWords, wordsOf } from '../../lib/question-words.shared.ts'

export type Hue =
  | 'alert'
  | 'amber'
  | 'blue'
  | 'clay'
  | 'green'
  | 'lilac'
  | 'olive'
  | 'rose'
  | 'sand'
  | 'slate'
  | 'teal'
  | 'violet'
  | 'warning'

export type IconName =
  | 'arrow-right-left'
  | 'bookmark'
  | 'check'
  | 'circle-alert'
  | 'circle-check'
  | 'circle-dot'
  | 'circle-minus'
  | 'clock'
  | 'coins'
  | 'contrast'
  | 'hourglass'
  | 'image'
  | 'layers'
  | 'message-circle'
  | 'octagon-x'
  | 'pencil'
  | 'search-check'
  | 'shield-alert'
  | 'split'
  | 'text-cursor-input'
  | 'trash-2'
  | 'triangle-alert'
  | 'user-check'
  | 'x'

export type Look = { icon: IconName; hue: Hue }

const factLooks: Record<string, Look> = {
  today: { icon: 'circle-dot', hue: 'amber' },
  problem: { icon: 'circle-alert', hue: 'clay' },
  'you decided': { icon: 'user-check', hue: 'violet' },
  change: { icon: 'arrow-right-left', hue: 'blue' },
  risk: { icon: 'triangle-alert', hue: 'warning' },
  cost: { icon: 'coins', hue: 'olive' },
  gap: { icon: 'circle-alert', hue: 'clay' },
  exception: { icon: 'split', hue: 'teal' },
  checked: { icon: 'search-check', hue: 'green' },
}

export const factLook = (label: string): Look | undefined => {
  const word = label.trim().toLowerCase().replace(/^the /, '')
  return Object.hasOwn(factLooks, word) ? factLooks[word] : undefined
}

const choiceLooks: [RegExp, Look][] = [
  [/^yes\b/i, { icon: 'circle-check', hue: 'lilac' }],
  [/^(?:no|don['’]t|never)\b/i, { icon: 'circle-minus', hue: 'sand' }],
  [/^keep\b/i, { icon: 'bookmark', hue: 'blue' }],
  [/^(?:delete|remove)\b/i, { icon: 'trash-2', hue: 'rose' }],
  [/^stop\b/i, { icon: 'octagon-x', hue: 'rose' }],
  [/^wait\b/i, { icon: 'hourglass', hue: 'olive' }],
  [/\blater\b|^not yet\b/i, { icon: 'clock', hue: 'lilac' }],
  [/^done\b/i, { icon: 'check', hue: 'teal' }],
]
const plainHues: Hue[] = ['lilac', 'teal', 'blue', 'olive']

export function choiceLook(
  ask: Pick<Ask, 'approval'>,
  option: Pick<Option, 'label'>,
  index: number,
): { icon?: IconName; hue: Hue } {
  if (ask.approval) return { hue: 'slate' }
  const found = choiceLooks.find(([words]) => words.test(option.label))
  return found ? found[1] : { hue: plainHues[index % plainHues.length] }
}

export function laterOf(title: string) {
  const found = /^LATER, reminder (\d{1,2} \p{L}{3})([^:]*\d\d:\d\d[^:]*): (.+)$/su.exec(title)
  if (!found) return undefined
  const [, day, clock, rest] = found
  return { day, full: `${day}${clock}`, rest: `${rest[0].toUpperCase()}${rest.slice(1)}` }
}

export const listTitle = (ask: Ask) => {
  const { title } = wordsOf(ask, ask.questions[0])
  if (mayBeApproval(ask)) return title
  const line = oneLine(title)
  return laterOf(line)?.rest ?? line
}

export function kindOf(ask: Ask): Look & { words: string; when?: string } {
  if (ask.permission) return { icon: 'shield-alert', hue: 'alert', words: 'Permission' }
  if (ask.move) return { icon: 'arrow-right-left', hue: 'amber', words: 'Account switch' }
  if (ask.approval) return { icon: 'shield-alert', hue: 'alert', words: 'Approval' }
  const [{ options, pictures }] = ask.questions
  const count = ask.questions.length
  const later = laterOf(plainWords(wordsOf(ask, ask.questions[0]).title))
  if (later) return { icon: 'clock', hue: 'slate', words: `Later, ${later.day}`, when: later.day }
  if (count > 1) return { icon: 'layers', hue: 'blue', words: `${count} questions` }
  if (pictures.length || options.some(({ picture }) => picture))
    return { icon: 'image', hue: 'rose', words: 'With pictures' }
  if (!options.length) return { icon: 'text-cursor-input', hue: 'olive', words: 'Your own words' }
  if (options.length === 2 && /^yes\b/i.test(options[0].label) && /^no\b/i.test(options[1].label))
    return { icon: 'contrast', hue: 'lilac', words: 'Yes or no' }
  return { icon: 'split', hue: 'teal', words: `${options.length} choices` }
}

export type Fact = { label: string; text: string }
export type Context = { lead: string; paragraphs: string[]; facts: Fact[]; after: string[] }

const between = /\n[^\S\n]*(?:\n[^\S\n]*)+/
const bullet = /^[-*•] /
const tangled =
  /^[^\S\n]*(?:[|>]|```|~~~|\+ |\[[^\]\n]+\]:|:?-{2,}:?[^\S\n]*\|)|^[^\S\n]+(?:[-*•]|\d+[.)]) |\n[^\S\n]*\n[^\S\n]+\S/m

export const isTangled = (text: string) => tangled.test(text)

export function comesApart(text: string) {
  if (isTangled(text)) return false
  const shapes = text.split(between).map((block) => {
    const lines = block.split('\n')
    if (bullet.test(lines[0])) return 'facts'
    return lines.some((line) => bullet.test(line)) ? 'both' : 'words'
  })
  return /^(?:words )*(?:both )?(?:facts )*(?:words )*$/.test(
    shapes.map((each) => `${each} `).join(''),
  )
}

export function contextOf(text: string): Context {
  const context: Context = { lead: '', paragraphs: [], facts: [], after: [] }
  for (const block of text.split(between)) {
    const plain: string[] = []
    const isAfter = context.facts.length > 0
    let last: Fact | undefined
    for (const line of block.split('\n')) {
      const fact = /^\s*[-*•] (?:\*\*([^*]+?)(?::\*\*|\*\*:)\s*)?(.*)$/.exec(line)
      if (fact) {
        last = { label: fact[1] ?? '', text: fact[2] }
        context.facts.push(last)
      } else if (last) last.text += `\n${line.trim()}`
      else plain.push(line)
    }
    let rest = plain.join('\n').trim()
    const isFirst = !context.lead && !context.paragraphs.length && !isAfter
    const bold = isFirst
      ? /^\*\*([^*\n]+)(?:\*\*(?=[^\S\n]*(?:\n|$))|(?<=[.?!])\*\*)\s*/.exec(rest)
      : null
    if (bold) {
      context.lead = bold[1]
      rest = rest.slice(bold[0].length)
    }
    if (rest) (isAfter ? context.after : context.paragraphs).push(rest)
  }
  return context
}

const number = /^(\*\*|#{1,4}\s+)?(\d+)[.)]\s+/

export function partsOf(ask: Ask, text: string): { top: string; parts: string[] } {
  const count = ask.questions.length
  const blocks = text.split(between)
  const starts = blocks.flatMap((block, at) => (number.test(block) ? [at] : []))
  const fits =
    count > 1 &&
    !mayBeApproval(ask) &&
    starts.length === count &&
    text.split('\n').filter((line) => number.test(line)).length === count &&
    starts.every((at, index) => Number(number.exec(blocks[at])![2]) === index + 1)
  if (!fits) return { top: text, parts: [] }
  return {
    top: blocks.slice(0, starts[0]).join('\n\n'),
    parts: starts.map((at, index) =>
      blocks
        .slice(at, starts[index + 1])
        .join('\n\n')
        .replace(number, (_, mark: string | undefined) => mark ?? ''),
    ),
  }
}
