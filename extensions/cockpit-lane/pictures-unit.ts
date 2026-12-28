import { lstat, readdir, realpath } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import type { Side } from './pictures-job.ts'

export const unitSeconds = 300
export const unitMemoryGb = 10

const inside = 'pictures-inside.ts'
const limits = [
  `RuntimeMaxSec=${unitSeconds}`,
  'TimeoutStopSec=2',
  `MemoryMax=${unitMemoryGb}G`,
  'MemorySwapMax=0',
  'OOMPolicy=kill',
  'TasksMax=800',
  'CPUQuota=800%',
  'CPUWeight=20',
  'LimitCORE=0',
  'NoNewPrivileges=yes',
  'LockPersonality=yes',
  'RestrictRealtime=yes',
  'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK',
  'SystemCallArchitectures=native',
  'SystemCallFilter=~@keyring @clock @cpu-emulation @module @obsolete @raw-io @reboot @swap bpf perf_event_open ptrace userfaultfd io_uring_setup',
  'SystemCallErrorNumber=EPERM',
]

export async function modulesIn(install: string) {
  const root = await realpath(install)
  const found: string[] = []
  const look = async (folder: string, deeper: number): Promise<void> => {
    const modules = join(folder, 'node_modules')
    const there = await lstat(modules).catch(ignoring(isMissing))
    if (there && !there.isDirectory())
      throw new Error(`${modules} is a link. Name an install with real folders.`)
    if (there) found.push(relative(root, modules))
    if (!deeper) return
    const names = await readdir(folder, { withFileTypes: true })
    await Promise.all(
      names
        .filter((item) => item.isDirectory() && !/^\.|^node_modules$/.test(item.name))
        .map((item) => look(join(folder, item.name), deeper - 1)),
    )
  }
  await look(root, 2)
  return { root, folders: found.toSorted() }
}

export type Unit = {
  name: string
  input: string
  sides: readonly Side[]
  install: Awaited<ReturnType<typeof modulesIn>>
  chromium: string
  playwright: string
  program?: string[]
}

export function unitCommand({ name, input, sides, install, chromium, playwright, program }: Unit) {
  const script = fileURLToPath(new URL(inside, import.meta.url))
  const mount = (from: string, to: string) => ['--ro-bind', from, to]
  return [
    '--user',
    '--wait',
    '--pipe',
    '--collect',
    `--unit=${name}`,
    ...limits.flatMap((limit) => ['-p', limit]),
    '/usr/bin/env',
    '-i',
    '/usr/bin/bwrap',
    '--unshare-all',
    '--unshare-user',
    '--disable-userns',
    '--die-with-parent',
    '--new-session',
    '--cap-drop',
    'ALL',
    ...mount('/usr', '/usr'),
    '--symlink',
    'usr/bin',
    '/bin',
    '--symlink',
    'usr/lib',
    '/lib',
    '--symlink',
    'usr/lib64',
    '/lib64',
    ...mount('/etc/fonts', '/etc/fonts'),
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--size',
    String(1024 ** 3),
    '--tmpfs',
    '/dev/shm',
    '--size',
    String(1024 ** 3),
    '--tmpfs',
    '/tmp',
    '--size',
    String(4 * 1024 ** 3),
    '--tmpfs',
    '/work',
    ...mount(input, '/in'),
    ...mount(process.execPath, '/node/node'),
    ...mount(dirname(chromium), '/chromium'),
    ...mount(script, `/draw/${inside}`),
    ...mount(playwright, '/draw/node_modules/playwright-core'),
    ...sides.flatMap((side) => [
      '--dir',
      `/work/${side}`,
      ...install.folders.flatMap((folder) =>
        mount(join(install.root, folder), join('/work', side, folder)),
      ),
    ]),
    '--remount-ro',
    '/dev',
    '--remount-ro',
    '/',
    '--setenv',
    'PATH',
    '/node:/usr/bin',
    '--setenv',
    'HOME',
    '/tmp',
    '--setenv',
    'TMPDIR',
    '/tmp',
    '--chdir',
    '/work',
    ...(program ?? ['/node/node', `/draw/${inside}`]),
  ]
}
