import { once } from 'node:events'
import { buffer } from 'node:stream/consumers'
import { spawn } from '../../lib/spawn.ts'
import type { PlaceSetting } from '../cockpit/api.ts'

const ownIcons = [
  '.ultimate/icon.svg',
  'app/icon.svg',
  'public/favicon.svg',
  'web/public/favicon.svg',
  'icon.svg',
  'logo/mark.svg',
  'apps/app/assets/icon.png',
  'apps/mobile/assets/icon.png',
  'mobile/assets/icon.png',
  'public/apple-touch-icon.png',
  'public/icons/icon-192x192.png',
]
const largest = 64 * 1024
const keptMs = 10 * 60_000
const commonEnv = { GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' }

async function git(repo: string, args: string[]) {
  const child = spawn('git', ['--literal-pathspecs', ...args], {
    cwd: repo,
    env: { ...process.env, ...commonEnv },
    stdio: ['ignore', 'pipe', 'ignore'],
    signal: AbortSignal.timeout(5000),
  })
  const [out, [code]] = await Promise.all([buffer(child.stdout), once(child, 'close')])
  if (code !== 0) throw new Error(`git ${args[0]} failed. Run it in ${repo} to see why.`)
  return out
}

export async function iconOf(repo: string): Promise<string | undefined> {
  const listed = (await git(repo, ['ls-tree', '-l', '-z', 'HEAD', '--', ...ownIcons])).toString()
  const files = new Map(
    listed.split('\0').flatMap((line) => {
      const [, oid, size, path] = /^100\d+ blob ([0-9a-f]+) +(\d+)\t(.+)$/.exec(line) ?? []
      return path && Number(size) <= largest ? [[path, oid] as const] : []
    }),
  )
  const path = ownIcons.find((name) => files.has(name))
  if (!path) return undefined
  const data = await git(repo, ['cat-file', 'blob', files.get(path)!])
  return `data:image/${path.endsWith('.svg') ? 'svg+xml' : 'png'};base64,${data.toString('base64')}`
}

export function repositoryIcons(now: () => number = Date.now) {
  const kept = new Map<string, { at: number; icon: Promise<string | undefined> }>()
  const read = (repo: string) => {
    const known = kept.get(repo)
    if (known && now() - known.at < keptMs) return known.icon
    const icon = iconOf(repo).catch((error: unknown) => {
      console.warn(
        `Cockpit: the icon in ${repo} was not read, so its set one shows:`,
        error instanceof Error ? error.message : error,
      )
      return undefined
    })
    kept.set(repo, { at: now(), icon })
    return icon
  }
  return async (set: Map<string, string>, places: PlaceSetting[]): Promise<Map<string, string>> => {
    const own = await Promise.all(
      places.map(async ({ id, repo }) => [id, repo && (await read(repo))] as const),
    )
    return new Map([...set, ...own.flatMap(([id, icon]) => (icon ? [[id, icon] as const] : []))])
  }
}
