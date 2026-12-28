import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { projectHome } from '../../lib/project-paths.ts'
import { projectSettings } from '../../lib/project-setup.ts'
import { spawn } from '../../lib/spawn.ts'
import { galleryOf } from './gallery.ts'
import { largePhotos, openPage } from './page.ts'
import type { Checked } from './page.ts'
import { blankExit, finishedPictures, photoCopies, savePicture } from './pictures.ts'
import type { CopySize } from './pictures.ts'

const atOnce = 3
const seconds = 30
const caps = [
  `RuntimeMaxSec=${seconds}`,
  'TimeoutStopSec=2',
  'MemoryMax=2G',
  'MemorySwapMax=0',
  'OOMPolicy=kill',
  'TasksMax=300',
  'RestrictAddressFamilies=AF_UNIX AF_NETLINK',
]

type SavedPage = Extract<Checked, { state: 'saved' }>
type Settings = { catalogue?: string; prototypeRepos?: {}; places?: { repo?: string }[] }

async function run(script: string, input: string, ...args: string[]) {
  const scratch = await mkdtemp(join(tmpdir(), 'cockpit-picture-'))
  try {
    return await inUnit(script, input, args, scratch)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

function inUnit(script: string, input: string, args: string[], scratch: string) {
  return new Promise<{ code: number | null; out: Buffer; err: string }>((resolve, reject) => {
    const child = spawn('systemd-run', [
      '--user',
      '--wait',
      '--pipe',
      '--collect',
      `--setenv=TMPDIR=${scratch}`,
      ...caps.flatMap((cap) => ['-p', cap]),
      process.execPath,
      fileURLToPath(new URL(script, import.meta.url)),
      ...args,
    ])
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (data: Buffer) => out.push(data))
    child.stderr.on('data', (data: Buffer) => err.push(data))
    child.stdin.on('error', (error) => err.push(Buffer.from(error.message)))
    child.on('error', reject)
    child.on('close', (code) =>
      resolve({ code, out: Buffer.concat(out), err: Buffer.concat(err).toString() }),
    )
    child.stdin.end(input)
  })
}

function reasonOf(code: number | null, err: string) {
  const result = /Finished with result: ([\w-]+)/.exec(err)?.[1]
  if (result === 'timeout') return `it was not drawn within ${seconds} seconds`
  if (result === 'oom-kill') return 'it needed more than 2 GB of memory'
  const lines = err.split('\n').filter((line) => line.trim() && !line.startsWith('Running as unit'))
  return lines.slice(0, 3).join(' ').trim() || `it ended with ${code}`
}

async function shrink(page: SavedPage, size: CopySize, home: string, chromium: string) {
  const copies = photoCopies(home, size)
  const made = await copies.names()
  const photos = await largePhotos(page, (oid) => made.has(oid))
  const oids = Object.keys(photos)
  if (!oids.length) return
  const { code, out, err } = await run('shrink-photos.ts', JSON.stringify(photos), chromium, size)
  if (code !== 0) throw new Error(reasonOf(code, err))
  const smaller = JSON.parse(out.toString()) as Record<string, string>
  for (const oid of oids) {
    const worth = smaller[oid].length < photos[oid].length * 0.9
    await copies.save(oid, worth ? Buffer.from(smaller[oid], 'base64') : '')
  }
}

async function draw(page: SavedPage, home: string, chromium: string): Promise<'drawn' | 'blank'> {
  const opened = await openPage(page, photoCopies(home, 'desktop').read)
  if (opened.state === 'missing') throw new Error(opened.reason)
  const { code, out, err } = await run('draw-page.ts', opened.html, chromium)
  if (code !== blankExit && (code !== 0 || !out.length)) throw new Error(reasonOf(code, err))
  await savePicture(home, page.picture, code === blankExit ? 'blank' : out)
  return code === blankExit ? 'blank' : 'drawn'
}

async function main() {
  const chromium = process.env.ULTIMATE_CHROMIUM
  if (!chromium) throw new Error('Set ULTIMATE_CHROMIUM to the Chromium that draws the pictures.')
  if (!process.argv[2]) throw new Error('Usage: node extensions/cockpit-design/draw.ts <project>')
  const userHome = process.env.ULTIMATE_USER_HOME ?? homedir()
  const project = await realpath(process.argv[2])
  const home = process.env.ULTIMATE_HOME ?? projectHome(project, userHome)
  const { cockpit } = await projectSettings(project, userHome, console.error)
  const { catalogue, prototypeRepos, places = [] } = (cockpit ?? {}) as Settings
  const gallery = await galleryOf(catalogue, prototypeRepos, places)
  if ('reason' in gallery) throw new Error(gallery.reason)
  const pages = new Map(
    gallery.entries
      .flatMap(({ located }) => located)
      .filter((page) => page.state === 'saved')
      .map((page) => [page.picture, page]),
  )
  const counts = { drawn: 0, blank: 0, failed: 0 }
  const each = async (list: SavedPage[], what: string, job: (page: SavedPage) => Promise<void>) => {
    const work = list.values()
    const lane = async () => {
      for (const page of work)
        try {
          await job(page)
        } catch (error) {
          counts.failed++
          console.error(`${what}: ${page.from}: ${(error as Error).message}`)
        }
    }
    await Promise.all(Array.from({ length: atOnce }, lane))
  }
  await each([...pages.values()], 'Photos not made smaller', async (page) => {
    await shrink(page, 'desktop', home, chromium)
    await shrink(page, 'phone', home, chromium)
  })
  const finished = await finishedPictures(home)
  const waiting = [...pages.values()].filter((page) => !finished.has(page.picture))
  await each(waiting, 'Not drawn', async (page) => {
    const result = await draw(page, home, chromium)
    counts[result]++
    if (result === 'blank') console.log(`Blank: ${page.from}`)
  })
  console.log(
    `${pages.size} pages: ${pages.size - waiting.length} already done, ${counts.drawn} drawn, ${counts.blank} blank, ${counts.failed} failed.`,
  )
  if (counts.failed) process.exitCode = 1
}

if (import.meta.main)
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
