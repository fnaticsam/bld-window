import { parentPort, workerData } from 'node:worker_threads'
import { linksOf } from './page-links.ts'
import type { Links } from './page-links.ts'
import { safeMarkdown } from './safe-markdown.ts'

const { text, links } = workerData as { text: string; links: Links }
parentPort!.postMessage(safeMarkdown(text, linksOf(links)), [])
