// Run through pictures.sh, which keeps it away from this machine.
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { expect, it, vi } from 'vitest'
import { openPage, startCockpit } from '../../../extensions/cockpit-confirm/test/e2e/cockpit.ts'
import { browserPages } from '../../../test/e2e/browser-pages-helpers.ts'
import { temp } from '../../../test/helpers.ts'

const newPage = browserPages(chromium)
const asked = JSON.parse(process.env.PICTURES!) as string[]
const everyPage = ['agent/LANE', 'lanes', 'inbox', 'docs', 'design'].map((at) => `#/my-app/${at}`)
const sizes = [
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]
const garden = { id: 'garden', title: 'Garden', color: '#2f7d5b', lanes: ['garden'] }
const lanes = [
  { id: 'l-shed', name: 'garden-shed', project: 'my-app', state: 'idle' },
  { id: 'l-orchard', name: 'orchard', project: 'my-app', state: 'working' },
  { id: 'l-garden', name: 'garden', project: 'garden', state: 'working' },
]
const answered = ['my-app', 'garden'].map((lane) => ({
  qid: `studio:${lane}:old`,
  host: 'studio',
  lane,
  at: '2026-01-05T09:00:00Z',
  answers: [{ question: `Which font for ${lane}?`, selected: ['The round one'], other: '' }],
}))
const design = (id: string, title: string, status: string) => {
  const page = `my-app:designs/${id}.html`
  const versions = [{ label: 'Beds in rows', date: '2026-01-05', source: page, page }]
  const dates = { first_date: '2026-01-02', last_date: '2026-01-05' }
  const about = { project: 'My App', purpose: 'See every bed at once.', status_evidence: '' }
  return { id, title, status, ...about, ...dates, sources: [], versions }
}
const files = {
  'README.md': '# My App\n\nWhat grows where.\n',
  'docs/BEDS.md': '# Beds\n\nThe beds and their plants.\n',
  'design/tokens.css': ':root {\n  --color-leaf: #2f7d5b;\n  --color-soil: #7a5230;\n}\n',
  'designs/beds.html': '<!doctype html><title>Beds</title><h1>Beds</h1>',
  'designs/gate.html': '<!doctype html><title>Gate</title><h1>Gate</h1>',
  'catalog/prototypes.json': JSON.stringify([
    design('beds', 'Bed overview', 'approved'),
    design('gate', 'Garden gate', 'waiting'),
  ]),
}

async function fill(home: string, folder: string) {
  const repo = join(home, 'my-app')
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(repo, path, '..'), { recursive: true })
    await writeFile(join(repo, path), text)
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-q')
  git('add', '.')
  git('-c', 'user.name=You', '-c', 'user.email=you@example.com', 'commit', '-qm', 'Start')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  const path = join(home, 'project/.ultimate/settings.json')
  const settings = JSON.parse(await readFile(path, 'utf8'))
  Object.assign(settings.cockpit.places[0], { repo, prototypes: ['My App'] })
  settings.cockpit.catalogue = repo
  await writeFile(path, JSON.stringify(settings))
  const program = join(home, '.local/bin/fleet-lanes')
  const [start, json, ...end] = (await readFile(program, 'utf8')).split(/\n(?=\{|END)/)
  const feed = JSON.parse(json)
  const known = { ...feed.lanes[0], workers: { status: 'complete' } }
  feed.lanes = [known, ...lanes.map((lane) => ({ ...known, ...lane }))]
  await writeFile(program, [start, JSON.stringify(feed), ...end].join('\n'))
  await writeFile(join(folder, 'answered.json'), JSON.stringify(answered))
}

async function settledPicture(page: Page) {
  let last = await page.screenshot()
  for (let same = 0, tries = 0; same < 3; tries++) {
    if (tries > 40) throw new Error(`${page.url()} never stopped changing`)
    await page.waitForTimeout(400)
    const next = await page.screenshot({ animations: 'disabled' })
    same = next.equals(last) ? same + 1 : 0
    last = next
  }
  return last
}

it('takes the pictures', async () => {
  const home = await temp('pictures-')
  vi.stubEnv('HOME', home)
  const cockpit = await startCockpit(home, [garden])
  await fill(home, cockpit.folder)
  await openPage(cockpit, newPage, sizes[0])
  const errors: string[] = []
  for (const [index, address] of (asked.length ? asked : everyPage).entries())
    for (const viewport of sizes) {
      const isPhone = viewport.width < 720
      const page = await newPage({ viewport, isMobile: isPhone, hasTouch: isPhone })
      page.on('pageerror', (error) => errors.push(`${address}: ${error.message}`))
      await page.goto(new URL(address.replace('LANE', cockpit.session.lane), cockpit.url).href)
      await page.locator('[data-cockpit-ready="true"]').waitFor()
      const slug = address.replaceAll(/\W+/g, '-').replace(/^-/, '')
      const name = `${index + 1}-${slug}-${viewport.width}.png`
      await writeFile(join('/pictures', name), await settledPicture(page))
      console.log(name)
      await page.close()
    }
  await cockpit.close()
  expect(errors).toEqual([])
})
