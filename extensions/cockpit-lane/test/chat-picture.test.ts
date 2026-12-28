import { symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { removeTemp, temp } from '../../../test/helpers.ts'
import { pictureInFile, pictureInUltimate, pictureSent, pictureShown } from '../chat-picture.ts'
import { mapClaude } from '../claude.ts'
import { mapCodex } from '../codex.ts'
import { linesOf, rangeIn } from '../files.ts'
import { sentIn } from '../records.ts'
import type { Range } from '../files.ts'
import type { PictureFrom } from '../refs.ts'

function png(width: number, height: number, more = 0) {
  const bytes = Buffer.alloc(32 + more)
  Buffer.from('\x89PNG\r\n\x1a\n', 'latin1').copy(bytes)
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}
const small = png(1, 2)
const wide = png(3, 4)
const big = png(5, 6, 1024 * 1024)

const claude = (bytes: Buffer) => ({
  type: 'image',
  source: { type: 'base64', media_type: 'image/png', data: bytes.toString('base64') },
})
const codex = (bytes: Buffer) => ({
  type: 'input_image',
  image_url: `data:image/png;base64,${bytes.toString('base64')}`,
})
const human = { origin: { kind: 'human' } }

const claudeChat = [
  { type: 'mode' },
  {
    type: 'user',
    ...human,
    message: { content: [{ type: 'text', text: 'Look' }, claude(small), claude(wide)] },
  },
  {
    type: 'assistant',
    message: { id: 'm', content: [{ type: 'tool_use', id: 't', name: 'Read', input: {} }] },
  },
  {
    type: 'user',
    message: {
      content: [
        { type: 'tool_result', tool_use_id: 's', content: [claude(small)] },
        { type: 'tool_result', tool_use_id: 't', content: [claude(big)] },
      ],
    },
  },
  { type: 'attachment', attachment: { type: 'queued_command', prompt: [claude(wide)], ...human } },
]
const said = (payload: object) => ({ type: 'response_item', payload })
const codexChat = [
  said({
    type: 'message',
    role: 'user',
    content: [
      { type: 'input_text', text: '<image name=[Image #1] path="/srv/a.png">' },
      codex(small),
      { type: 'input_text', text: '</image>' },
      { type: 'input_text', text: 'Look' },
    ],
  }),
  said({ type: 'custom_tool_call', call_id: 'c', name: 'view', input: '' }),
  said({ type: 'custom_tool_call_output', call_id: 'c', output: [codex(wide), codex(small)] }),
]

function fileOf(records: object[]) {
  const bytes = Buffer.from(records.map((record) => `${JSON.stringify(record)}\n`).join(''))
  const read = async (range: Range) => {
    const { start, end } = rangeIn(bytes.length, range)
    const slice = { size: bytes.length, start, bytes: bytes.subarray(start, end) }
    return { state: 'read' as const, identity: 's-1', busy: false, slice }
  }
  return { lines: linesOf({ start: 0, bytes }), read }
}

type Shown = { type: string; text?: string; from?: PictureFrom }

it.each([
  [
    'Claude Code',
    claudeChat,
    (lines: ReturnType<typeof linesOf>) => mapClaude(lines, { cutStart: false }),
    [small, wide, small, big, wide],
  ],
  [
    'Codex',
    codexChat,
    (lines: ReturnType<typeof linesOf>) => mapCodex(lines),
    [small, wide, small],
  ],
] as const)(
  'finds each picture of a %s chat, which leaves them out',
  async (_, records, map, sent) => {
    const { lines, read } = fileOf([...records])
    const { entries } = map(lines)
    expect(JSON.stringify(entries).length).toBeLessThan(4000)
    expect(JSON.stringify(entries)).not.toMatch(/iVBOR|\[Picture\]|<image|<\/image/)
    const blocks = entries.flatMap(({ model }): Shown[] => {
      const content = model?.[0].content
      return Array.isArray(content) ? content : []
    })
    expect(blocks.find(({ type }) => type === 'text')?.text).toBe('Look')
    const found = await Promise.all(
      blocks.flatMap(({ from }) => (from ? [pictureInFile(read, from)] : [])),
    )
    expect(found.map((got) => 'picture' in got && got.picture)).toEqual(
      sent.map((bytes) => ({
        state: 'shown',
        mimeType: 'image/png',
        data: bytes.toString('base64'),
      })),
    )
  },
)

it.each([
  [
    'an SVG that calls itself a PNG',
    { data: Buffer.from('<svg onload="x()"/>').toString('base64') },
  ],
  ['a picture with a side too long', { data: png(20_000, 10).toString('base64') }],
  ['one with too many bytes', { data: 'A'.repeat(9 * 1024 * 1024) }],
  ['a link to another site', { image_url: 'https://example.com/a.png' }],
  ['a file elsewhere', { source: { type: 'url', url: 'https://example.com/a.png' } }],
  ['none', undefined],
])('refuses %s, and says why', (_, block) => {
  expect(pictureShown(block)).toEqual({ state: 'refused', reason: expect.any(String) as string })
})

it('finds a picture that its record holds twice, and one whose message holds more', async () => {
  const large = png(5, 6, 4_300_000)
  const { read } = fileOf([
    {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 't', content: [claude(large)] }] },
      toolUseResult: { type: 'image', file: { base64: large.toString('base64') } },
    },
  ])
  const from = { at: 0, index: 0 }
  expect(await pictureInFile(read, from)).toMatchObject({ picture: { state: 'shown' } })
  expect(await pictureInFile(read, from, { isFar: true })).toMatchObject({
    picture: { state: 'refused', reason: 'It is too large to show here.' },
  })
  const image = { type: 'image', mimeType: 'image/png', data: large.toString('base64') }
  const model = [{ role: 'user', content: [image, image, image] }]
  const page = JSON.stringify({ entries: [{ id: 7, conversationId: 3, kind: 'pi.user', model }] })
  await using server = createServer((_, response) => response.end(page))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const signal = new AbortController().signal
  const found = await pictureInUltimate({ port, conversation: 3 }, { at: 7, index: 2 }, signal)
  expect(pictureShown(found).state).toBe('shown')
})

it('shows a picture sent as a file beside the question after it, and never another file', async () => {
  const folder = await temp('sent-picture-')
  await writeFile(join(folder, 'bed.png'), small)
  await writeFile(join(folder, 'fake.png'), 'a password')
  await symlink(join(folder, 'bed.png'), join(folder, 'link.png'))
  const use = (name: string, input: object) => ({
    type: 'assistant',
    cwd: folder,
    message: { id: name, content: [{ type: 'tool_use', id: name, name, input }] },
  })
  const files = ['bed.png', 'fake.png', 'link.png', 'gone.png', 'plan.pdf']
  const { lines, read } = fileOf([
    { type: 'user', ...human, message: { content: 'Draw the bed' } },
    use('SendUserFile', { files, caption: 'Two beds' }),
    use('AskUserQuestion', { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] }),
  ])
  const { asking, entries } = mapClaude(lines, { cutStart: false })
  const sent = entries.find(({ kind }) => kind === 'cockpit-lane.sent')
  expect(sent?.data).toMatchObject({ caption: 'Two beds', files: files.map((name) => ({ name })) })
  expect(asking?.pictures.map(({ name }) => name)).toEqual(files.slice(0, 4))
  const shown = await Promise.all(
    asking!.pictures.map(async ({ from }) => {
      const got = await pictureInFile(read, from!)
      return 'file' in got && got.file && (await pictureSent(got.file)).state
    }),
  )
  expect(shown).toEqual(['shown', 'refused', 'refused', 'unavailable'])
  const changed = { call: 's', path: join(folder, 'bed.png'), sha256: 'of what was sent', size: {} }
  expect(await pictureSent(changed)).toMatchObject({ state: 'refused' })
  await removeTemp(folder)
})

it('reads only the paths of a malformed SendUserFile record, and says when words stand between', () => {
  const block = (name: string, input: object, id: unknown = name) => ({
    type: 'assistant',
    cwd: '/garden',
    message: { id: name, content: [{ type: 'tool_use', id, name, input }] },
  })
  const send = block('SendUserFile', { files: [{ toString: 1 }, 'bed.png'], caption: 'Wide' })
  const result = {
    type: 'user',
    cwd: '/garden',
    message: { content: [{ type: 'tool_result', tool_use_id: 'SendUserFile', content: 'Sent' }] },
    toolUseResult: { attachments: [{ path: { toString: 1 } }, { path: 'new/bed.png' }] },
  }
  expect(sentIn(result).map(({ path }) => path)).toEqual(['/garden/new/bed.png'])
  const many = block('SendUserFile', { files: Array.from({ length: 130_000 }, () => 'a.png') })
  expect(sentIn(many)).toHaveLength(100)
  const words = { type: 'text', text: 'I like the first.' }
  const between = { type: 'assistant', message: { id: 'm', content: [words] } }
  const ask = block('AskUserQuestion', { questions: [{ question: 'Which?' }] })
  const asked = (...records: object[]) =>
    mapClaude(fileOf([...records, ask]).lines, { cutStart: false }).asking
  const from = { at: expect.any(Number), index: 0 }
  expect(asked(block('SendUserFile', {}, { toString: 1 }), send, result)).toMatchObject({
    pictures: [{ name: 'bed.png', caption: 'Wide', from }],
    isBelowPictures: true,
  })
  expect(asked(send, result, between)?.isBelowPictures).toBeUndefined()
})
