import { isPicture, largestPicture, longestSide } from './attach.shared.ts'
import type { Extension } from './attach.shared.ts'

const takes =
  'Pictures, video, PDF and plain text attach. Archives, web pages, SVG and programs do not.'
const pngStart = Buffer.from('89504e470d0a1a0a', 'hex')
const webmStart = Buffer.from('1a45dfa3', 'hex')
const endOfJpeg = Buffer.from([0xff, 0xd9])
const drawnPngChunks = new Set(
  'IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP sBIT bKGD pHYs'.split(' '),
)
const notUtf8 = 'This text is not UTF-8. Save it as UTF-8, then attach it again.'
const notPlain = 'It has control characters in it, so it is not plain text.'
const refusedNames = /\.(?:html?|xhtml|svg|xml|sh|command|bat|cmd|ps1|vbs)$/i
const textNames = /\.(md|csv|json|log|txt)$/i
const controls = /(?![\t\n\f\r])\p{Cc}/u
const photoBrands = /^(?:hei[cfmsx]|hev[cmsx]|mif1|msf1|avi[fs])$/
const terminalColour = '\u001b'
const runs = /^\s*(?:#!|<(?:!doctype|html|head|body|script|svg|\?xml)\b)/i

type Picture = { bytes: Buffer; width: number; height: number }

function drawnJpegPart(marker: number, bytes: Buffer, at: number, end: number) {
  const isAdobe =
    marker === 0xee && end >= at + 16 && bytes.toString('latin1', at + 4, at + 9) === 'Adobe'
  if (isAdobe) {
    const colours = Math.min(bytes[at + 15], 2)
    return Buffer.from([0xff, 0xee, 0, 14, ...Buffer.from('Adobe'), 0, 100, 0, 0, 0, 0, colours])
  }
  const isDrawn =
    (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc8) || [0xda, 0xdb, 0xdd].includes(marker)
  return isDrawn ? bytes.subarray(at, end) : undefined
}

function jpegOnly(bytes: Buffer): Picture | undefined {
  const kept: Buffer[] = [bytes.subarray(0, 2)]
  let size: { width: number; height: number } | undefined
  let drawn = false
  for (let at = 2; at + 2 <= bytes.length;) {
    if (bytes[at] !== 0xff) return undefined
    const marker = bytes[at + 1]
    if (marker === 0xff) {
      at++
      continue
    }
    if (marker === 0xd9)
      return size && drawn ? { ...size, bytes: Buffer.concat([...kept, endOfJpeg]) } : undefined
    if (at + 4 > bytes.length) return undefined
    const length = bytes.readUInt16BE(at + 2)
    let end = at + 2 + length
    if (length < 2 || end > bytes.length) return undefined
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (isFrame) {
      if (length < 7 || size) return undefined
      size = { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) }
    }
    if (marker === 0xda) {
      drawn = true
      for (; end + 1 < bytes.length; end++) {
        const next = bytes[end + 1]
        const isData = next === 0 || next === 0xff || (next >= 0xd0 && next <= 0xd7)
        if (bytes[end] === 0xff && !isData) break
      }
    }
    const part = drawnJpegPart(marker, bytes, at, end)
    if (part) kept.push(part)
    at = end
  }
  return undefined
}

function pngOnly(bytes: Buffer): Picture | undefined {
  const kept: Buffer[] = [pngStart]
  let size: { width: number; height: number } | undefined
  for (let at = pngStart.length; at + 12 <= bytes.length;) {
    const type = bytes.toString('latin1', at + 4, at + 8)
    const end = at + 12 + bytes.readUInt32BE(at)
    if (end > bytes.length || (type === 'IHDR') !== !size) return undefined
    if (type === 'IHDR') {
      if (end !== at + 25) return undefined
      size = { width: bytes.readUInt32BE(at + 8), height: bytes.readUInt32BE(at + 12) }
    }
    if (drawnPngChunks.has(type)) kept.push(bytes.subarray(at, end))
    if (type === 'IEND') return size && { ...size, bytes: Buffer.concat(kept) }
    at = end
  }
  return undefined
}

function pictureOf(extension: 'jpg' | 'png', bytes: Buffer) {
  const picture = extension === 'jpg' ? jpegOnly(bytes) : pngOnly(bytes)
  if (!picture) throw new Error('This picture is damaged. Take a screenshot of it instead.')
  const { width, height } = picture
  if (
    picture.bytes.length > largestPicture ||
    !width ||
    !height ||
    Math.max(width, height) > longestSide
  )
    throw new Error('This picture was not made smaller. Reload the page and attach it again.')
  return { extension, bytes: picture.bytes }
}

export function videoIn(start: Buffer): 'mp4' | 'mov' | 'webm' | undefined {
  if (start.subarray(0, 4).equals(webmStart)) return 'webm'
  if (start.toString('latin1', 4, 8) !== 'ftyp') return undefined
  const brand = start.toString('latin1', 8, 12)
  if (photoBrands.test(brand)) return undefined
  return brand === 'qt  ' ? 'mov' : 'mp4'
}

export function checked(name: string, bytes: Buffer): { extension: Extension; bytes: Buffer } {
  if (!bytes.length) throw new Error('This file is empty.')
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return pictureOf('jpg', bytes)
  if (bytes.subarray(0, 8).equals(pngStart)) return pictureOf('png', bytes)
  if (bytes.toString('latin1', 0, 5) === '%PDF-') return { extension: 'pdf', bytes }
  if (refusedNames.test(name)) throw new Error(takes)
  const text = textIn(bytes)
  const named = textNames.exec(name)?.[1].toLowerCase()
  if (text === undefined) throw new Error(named ? notUtf8 : takes)
  if (controls.test(text.replaceAll(terminalColour, ''))) throw new Error(named ? notPlain : takes)
  if (runs.test(text)) throw new Error(takes)
  const extension = (named ?? 'txt') as Extension
  return { extension, bytes }
}

function textIn(bytes: Buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

export const shownName = (name: string, extension: Extension) =>
  Array.from(
    name
      .normalize('NFC')
      .replaceAll(/\s+/g, ' ')
      .replaceAll(/[^\p{L}\p{M}\p{N} ._()-]/gu, '_'),
  )
    .slice(0, 80)
    .join('')
    .trim() || (isPicture(extension) ? 'Picture' : 'File')
