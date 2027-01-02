import { mapClaude } from './claude.ts'
import { mapCodex } from './codex.ts'
import { linesOf } from './files.ts'
import { answersIn, isMessage } from './messages.shared.ts'
import { lineOf } from './line.ts'
import { entryWriter } from './records.ts'
import type { Range, Slice } from './files.ts'
import type { Line, Mapped } from './records.ts'
import type { RemoteRead } from './remote.ts'

const shortestRead = 512 * 1024
const longRead = 2 * 1024 * 1024
export const longestRead = 8 * 1024 * 1024
const fewEntries = 20
const fewestEntries = 5
export const mostEntries = 100

const tooLarge = 'It is too large to show here.'

function withoutLines({ start, bytes }: Slice): Mapped {
  const firstEnd = bytes.indexOf(10) + 1
  const isTooLarge = firstEnd > 0 && firstEnd === bytes.length
  const writer = entryWriter()
  writer.at(start, {})
  if (isTooLarge) writer.note(tooLarge)
  return { entries: writer.entries, startsAt: isTooLarge ? start : start + firstEnd, skipped: 0 }
}

function mapSlice(
  lead: 'claude' | 'codex',
  slice: Slice,
  { assignment, isLongest }: { assignment?: string; isLongest: boolean },
) {
  const lines = linesOf(slice)
  const isCut = slice.start > 0
  if (isCut && isLongest && !lines.length) return { lines, mapped: withoutLines(slice) }
  const map = (cutStart: boolean) =>
    lead === 'codex' ? mapCodex(lines, { assignment }) : mapClaude(lines, { cutStart, assignment })
  const mapped = map(isCut)
  const isAllLeftOut = isLongest && mapped.startsAt === undefined
  return { lines, mapped: isAllLeftOut ? map(false) : mapped }
}

export function lastPage(lines: Pick<Line, 'at'>[], mapped: Mapped, sliceStart: number) {
  const { entries, startsAt = sliceStart } = mapped
  const cutAt = entries.length > mostEntries ? entries[entries.length - mostEntries].id : undefined
  const start = cutAt === undefined ? startsAt : lines.findLast((line) => line.at < cutAt)!.at
  return {
    entries: entries.filter((entry) => entry.id > start),
    before: start > 0 ? String(start) : undefined,
    skipped: mapped.skipped,
    busy: mapped.busy,
    asking: mapped.asking,
    failedAt: mapped.failedAt,
    answers: mapped.answers ?? answersIn(entries),
    line: lineOf(entries, mapped.latest),
  }
}

const saidRecords = ['"type":"message"', '"name":"send_message_to_user_async"']
const searchedAtOnce = 4 * 1024 * 1024
const longestSearch = 64 * 1024 * 1024

export async function lastMessage(
  read: (range: Range) => Promise<RemoteRead>,
  { before, assignment }: { before: number; assignment?: string },
) {
  const tail: Buffer[] = []
  for (let end = before; end > 0 && before - end < longestSearch;) {
    const got = await read({ before: end, length: searchedAtOnce })
    if (got.state !== 'read') return undefined
    const { start, bytes: chunk } = got.slice
    const first = start > 0 ? chunk.indexOf(10) + 1 : 0
    end = start
    if (start && !first) {
      tail.unshift(chunk)
      continue
    }
    const bytes = tail.length ? Buffer.concat([chunk, ...tail]) : chunk
    tail.length = 0
    if (first) tail.push(chunk.subarray(0, first))
    const latest = saidRecords.map((record) => bytes.lastIndexOf(record))
    for (;;) {
      const found = Math.max(...latest)
      if (found < first) break
      const from = found > 0 ? bytes.lastIndexOf(10, found) + 1 : 0
      const close = bytes.indexOf(10, found)
      const text = bytes.toString('utf8', from, close < 0 ? bytes.length : close)
      const said = mapCodex([{ at: start + from, text }], { assignment }).entries.find(isMessage)
      if (said) return said
      saidRecords.forEach((record, index) => {
        if (latest[index] >= from)
          latest[index] = from > 0 ? bytes.lastIndexOf(record, from - 1) : -1
      })
    }
  }
  return undefined
}

export async function readPage(
  lead: 'claude' | 'codex',
  read: (range: Range) => Promise<RemoteRead>,
  { before, assignment, isFar }: { before?: number; assignment?: string; isFar?: boolean },
) {
  const growsToMessage = lead === 'claude'
  for (let length = isFar && growsToMessage ? longRead : shortestRead; ; length *= 4) {
    const got = await read({ before, length })
    if (got.state !== 'read') return got
    const { slice } = got
    const isLongest = length >= longestRead
    const { lines, mapped } = mapSlice(lead, slice, { assignment, isLongest })
    const found = mapped.entries.length
    const said = mapped.entries.findLast(isMessage)
    const hasEnough = found >= fewEntries || (found >= fewestEntries && length >= longRead)
    if (slice.start === 0 || (hasEnough && (said || !growsToMessage)) || isLongest)
      return { ...got, page: lastPage(lines, mapped, slice.start), said }
  }
}
