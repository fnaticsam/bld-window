import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { removeTemp, temp } from '../../../../test/helpers.ts'
import { browserPages } from '../../../../test/e2e/browser-pages-helpers.ts'
import { card, openPage, picker, startCockpit } from './cockpit.ts'
import type { Cockpit } from './cockpit.ts'

const newPage = browserPages(chromium)
const desktop = { width: 1440, height: 900 }
const phone = { width: 390, height: 844 }
let home: string
let cockpit: Cockpit

beforeAll(async () => {
  home = await temp('ultimate-confirm-')
  vi.stubEnv('HOME', home)
  cockpit = await startCockpit(home)
})
afterAll(async () => {
  await cockpit?.close()
  vi.unstubAllEnvs()
  await removeTemp(home)
})

const inbox = (page: Page) =>
  page.goto(`${cockpit.url}/#/my-app/inbox/${encodeURIComponent(card.qid)}`)
const chooseAndSend = async (page: Page) => {
  const choice = page.getByRole('radio', { name: /^Buy it/ })
  await vi.waitFor(() => choice.check(), { timeout: 10_000, interval: 1600 })
  await page.getByRole('button', { name: /^Send “Buy it”/ }).click()
}
const recorded = () => existsSync(join(cockpit.folder, 'answer.json'))
const box = (page: Page) => page.getByRole('dialog')
const approved = (page: Page) =>
  page.getByText('Sent to my-app · Approved', { exact: true }).waitFor()
const approve = (page: Page) => box(page).getByRole('button', { name: 'Approve' }).click()

it.each([
  ['desktop', desktop],
  ['phone', phone],
])('approves on a %s exactly the text it shows', async (_, viewport) => {
  const { page } = await openPage(cockpit, newPage, viewport)
  await inbox(page)
  await chooseAndSend(page)
  await box(page).getByText('Approve money').waitFor()
  await box(page).locator('[data-signed-text]').waitFor()
  const shown = await box(page).locator('[data-signed-text] > div').allTextContents()
  await approve(page)
  await approved(page)
  const answer = JSON.parse(await readFile(join(cockpit.folder, 'answer.json'), 'utf8'))
  expect(answer).toEqual({ text: shown.join('\n'), proven: true })
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('signature')
})

it('sends nothing when the scan is refused, and lets the person try again', async () => {
  const { page, devtools, authenticatorId } = await openPage(cockpit, newPage, phone)
  await inbox(page)
  await devtools.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false })
  await chooseAndSend(page)
  await approve(page)
  await box(page).getByText('Not approved. Nothing was sent.').waitFor()
  expect(recorded()).toBe(false)
  await devtools.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true })
  await approve(page)
  await approved(page)
})

it('sends nothing without the key on this device', async () => {
  const { page, devtools, authenticatorId } = await openPage(cockpit, newPage, desktop)
  await devtools.send('WebAuthn.clearCredentials', { authenticatorId })
  await inbox(page)
  await chooseAndSend(page)
  await approve(page)
  await box(page).getByText('Not approved. Nothing was sent.').waitFor()
  expect(recorded()).toBe(false)
})

it('offers no Approve where the browser cannot scan', async () => {
  const { page } = await openPage(cockpit, newPage, phone)
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'PublicKeyCredential')
  })
  await inbox(page)
  await chooseAndSend(page)
  await box(page).getByText('This browser cannot scan. Open the cockpit in Safari.').waitFor()
  expect(await box(page).getByRole('button', { name: 'Approve' }).count()).toBe(0)
})

it('names the address to open where the browser may not use the key', async () => {
  const { page } = await openPage(cockpit, newPage, phone, { rp: 'cockpit.example.invalid' })
  await inbox(page)
  await chooseAndSend(page)
  await approve(page)
  await box(page).getByText('Open the cockpit at https://cockpit.example.invalid').waitFor()
  expect(recorded()).toBe(false)
})

it('asks for a new scan when the first came too late', async () => {
  const { page } = await openPage(cockpit, newPage, phone, { expired: true })
  await inbox(page)
  await chooseAndSend(page)
  await approve(page)
  await box(page).getByText('That took too long. Check it and scan again.').waitFor()
  expect(recorded()).toBe(false)
  await approve(page)
  await approved(page)
})

it('records nothing when the text changes after the scan', async () => {
  const { page } = await openPage(cockpit, newPage, desktop)
  await page.route('**/cockpit-inbox/actions/answer', async (route) => {
    const body = route.request().postDataJSON()
    body.args.comments = ['and a fourth one']
    await route.continue({ postData: JSON.stringify(body) })
  })
  await inbox(page)
  await chooseAndSend(page)
  await approve(page)
  await box(page).getByText('The scan did not match this approval. Nothing was sent.').waitFor()
  expect(recorded()).toBe(false)
})

it('shows a long comment whole, and Approve only after its end', async () => {
  const { page } = await openPage(cockpit, newPage, phone)
  await inbox(page)
  const comment = 'one month only, then stop. '.repeat(70).trim()
  await page.getByPlaceholder('Add a comment (optional)').fill(comment)
  await chooseAndSend(page)
  await box(page).locator('[data-signed-text]', { hasText: comment }).waitFor()
  const button = box(page).getByRole('button', { name: 'Approve' })
  expect((await button.boundingBox())!.y).toBeGreaterThan(phone.height)
  await button.scrollIntoViewIfNeeded()
  expect((await button.boundingBox())!.y).toBeLessThan(phone.height)
})

it('never scans a challenge that is not the text on screen', async () => {
  const { page } = await openPage(cockpit, newPage, desktop, { swapped: true })
  await inbox(page)
  await chooseAndSend(page)
  await box(page).getByText('This is not what you asked to approve.').waitFor()
  expect(await box(page).getByRole('button', { name: 'Approve' }).count()).toBe(0)
  expect(recorded()).toBe(false)
})

it('says a lost reply is not confirmed, and finds out on Check', async () => {
  const { page } = await openPage(cockpit, newPage, phone)
  await page.route('**/cockpit-inbox/actions/answer', async (route) => {
    if (!route.request().postDataJSON().args.confirmation) return route.continue()
    await route.fetch()
    await route.abort()
  })
  await inbox(page)
  await chooseAndSend(page)
  await approve(page)
  await page.getByText('Not confirmed.').waitFor()
  expect(recorded()).toBe(true)
  await page.getByRole('button', { name: 'Check' }).click()
  await approved(page)
})

it('leaves approval cards as they were while scans are off', async () => {
  const { page } = await openPage(cockpit, newPage, desktop, { state: 'off' })
  await inbox(page)
  await chooseAndSend(page)
  await page.getByText('Sent to my-app', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Answered', exact: true }).click()
  await page.getByRole('button', { name: /^Answered, .*: Buy a third runner/ }).click()
  await page.getByText('You chose').waitFor()
  expect(await box(page).count()).toBe(0)
  expect(await page.getByText('· Approved').count()).toBe(0)
})

const chat = async (page: Page) => {
  await page.goto(`${cockpit.url}/#/my-app/agent/${cockpit.session.lane}`)
  await page.getByPlaceholder('Message my-app…').waitFor()
}
const sent = () => existsSync(join(cockpit.folder, 'sent.json'))
const whatWasSent = async () =>
  JSON.parse(await readFile(join(cockpit.folder, 'sent.json'), 'utf8')) as Record<string, unknown>
const write = async (page: Page, text: string) => {
  await page.getByPlaceholder('Message my-app…').fill(text)
  await page.getByRole('button', { name: 'Send prompt to my-app' }).click()
}
const markAsDeletion = async (page: Page) => {
  await page.getByRole('button', { name: 'As approval' }).click()
  await page.getByRole('menuitem', { name: 'Permanent deletion' }).click()
}

it.each([
  ['desktop', desktop],
  ['phone', phone],
])('approves one marked message on a %s, and never keeps the mark', async (_, viewport) => {
  const { page } = await openPage(cockpit, newPage, viewport)
  const text = 'Delete the old runner.\n\nKeep its logs.'
  await chat(page)
  await markAsDeletion(page)
  await write(page, text)
  await box(page).getByText('Approve permanent deletion').waitFor()
  await approve(page)
  await page.getByText('Sent · Approved').waitFor()
  expect(await whatWasSent()).toMatchObject({ approves: 'deletion', text, proven: true })
  await page.getByRole('button', { name: 'As approval' }).waitFor()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('signature')
})

it('keeps the message and its mark when the box is closed', async () => {
  const { page } = await openPage(cockpit, newPage, phone)
  await chat(page)
  await markAsDeletion(page)
  await write(page, 'Delete it')
  await box(page).getByRole('button', { name: 'Cancel' }).click()
  await page.getByText('Approval: Permanent deletion').waitFor()
  expect(await page.getByPlaceholder('Message my-app…').inputValue()).toBe('Delete it')
  expect(sent()).toBe(false)
})

it('sends a marked message after a second scan when the first came too late', async () => {
  const { page } = await openPage(cockpit, newPage, desktop, { expired: true })
  await chat(page)
  await markAsDeletion(page)
  await write(page, 'Delete it')
  await approve(page)
  await box(page).getByText('That took too long. Check it and scan again.').waitFor()
  expect(sent()).toBe(false)
  await approve(page)
  await page.getByText('Sent · Approved').waitFor()
})

it('sends nothing when a marked message changes after the scan', async () => {
  const { page } = await openPage(cockpit, newPage, desktop)
  await page.route('**/cockpit-lane/actions/send', async (route) => {
    const body = route.request().postDataJSON()
    body.args.text = 'Delete everything'
    await route.continue({ postData: JSON.stringify(body) })
  })
  await chat(page)
  await markAsDeletion(page)
  await write(page, 'Delete it')
  await approve(page)
  await box(page).getByText('The scan did not match this approval. Nothing was sent.').waitFor()
  expect(sent()).toBe(false)
})

it('sends a normal message with no scan', async () => {
  const { page } = await openPage(cockpit, newPage, phone)
  await chat(page)
  await write(page, 'Carry on')
  await page.getByText('Sent', { exact: true }).waitFor()
  expect(await whatWasSent()).toMatchObject({ approves: '', text: 'Carry on', proven: false })
  expect(await box(page).count()).toBe(0)
})

it.each([
  ['desktop', desktop],
  ['phone', phone],
])('answers a question open in a terminal on a %s with a scan', async (_, viewport) => {
  const { page } = await openPage(cockpit, newPage, viewport, {}, picker)
  await chat(page)
  const choice = page.getByRole('radio', { name: /^The old one/ })
  await choice.waitFor({ timeout: 25_000 })
  await vi.waitFor(() => choice.check(), { timeout: 10_000, interval: 1600 })
  await page.getByRole('button', { name: /^Send “The old one”/ }).click()
  await box(page).getByText('Send this answer').waitFor()
  await approve(page)
  await page.getByText('· Approved').waitFor()
  expect(await whatWasSent()).toMatchObject({
    prompt: picker.id,
    text: 'Question\n  Which runner should go first?\nAnswer\n  - The old one\n      It fails twice a day.\n      \n      runner-1\n        uptime: 41 days',
    proven: true,
  })
})

it('keeps the approval open across a missing picker and does not answer a changed question', async () => {
  const { page } = await openPage(cockpit, newPage, desktop, {}, picker)
  await chat(page)
  const choice = page.getByRole('radio', { name: /^The old one/ })
  await choice.waitFor({ timeout: 25_000 })
  await vi.waitFor(() => choice.check(), { timeout: 10_000, interval: 1600 })
  await page.getByRole('button', { name: /^Send “The old one”/ }).click()
  const signed = box(page).locator('[data-signed-text]')
  await signed.waitFor()
  const text = await signed.textContent()
  const transcript = page.locator('[role="log"]')
  await cockpit.session.offer()
  await transcript
    .locator('h3', { hasText: 'Which runner should go first?' })
    .waitFor({ state: 'hidden' })
  expect(await signed.allTextContents()).toEqual([text])
  const changed = 'Which runner should go second?'
  await cockpit.session.offer({
    ...picker,
    revision: 'd'.repeat(64),
    questions: [{ ...picker.questions[0], question: changed }],
  })
  await transcript.locator('h3', { hasText: changed }).waitFor()
  const sends: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/cockpit-lane/actions/send')) sends.push(request.url())
  })
  await approve(page)
  await box(page).getByText('Nothing was sent. Read it again, then answer.').waitFor()
  expect(sends).toEqual([])
  expect(sent()).toBe(false)
})

it('leaves terminal questions and messages as they were while scans are off', async () => {
  const { page } = await openPage(cockpit, newPage, desktop, { state: 'off' }, picker)
  await chat(page)
  await page.getByText(/^\s*Answer in its terminal on/).waitFor({ timeout: 25_000 })
  expect(await page.getByRole('button', { name: 'As approval' }).count()).toBe(0)
  expect(await page.getByRole('button', { name: /^Send “/ }).count()).toBe(0)
})
