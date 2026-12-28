import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { removeTemp, temp } from '../../../../test/helpers.ts'
import { browserPages } from '../../../../test/e2e/browser-pages-helpers.ts'
import { openPage, startCockpit } from '../../../cockpit-confirm/test/e2e/cockpit.ts'
import type { Cockpit } from '../../../cockpit-confirm/test/e2e/cockpit.ts'

const newPage = browserPages(chromium)
let home: string
let cockpit: Cockpit

beforeAll(async () => {
  home = await temp('ultimate-attach-')
  vi.stubEnv('HOME', home)
  cockpit = await startCockpit(home)
})
afterAll(async () => {
  await cockpit?.close()
  vi.unstubAllEnvs()
  await removeTemp(home)
})

async function photo(page: Page) {
  const drawn = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(4032, 3024)
    const drawing = canvas.getContext('2d')!
    const sky = drawing.createLinearGradient(0, 0, 4032, 3024)
    sky.addColorStop(0, '#2f7d5b')
    sky.addColorStop(1, '#f2c14e')
    drawing.fillStyle = sky
    drawing.fillRect(0, 0, 4032, 3024)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg' })
    return Array.from(new Uint8Array(await blob.arrayBuffer()))
  })
  const note = Buffer.from('Exif\0\0GPSLatitude 41.3874')
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, note.length + 2])
  return Buffer.concat([head, note, Buffer.from(drawn).subarray(2)])
}

const folder = () => join(home, 'state', 'cockpit-files')
const stored = async () => (await readdir(folder())).toSorted()
const sent = async () =>
  JSON.parse(await readFile(join(cockpit.folder, 'sent.json'), 'utf8')) as { text: string }

it.each([
  ['phone', { width: 390, height: 844 }],
  ['desktop', { width: 1440, height: 900 }],
])('sends a photo and a note to a lane from a %s', async (size, viewport) => {
  const { page } = await openPage(cockpit, newPage, viewport)
  await page.goto(`${cockpit.url}/#/my-app/agent/${cockpit.session.lane}`)
  const box = page.locator('[data-ui="prompt-box"]')
  const before = size === 'phone' ? [] : await stored()
  const picker = box.locator('input[type="file"]')
  await picker.setInputFiles([
    { name: 'IMG_0412.jpeg', mimeType: 'image/jpeg', buffer: await photo(page) },
    { name: 'beds.csv', mimeType: 'text/csv', buffer: Buffer.from('bed,crop\n1,basil\n') },
  ])
  const send = page.getByRole('button', { name: /^Send prompt/ })
  await box.getByText('· CSV').waitFor()
  await box.getByText('· JPEG').waitFor()
  await picker.setInputFiles({
    name: 'site.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('PK\u0003\u0004\0\0'),
  })
  await box.getByText(/^site\.zip: .*Archives/).waitFor()
  await picker.setInputFiles({
    name: 'IMG_1.HEIC',
    mimeType: 'image/heic',
    buffer: Buffer.from('\0\0\0\u0018ftypheic'),
  })
  await box.getByText(/^IMG_1\.HEIC: .*Attach it as JPEG/).waitFor()
  await box.locator('textarea').fill('What grows here?')
  await send.click()
  await page.locator('[data-ui="file-chip-image"]').waitFor()
  await expect
    .poll(async () => (await box.locator('[data-ui="file-chip"]').count()) === 0)
    .toBe(true)
  await page.getByText('Sent', { exact: true }).waitFor()
  const added = (await stored()).filter((name) => !before.includes(name))
  expect(added).toHaveLength(2)
  const { text } = await sent()
  for (const name of added) {
    expect(text).toContain(`at \`${join(folder(), name)}\``)
    expect((await lstat(join(folder(), name))).mode & 0o777).toBe(0o400)
  }
  const picture = await readFile(
    join(
      folder(),
      added.find((name) => name.endsWith('.jpg'))!,
    ),
  )
  expect(picture.includes('GPS')).toBe(false)
})
