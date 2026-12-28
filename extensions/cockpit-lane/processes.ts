import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  errnoCode,
  ignoring,
  isExitCode,
  isMissing,
  isNoProcess,
  isPermissionDenied,
} from '../../lib/errors.shared.ts'
import { exec } from '../../lib/exec.ts'

const isNotFolder = (error: unknown) => errnoCode(error) === 'ENOTDIR'
const isUnreadable = (error: unknown) => errnoCode(error) === 'EACCES'
export const gone = ignoring(isMissing, isNoProcess, isPermissionDenied, isNotFolder, isUnreadable)

export type Processes = {
  of: (pid: number) => Promise<{ parent: number; started: string } | undefined>
  tmuxSocket: (pid: number) => Promise<string | undefined>
}

export const linuxProcesses = (proc: string): Processes => ({
  async of(pid) {
    const line = await readFile(join(proc, String(pid), 'stat'), 'utf8').catch(gone)
    const fields = line?.slice(line.lastIndexOf(')') + 2).split(' ')
    return fields && { parent: Number(fields[1]), started: fields[19] }
  },
  async tmuxSocket(pid) {
    const environment = await readFile(join(proc, String(pid), 'environ'), 'latin1').catch(gone)
    const value = environment
      ?.split('\0')
      .find((item) => item.startsWith('TMUX='))
      ?.slice('TMUX='.length)
    return value?.split(',')[0]
  },
})

const noSuchProcess = isExitCode(1)
async function ps(args: string[]) {
  const env = { LC_ALL: 'C', TZ: 'UTC' }
  const run = await exec('/bin/ps', args, { env, timeout: 4000, maxBuffer: 8 * 1024 * 1024 }).catch(
    ignoring(noSuchProcess),
  )
  return run?.stdout ?? ''
}

export function macProcesses(run = ps): Processes {
  const read = async () => {
    const rows = (await run(['-axo', 'pid=,ppid=,stat=,lstart='])).split('\n').flatMap((line) => {
      const [, pid, parent, state, ...rest] =
        /^ *(\d+) +(\d+) +(\S+) +(\S+) +(\S+) +(\d+) +([\d:]+) +(\d{4}) *$/.exec(line) ?? []
      if (!pid || state.startsWith('Z')) return []
      return [[Number(pid), { parent: Number(parent), started: rest.join(' ') }] as const]
    })
    return new Map(rows)
  }
  let table: ReturnType<typeof read> | undefined
  return {
    of: async (pid) => (await (table ??= read())).get(pid),
    tmuxSocket: async () => undefined,
  }
}
