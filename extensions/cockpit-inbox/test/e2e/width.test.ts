import { chromium } from 'playwright-core'
import { expect, it, onTestFinished, vi } from 'vitest'
import { browserPages } from '../../../../test/e2e/browser-pages-helpers.ts'
import { removeTemp, temp } from '../../../../test/helpers.ts'
import { card, openPage, startCockpit } from '../../../cockpit-confirm/test/e2e/cockpit.ts'

const newPage = browserPages(chromium)

it('shows the list beside a question only where the question keeps a readable width', async () => {
  const home = await temp('ultimate-inbox-width-')
  onTestFinished(() => removeTemp(home))
  vi.stubEnv('HOME', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  const cockpit = await startCockpit(home)
  onTestFinished(() => cockpit.close())
  const { page } = await openPage(cockpit, newPage, { width: 700, height: 1024 })
  await page.goto(`${cockpit.url}/#/my-app/inbox/${encodeURIComponent(card.qid)}`)
  const question = page.getByRole('region', { name: 'Question from my-app' })
  const list = page.getByRole('button', { name: /third runner\?.*from my-app/ })
  await question.waitFor()
  expect((await question.boundingBox())!.width).toBeGreaterThan(400)
  expect(await list.isVisible()).toBe(false)
  await page.getByRole('button', { name: 'Back to all questions' }).click()
  await list.waitFor()
  expect(await question.isVisible()).toBe(false)
  await page.setViewportSize({ width: 768, height: 1024 })
  await question.waitFor()
  expect((await question.boundingBox())!.width).toBeGreaterThan(400)
  expect(await list.isVisible()).toBe(true)
})
