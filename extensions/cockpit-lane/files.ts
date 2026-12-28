import type { FileHandle } from 'node:fs/promises'
import { open } from 'node:fs/promises'
import type { Line } from './records.ts'

export type Slice = { size: number; start: number; bytes: Buffer }
export type Range = { before?: number; after?: number; length: number }

export function rangeIn(size: number, { before, after, length }: Range) {
  const end = Math.min(before ?? size, size)
  const start = Math.max(0, end - length)
  return { start: after !== undefined && after >= start && after <= end ? after : start, end }
}

export async function readAll(file: FileHandle, start: number, end: number) {
  const bytes = Buffer.alloc(end - start)
  let filled = 0
  while (filled < bytes.length) {
    const { bytesRead } = await file.read(bytes, filled, bytes.length - filled, start + filled)
    if (!bytesRead) break
    filled += bytesRead
  }
  return bytes.subarray(0, filled)
}

export async function readSlice(path: string, range: Range): Promise<Slice> {
  await using file = await open(path, 'r')
  const { size } = await file.stat()
  const { start, end } = rangeIn(size, range)
  return { size, start, bytes: await readAll(file, start, end) }
}

export function linesOf({ start, bytes }: Pick<Slice, 'start' | 'bytes'>): Line[] {
  const lines: Line[] = []
  let from = start > 0 ? bytes.indexOf(10) + 1 : 0
  if (start > 0 && from === 0) return lines
  for (let end = bytes.indexOf(10, from); end >= 0; end = bytes.indexOf(10, from)) {
    if (end > from) lines.push({ at: start + from, text: bytes.toString('utf8', from, end) })
    from = end + 1
  }
  return lines
}
