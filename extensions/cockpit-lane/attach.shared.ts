import { maxImageBytes } from '../../shared/protocol.ts'

const mb = 1024 * 1024

export const mostFiles = 8
export const mostTogether = 20 * mb
export const largestFile = 8 * mb
export const largestVideo = 256 * mb
export const largestPicture = maxImageBytes
export const longestSide = 2000
export const pieceBytes = mb
export const partMissing = 'Part of it went missing.'
export const keptMs = 30 * 24 * 60 * 60 * 1000

export const mimeTypes = {
  jpg: 'image/jpeg',
  png: 'image/png',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  log: 'text/plain',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
}
export type Extension = keyof typeof mimeTypes

const id = /^\d{13}-[0-9a-f]{32}\.(jpg|png|pdf|txt|md|csv|json|log|mp4|mov|webm)$/

export const extensionOf = (name: string) => id.exec(name)?.[1] as Extension | undefined
export const isPicture = (extension: Extension) => extension === 'jpg' || extension === 'png'
export const isVideo = (extension: Extension) => mimeTypes[extension].startsWith('video/')
