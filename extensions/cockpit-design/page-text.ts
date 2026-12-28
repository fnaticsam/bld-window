import { Worker } from 'node:worker_threads'
import { hidden, hideSecrets } from '../../lib/hide-secrets.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import type { Links } from './page-links.ts'

const longestWorkMs = 2000
const mostWorkers = 2
let working = 0
const waiting: (() => void)[] = []

async function inTurn<T>(work: () => Promise<T>) {
  if (working < mostWorkers) working++
  else await new Promise<void>((resolve) => waiting.push(resolve))
  try {
    return await work()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else working--
  }
}
const keyEnd = /-----END (?:[A-Z0-9]{1,20} ){0,4}PRIVATE KEY(?: BLOCK)?-----/
const keyLine = /^[ \t>]{0,8}(?=[a-z0-9+/]*[A-Z])[A-Za-z0-9+/]{60,80}={0,2}[ \t]{0,8}$/

export function hideInPart(text: string) {
  const lines = hideSecrets(text).split('\n')
  for (let end = lines.findIndex((line) => keyEnd.test(line)); end >= 0 && lines[end]; end--)
    lines[end] = hidden
  return lines.map((line) => (keyLine.test(line) ? hidden : line)).join('\n')
}

export const shownText = (text: string, links: Links, limitMs = longestWorkMs) =>
  inTurn(() => textFromWorker(text, links, limitMs))

async function textFromWorker(text: string, links: Links, limitMs: number) {
  const worker = new Worker(new URL('./page-text-worker.ts', import.meta.url), {
    workerData: { text, links },
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 128 },
  })
  const { promise, resolve } = Promise.withResolvers<string | undefined>()
  worker.once('message', resolve)
  worker.once('error', () => resolve(undefined))
  worker.once('exit', () => resolve(undefined))
  const cancel = deadline(limitMs, () => resolve(undefined))
  const markdown = await promise
  cancel()
  await worker.terminate()
  return markdown === undefined
    ? { markdown: text, plain: 'This part is shown as plain text: its Markdown is too complex.' }
    : { markdown, plain: null }
}
