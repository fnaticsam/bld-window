import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { fauxServer, held, post, removeTemp, temp } from '../../../../test/helpers.ts'
import { browserPages } from '../../../../test/e2e/browser-pages-helpers.ts'
import { openPage, startCockpit } from '../../../cockpit-confirm/test/e2e/cockpit.ts'
import type { Cockpit } from '../../../cockpit-confirm/test/e2e/cockpit.ts'

const newPage = browserPages(chromium)
let home: string
let cockpit: Cockpit
let garden: Awaited<ReturnType<typeof startGarden>>

async function startGarden(root: string) {
  const state = join(home, '.ultimate/projects/garden')
  await mkdir(root, { recursive: true })
  await mkdir(state, { recursive: true })
  const server = await fauxServer({
    userHome: home,
    home: state,
    ultimateRoot: resolve('.'),
    projectRoot: root,
    port: 0,
  })
  const port = Number(new URL(server.url).port)
  await writeFile(join(state, 'ultimate.lock'), JSON.stringify({ pid: process.pid, port }))
  const answer: FauxResponseFactory = (transcript, ...rest) => {
    server.host.faux!.appendResponses([answer])
    const last = JSON.stringify(transcript.messages.findLast(({ role }) => role === 'user'))
    return last.includes('Dig') ? held(transcript, ...rest) : fauxAssistantMessage('Water at dawn.')
  }
  server.host.faux!.setResponses([answer])
  const { data } = await post(server, '/api/extensions/subagents/actions/standing', {
    args: { name: 'ultimate' },
  })
  const { result } = data as { result: number }
  await post(server, `/api/conversations/${result}/submit`, { text: 'When do I water the beds?' })
  return { port, server }
}

beforeAll(async () => {
  home = await temp('ultimate-threads-')
  vi.stubEnv('HOME', home)
  const repo = join(home, 'garden')
  garden = await startGarden(repo)
  cockpit = await startCockpit(home, [
    {
      id: 'garden',
      title: 'Garden',
      color: '#39936b',
      lanes: ['garden'],
      repo,
      ultimate: garden.port,
    },
  ])
})
afterAll(async () => {
  await cockpit?.close()
  await garden?.server.close()
  vi.unstubAllEnvs()
  await removeTemp(home)
})

async function say(page: Page, text: string) {
  await page.locator('[data-ui="prompt-box"] textarea').fill(text)
  await page.getByRole('button', { name: /^Send prompt/ }).click()
}

it.each([
  ['phone', { width: 390, height: 844 }],
  ['desktop', { width: 1440, height: 900 }],
])('starts, writes to and stops a thread on a %s', async (size, viewport) => {
  const { page } = await openPage(cockpit, newPage, viewport)
  await page.goto(`${cockpit.url}/#/garden/agent/ultimate:garden`)
  await page.getByText('Water at dawn.').first().waitFor()
  await page.getByRole('button', { name: 'New thread' }).click()
  await page.getByPlaceholder('Start a thread…').waitFor()
  const title = `Which roses on a ${size}?`
  await say(page, title)
  await page.getByRole('heading', { name: title }).waitFor()
  await page.locator('[role="log"]').getByText('Water at dawn.').waitFor()
  await say(page, 'Dig the bed')
  const stop = page.getByRole('button', { name: `Stop ${title}` })
  await stop.waitFor()
  await say(page, 'And the roses')
  await page.locator('[data-receipt="sent"]').getByText('And the roses').waitFor()
  await stop.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await stop.click()
  await dialog.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.locator('header').getByText('Stopped', { exact: true }).waitFor()
  expect(await stop.count()).toBe(0)
  await page.getByText('A message still waits here.').waitFor()
  await page.locator('[data-receipt="sent"]').getByText('Not read yet').waitFor()
  await page.locator('header').getByText('Idle', { exact: true }).waitFor()
  await say(page, 'Now the hedge')
  await page.getByText('A message still waits here.').waitFor({ state: 'detached' })
  await page.locator('[data-receipt]').waitFor({ state: 'detached' })
  await page.goto(`${cockpit.url}/#/garden/agent/ultimate:garden`)
  const app = page.locator('#app')
  await app.getByPlaceholder('Message Ultimate…').waitFor()
  if (size === 'phone') await app.getByRole('button', { name: 'Back to the lanes' }).click()
  await app.getByRole('link', { name: new RegExp(`^Open thread ${title.slice(0, -1)}`) }).click()
  await page.getByRole('heading', { name: title }).waitFor()
})
