import { largestPicture, mostHigh, mostWide, sides, sizes } from './pictures-job.ts'
import type { Said, Side, Size } from './pictures-job.ts'
import { isObject } from './records.ts'

const linesPerPart = 6
const linesBeside = 5
const longestLine = 64 * 1024
const largestAnswer = 160 * 1024 * 1024
const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const ending = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])

export type Drawn = { id: string; side: Side; size: Size; cut: boolean; high: number; png: Buffer }
type Heard = Exclude<Said, { kind: 'picture' }> | ({ kind: 'picture' } & Drawn)

const refuse = (what: string) => new Error(`The unit gave ${what}, so nothing of it was kept.`)
const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w.-]{1,80}$/.test(value)
const isSide = (value: unknown): value is Side => sides.some((side) => side === value)
const isSize = (value: unknown): value is Size => sizes.some((size) => size === value)
const isCount = (value: unknown, most: number): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= most

export function pngHeight(png: Buffer) {
  const isPng =
    png.length > 57 &&
    png.subarray(0, 8).equals(signature) &&
    png.readUInt32BE(8) === 13 &&
    png.toString('latin1', 12, 16) === 'IHDR' &&
    png.subarray(-12).equals(ending)
  if (!isPng) throw refuse('something that is not a PNG')
  const [wide, high] = [png.readUInt32BE(16), png.readUInt32BE(20)]
  if (!wide || !high || wide > mostWide || high > mostHigh)
    throw refuse(`a picture of ${wide} by ${high}`)
  return high
}

function lineOf(line: string, asked: { most: number; ids: string[] }): Said {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch (error) {
    throw new Error(refuse('a line that is not JSON').message, { cause: error })
  }
  if (isObject(value)) {
    const { kind, id, side, size, bytes, cut, step, ids, more, row } = value
    const known = isId(id) && asked.ids.includes(id) && isSize(size)
    if (kind === 'done' || kind === 'noBefore') return { kind }
    if (kind === 'step' && (step === 'building' || step === 'drawing')) return { kind, step }
    if (
      kind === 'covered' &&
      !asked.ids.length &&
      Array.isArray(ids) &&
      ids.length <= asked.most &&
      ids.every(isId) &&
      isCount(more, 10_000)
    )
      return { kind, ids: [...new Set(ids)], more }
    if (kind === 'picture' && known && isSide(side) && isCount(bytes, largestPicture))
      return { kind, id, side, size, bytes, cut: cut === true }
    if (kind === 'compared' && known && (row === null || isCount(row, mostHigh)))
      return { kind, id, size, row }
  }
  throw refuse('a line it was not asked for')
}

export async function* saidBy(output: AsyncIterable<Buffer>, most: number): AsyncGenerator<Heard> {
  const parts = output[Symbol.asyncIterator]()
  const asked = { most, ids: [] as string[] }
  const seen = new Set<string>()
  let held: Buffer[] = []
  let length = 0
  let total = 0
  let lines = 0
  const more = async () => {
    const { done, value } = await parts.next()
    if (done) return false
    total += value.length
    if (total > largestAnswer) throw refuse('too much')
    held.push(value)
    length += value.length
    return true
  }
  const hold = async (bytes: number): Promise<boolean> => {
    for (;;) {
      if (length >= bytes) return true
      if (!(await more())) return false
    }
  }
  const take = (bytes: number) => {
    const all = Buffer.concat(held)
    held = [all.subarray(bytes)]
    length = all.length - bytes
    return all.subarray(0, bytes)
  }
  try {
    for (;;) {
      let end = Buffer.concat(held).indexOf(10)
      while (end < 0) {
        if (length > longestLine) throw refuse('a line that is too long')
        if (!(await more())) {
          if (length) throw refuse('half a line')
          return
        }
        end = Buffer.concat(held).indexOf(10)
      }
      if (++lines > most * linesPerPart + linesBeside) throw refuse('too many lines')
      const said = lineOf(take(end + 1).toString(), asked)
      if (said.kind === 'covered') asked.ids = said.ids
      if (said.kind !== 'picture') {
        yield said
        continue
      }
      const { bytes, ...about } = said
      const key = JSON.stringify([about.id, about.side, about.size])
      if (seen.has(key)) throw refuse('the same picture twice')
      seen.add(key)
      if (!(await hold(bytes))) throw refuse('half a picture')
      const png = Buffer.from(take(bytes))
      yield { ...about, high: pngHeight(png), png }
    }
  } finally {
    await parts.return?.()
  }
}
