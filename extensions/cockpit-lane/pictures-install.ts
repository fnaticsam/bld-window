import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { exec } from '../../lib/exec.ts'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'

const installsKept = 3
const freeDiskGb = 10
const lockfile = 'pnpm-lock.yaml'
const needed = /(?:^|\/)package\.json$|^pnpm-lock\.yaml$|^pnpm-workspace\.yaml$|^patches\//

const [repo, landed, installs] = process.argv.slice(2)
if (!repo || !landed || !installs?.startsWith('/'))
  throw new Error('Give the repository, its landed commit (origin/main) and an absolute folder.')

const read = async (...args: string[]) =>
  (await exec('git', args, { cwd: repo, maxBuffer: 64 * 1024 * 1024 })).stdout
const readLine = async (...args: string[]) => (await read(...args)).trim()

async function removeReadOnly(folder: string) {
  await exec('find', [folder, '-type', 'd', '-exec', 'chmod', 'u+w', '{}', '+'])
  await rm(folder, { recursive: true })
}

async function removeOld() {
  const names = (await readdir(installs)).filter((name) => /^[0-9a-f]{40,64}$/.test(name))
  const aged = await Promise.all(
    names.map(async (name) => ({ name, at: (await stat(join(installs, name))).mtimeMs })),
  )
  for (const { name } of aged.toSorted((a, b) => b.at - a.at).slice(installsKept))
    await removeReadOnly(join(installs, name))
}

async function install(commit: string, lock: string) {
  const { bavail, bsize } = await statfs(installs)
  if (bavail * bsize < freeDiskGb * 1024 ** 3)
    throw new Error(`Free some disk space first: an install needs ${freeDiskGb} GB free.`)
  const work = await mkdtemp(join(installs, 'new-'))
  try {
    const [fresh, home, store] = ['install', 'home', 'store'].map((name) => join(work, name))
    await Promise.all([mkdir(fresh), mkdir(home)])
    const paths = (await read('ls-tree', '-r', '--name-only', '-z', commit)).split('\0')
    for (const path of paths.filter((each) => needed.test(each))) {
      await mkdir(dirname(join(fresh, path)), { recursive: true })
      await writeFile(join(fresh, path), await read('cat-file', 'blob', `${commit}:${path}`))
    }
    await exec(
      'corepack',
      [
        'pnpm',
        'install',
        '--frozen-lockfile',
        '--ignore-scripts',
        '--ignore-pnpmfile',
        '--package-import-method=hardlink',
        `--store-dir=${store}`,
        '--config.enableGlobalVirtualStore=false',
      ],
      {
        cwd: fresh,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          CI: '1',
          COREPACK_HOME: process.env.COREPACK_HOME ?? join(homedir(), '.cache/node/corepack'),
          COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
        },
        maxBuffer: 64 * 1024 * 1024,
      },
    )
    const installed = await readFile(join(fresh, 'node_modules/.pnpm/lock.yaml'))
    if (!installed.equals(await readFile(join(fresh, lockfile))))
      throw new Error('pnpm installed another lockfile than the landed one. Nothing was kept.')
    await writeFile(join(fresh, 'installed.json'), JSON.stringify({ lock, commit }))
    await exec('chmod', ['-R', 'a-w', fresh])
    await chmod(fresh, 0o755)
    await rename(fresh, join(installs, lock))
    await chmod(join(installs, lock), 0o555)
  } finally {
    await removeReadOnly(work)
  }
}

await mkdir(installs, { recursive: true, mode: 0o700 })
const commit = await readLine('rev-parse', '--verify', `${landed}^{commit}`)
const lock = await readLine('rev-parse', '--verify', `${commit}:${lockfile}`)
const there = await stat(join(installs, lock)).catch(ignoring(isMissing))
if (!there) {
  await install(commit, lock)
  await removeOld()
}
console.log(`${join(installs, lock)} ${there ? 'was there already' : 'is new'}, for ${commit}`)
