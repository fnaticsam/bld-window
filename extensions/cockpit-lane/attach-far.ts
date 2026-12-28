import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { errnoCode } from '../../lib/errors.shared.ts'
import { spawn } from '../../lib/spawn.ts'
import { sshReadOptions } from '../../lib/ssh.ts'
import { keptMs } from './attach.shared.ts'
import { leastFree } from './attach-kept.ts'
import { parseLine, stringOf } from './records.ts'

export type FarRun = (
  host: string,
  command: string,
  input: Readable,
  timeoutMs: number,
) => Promise<string>
export type FarFile = { id: string; size: number; path: string }

const program = new URL('./attach-far.py', import.meta.url)
const answerMs = 60_000
const slowestBytesPerMs = 500
const largestAnswer = 64 * 1024

export const overSsh: FarRun = (host, command, input, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn('ssh', [...sshReadOptions(host), '--', host, command], {
      stdio: ['pipe', 'pipe', 'ignore'],
      signal: AbortSignal.timeout(timeoutMs),
      killSignal: 'SIGKILL',
    })
    let said = ''
    child.stdout.on('data', (part: Buffer) => {
      said += part.toString()
      if (said.length > largestAnswer) child.kill('SIGKILL')
    })
    child.stdin.on('error', (error) => {
      const stoppedReading = ['EPIPE', 'ECONNRESET'].includes(errnoCode(error) ?? '')
      if (!stoppedReading) reject(error)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      input.destroy()
      if (code === 0) resolve(said)
      else reject(new Error('ssh failed'))
    })
    input.on('error', (error) => {
      child.kill('SIGKILL')
      reject(error)
    })
    input.pipe(child.stdin)
  })

const reasons: Record<string, (host: string) => string> = {
  disk: (host) => `${host} is low on disk space.`,
  folder: (host) =>
    `~/.local/state/cockpit-files on ${host} must be a real folder that only its user can open.`,
}

async function* contentsOf(source: Buffer, files: FarFile[]): AsyncGenerator<Buffer> {
  yield source
  for (const { path } of files) yield* createReadStream(path) as AsyncIterable<Buffer>
}

export async function copyTo(
  host: string,
  files: FarFile[],
  run: FarRun = overSsh,
): Promise<string[]> {
  if (!/^[a-z0-9][a-z0-9.-]{0,62}$/.test(host)) throw new Error(`${host} is not a host name.`)
  const source = await readFile(program)
  const ask = {
    files: files.map(({ id, size }) => ({ id, size })),
    keptMs,
    leastFree,
  }
  const argument = Buffer.from(JSON.stringify(ask)).toString('base64').replaceAll('+', '-')
  const start = 'import sys;exec(sys.stdin.buffer.read(int(sys.argv[1])))'
  const failed = `The files could not be copied to ${host}. Try again when it answers.`
  let output: string
  try {
    output = await run(
      host,
      `python3 -I -c '${start}' ${source.length} ${argument.replaceAll('/', '_')}`,
      Readable.from(contentsOf(source, files)),
      answerMs + Math.ceil(files.reduce((sum, { size }) => sum + size, 0) / slowestBytesPerMs),
    )
  } catch (error) {
    throw new Error(failed, { cause: error })
  }
  const answer = parseLine({ at: 0, text: output })
  if (answer?.state === 'refused')
    throw new Error(reasons[stringOf(answer.reason) ?? '']?.(host) ?? failed)
  const paths = Array.isArray(answer?.paths) ? answer.paths : []
  return files.map(({ id }, index) => {
    const path: unknown = paths[index]
    if (typeof path !== 'string' || !/^\/[\w./-]+$/.test(path) || !path.endsWith(`/${id}`))
      throw new Error(failed)
    return path
  })
}
