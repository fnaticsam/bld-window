import type { Said } from '../pictures-job.ts'

const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
export function png(high = 20, wide = 390) {
  const head = Buffer.alloc(25)
  head.writeUInt32BE(13, 0)
  head.write('IHDR', 4)
  head.writeUInt32BE(wide, 8)
  head.writeUInt32BE(high, 12)
  const end = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])
  return Buffer.concat([signature, head, Buffer.alloc(20), end])
}
export const line = (said: Said | object) => Buffer.from(`${JSON.stringify(said)}\n`)
export const picture = (id: string, side: string, body = png()) =>
  Buffer.concat([line({ kind: 'picture', id, side, size: 'phone', bytes: body.length }), body])
export const covered = (...ids: string[]) => line({ kind: 'covered', ids, more: 0 })
export const done = line({ kind: 'done' })

export async function* inParts(...answer: Buffer[]) {
  const all = Buffer.concat(answer)
  for (let at = 0; at < all.length; at += 97) yield all.subarray(at, at + 97)
}
