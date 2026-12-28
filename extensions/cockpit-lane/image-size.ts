const longestSide = 12_000
const mostPixels = 40_000_000

type Size = { width: number; height: number }

const startOfFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc

function jpeg(data: Buffer): Size | undefined {
  for (let at = 2; at + 9 < data.length;) {
    if (data[at] !== 0xff) return undefined
    if (startOfFrame(data[at + 1]))
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) }
    at += 2 + Math.max(2, data.readUInt16BE(at + 2))
  }
  return undefined
}

function webp(data: Buffer): Size | undefined {
  const kind = data.toString('latin1', 12, 16)
  if (kind === 'VP8X')
    return { width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 }
  if (kind === 'VP8 ')
    return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff }
  if (kind !== 'VP8L') return undefined
  const bits = data.readUInt32LE(21)
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
}

export function typeOf(data: Buffer) {
  if (data.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png'
  if (data.toString('latin1', 0, 3) === '\xff\xd8\xff') return 'image/jpeg'
  if (/^GIF8[79]a$/.test(data.toString('latin1', 0, 6))) return 'image/gif'
  return data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP'
    ? 'image/webp'
    : undefined
}

const png = (data: Buffer) => ({ width: data.readUInt32BE(16), height: data.readUInt32BE(20) })
const gif = (data: Buffer) => ({ width: data.readUInt16LE(6), height: data.readUInt16LE(8) })
const readers = { 'image/png': png, 'image/jpeg': jpeg, 'image/webp': webp, 'image/gif': gif }

export function sizeOf(data: Buffer): (Size & { mimeType: string }) | undefined {
  const mimeType = data.length < 32 ? undefined : typeOf(data)
  const known = mimeType && readers[mimeType](data)
  return mimeType &&
    known?.width &&
    known.height &&
    Math.max(known.width, known.height) <= longestSide &&
    known.width * known.height <= mostPixels
    ? { mimeType, width: known.width, height: known.height }
    : undefined
}
