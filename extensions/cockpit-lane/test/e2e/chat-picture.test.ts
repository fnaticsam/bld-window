import { spawn } from 'node:child_process'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { removeTemp, temp } from '../../../../test/helpers.ts'
import { browserPages } from '../../../../test/e2e/browser-pages-helpers.ts'
import { openPage, startCockpit } from '../../../cockpit-confirm/test/e2e/cockpit.ts'
import type { Cockpit } from '../../../cockpit-confirm/test/e2e/cockpit.ts'
import { laneId } from '../../sessions.ts'

const newPage = browserPages(chromium)
let home: string
let cockpit: Cockpit
let shed: Awaited<ReturnType<typeof secondLane>> | undefined

const line = (record: object) =>
  `${JSON.stringify({ timestamp: new Date().toISOString(), ...record })}\n`
const human = (content: object[]) =>
  line({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content } })
const answer = (id: string, text: string) =>
  line({
    type: 'assistant',
    message: { id, role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] },
  })

const shedSaid = answer('s1', 'The shed is painted. The door still sticks.')

async function secondLane() {
  const session = '22222222-2222-4333-8444-555555555555'
  const running = spawn('sleep', ['600'], { stdio: 'ignore' })
  const { pid } = running
  const stat = await readFile(`/proc/${pid}/stat`, 'utf8')
  const procStart = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  const host = hostname().toLowerCase()
  const lane = laneId(host, '', `terminal-${pid}`)
  const transcript = join(home, '.claude/projects/my-app', `${session}.jsonl`)
  const record = { pid, procStart, sessionId: session, entrypoint: 'cli', kind: 'interactive' }
  await writeFile(join(home, '.claude/sessions', `${pid}.json`), JSON.stringify(record))
  await writeFile(transcript, shedSaid)
  const program = join(home, '.local/bin/fleet-lanes')
  const [start, feed, ...end] = (await readFile(program, 'utf8')).split(/\n(?=\{|END)/)
  const known = JSON.parse(feed) as { lanes: object[] }
  known.lanes.push({ ...known.lanes[0], id: lane, name: 'garden-shed', state: 'idle' })
  await writeFile(program, [start, JSON.stringify(known), ...end].join('\n'))
  return { chat: { host, lane, session, transcript }, end: () => running.kill() }
}

beforeAll(async () => {
  home = await temp('ultimate-chat-picture-')
  vi.stubEnv('HOME', home)
  cockpit = await startCockpit(home)
  shed = await secondLane()
})
afterAll(async () => {
  shed?.end()
  await cockpit?.close()
  vi.unstubAllEnvs()
  await removeTemp(home)
})

const drawn = async (page: Page, width: number, height: number, colour: string) =>
  await page.evaluate(
    async ([w, h, fill]) => {
      const canvas = new OffscreenCanvas(w, h)
      const drawing = canvas.getContext('2d')!
      drawing.fillStyle = '#fffdfc'
      drawing.fillRect(0, 0, w, h)
      drawing.fillStyle = fill
      for (let row = 0; row < 8; row++)
        drawing.fillRect(w * 0.08, h * (0.06 + row * 0.115), w * (0.84 - (row % 3) * 0.2), h * 0.07)
      const blob = await canvas.convertToBlob({ type: 'image/png' })
      return btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))
    },
    [width, height, colour] as const,
  )

it.each([
  ['phone', { width: 390, height: 844 }],
  ['desktop', { width: 1440, height: 900 }],
])('shows the pictures of a chat as they come into view on a %s', async (size, viewport) => {
  const { page } = await openPage(cockpit, newPage, viewport)
  const image = (data: string) => ({ type: 'image', source: { type: 'base64', data } })
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')
  const records = [
    human([{ type: 'text', text: 'First sketch' }, image(await drawn(page, 1200, 700, '#c1542e'))]),
    answer('a1', Array.from({ length: 40 }, (_, at) => `${at + 1}. Bed ${at + 1}`).join('\n')),
    human([
      { type: 'text', text: 'The phone and the desk' },
      image(await drawn(page, 390, 844, '#7341ce')),
      image(await drawn(page, 1440, 900, '#39936b')),
      image(svg),
    ]),
    answer('a2', 'Both line up now. The phone keeps its bar at the bottom.'),
  ]
  const { transcript } = JSON.parse(await readFile(join(cockpit.folder, 'chat.json'), 'utf8')) as {
    transcript: string
  }
  await appendFile(transcript, records.join(''))
  let asked = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/chatPicture')) asked++
  })
  await page.goto(`${cockpit.url}/#/my-app/agent/${cockpit.session.lane}`)
  const pictures = page.getByRole('button', { name: /^Open picture/ })
  await pictures.nth(1).waitFor()
  await page.getByText('Only JPEG, PNG, WebP and GIF pictures show here.').waitFor()
  expect(asked).toBe(3)
  const shots = process.env.COCKPIT_SHOTS
  const shot = async (name: string) => {
    if (!shots) return
    await page.evaluate(async () => {
      const ending = document
        .getAnimations()
        .filter(({ effect }) => effect?.getComputedTiming().endTime !== Infinity)
      await Promise.allSettled(ending.map(({ finished }) => finished))
    })
    await page.screenshot({ path: join(shots, `${size}-${name}.png`) })
  }
  await shot('chat')
  await page.getByRole('button', { name: /^Open picture 2/ }).click()
  await page.getByRole('button', { name: 'Close image viewer' }).waitFor()
  await shot('whole')
  await page.getByRole('button', { name: 'Close image viewer' }).click()
  await page.getByText('First sketch').scrollIntoViewIfNeeded()
  await pictures.nth(1).waitFor({ state: 'detached' })
  await pictures.waitFor()
  expect(asked).toBe(4)
  await page.getByRole('log').getByText('Both line up now.').hover()
  await shot('hover')
  await page
    .getByRole('button', { name: /^Send message .* to another lane$/ })
    .last()
    .click()
  await writeFile(join(cockpit.folder, 'chat.json'), JSON.stringify(shed!.chat))
  await writeFile(shed!.chat.transcript, shedSaid)
  await page.getByLabel('Lane', { exact: true }).selectOption({ value: shed!.chat.lane })
  await page.getByText('Last there: The shed is painted.').waitFor()
  await shot('send')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByRole('heading', { name: 'Sent to garden-shed.' }).waitFor()
  await shot('sent')
  const sent = JSON.parse(await readFile(join(cockpit.folder, 'sent.json'), 'utf8')) as object
  expect(sent).toMatchObject({
    text: 'From my-app in My App, in its own words:\n\n> Both line up now. The phone keeps its bar at the bottom.',
    approves: '',
    proven: false,
  })
  await page.getByRole('button', { name: 'Open its chat' }).click()
  await page.getByRole('heading', { name: 'garden-shed' }).waitFor()
  await page.getByText('From my-app in My App, in its own words:').waitFor()
  await shot('arrived')
})
