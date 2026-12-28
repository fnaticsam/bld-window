import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { pace } from '../../lib/timers.shared.ts'
import { framed } from './frame.shared.ts'
import { blankExit } from './pictures.ts'

const settleMs = 1500

async function show(page: Page, html: string) {
  await page.setContent(
    '<!doctype html><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block;overflow:hidden}</style>',
  )
  await page.evaluate(async (source) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.setAttribute('allow', '')
    frame.setAttribute('referrerpolicy', 'no-referrer')
    frame.srcdoc = source
    const loaded = new Promise((done) => frame.addEventListener('load', done, { once: true }))
    document.body.append(frame)
    await loaded
  }, framed(html))
}

async function isBlank(page: Page, picture: Buffer) {
  return await page.evaluate(
    async (address) => {
      const image = new Image()
      image.src = address
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(0, 0, image.width, image.height)
      const counts = new Map<number, number>()
      for (let at = 0; at < data.length; at += 4) {
        const color = ((data[at] >> 4) << 8) | ((data[at + 1] >> 4) << 4) | (data[at + 2] >> 4)
        counts.set(color, (counts.get(color) ?? 0) + 1)
      }
      return Math.max(...counts.values()) > (data.length / 4) * 0.99
    },
    `data:image/jpeg;base64,${picture.toString('base64')}`,
  )
}

async function draw(html: string, executablePath: string) {
  const browser = await chromium.launch({ executablePath, chromiumSandbox: true })
  try {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 760 },
      deviceScaleFactor: 0.5,
      colorScheme: 'light',
      offline: true,
    })
    const page = await context.newPage()
    await show(page, html)
    await pace(settleMs)
    const picture = await page.screenshot({ type: 'jpeg', quality: 82 })
    return (await isBlank(await context.newPage(), picture)) ? undefined : picture
  } finally {
    await browser.close()
  }
}

if (import.meta.main) {
  const html: Buffer[] = []
  for await (const part of process.stdin) html.push(part as Buffer)
  const picture = await draw(Buffer.concat(html).toString(), process.argv[2])
  if (picture) process.stdout.write(picture)
  else process.exitCode = blankExit
}
