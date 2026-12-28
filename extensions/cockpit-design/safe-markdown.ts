import type { Definition, Nodes, Parents, Root } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import type { Processor } from 'unified'

const deepest = 40
const longestShown = 100_000
const flow = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition'])

const escaped = (text: string) => text.replaceAll(/[!-/:-@[-`{-~]/g, '\\$&')
const plain = (text: string) =>
  text
    .split(/((?:https?:\/\/|www\.)[^\s`|]*)/i)
    .map((part, index) => (index % 2 ? `\`${part}\`` : escaped(part)))
    .join('')
const spanOf = (node: Nodes) => [node.position!.start.offset!, node.position!.end.offset!] as const

function treesOf(markdown: string) {
  let written: Root | undefined
  function keepPositions(this: Processor) {
    const data = this.data() as { fromMarkdownExtensions?: unknown[] }
    ;(data.fromMarkdownExtensions ??= []).push({
      transforms: [
        (found: Root) => {
          written = structuredClone(found)
        },
      ],
    })
  }
  const shown = unified().use(keepPositions).use(remarkParse).use(remarkGfm).parse(markdown)
  return { written: written!, shown }
}

function everyNode(node: Nodes, see: (node: Nodes) => void, depth = 0) {
  if (depth > deepest) throw new Error('This page is nested too deeply.')
  see(node)
  if ('children' in node) for (const child of node.children) everyNode(child, see, depth + 1)
}

export function safeMarkdown(source: string, place: (url: string) => string | undefined) {
  const { written: tree } = treesOf(source)
  const definitions = new Map<string, Definition>()
  const placed = new Set<string>()
  everyNode(tree, (node) => {
    if (node.type === 'definition' && !definitions.has(node.identifier))
      definitions.set(node.identifier, node)
  })

  const between = (node: Parents, start: number, end: number, words: typeof plain) => {
    let done = ''
    let at = start
    for (const child of node.children) {
      const [from, to] = spanOf(child)
      done += source.slice(at, from) + shown(child, words, node)
      at = to
    }
    return done + source.slice(at, end)
  }
  const link = (node: Parents, url: string, words: typeof plain) => {
    const to = place(url)
    const [first, last] = [node.children.at(0), node.children.at(-1)]
    const inside =
      first && last
        ? between(node, spanOf(first)[0], spanOf(last)[1], to === undefined ? words : escaped)
        : ''
    if (to === undefined) return inside
    placed.add(to)
    return `[${inside}](<${to.replaceAll(/[\\<>&]/g, '\\$&')}>)`
  }
  function shown(node: Nodes, words: typeof plain, parent?: Parents): string {
    if (node.type === 'text') return words(node.value)
    if (node.type === 'html') {
      const text = words(node.value.replaceAll(/<!--[^]*?(?:-->|$)/g, ''))
      return parent && flow.has(parent.type) ? `${text}\n` : text
    }
    if (node.type === 'image' || node.type === 'imageReference') return words(node.alt ?? '')
    if (node.type === 'definition') return ''
    if (node.type === 'link') return link(node, node.url, words)
    if (node.type === 'linkReference')
      return link(node, definitions.get(node.identifier)!.url, words)
    const [start, end] = spanOf(node)
    return 'children' in node ? between(node, start, end, words) : source.slice(start, end)
  }

  const safe = shown(tree, plain)
  if (safe.length > longestShown) throw new Error('This page is too long.')
  everyNode(treesOf(safe).shown, (node) => {
    if (
      ['html', 'image', 'imageReference', 'definition', 'linkReference'].includes(node.type) ||
      (node.type === 'link' && !placed.has(node.url) && !node.url.startsWith('mailto:'))
    )
      throw new Error('This page holds a link or HTML that cannot be made safe.')
  })
  return safe
}
