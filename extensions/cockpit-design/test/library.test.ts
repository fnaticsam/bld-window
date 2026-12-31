import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { git } from '../../../lib/git.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { temp } from '../../../test/helpers.ts'
import { CockpitApi } from '../../cockpit/api.ts'
import type { PlaceSetting } from '../../cockpit/api.ts'
import { libraryActions } from '../library.ts'
import { linksOf } from '../page-links.ts'
import { hideInPart, shownText } from '../page-text.ts'
import { safeMarkdown } from '../safe-markdown.ts'
import { actions } from '../server.ts'
import { sharedReads } from '../shared-reads.ts'

const sha = 'a'.repeat(40)
const doc = (path: string) => ({ path, title: path, about: '', group: 'Start', archived: false })
const roadmap = {
  sha,
  data: {
    total: 3,
    landed: 1,
    held: null,
    updated: null,
    phases: [],
    decisions: [{ title: 'Which rose', owner: 'gardener', state: null, packets: [] }],
    warnings: [],
  },
}

function garden({ admitted = true, repo }: { admitted?: boolean; repo?: string } = {}) {
  const asked: string[] = []
  const answers: Record<string, unknown> = {
    roadmap,
    catalog: { sha, data: [doc('docs/beds.md'), doc('docs/roses.md')] },
    read: {
      sha,
      data: {
        ...doc('docs/beds.md'),
        heading: 'Beds',
        line: 1,
        text: '# Beds\n\nSee [roses](roses.md#red) and [out](../../etc/passwd).\n',
        next: null,
      },
    },
  }
  const cockpit = {
    admit: async () => {
      if (!admitted) throw new Error('Only the cockpit owner can open this.')
    },
    places: async (): Promise<Partial<PlaceSetting>[]> => [{ id: 'garden', title: 'Garden', repo }],
    setting: async (key: string) =>
      key === 'plans' && !repo ? { garden: { extension: 'planner' } } : undefined,
  }
  const lane = {
    todos: async () => ({ state: 'known', todos: [] }),
    ask: async (_place: string, [extension, action]: [string, string]) => {
      asked.push(`${extension}/${action}`)
      return action in answers
        ? { state: 'answered', answer: answers[action] }
        : { state: 'unavailable', reason: `No ${action} today.` }
    },
  }
  const host = { need: (api: unknown) => (api === CockpitApi ? cockpit : lane) }
  const ctx = { host, signal: new AbortController().signal } as unknown as ActionContext
  return { ctx, asked }
}
const fresh = () =>
  libraryActions({
    headOf: async () => ({ reason: 'No repository.' }),
    documentsOf: async () => ({ reason: 'No repository.' }),
  })

it('shows the plan of a place, read once for all pages, and says what is missing', async () => {
  const { ctx, asked } = garden()
  const { plan } = fresh()
  const shown = await plan({ place: 'garden' }, ctx)
  await plan({ place: 'garden' }, ctx)
  expect(asked.filter((action) => action === 'planner/roadmap')).toHaveLength(1)
  expect(shown).toMatchObject({
    state: 'plan',
    roadmap: { state: 'read', value: { landed: 1, held: null, decisions: [{ owner: 'user' }] } },
    delivery: { state: 'unavailable', reason: 'No delivery today.' },
  })
})

it('refuses anyone it does not admit, before it asks that project', async () => {
  const { ctx, asked } = garden({ admitted: false })
  const place = 'garden'
  for (const refused of [
    () => actions.plan({ place }, ctx),
    () => actions.library({ place }, ctx),
    () => actions.find({ place, query: 'rose', scope: 'All' }, ctx),
    () => actions.read({ place, path: 'docs/beds.md' }, ctx),
  ])
    await expect(refused()).rejects.toThrow('Only the cockpit owner')
  expect(asked).toEqual([])
})

it('links a document only to others on the list, inside the cockpit', async () => {
  const { ctx, asked } = garden()
  const { read } = fresh()
  expect(await read({ place: 'garden', path: 'docs/beds.md' }, ctx)).toMatchObject({
    markdown: '\nSee [roses](<#/garden/docs/docs%2Froses.md/section%3Ared>) and out\\.\n',
  })
  asked.length = 0
  await expect(read({ place: 'garden', path: '../secret.md' }, ctx)).rejects.toThrow('path')
  expect(asked).toEqual([])
})

it('keeps the last good answer, marked as old, when a later read fails', async () => {
  let now = 0
  const shared = sharedReads(() => now)
  await shared('plan', async () => 'beds')
  now = 60_000
  const failed = shared('plan', async () => {
    throw new Error('It is asleep.')
  })
  expect(await failed).toEqual({
    state: 'read',
    value: 'beds',
    freshness: { state: 'stale', at: 0, reason: 'It is asleep.' },
  })
})

it('turns HTML, pictures and foreign links into text, also when one hides another', () => {
  const safe = (text: string) =>
    safeMarkdown(text, (url) => (url.startsWith('https:') ? url : undefined))
  expect(safe('<img src=x onerror=y> <!-- note -->a')).toBe('\\<img src\\=x onerror\\=y\\> a')
  expect(safe('[![plan](x.png)](javascript:go)')).toBe('plan')
  expect(safe('[a][b]\n\n[b]: file:///etc/passwd')).toBe('a\n\n')
  expect(safe('[[a](b)](javascript:go)')).toBe('\\[a\\]\\(javascript\\:go\\)')
  expect(safe('<?x?>\n    [a](javascript:go)')).toContain('\n\n    [a]')
  expect(safe('**[site](https://example.com/a%20b)**')).toBe(
    '**[site](<https://example.com/a%20b>)**',
  )
  expect(safe('See http://127.0.0.1:4770/#/a')).toBe('See `http://127.0.0.1:4770/#/a`')
  expect(() => safe('ht<!---->tp://127.0.0.1:4770/')).toThrow('cannot be made safe')
  expect(safe('[rose@example.com')).toBe('\\[rose\\@example\\.com')
  expect(safe('Ask rose@example.com. <b>')).toBe('Ask rose\\@example\\.com\\. \\<b\\>')
})

it('shows a page as plain text when its Markdown fails or takes too long', async () => {
  const links = { place: 'garden', from: 'docs/beds.md', paths: [], own: undefined }
  const nested = `${'> '.repeat(3000)}a`
  expect(await shownText(nested, links, 60_000)).toMatchObject({
    markdown: nested,
    plain: expect.stringContaining('plain text'),
  })
  expect(await shownText('# Beds', links, 0)).toMatchObject({ markdown: '# Beds' })
  expect((await shownText('# Beds', links, 0)).plain).toContain('plain text')
})

it('keeps links to this machine or to the cockpit itself as text', () => {
  const to = linksOf({
    place: 'garden',
    from: 'README.md',
    paths: ['docs/b.md'],
    own: 'cockpit.example',
  })
  for (const url of [
    'http://127.0.0.1:4770/#/other/inbox/q1',
    'http://localhost:4770/',
    'http://0x7f.1/',
    'http://[::1]:4770/',
    'https://cockpit.example:8450/#/other/inbox/q1',
    'docs/b%FF.md',
  ])
    expect(to(url)).toBeUndefined()
  expect(to('docs/b.md#caf%E9')).toContain('#/garden/docs/')
  expect(to('https://example.com/a%20b')).toBe('https://example.com/a%20b')
})

async function planted(files: Record<string, string>) {
  const repo = join(await temp(), 'garden')
  await mkdir(join(repo, 'docs'), { recursive: true })
  for (const [path, text] of Object.entries(files)) await writeFile(join(repo, path), text)
  await git(repo, 'init', '--quiet')
  await git(repo, 'add', '--all')
  const me = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com']
  await git(repo, ...me, 'commit', '--quiet', '--message', 'Plant')
  return garden({ repo }).ctx
}

it('hides a secret in the list, the search and a page that starts inside a key', async () => {
  const token = `sk-ant-FAKEfake0123456789abcd`
  const key = Array.from({ length: 14 }, (_, index) => `MIIEv${index + 10}${'Fake'.repeat(14)}Z`)
  const label = 'PRIVATE KEY'
  const block = [`-----BEGIN ${label}-----`, ...key, `-----END ${label}-----`].join('\n')
  const ctx = await planted({
    'README.md': `# Key ${token}\n\nThe service token is ${token} and lives here for everyone.\n`,
    'docs/k.md': `# K\n\ntext\n\n${block}\n`,
  })
  const place = 'garden'
  const answers = [
    await actions.library({ place }, ctx),
    await actions.find({ place, query: 'key', scope: 'All' }, ctx),
    await actions.find({ place, query: 'MIIEv15', scope: 'All' }, ctx),
    await actions.read({ place, path: 'docs/k.md', line: 11 }, ctx),
  ]
  expect(JSON.stringify(answers)).not.toMatch(/FAKEfake|FakeFake/)
  expect(hideInPart(key.slice(4).join('\n') + '\n-----END PRIVATE KEY-----')).not.toContain('Fake')
})

it('leaves out documents too large to show, and says so', async () => {
  const ctx = await planted({
    'README.md': '# Garden\n',
    'docs/big.md': 'a'.repeat(1024 * 1024 + 1),
    'docs/lines.md': '\n'.repeat(300_000),
  })
  expect(await actions.library({ place: 'garden' }, ctx)).toMatchObject({
    value: {
      docs: [{ path: 'README.md' }],
      note: expect.stringContaining('docs/big.md, docs/lines.md'),
    },
  })
})

it('searches and pages the documents of a repository', async () => {
  const long = Array.from({ length: 400 }, (_, index) => `Bed ${index} holds tulips.\n`).join('\n')
  const ctx = await planted({
    'README.md': '# Garden\n\nWhere everything grows well together.\n',
    'docs/beds.md': `# Beds\n\n${long}\n## Roses\n\nRed ones.\n`,
    'secret.md': '# Tulips\n',
  })
  const place = 'garden'
  expect(await actions.plan({ place }, ctx)).toEqual({ state: 'none' })
  expect(await actions.library({ place }, ctx)).toMatchObject({
    value: { scoped: false, docs: [{ about: 'Where everything grows well together.' }, {}] },
  })
  expect(await actions.find({ place, query: 'red ones', scope: 'All' }, ctx)).toMatchObject({
    hits: [{ path: 'docs/beds.md', heading: 'Roses' }],
  })
  const path = 'docs/beds.md'
  const first = await actions.read({ place, path }, ctx)
  expect(first).toMatchObject({ state: 'read', line: 1 })
  const next = first.state === 'read' ? first.next! : undefined
  expect(await actions.read({ place, path, ...next }, ctx)).toMatchObject({ line: next?.line })
  expect(await actions.read({ place, path, section: 'roses' }, ctx)).toMatchObject({
    markdown: expect.stringContaining('Red ones\\.'),
  })
  expect(await actions.read({ place, path, sha }, ctx)).toMatchObject({ moved: true })
  for (const hidden of ['secret.md', 'docs/production-notes.md'])
    expect(await actions.read({ place, path: hidden }, ctx)).toMatchObject({ state: 'unavailable' })
})
