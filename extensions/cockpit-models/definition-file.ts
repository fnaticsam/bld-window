import { basename } from 'node:path'
import { parseFrontmatter } from '@earendil-works/pi-coding-agent'
import { serializeDefinition } from '../../lib/agents.ts'
import type { DefinitionFields } from '../subagents/refs.ts'

const sent = [
  'description',
  'model',
  'thinking',
  'family',
  'tools',
  'denyTools',
  'skills',
  'isolate',
  'resident',
  'fast',
  'summaries',
]
const keptByTheAction = ['title', 'icon', 'tint']
const chosenHere = new Set(['model', 'thinking'])

const picked = (fields: Record<string, unknown>, names: string[]) =>
  Object.fromEntries(Object.entries(fields).filter(([name]) => names.includes(name)))
const plain = (value: unknown) => JSON.stringify(typeof value === 'string' ? value.trim() : value)

export function changedParts(before: string, after: string) {
  const [old, now] = [parseFrontmatter(before), parseFrontmatter(after)]
  const names = new Set([...Object.keys(old.frontmatter), ...Object.keys(now.frontmatter)])
  return [
    ...[...names].filter(
      (name) =>
        !chosenHere.has(name) && plain(old.frontmatter[name]) !== plain(now.frontmatter[name]),
    ),
    ...(old.body.trim() === now.body.trim() ? [] : ['instructions']),
  ]
}

export function savedAs(raw: string, model: string, thinking: string | null) {
  const { frontmatter, body } = parseFrontmatter(raw)
  const { model: _model, thinking: _thinking, ...others } = picked(frontmatter, sent)
  return {
    frontmatter: {
      ...others,
      model,
      ...(thinking === null ? {} : { thinking }),
    } as DefinitionFields,
    instructions: body,
  }
}

export function lostBySaving(name: string, path: string, raw: string) {
  if (basename(path) !== `${name}.md`) return ['its file name']
  const { frontmatter, instructions } = savedAs(raw, 'any/model', null)
  const kept = picked(parseFrontmatter(raw).frontmatter, keptByTheAction)
  const written = serializeDefinition(name, { ...frontmatter, ...kept }, instructions)
  const header = raw.slice(0, raw.indexOf('\n---', 3))
  return [...changedParts(raw, written), ...(/(^|\s)#/m.test(header) ? ['comments'] : [])]
}
