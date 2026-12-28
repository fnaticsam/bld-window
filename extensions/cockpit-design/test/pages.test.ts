import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { git } from '../../../lib/git.ts'
import { temp } from '../../../test/helpers.ts'
import type { ActionContext } from '../../../server/actions.ts'
import type { PlaceSetting } from '../../cockpit/api.ts'
import { claudeLink, parseCatalogue } from '../catalogue.ts'
import { galleryOf } from '../gallery.ts'
import { photoCopies, savePicture } from '../pictures.ts'
import { actions } from '../server.ts'
import { isSafeValue, tokensOf } from '../tokens.ts'

const entry = (id: string, versions: [label: string, date: string, source: string][]) => ({
  id,
  title: `Prototype ${id}`,
  project: 'Garden',
  kind: 'prototype',
  first_date: versions[0][1],
  last_date: versions.at(-1)![1],
  versions: versions.map(([label, date, source]) => ({ label, date, source })),
  purpose: 'See every bed at once.',
  status: 'approved',
  status_evidence: 'docs/DECISIONS.md',
  sources: [{ type: 'repo', where: 'garden:design' }],
  artifact_public: null,
})

async function commit(root: string, day: string, files: Record<string, string | null>) {
  for (const [path, body] of Object.entries(files)) {
    const file = join(root, path)
    if (body === null) {
      await rm(file)
      continue
    }
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, body)
  }
  await git(root, 'add', '--all')
  await git(
    root,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--quiet',
    '--message',
    day,
    '--date',
    `${day}T12:00:00Z`,
  )
  await git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
}

async function repo(name: string) {
  const root = join(await temp(), name)
  await mkdir(root)
  await git(root, 'init', '--quiet')
  return root
}

function context(
  settings: Record<string, unknown>,
  places: Partial<PlaceSetting>[],
  home = '/nonexistent',
) {
  const cockpit = {
    admit: async () => {},
    places: async () => places,
    setting: async (key: string) => settings[key],
  }
  return { host: { home, need: () => cockpit } } as unknown as ActionContext
}

const list = (...rounds: [n: number, date: string][]) =>
  JSON.stringify({
    versions: rounds.map(([n, date]) => ({
      n,
      file: `proto-v${n}.html`,
      date,
      title: `Round ${n}`,
    })),
  })

it('keeps every entry of the record and counts one it cannot read', () => {
  const good = entry('beds', [['First idea', '2026-01-02', 'garden:design']])
  const { entries, unreadable } = parseCatalogue(
    JSON.stringify([
      good,
      { ...good, id: 'gate', status: 'lovely' },
      { ...good, id: 'pond', last_date: '2026-02-31' },
      { ...good, id: 'shed', project: 'unknown', status: 'unknown', last_date: '2026-01-09' },
      good,
      7,
    ]),
  )
  expect(entries.map(({ id }) => id)).toEqual(['shed', 'beds'])
  expect(unreadable).toEqual([
    'gate: status is not one the record uses',
    'pond: last_date is not a date',
    'beds: another entry has the same id',
    'Entry 6: it is not an entry',
  ])
})

it('links only to claude.ai over https', () => {
  expect(claudeLink('https://claude.ai/artifact/abc')).toBe('https://claude.ai/artifact/abc')
  for (const address of [
    'http://claude.ai/a',
    'https://claude.ai.example.com/a',
    'https://claude.ai@example.com/a',
    'https://claude.ai:8443/a',
    'javascript:alert(1)//claude.ai',
  ])
    expect(claudeLink(address)).toBeNull()
})

it('opens the page of each version as it was, and none in its place', async () => {
  const garden = await repo('garden')
  await commit(garden, '2026-01-02', {
    'design/index.html': '<!doctype html><title>One</title><script src="app.js"></script>',
    'design/app.js': 'document.title = "first </script> app"',
    'rounds/index.html': '<p>round one</p>',
    'rounds/versions.json': list([1, '2026-01-02']),
    'late/index.html': '<p>late page</p>',
    'late/versions.json': list([1, '2026-01-01'], [2, '2026-01-02']),
    'broken/index.html': '<script src="gone.js"></script>',
  })
  await commit(garden, '2026-01-05', {
    'design/index.html': '<!doctype html><title>Two</title>',
    'rounds/index.html': '<p>round two</p>',
    'rounds/versions.json': list([1, '2026-01-02'], [2, '2026-01-05']),
  })
  await commit(garden, '2026-01-06', { 'rounds/index.html': '<p>round three, unlisted</p>' })
  const versions: [string, string, string][] = [
    ['design (first commit)', '2026-01-02', 'garden:design'],
    ['design (last change)', '2026-01-05', 'garden:design'],
    ['design (last change)', '2026-01-04', 'garden:design'],
    ['v1 Round 1', '2026-01-02', 'garden:rounds/versions.json'],
    ['v2 Round 2', '2026-01-05', 'garden:rounds/versions.json'],
    ['v1 Round 1', '2026-01-01', 'garden:late/versions.json'],
    ['v2 Round 2', '2026-01-02', 'garden:late/versions.json'],
    ['broken (first commit)', '2026-01-02', 'garden:broken'],
    ['gone (first commit)', '2026-01-02', 'garden:gone'],
    ['up (first commit)', '2026-01-02', 'garden:../garden/design'],
    ['shed (first commit)', '2026-01-02', 'shed:design'],
    ['published page', '2026-01-02', 'https://claude.ai/artifact/abc'],
  ]
  const record = await repo('record')
  await commit(record, '2026-01-07', {
    'catalog/prototypes.json': JSON.stringify([entry('beds', versions)]),
  })
  const ctx = context({ catalogue: record, prototypeRepos: { garden } }, [
    { id: 'garden', prototypes: ['Garden'] },
  ])
  const first = await actions.prototypes(null, ctx)
  expect(first).toMatchObject({ checking: true, prototypes: [{ id: 'beds', place: 'garden' }] })
  await galleryOf(record, { garden }, [{}])
  const { prototypes, checking } = await actions.prototypes(null, ctx)
  expect(checking).toBeUndefined()
  const reasons = prototypes[0].versions.map(({ page, reason }) =>
    page === 'saved' ? page : reason,
  )
  expect(reasons).toEqual([
    'saved',
    'saved',
    expect.stringMatching('cannot be confirmed'),
    'saved',
    'saved',
    expect.stringMatching('cannot be confirmed'),
    'saved',
    expect.stringMatching('broken/gone.js was never saved'),
    'No page saved for this version.',
    expect.stringMatching('no path'),
    expect.stringMatching('Saved in shed, which the cockpit cannot read'),
    expect.stringMatching('claude.ai'),
  ])
  const pageOf = async (version: number) => {
    const page = await actions.page({ id: 'beds', version, phone: false }, ctx)
    return page.state === 'saved' ? page.html : page.state
  }
  expect(await pageOf(1)).toContain('first <\\/script> app')
  expect(await pageOf(2)).toContain('Two')
  expect(await pageOf(3)).toBe('missing')
  expect(await pageOf(4)).toContain('round one')
  expect(await pageOf(5)).toContain('round two')
  expect(await pageOf(6)).toBe('missing')
  expect(await pageOf(13)).toBe('missing')
})

it('shows the picture of the page as it is now, never one drawn before its styles changed', async () => {
  const garden = await repo('garden')
  await commit(garden, '2026-01-02', {
    'design/index.html': '<link rel="stylesheet" href="app.css"><p>Beds</p>',
    'design/app.css': 'p { color: green }',
  })
  const record = await repo('record')
  await commit(record, '2026-01-07', {
    'catalog/prototypes.json': JSON.stringify([
      entry('beds', [['v1 Round 1', '2026-01-02', 'garden:design/versions.json']]),
    ]),
  })
  const listed = JSON.stringify({
    versions: [{ n: 1, file: 'index.html', date: '2026-01-02', title: 'Round 1' }],
  })
  await commit(garden, '2026-01-03', { 'design/versions.json': listed })
  const home = await temp()
  const settings = { catalogue: record, prototypeRepos: { garden } }
  const ctx = context(settings, [{ id: 'garden', prototypes: ['Garden'] }], home)
  const nameNow = async () => {
    const gallery = await galleryOf(record, { garden }, [])
    const [page] = 'entries' in gallery ? gallery.entries[0].located : []
    return page?.state === 'saved' ? page.picture : ''
  }
  const pictureNow = async () => (await actions.prototypes(null, ctx)).prototypes[0].picture
  expect(await pictureNow()).toBeNull()
  const name = await nameNow()
  await savePicture(home, name, Buffer.from('drawn'))
  expect(await pictureNow()).toBe(name)
  expect(await actions.picture({ name }, ctx)).toEqual({
    data: Buffer.from('drawn').toString('base64'),
  })
  await commit(garden, '2026-01-04', { 'notes.md': 'nothing to do with the page' })
  expect(await pictureNow()).toBe(name)
  await commit(garden, '2026-01-05', { 'design/app.css': 'p { color: red }' })
  await nameNow()
  expect(await pictureNow()).toBeNull()
  await savePicture(home, await nameNow(), 'blank')
  expect(await pictureNow()).toBeNull()
  await expect(actions.picture({ name: '../../secret' }, ctx)).rejects.toThrow('Name a picture')
})

it('opens the exact page a version names, at its commit or as a copy on main', async () => {
  const garden = await repo('garden')
  await commit(garden, '2026-01-02', { 'design/one.html': 'one', 'design/two.html': 'two' })
  const sha = (await git(garden, 'rev-parse', 'HEAD')).trim()
  await git(garden, 'checkout', '--quiet', '--orphan', 'other')
  await commit(garden, '2026-01-03', { 'design/two.html': 'later' })
  const record = await repo('record')
  const beds = entry('beds', [
    ['design (first commit)', '2026-01-02', 'garden:design'],
    ['design (first commit)', '2026-01-02', 'garden:design'],
    ['design (first commit)', '2026-01-02', 'garden:design'],
  ])
  const pages = [
    `garden@${sha}:design/two.html`,
    `garden@${'0'.repeat(40)}:design/two.html`,
    'garden:design/two.html',
  ]
  const versions = beds.versions.map((version, index) => ({ ...version, page: pages[index] }))
  await commit(record, '2026-01-07', {
    'catalog/prototypes.json': JSON.stringify([{ ...beds, versions }]),
  })
  const ctx = context({ catalogue: record, prototypeRepos: { garden } }, [])
  const open = (version: number) => actions.page({ id: 'beds', version, phone: false }, ctx)
  expect(await open(1)).toMatchObject({ html: expect.stringMatching(/two$/) })
  expect(await open(2)).toMatchObject({ reason: expect.stringMatching('Fetch it there') })
  expect(await open(3)).toMatchObject({ html: expect.stringMatching(/later$/) })
})

it('shows every photo of a page, also one its script names in two parts, and a phone gets the small copy', async () => {
  const garden = await repo('garden')
  await commit(garden, '2026-01-02', {
    'design/index.html': "<script>show('places/' + name + '.jpg')</script>",
    'design/img/places/rose.jpg': 'r'.repeat(5 * 1024 * 1024),
    'design/img/places/lily.jpg': 'l'.repeat(5 * 1024 * 1024),
  })
  const record = await repo('record')
  await commit(record, '2026-01-07', {
    'catalog/prototypes.json': JSON.stringify([
      entry('beds', [['design (first commit)', '2026-01-02', 'garden:design']]),
    ]),
  })
  const home = await temp()
  const ctx = context({ catalogue: record, prototypeRepos: { garden } }, [], home)
  const rose = await git(garden, 'rev-parse', 'HEAD:design/img/places/rose.jpg')
  await photoCopies(home, 'phone').save(rose.trim(), Buffer.from('small'))
  const pageFor = async (phone: boolean) => {
    const page = await actions.page({ id: 'beds', version: 1, phone }, ctx)
    return page.state === 'saved' ? page.html : page.state
  }
  const [onPhone, onDesktop] = [await pageFor(true), await pageFor(false)]
  const small = `"img/places/rose.jpg":"data:image/webp;base64,${btoa('small')}"`
  expect(onPhone).toContain(small)
  expect(onPhone).toContain('"img/places/lily.jpg":"data:image/jpeg;')
  expect(onDesktop).toContain('"img/places/rose.jpg":"data:image/jpeg;')
})

it('says which setting connects the record', async () => {
  const { freshness } = await actions.prototypes(null, context({}, []))
  expect(freshness).toMatchObject({ state: 'unavailable', reason: /cockpit\.catalogue/ })
})

it('reads only the documents on the list', async () => {
  const garden = await repo('garden')
  await commit(garden, '2026-01-02', {
    'README.md': '# Garden\n',
    'docs/DESIGN-SYSTEM.md': '# Colours and type\n',
    'docs/production-notes.md': '# Hidden\n',
    'secret.md': '# Secret\n',
    'src/tokens.css': ':root { --leaf: #2f7d5b }',
  })
  const ctx = context({}, [{ id: 'garden', title: 'Garden', repo: garden }])
  const docs = await actions.docs({ place: 'garden' }, ctx)
  expect(docs).toMatchObject({
    docs: [{ path: 'README.md' }, { path: 'docs/DESIGN-SYSTEM.md', title: 'Colours and type' }],
    design: [{ path: 'docs/DESIGN-SYSTEM.md' }],
  })
  expect(await actions.doc({ place: 'garden', path: 'README.md' }, ctx)).toMatchObject({
    markdown: '# Garden\n',
  })
  for (const path of ['secret.md', 'docs/production-notes.md', 'docs/../secret.md', '/etc/passwd'])
    expect(await actions.doc({ place: 'garden', path }, ctx)).toMatchObject({ state: 'missing' })

  const listing = async (path: string) =>
    await actions.docs(
      { place: 'garden' },
      context({ documentLists: { garden: path } }, [
        { id: 'garden', title: 'Garden', repo: garden },
      ]),
    )
  const groups = [{ name: 'Beds', docs: ['DESIGN-SYSTEM', 'production-notes', '../secret'] }]
  await commit(garden, '2026-01-03', { 'list.json': JSON.stringify({ groups, docs: {} }) })
  expect(await listing('list.json')).toMatchObject({ docs: [{ path: 'docs/DESIGN-SYSTEM.md' }] })
  for (const path of ['gone.json', '../list.json'])
    expect(await listing(path)).toMatchObject({ reason: /cockpit\.documentLists/ })
})

it('reads what a design system has', async () => {
  const garden = await repo('garden')
  const ctx = context({ catalogue: garden }, [{ id: 'garden', title: 'Garden', repo: garden }])
  const beds = entry('beds', [['First idea', '2026-01-02', 'garden:design/versions.json']])
  await commit(garden, '2026-01-02', {
    'catalog/prototypes.json': JSON.stringify([
      { ...entry('gate', [['Gate', '2026-01-09', 'garden:gate']]), sources: [] },
      beds,
    ]),
    'docs/DESIGN-SYSTEM.md': '# Design system\n\n## 1. Tokens\n\n### Colour\n\n## 2. Parts\n',
    'docs/design/notes.md': '# Notes\n',
    'design/styles/tokens.css': ':root { --leaf: #2f7d5b; --bad: url(https://example.com/x) }',
  })
  expect(await actions.system({ place: 'garden' }, ctx)).toEqual({
    tokens: {
      file: 'design/styles/tokens.css',
      groups: [{ title: 'Colour', tokens: [{ name: 'leaf', value: '#2f7d5b', kind: 'colour' }] }],
      left: ['bad'],
    },
    inventory: {
      main: { path: 'docs/DESIGN-SYSTEM.md', title: 'Design system', about: '', group: null },
      headings: ['1. Tokens', '2. Parts'],
      docs: [{ path: 'docs/design/notes.md', title: 'Notes', about: '', group: 'design' }],
    },
    prototype: 'beds',
    problems: [],
  })
})

it('shows a photo only from the settings and with its credit', async () => {
  const garden = await repo('garden')
  const place = [{ id: 'garden', title: 'Garden', repo: garden }]
  await commit(garden, '2026-01-02', {
    'photos/CREDITS.md':
      '| `rose` | A rose | Ann | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Rose.jpg |',
    'photos/flowers/rose.jpg': 'rose',
    'photos/flowers/lily.jpg': 'lily',
  })
  const photo = (designPhotos?: object) =>
    actions.photo({ place: 'garden' }, context({ designPhotos }, place))
  expect(await photo()).toEqual({ state: 'none' })
  expect(await photo({ garden: 'photos/flowers/rose.jpg' })).toMatchObject({
    state: 'read',
    data: Buffer.from('rose').toString('base64'),
    credit: { author: 'Ann', link: 'https://commons.wikimedia.org/wiki/File:Rose.jpg' },
  })
  expect(await photo({ garden: 'photos/flowers/lily.jpg' })).toMatchObject({
    state: 'missing',
    reason: expect.stringContaining('no credit'),
  })
})

it('refuses the design system and its photo to anyone the cockpit does not admit', async () => {
  const cockpit = {
    admit: async () => {
      throw new Error('Not admitted.')
    },
  }
  const ctx = { host: { need: () => cockpit } } as unknown as ActionContext
  await expect(actions.system({ place: 'garden' }, ctx)).rejects.toThrow('Not admitted.')
  await expect(actions.photo({ place: 'garden' }, ctx)).rejects.toThrow('Not admitted.')
})

it('reads light root tokens under their headings and leaves out unsafe values', () => {
  const css = `/* --no: #000; */ @layer base { :root {
      /* Colour (brief) */
      --leaf: #2F7D5B; /* not a heading */ --ref: var(--leaf);
      /* Type */
      --fs-body: 15px; --lh-body: 21px;
      --glass-rim: inset 0 1px 0 rgba(255, 255, 255, .9);
      --ease: cubic-bezier(.32, .72, 0, 1);
    } }
    @media (prefers-color-scheme: dark) { :root { --night: #111 } } .dark { --leaf: #fff }`
  expect(tokensOf(css)).toEqual({
    left: [],
    groups: [
      {
        title: 'Colour',
        tokens: [
          { name: 'leaf', value: '#2F7D5B', kind: 'colour' },
          { name: 'ref', value: 'var(--leaf)', kind: 'colour' },
        ],
      },
      {
        title: 'Type',
        tokens: [
          { name: 'fs-body', value: '15px', kind: 'size', line: '21px' },
          {
            name: 'glass-rim',
            value: 'inset 0 1px 0 rgba(255, 255, 255, .9)',
            kind: 'glass-shadow',
          },
          { name: 'ease', value: 'cubic-bezier(.32, .72, 0, 1)', kind: 'ease' },
        ],
      },
    ],
  })
})

it('reads a value with a long run of spaces, and refuses a token file too large to read', async () => {
  const gap = ' '.repeat(200 * 1024)
  expect(tokensOf(`:root { --leaf:${gap}#2f7d5b${gap}; --gap: 1px${gap}2px }`)).toMatchObject({
    groups: [
      { tokens: [{ name: 'leaf', value: '#2f7d5b' }] },
      { tokens: [{ name: 'gap', value: '1px 2px' }] },
    ],
  })
  const garden = await repo('garden')
  const ctx = context({}, [{ id: 'garden', title: 'Garden', repo: garden }])
  await commit(garden, '2026-01-02', { 'tokens.css': `:root { --leaf: #2f7d5b }${gap}${gap}` })
  expect(await actions.system({ place: 'garden' }, ctx)).toMatchObject({
    tokens: null,
    problems: [expect.stringContaining('larger than 256 KB')],
  })
})

it('takes the later of two root values, as CSS does', () => {
  const css = ':root { --leaf: #111; --stem: #222 } :root { --leaf: #333 }'
  expect(tokensOf(css).groups).toMatchObject([
    { tokens: [{ name: 'leaf', value: '#333' }, { name: 'stem' }] },
  ])
})

it('lets no unsafe value through', () => {
  const unsafe = [
    'url(https://example.com/x)',
    'URL(//example.com)',
    'image-set("x.png" 1x)',
    'red; position: fixed',
    'red } body { display: none',
    '\\75rl(x)',
    'rgb(1, 2, 3',
    '0 0 0 99999px red',
    'var(--x, url(x))',
    '"https://example.com"',
    'red !important',
    '',
  ]
  expect(unsafe.filter(isSafeValue)).toEqual([])
})
