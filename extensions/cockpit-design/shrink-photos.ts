import { chromium } from 'playwright-core'
import { copySides } from './pictures.ts'
import type { CopySize } from './pictures.ts'

const webpQuality = 0.7

async function shrink(photos: Record<string, string>, longestSide: number, executablePath: string) {
  const browser = await chromium.launch({ executablePath, chromiumSandbox: true })
  try {
    const page = await (await browser.newContext({ offline: true })).newPage()
    const copies: Record<string, string> = {}
    for (const [oid, photo] of Object.entries(photos))
      copies[oid] = await page.evaluate(
        async ({ address, longest, quality }) => {
          const image = new Image()
          image.src = address
          await image.decode()
          const scale = Math.min(1, longest / Math.max(image.width, image.height))
          const canvas = document.createElement('canvas')
          canvas.width = Math.round(image.width * scale)
          canvas.height = Math.round(image.height * scale)
          canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
          return canvas.toDataURL('image/webp', quality).split(',')[1]
        },
        { address: photo, longest: longestSide, quality: webpQuality },
      )
    return copies
  } finally {
    await browser.close()
  }
}

if (import.meta.main) {
  const input: Buffer[] = []
  for await (const part of process.stdin) input.push(part as Buffer)
  const photos = JSON.parse(Buffer.concat(input).toString()) as Record<string, string>
  process.stdout.write(
    JSON.stringify(await shrink(photos, copySides[process.argv[3] as CopySize], process.argv[2])),
  )
}
