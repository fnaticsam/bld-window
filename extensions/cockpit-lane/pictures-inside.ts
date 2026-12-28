import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { RequestListener } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import type { Browser, Page } from 'playwright-core'
import type { Job, Said, Side, Size } from './pictures-job.ts'

type Section = { id: string; far: number }
type Express = {
  (): RequestListener & { use: (handler: unknown) => void }
  static: (folder: string) => unknown
}

const input = '/in'
const work = '/work'
const atOnce = 4
const rasterNoise = { anyPixel: 16, wholeRow: 2, rowShare: 0.1 }
const mostHigh = 16_000
const settleMs = 20_000
const views: Record<Size, { width: number; height: number; deviceScaleFactor: number }> = {
  phone: { width: 390, height: 844, deviceScaleFactor: 2 },
  desktop: { width: 1440, height: 900, deviceScaleFactor: 1 },
}
const endings = ['', '.web.tsx', '.web.ts', '.tsx', '.ts', '.web.js', '.js', '.jsx', '.json']
const imported = /(?:from|import|require\(|import\()\s*(['"])([^'"\n]+)\1/g

const chromiumPath = async () => {
  const names = await readdir('/chromium')
  const name = ['chrome-headless-shell', 'chrome', 'chromium'].find((each) => names.includes(each))
  if (!name) throw new Error('Chromium was not found.')
  return join('/chromium', name)
}

const say = (said: Said, body?: Buffer) =>
  new Promise<void>((done) => {
    process.stdout.write(`${JSON.stringify(said)}\n`)
    process.stdout.write(body ?? '', () => done())
  })

async function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 2, 2],
  })
  const [code] = (await once(child, 'close')) as [number | null]
  if (code !== 0) throw new Error(`${basename(command)} ended with ${code}.`)
}

async function sourceFiles(folder: string): Promise<string[]> {
  const found = await readdir(folder, { withFileTypes: true })
  const each = found.map(async (item) => {
    const path = join(folder, item.name)
    if (item.isDirectory()) return item.name === 'node_modules' ? [] : await sourceFiles(path)
    return item.isFile() ? [path] : []
  })
  return (await Promise.all(each)).flat()
}

async function packagesIn(files: string[]) {
  const named = files
    .filter((path) => basename(path) === 'package.json')
    .map(async (path) => {
      const { name, exports = {} } = JSON.parse(await readFile(path, 'utf8')) as {
        name?: string
        exports?: Record<string, unknown>
      }
      return { name, folder: dirname(path), exports }
    })
  return await Promise.all(named)
}

async function covering(root: string, { app, changed }: Job): Promise<Section[]> {
  const files = await sourceFiles(root)
  const known = new Set(files)
  const packages = await packagesIn(files)
  const fileAt = (path: string) =>
    [
      ...endings.map((ending) => path + ending),
      ...endings.map((ending) => `${path}/index${ending}`),
    ].find((each) => known.has(each))
  const resolved = (from: string, name: string) => {
    if (name.startsWith('.')) return fileAt(resolve(dirname(from), name))
    const owner = packages.find((each) => each.name && name.startsWith(`${each.name}/`))
    if (!owner) return undefined
    const path = `.${name.slice(owner.name!.length)}`
    for (const [key, target] of Object.entries(owner.exports)) {
      const [start, end] = key.split('*')
      if (typeof target !== 'string') continue
      if (key === path) return fileAt(join(owner.folder, target))
      if (end !== undefined && path.startsWith(start) && path.endsWith(end))
        return fileAt(
          join(
            owner.folder,
            target.replace('*', path.slice(start.length, path.length - end.length)),
          ),
        )
    }
    return undefined
  }
  const reads = new Map<string, Promise<string[]>>()
  const importsOf = (path: string) => {
    const read = async () => {
      if (!/\.[jt]sx?$/.test(path)) return []
      const text = await readFile(path, 'utf8')
      return [...text.matchAll(imported)].flatMap(([, , name]) => resolved(path, name) ?? [])
    }
    const reading = reads.get(path) ?? read()
    reads.set(path, reading)
    return reading
  }
  const touched = new Set(changed.map((path) => join(root, path)))
  const farOf = async (gallery: string) => {
    let level = [gallery]
    const seen = new Set(level)
    for (let far = 0; level.length; far++) {
      if (level.some((path) => touched.has(path))) return far
      const next = new Set((await Promise.all(level.map(importsOf))).flat())
      level = [...next].filter((path) => !seen.has(path))
      for (const path of level) seen.add(path)
    }
    return undefined
  }
  const galleries = files.filter(
    (path) => path.endsWith('.gallery.tsx') && !relative(join(root, app), path).startsWith('..'),
  )
  const sections = await Promise.all(
    galleries.map(async (path) => {
      const far = await farOf(path)
      if (far === undefined) return []
      const text = await readFile(path, 'utf8')
      const id = /\bid:\s*(['"])([\w.-]+)\1,?\s*slim:/.exec(text)?.[2]
      return [{ id: id ?? basename(path).split('.')[0], far }]
    }),
  )
  return sections.flat().toSorted((a, b) => a.far - b.far || (a.id < b.id ? -1 : 1))
}

async function build(root: string, app: string, out: string) {
  const folder = join(root, app)
  await run(
    process.execPath,
    [
      join(folder, 'node_modules/expo/bin/cli'),
      'export',
      '--platform',
      'web',
      '--output-dir',
      out,
      '--max-workers',
      '4',
    ],
    folder,
    {
      NODE_ENV: 'production',
      EXPO_PUBLIC_GALLERY: '1',
      EXPO_OFFLINE: '1',
      EXPO_NO_TELEMETRY: '1',
      EXPO_NO_DOTENV: '1',
    },
  )
  const load = createRequire(join(folder, 'package.json'))
  const express = load('express') as Express
  const { createRequestHandler } = load('expo-server/adapter/express') as {
    createRequestHandler: (options: { build: string }) => unknown
  }
  const site = express()
  site.use(express.static(join(out, 'client')))
  site.use(createRequestHandler({ build: join(out, 'server') }))
  const server = createServer(site).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

type Shot = { body: Buffer; cut: boolean } | undefined

async function capture(
  browser: Browser,
  origin: string,
  id: string,
  size: Size,
  largest: number,
  deviceScaleFactor = views[size].deviceScaleFactor,
): Promise<Shot> {
  const { width, height } = views[size]
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor,
    colorScheme: 'light',
    reducedMotion: 'reduce',
  })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(settleMs)
    await page.goto(`${origin}/_gallery?part=${encodeURIComponent(id)}`)
    await page.waitForFunction(() => '__gallery' in window)
    const section = page.locator(`[data-gallery-section=${JSON.stringify(id)}]`)
    if (!(await section.count())) return undefined
    const tallest = mostHigh / deviceScaleFactor
    await page.evaluate(async () => {
      await document.fonts.ready
      const images = Array.from(document.images, (image) => {
        image.loading = 'eager'
        return image.decode()
      })
      await Promise.allSettled(images)
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })
    await section.evaluate((element) => {
      for (let at = element.parentElement; at; at = at.parentElement) {
        at.scrollTop = 0
        at.style.setProperty('overflow', 'visible', 'important')
      }
    })
    const box = await section.boundingBox()
    if (!box?.width || !box.height) return undefined
    if (box.height > tallest && deviceScaleFactor > 1)
      return await capture(browser, origin, id, size, largest, 1)
    const body = await page.screenshot({
      animations: 'disabled',
      fullPage: true,
      clip: { ...box, height: Math.min(box.height, tallest) },
    })
    if (body.length > largest) {
      if (deviceScaleFactor > 1) return await capture(browser, origin, id, size, largest, 1)
      throw new Error(`Its picture is ${body.length} bytes, over ${largest}.`)
    }
    return { body, cut: box.height > tallest }
  } finally {
    await context.close()
  }
}

const firstDifferentRow = (page: Page, pictures: Buffer[]) =>
  page.evaluate(
    async ({ addresses, most }) => {
      const [before, after] = await Promise.all(
        addresses.map(async (address) => {
          const image = new Image()
          image.src = address
          await image.decode()
          const canvas = document.createElement('canvas')
          canvas.width = image.width
          canvas.height = image.height
          const context = canvas.getContext('2d')!
          context.drawImage(image, 0, 0)
          const { data } = context.getImageData(0, 0, image.width, image.height)
          return { width: image.width, height: image.height, data }
        }),
      )
      if (before.width !== after.width) return 0
      const { width } = after
      for (let row = 0; row < Math.min(before.height, after.height); row++) {
        let shifted = 0
        for (let at = row * width * 4; at < (row + 1) * width * 4; at++) {
          const by = Math.abs(before.data[at] - after.data[at])
          if (by > most.anyPixel) return row
          if (by > most.wholeRow) shifted++
        }
        if (shifted > width * most.rowShare) return row
      }
      return before.height === after.height ? null : Math.min(before.height, after.height)
    },
    {
      addresses: pictures.map((picture) => `data:image/png;base64,${picture.toString('base64')}`),
      most: rasterNoise,
    },
  )

async function draw(
  browser: Browser,
  sites: Partial<Record<Side, string>>,
  id: string,
  size: Size,
  largest: number,
) {
  const shots: Buffer[] = []
  for (const side of ['before', 'after'] as const) {
    const origin = sites[side]
    const shot = origin && (await capture(browser, origin, id, size, largest))
    if (!shot) continue
    shots.push(shot.body)
    await say(
      { kind: 'picture', id, side, size, bytes: shot.body.length, cut: shot.cut },
      shot.body,
    )
  }
  if (shots.length < 2) return
  const page = await browser.newPage()
  const row = shots[0].equals(shots[1]) ? null : await firstDifferentRow(page, shots)
  await page.close()
  await say({ kind: 'compared', id, size, row })
}

async function main() {
  const job = JSON.parse(await readFile(join(input, 'job.json'), 'utf8')) as Job
  const wanted: Side[] = job.before ? ['before', 'after'] : ['after']
  for (const side of wanted)
    await run('/usr/bin/tar', ['-xf', join(input, `${side}.tar`), '-C', join(work, side)], work)
  const sections = await covering(join(work, 'after'), job)
  const drawn = sections.slice(0, job.most)
  await say({
    kind: 'covered',
    ids: drawn.map(({ id }) => id),
    more: sections.length - drawn.length,
  })
  if (!drawn.length) return await say({ kind: 'done' })
  await say({ kind: 'step', step: 'building' })
  const built = async (side: Side) =>
    await build(join(work, side), job.app, join(work, `${side}-site`))
  const [after, before] = await Promise.all([
    built('after'),
    job.before
      ? built('before').catch((error: unknown) => console.error(`Before: ${String(error)}`))
      : undefined,
  ])
  if (job.before && !before) await say({ kind: 'noBefore' })
  await say({ kind: 'step', step: 'drawing' })
  const browser = await chromium.launch({
    executablePath: await chromiumPath(),
    args: ['--no-sandbox', '--disable-lcd-text'],
  })
  const shots = drawn
    .flatMap(({ id }) => (['phone', 'desktop'] as const).map((size) => ({ id, size })))
    .values()
  const lane = async () => {
    for (const { id, size } of shots)
      try {
        await draw(browser, { after, ...(before ? { before } : {}) }, id, size, job.largest)
      } catch (error) {
        console.error(`${id} on ${size}: ${String(error)}`)
      }
  }
  await Promise.all(Array.from({ length: atOnce }, lane))
  await browser.close()
  await say({ kind: 'done' })
}

await main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  },
)
