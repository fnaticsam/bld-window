import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, expect, it } from 'vitest'
import { removeTemps, temp } from '../../../test/helpers.ts'
import { pictureSetting } from '../pictures.ts'
import { keptPictures } from '../pictures-kept.ts'
import { saidBy } from '../pictures-said.ts'
import { covered, done, inParts, line, picture, png } from './pictures-answer.ts'

afterEach(removeTemps)

async function heard(...answer: Buffer[]) {
  const all = []
  for await (const said of saidBy(inParts(...answer), 2)) all.push(said.kind)
  return all
}

it('keeps nothing from a unit that answers what it was not asked for', async () => {
  const bed = covered('bed')
  expect(await heard(bed, picture('bed', 'after'), done)).toEqual(['covered', 'picture', 'done'])
  const html = Buffer.from('<script>alert(1)</script>'.repeat(4))
  for (const answer of [
    [bed, picture('bed', 'after', html)],
    [bed, picture('bed', 'after', png(16_001))],
    [bed, picture('bed', 'after', png(20, 1441))],
    [bed, picture('bed', 'after'), picture('bed', 'after')],
    [bed, picture('shed', 'after')],
    [bed, picture('bed', '../after')],
    [picture('bed', 'after')],
    [covered('../bed')],
    [covered('a', 'b', 'c')],
    [bed, covered('shed')],
    [bed, line({ kind: 'picture', id: 'bed', side: 'after', size: 'phone', bytes: 9e9 })],
    [bed, picture('bed', 'after').subarray(0, -5)],
    [Buffer.alloc(70_000, 'x')],
    Array.from({ length: 20 }, () => line({ kind: 'step', step: 'drawing' })),
  ])
    await expect(heard(...answer)).rejects.toThrow('nothing of it was kept')
})

it('closes the stream of a unit it refuses, so the unit can end', async () => {
  const endless = new Readable({ read() {} })
  endless.push('not what was asked for\n')
  const listen = async () => {
    for await (const said of saidBy(endless, 2)) expect(said).toBeUndefined()
  }
  await expect(listen()).rejects.toThrow('nothing of it was kept')
  expect(endless.destroyed).toBe(true)
})

it('takes the project only from the cockpit’s own settings', () => {
  const setting = { app: 'app', installs: '/srv/installs', chromium: '/srv/chrome' }
  expect(pictureSetting({ garden: setting }, 'garden')).toEqual({ ...setting, leaveOut: [] })
  expect(pictureSetting({ garden: setting }, 'constructor')).toBeUndefined()
  expect(pictureSetting(undefined, 'garden')).toBeUndefined()
  for (const wrong of [{ app: '../app' }, { installs: 'installs' }, { chromium: 'chrome' }])
    expect(() => pictureSetting({ garden: { ...setting, ...wrong } }, 'garden')).toThrow('README')
})

it('removes the oldest branches’ pictures, and nothing it did not make', async () => {
  const home = await temp()
  const kept = keptPictures(home)
  const pictures = { commit: 'a'.repeat(40), at: 1, uncommitted: 0, noBefore: null, more: 0 }
  await mkdir(join(home, 'cockpit-branch-pictures/notes'), { recursive: true })
  for (let conversation = 1; conversation <= 14; conversation++)
    await kept.save({ place: 'garden', conversation }, { ...pictures, entries: [] }, [])
  const left = await readdir(join(home, 'cockpit-branch-pictures'))
  expect(left).toHaveLength(11)
  expect(left).toContain('notes')
  expect(await kept.read({ place: 'garden', conversation: 14 })).not.toBeNull()
})
