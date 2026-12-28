import { join } from 'node:path'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { chromium } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { Memory } from '../../extensions/lineage/api.ts'
import { context } from '../../server/harness.ts'
import { post, prebuiltServer, temp } from '../helpers.ts'
import { browserPages } from './browser-pages-helpers.ts'

let server: Awaited<ReturnType<typeof prebuiltServer>>
beforeAll(async () => {
  const home = await temp('ultimate-settings-')
  server = await prebuiltServer({ userHome: home, home: join(home, 'state') })
})
afterAll(async () => server?.close())
const newPage = browserPages(chromium)

it('filters memory and switches tabs without losing the underlying Inbox draft', async () => {
  await server.harness.commit(async (tx) => {
    const doc = await tx.doc(Memory, ROOT_CONVERSATION_ID)
    doc.memories['release-check'] = {
      kind: 'decision',
      line: 'Test before shipping',
      body: 'Check the preview.',
      updated: Date.now(),
    }
    doc.memories['other'] = {
      kind: 'fact',
      line: 'Other entry',
      body: 'More details',
      updated: Date.now(),
    }
  }, context)
  const page = await newPage({ reducedMotion: 'reduce' })
  await page.goto(server.url)
  await page.locator('[data-surface="board"]').click()
  const draft = page.getByPlaceholder('Add a to-do…')
  await draft.fill('First to-do')
  await page.getByRole('button', { name: 'Add the to-do' }).click()
  await page.locator('[data-inbox-list]').getByText('First to-do').waitFor()
  await draft.fill('Draft in progress')
  await page.getByText('Questions', { exact: true }).click()
  await page.locator('[data-inbox-list]').getByText('First to-do').waitFor({ state: 'hidden' })
  expect(await draft.inputValue()).toBe('Draft in progress')
  const trigger = page.locator('[data-surface="settings"]')
  await trigger.click()
  const dialog = page.locator('[data-settings-dialog]')
  await dialog.getByRole('tab', { name: 'Memory' }).click()
  const search = dialog.getByRole('textbox', { name: 'Filter memories' })
  await search.fill('PREVIEW')
  const other = dialog.locator('[data-memory="other"]')
  await other.waitFor({ state: 'hidden' })
  await dialog.locator('[data-memory="release-check"] [aria-expanded]').click()
  await dialog.getByText('Check the preview.').waitFor()
  await search.press('Escape')
  await other.waitFor()
  expect(await search.inputValue()).toBe('')
  await dialog.getByText('Facts', { exact: false }).first().click()
  await dialog.locator('[data-memory="release-check"]').waitFor({ state: 'hidden' })
  expect(await other.isVisible()).toBe(true)
  await dialog.getByRole('tab', { name: /Secrets/ }).click()
  await dialog.getByText('Plain text in', { exact: false }).waitFor()
  await dialog.getByRole('button', { name: 'New secret', exact: true }).click()
  const name = dialog.getByLabel('Name of the new secret')
  await name.fill('EXAMPLE')
  await dialog.getByRole('tab', { name: 'Memory' }).click()
  await dialog.getByRole('tab', { name: /Secrets/ }).click()
  expect(await name.inputValue()).toBe('EXAMPLE')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  expect(await draft.inputValue()).toBe('Draft in progress')
  expect(await trigger.evaluate((button) => button === document.activeElement)).toBe(true)
})

it('restores the surface beneath Settings when a page opens with the dialog active', async () => {
  await post(server, '/api/ui', {
    ops: [
      { key: 'shell.surface', value: 'settings' },
      { key: 'shell.shownSurface', value: { id: 'board', title: 'Inbox' } },
      { key: 'ext.settings.open', value: ['secrets'] },
    ],
  })
  const page = await newPage({ reducedMotion: 'reduce' })
  await page.goto(server.url)
  const dialog = page.locator('[data-settings-dialog]')
  await dialog.getByText('Plain text in', { exact: false }).waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  expect(await page.getByPlaceholder('Add a to-do…').isVisible()).toBe(true)
})
