import type { Spot } from './docs-refs.shared.ts'

export const scopes = ['All', 'Decisions', 'Plan', 'Design'] as const
export type Scope = (typeof scopes)[number]

export function inScope(path: string, scope: Scope) {
  switch (scope) {
    case 'All':
      return true
    case 'Decisions':
      return /^docs\/(DECISIONS|SIMPLIFY-RULINGS)\.md$/.test(path)
    case 'Plan':
      return /^docs\/(BUILD-PLAN|PHASE-.*)\.md$/.test(path)
    case 'Design':
      return path.startsWith('docs/DESIGN-SYSTEM')
    default:
      return scope satisfies never
  }
}

type At = Omit<Spot, 'path' | 'offset'>

export function atOf({ sha, line, task, section }: At): string | undefined {
  if (task !== undefined) return `task:${task}`
  if (section !== undefined) return `section:${section}`
  return line === undefined ? undefined : `line:${line}${sha ? `@${sha}` : ''}`
}

export function spotAt(at: string | undefined): At {
  const [, kind, rest = ''] = /^(task|section|line):([^]+)$/.exec(at ?? '') ?? []
  if (kind === 'task') return { task: rest }
  if (kind === 'section') return { section: rest }
  const [, line, sha] = /^([1-9]\d{0,6})(?:@([0-9a-f]{40,64}))?$/.exec(rest) ?? []
  return line ? { line: Number(line), ...(sha ? { sha } : {}) } : {}
}

export const docHref = (place: string, path: string, at?: string) =>
  `#/${[place, 'docs', path, ...(at === undefined ? [] : [at])].map(encodeURIComponent).join('/')}`
