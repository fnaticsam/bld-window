import { spawn } from 'node:child_process'
import { deadline } from './timers.shared.ts'

type Stopped = 'took too long' | 'answered too much' | 'could not be asked'
export type DirectRun =
  | { code: number | null; stdout: string; stderr?: string }
  | { stopped: Stopped }

const longestStderr = 4096

export const runDirectChild = (
  command: string,
  args: string[],
  {
    input = '',
    timeoutMs,
    maxBytes,
    readsStderr = false,
  }: { input?: string; timeoutMs: number; maxBytes: number; readsStderr?: boolean },
): Promise<DirectRun> =>
  new Promise((resolve, rejectNeverStarted) => {
    const child = readsStderr
      ? spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] })
      : spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] })
    const chunks: Buffer[] = []
    let stderr = ''
    let size = 0
    const stop = (why: Stopped) => {
      if (child.pid === undefined) return
      cancel()
      child.kill('SIGKILL')
      child.stdout.destroy()
      child.stderr?.destroy()
      resolve({ stopped: why })
    }
    const cancel = deadline(timeoutMs, () => stop('took too long'))
    child.stdin.on('error', (error) => {
      if (!('code' in error) || error.code !== 'EPIPE') stop('could not be asked')
    })
    child.stdin.end(input)
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < longestStderr) stderr += chunk.toString('utf8').slice(0, longestStderr)
    })
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) stop('answered too much')
      else chunks.push(chunk)
    })
    child.once('error', (error) => {
      cancel()
      rejectNeverStarted(error)
    })
    child.once('close', (code) => {
      cancel()
      resolve({ code, stdout: Buffer.concat(chunks).toString('utf8'), stderr })
    })
  })
