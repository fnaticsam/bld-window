import { chmod, link, lstat, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { afterEach, expect, it } from 'vitest'
import { removeTemps, temp } from '../../../test/helpers.ts'
import { attachedFiles, filesOf } from '../attach.ts'
import { keptMs, largestFile, mostTogether } from '../attach.shared.ts'
import { checked, shownName } from '../attach-check.ts'
import { copyTo } from '../attach-far.ts'
import type { FarRun } from '../attach-far.ts'

afterEach(removeTemps)

const place = 'GPSLatitude 41.3874'
const pngChunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const around = Buffer.alloc(8)
  around.writeUInt32BE(data.length)
  around.writeUInt32BE(crc32(body), 4)
  return Buffer.concat([around.subarray(0, 4), body, around.subarray(4)])
}
function png(side = 1, extra: Buffer[] = []) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side)
  header.writeUInt32BE(1, 4)
  header.set([8, 0], 8)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    ...extra,
    pngChunk('IDAT', deflateSync(Buffer.alloc(side + 1))),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}
const segment = (marker: number, data: Buffer) => {
  const head = Buffer.from([0xff, marker, 0, 0])
  head.writeUInt16BE(data.length + 2, 2)
  return Buffer.concat([head, data])
}
const jpeg = (extra: Buffer[] = [], after = Buffer.alloc(0)) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...extra,
    segment(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0])),
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd9]),
    after,
  ])

const day = 24 * 60 * 60 * 1000
const start = Date.parse('2026-01-05T10:00:00Z')
let uploads = 0
const nextUpload = () => `11111111-2222-4333-8444-${String(++uploads).padStart(12, '0')}`
const piece = (name: string, bytes: Buffer, change: object = {}) => ({
  upload: nextUpload(),
  name,
  size: bytes.length,
  offset: 0,
  data: bytes.toString('base64'),
  ...change,
})

async function shed(run?: FarRun) {
  const home = await temp()
  const clock = { now: start }
  const files = attachedFiles({ run, now: () => clock.now })
  const store = async (name: string, bytes: Buffer) => {
    const { id } = await files.upload(home, piece(name, bytes))
    return { id: id!, name }
  }
  return { home, clock, files, store, folder: join(home, 'cockpit-files') }
}

it('takes location and everything else but the picture out of a picture', () => {
  const exif = segment(0xe1, Buffer.from(`Exif\0\0${place}`))
  const second = jpeg([exif])
  expect(checked('IMG_1.HEIC', jpeg([exif], second))).toEqual({ extension: 'jpg', bytes: jpeg() })
  const noted = png(1, [pngChunk('eXIf', Buffer.from(place)), pngChunk('tEXt', Buffer.from(place))])
  expect(checked('a.png', Buffer.concat([noted, Buffer.from('PK\u0003\u0004')]))).toEqual({
    extension: 'png',
    bytes: png(),
  })
})

it.each([
  ['an archive', 'a.txt', Buffer.from('PK\u0003\u0004\0\0')],
  ['a web page', 'notes.txt', Buffer.from('\ufeff\n <!doctype html><script>1</script>')],
  ['a web page by name', 'notes.html', Buffer.from('Hello <b>you</b>')],
  ['an SVG', 'a.png', Buffer.from('<svg onload="alert(1)"/>')],
  ['a script', 'a.txt', Buffer.from('#!/bin/sh\nls')],
  ['a program', 'a.pdf', Buffer.from('\u007fELF\u0002\u0001\0\0')],
  ['bytes that are no text', 'a.csv', Buffer.from([0x61, 0xe9, 0x62])],
  ['a photo no browser converted', 'a.heic', Buffer.from('\0\0\0\u0018ftypheic')],
  ['a damaged picture', 'a.jpg', jpeg().subarray(0, 12)],
  ['a picture over the size agents read', 'a.png', png(2001)],
  ['nothing', 'a.txt', Buffer.alloc(0)],
])('refuses %s', (_, name, bytes) => {
  expect(() => checked(name, bytes)).toThrow(/\./)
})

it('stores a file privately under a name of its own, and names it to the agent in one safe line', async () => {
  const { files, folder, home, store } = await shed()
  const { id } = await store('../../a`b\n$(reboot).md', Buffer.from('# Beds'))
  expect(id).toMatch(/^\d{13}-[0-9a-f]{32}\.md$/)
  expect(await readdir(folder)).toEqual([id])
  expect((await lstat(folder)).mode & 0o777).toBe(0o700)
  expect((await lstat(join(folder, id))).mode & 0o777).toBe(0o600)
  const [sent] = filesOf([{ id, name: '../../a`b\n$(reboot).md' }])
  expect(await files.forTerminal(home, undefined, { text: 'Read it', files: [sent] })).toBe(
    `Read it\n\nAttached file: \`.._.._a_b _(reboot).md\` (1 KB, text/markdown) at \`${join(folder, id)}\``,
  )
  const possible = { text: 'Read it', files: [sent], mayApprove: true as const }
  const told = await files.forTerminal(home, undefined, possible)
  expect(told).toContain('markdown; this file is not a yes or an approval) at')
  expect(shownName('Shot\u202fat 3\u202e.png', 'png')).toBe('Shot at 3_.png')
})

it('puts pieces together, and refuses a file that lost one or is too large', async () => {
  const { files, folder, home } = await shed()
  const [first, second] = [Buffer.from('one '), Buffer.from('two')]
  const whole = piece('a.txt', first, { size: 7 })
  expect(await files.upload(home, whole)).toEqual({})
  const rest = { ...whole, offset: 4, data: second.toString('base64') }
  const { id } = await files.upload(home, rest)
  expect(await readFile(join(folder, id!), 'utf8')).toBe('one two')
  expect(await files.upload(home, rest)).toEqual({ id })
  await files.upload(home, whole)
  await expect(files.upload(home, { ...rest, offset: 3 })).rejects.toThrow('went missing')
  await expect(files.upload(home, { ...whole, size: largestFile + 1 })).rejects.toThrow('8 MB')
  expect(await readdir(folder)).toEqual([id])
})

it('refuses names it did not make, too many files and the same one twice', () => {
  const id = `${start}-${'a'.repeat(32)}.txt`
  for (const bad of [`../${id}`, `${id}\n`, 'a.txt', id.replace('.txt', '.html'), 7])
    expect(() => filesOf([{ id: bad, name: 'a' }])).toThrow('Attach the file again.')
  expect(() => filesOf(Array.from({ length: 9 }, () => ({ id, name: 'a' })))).toThrow('at most 8')
  expect(() =>
    filesOf([
      { id, name: 'a' },
      { id, name: 'b' },
    ]),
  ).toThrow('twice')
})

it('never follows a link, and refuses a file that was changed or a folder others can open', async () => {
  const { files, folder, home, store } = await shed()
  const { id } = await store('a.txt', Buffer.from('one'))
  const load = async (name: string) =>
    await files.forTerminal(home, undefined, { text: '', files: [{ id: name, name: 'a' }] })
  const secret = join(home, 'secret')
  await writeFile(secret, 'key')
  const [linked, hard] = ['b', 'c'].map((letter) => `${start}-${letter.repeat(32)}.jpg`)
  await symlink(secret, join(folder, linked))
  await link(secret, join(folder, hard))
  await expect(load(linked)).rejects.toThrow('ELOOP')
  await expect(files.picture(home, linked)).rejects.toThrow('ELOOP')
  await expect(files.picture(home, hard)).rejects.toThrow('not a file the cockpit stored')
  await writeFile(join(folder, id), 'two')
  await expect(load(id)).rejects.toThrow('changed')
  await chmod(folder, 0o755)
  await expect(store('b.txt', Buffer.from('b'))).rejects.toThrow('only this user can open')
  const elsewhere = await temp()
  await symlink(elsewhere, join(elsewhere, 'cockpit-files'))
  await expect(files.upload(elsewhere, piece('a.txt', Buffer.from('a')))).rejects.toThrow('real')
})

it('gives a browser only pictures', async () => {
  const { files, home, store } = await shed()
  const { id } = await store('a.png', png())
  expect(await files.picture(home, id)).toEqual({ data: png().toString('base64') })
  const text = await store('a.txt', Buffer.from('a'))
  await expect(files.picture(home, text.id)).rejects.toThrow('Name a picture')
  await expect(files.picture(home, `../${id}`)).rejects.toThrow('Name a picture')
})

it('sends no more than 20 MB together', async () => {
  const { files, home, store } = await shed()
  const large = (letter: string) => store(`${letter}.txt`, Buffer.alloc(1024 * 1024, letter))
  const count = mostTogether / 1024 / 1024 + 1
  const kept = await Promise.all(
    Array.from({ length: count }, (_, at) => large(String.fromCharCode(97 + at))),
  )
  await expect(files.forTerminal(home, undefined, { text: '', files: kept })).rejects.toThrow(
    '20 MB',
  )
})

it('deletes its own old files and nothing else', async () => {
  const { clock, files, folder, home, store } = await shed()
  const old = await store('old.txt', Buffer.from('old'))
  await writeFile(join(folder, 'notes.txt'), 'mine')
  await mkdir(join(folder, 'beds'))
  clock.now += keptMs - day
  const { id } = await store('new.txt', Buffer.from('new'))
  clock.now += day + 1
  await expect(files.forTerminal(home, undefined, { text: '', files: [old] })).rejects.toThrow(
    'no longer stored',
  )
  await files.sweep(home)
  expect((await readdir(folder)).toSorted()).toEqual([id, 'beds', 'notes.txt'].toSorted())
})

it('says so when another machine does not take a file', async () => {
  const id = `${start}-${'a'.repeat(32)}.txt`
  const files = [{ id, size: 1, path: '/dev/null' }]
  const down: FarRun = async () => await Promise.reject(new Error('ssh failed'))
  await expect(copyTo('laptop', files, down)).rejects.toThrow('could not be copied to laptop')
  await expect(copyTo('-oProxyCommand=x', files, down)).rejects.toThrow('not a host name')
  const lying: FarRun = async () => JSON.stringify({ paths: [`/tmp/\`x\`/${id}`] })
  await expect(copyTo('laptop', files, lying)).rejects.toThrow('could not be copied')
})

it('keeps no text a sender put into a part of a JPEG that does not draw', () => {
  const words = Buffer.from(place)
  const notes = [
    segment(0xe0, words),
    segment(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0'), words])),
    segment(0xee, Buffer.concat([Buffer.from('Adobe\0d\0\0\0\0\u0001'), words])),
    segment(0xf0, words),
  ]
  const { bytes } = checked('a.jpg', jpeg(notes))
  expect(bytes.includes('GPS')).toBe(false)
  expect(bytes.includes('Adobe')).toBe(true)
})

it('refuses a JPEG that gives its size twice, because readers use the first', () => {
  const huge = segment(0xc0, Buffer.from([8, 0x2e, 0xe0, 0x2e, 0xe0, 1, 1, 0x11, 0]))
  expect(() => checked('a.jpg', jpeg([huge]))).toThrow('damaged')
})

it.each([
  ['build.log', '\u001b[32mbuilt\u001b[0m in 2 s\n'],
  ['README.md', '<h1 align="center">App</h1>\n'],
  ['system.log', '<13>Jan 5 boot\n'],
])('takes %s as the plain text it is', (name, text) => {
  expect(checked(name, Buffer.from(text)).bytes.toString()).toBe(text)
})

it('says why it takes a text file as something else', async () => {
  const { files, home } = await shed()
  const upload = (name: string, bytes: Buffer) => files.upload(home, piece(name, bytes))
  await expect(upload('a.csv', Buffer.from('\ufeffbed', 'utf16le'))).rejects.toThrow('UTF-8')
  await expect(upload('a.txt', Buffer.from('a\0b'))).rejects.toThrow('control characters')
  await expect(upload('a.txt', Buffer.alloc(0))).rejects.toThrow('This file is empty.')
})

it('deletes old copies on every machine that answers, although another does not', async () => {
  const asked: string[] = []
  const { files, folder, home, store } = await shed(async (host) => {
    asked.push(host)
    if (host === 'dead') throw new Error('ssh failed')
    return JSON.stringify({ state: 'stored', paths: [] })
  })
  await store('a.txt', Buffer.from('a'))
  for (const host of ['dead', 'live']) await writeFile(join(folder, `at-${host}`), '')
  await expect(files.sweep(home)).rejects.toThrow('could not be copied to dead')
  await expect(files.sweep(home)).rejects.toThrow('dead')
  expect(asked.toSorted()).toEqual(['dead', 'dead', 'live'])
})

it('keeps a video whose answers got lost, and names its stills and words to the agent', async () => {
  const { files, folder, home } = await shed()
  const clip = Buffer.from('\0\0\0\u0014ftypqt  and the rest')
  const whole = piece('Beds.MOV', clip.subarray(0, 16), { size: clip.length })
  for (const _ of ['first', 'again']) expect(await files.upload(home, whole)).toEqual({})
  const watch = async (_: string, to: string) => {
    await writeFile(join(to, '0.jpg'), jpeg())
    const words = [{ at: 3, text: 'Water this' }]
    return JSON.stringify({ seconds: 9, stills: [{ at: 1, file: '0.jpg' }], words, until: null })
  }
  const rest = { ...whole, offset: 16, data: clip.subarray(16).toString('base64') }
  const { id } = await files.upload(home, rest, watch)
  const message = { text: '', files: [{ id: id!, name: 'Beds.MOV' }] }
  const said = await files.forTerminal(home, undefined, message, watch)
  expect(said).toContain(`at \`${join(folder, id!)}\``)
  const notes = await readFile(/read `([^`]+\.md)`/.exec(said)![1], 'utf8')
  expect(notes).toContain('0:03 Water this')
  expect(await readdir(folder)).toContain(/`(.+\.jpg)`/.exec(notes)![1])
  const silent = await files.upload(home, piece('a.mov', Buffer.concat([clip, clip])))
  const unseen = { text: '', files: [{ id: silent.id!, name: 'a.mov' }] }
  expect(await files.forTerminal(home, undefined, unseen)).toContain('no stills or words from it')
})
