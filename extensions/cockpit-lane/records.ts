import { posix } from 'node:path'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { foreignConversation, parseEntryId } from '../../lib/ids.shared.ts'
import { hideField, hideSecrets } from '../../lib/hide-secrets.shared.ts'
import type { LaneLine, TerminalAsk } from '../cockpit/refs.ts'
import { NoteEntry, SentEntry } from './refs.ts'
import type { PictureFrom, FileSent } from './refs.ts'

type Message = NonNullable<EntryRecord['model']>[number]
export type Assistant = Extract<Message, { role: 'assistant' }>
export type Block = Assistant['content'][number]
export type Json = Record<string, unknown>

export type Line = { at: number; text: string }
export type Mapped = {
  entries: EntryRecord[]
  startsAt: number | undefined
  skipped: number
  busy?: boolean
  asking?: OpenAsk
  failedAt?: number
  answers?: number[]
  latest?: LaneLine
}
export type OpenAsk = Pick<TerminalAsk, 'at' | 'questions' | 'isBelowPictures'> & {
  call: string
  pictures: (FileSent & { caption?: string })[]
}

const longestOutput = 8000
const longestText = 60_000
const unknownUsage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}

export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
export const stringOf = (value: unknown) => (typeof value === 'string' ? value : undefined)
export const objectsOf = (value: unknown) => (Array.isArray(value) ? value.filter(isObject) : [])

const shorten = (text: string, longest: number) =>
  text.length > longest
    ? `${text.slice(0, longest)}\n[Cut here: ${text.length - longest} more characters are in the session.]`
    : text

export const cut = (text: string, longest = longestText) => shorten(hideSecrets(text), longest)

export function cutDeep(value: unknown, name = ''): unknown {
  if (typeof value === 'string') return shorten(hideField(name, value), longestOutput)
  if (Array.isArray(value))
    return value.map((item, index) => {
      const flag: unknown = value[index - 1]
      return cutDeep(
        item,
        typeof flag === 'string' && /^--[\w-]{1,64}$/.test(flag) ? flag.slice(2) : name,
      )
    })
  if (!isObject(value)) return value
  const holder = stringOf(value.name) ?? stringOf(value.key)
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      hideSecrets(key),
      cutDeep(item, key === 'value' && holder !== undefined ? holder : key),
    ]),
  )
}

export const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : objectsOf(content)
        .map((block) =>
          typeof block.text === 'string'
            ? block.text
            : /image/.test(String(block.type))
              ? '[Picture]'
              : '',
        )
        .filter(Boolean)
        .join('\n')

const isPicture = ({ type }: Json) => type === 'image' || type === 'input_image'
export const picturesAmong = (content: unknown) => objectsOf(content).filter(isPicture)

export function picturesIn({ message, attachment, payload }: Json) {
  const said = [message, attachment, payload].filter(isObject)
  return said
    .flatMap(({ content, prompt, output }) => [content, prompt, output].flatMap(objectsOf))
    .flatMap((block) => (isPicture(block) ? [block] : picturesAmong(block.content)))
}

export type SentPath = { call: string; path: string; sha256?: string; size: Partial<Size> }
type Size = { width: number; height: number }
const mostSent = 100
const numberOf = (value: unknown) => (typeof value === 'number' && value > 0 ? value : undefined)

export const sendsIn = ({ type: from, message }: Json) =>
  from === 'assistant' && isObject(message)
    ? objectsOf(message.content).filter(
        ({ type, name, id }) =>
          type === 'tool_use' && name === 'SendUserFile' && typeof id === 'string',
      )
    : []

export function sentIn(record: Json): SentPath[] {
  const { cwd, message, toolUseResult: result } = record
  const pathOf = (file: unknown) =>
    typeof file === 'string' ? posix.resolve(stringOf(cwd) ?? '/', file) : undefined
  if (record.type === 'user' && isObject(result) && isObject(message))
    return objectsOf(result.attachments)
      .slice(0, mostSent)
      .flatMap((file) => {
        const call = stringOf(objectsOf(message.content)[0]?.tool_use_id)
        const path = pathOf(file.path)
        const size = { width: numberOf(file.image_width), height: numberOf(file.image_height) }
        return call && path ? { call, path, sha256: stringOf(file.content_sha256), size } : []
      })
  return sendsIn(record).flatMap(({ id, input }) =>
    (isObject(input) && Array.isArray(input.files) ? input.files : [])
      .slice(0, mostSent)
      .flatMap((file) => {
        const path = pathOf(file)
        return path ? { call: String(id), path, size: {} } : []
      }),
  )
}

export const sentFiles = (record: Json, call: string, at: number): FileSent[] =>
  sentIn(record).flatMap(({ path, size, ...file }, index) =>
    file.call === call
      ? {
          name: cut(posix.basename(path), 200),
          ...(/\.(?:png|jpe?g|webp|gif)$/i.test(path) ? { from: { at, index }, ...size } : {}),
        }
      : [],
  )

export const pictureBlock = (from: PictureFrom) => ({
  type: 'image' as const,
  data: '',
  mimeType: '',
  from,
})
type PictureBlock = ReturnType<typeof pictureBlock>

const aroundPicture = ({ text }: Json) =>
  typeof text === 'string' && (text.startsWith('<image name=') || text.trim() === '</image>')

export const wordsOf = (content: unknown) =>
  picturesAmong(content).length
    ? textOf(objectsOf(content).filter((block) => !isPicture(block) && !aroundPicture(block)))
    : textOf(content)

const withPictures = (text: string, pictures: PictureBlock[]) => [
  ...(text ? [{ type: 'text' as const, text }] : []),
  ...pictures,
]

export function parseLine(line: Line): Json | undefined {
  try {
    const value: unknown = JSON.parse(line.text)
    return isObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

const toolNames: Record<string, string> = {
  Bash: 'bash',
  Read: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'write',
}

const replacement = (edit: Json) => ({ oldText: edit.old_string, newText: edit.new_string })

export function toolCall(id: string, name: string, input: unknown): Block {
  const args = isObject(input) ? input : { input }
  const { file_path: path, ...rest } = args
  const known = toolNames[name]
  const mapped =
    known === 'edit'
      ? {
          path,
          edits: Array.isArray(args.edits)
            ? objectsOf(args.edits).map(replacement)
            : [replacement(args)],
        }
      : known === 'read' || known === 'write'
        ? { path, ...rest }
        : args
  return {
    type: 'toolCall',
    id,
    name: known ?? cut(name, 200),
    arguments: cutDeep(mapped) as Extract<Block, { type: 'toolCall' }>['arguments'],
  }
}

export function pullRequestIn(command: unknown, output: string) {
  if (!/\bgh pr create\b/.test(JSON.stringify(command) ?? '')) return undefined
  const [href, number] = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/.exec(output) ?? []
  return href ? { label: `Pull request ${number} opened`, href } : undefined
}

export function entryWriter() {
  const entries: EntryRecord[] = []
  let line = 0
  let written = 0
  let pictures: Json[] = []
  const add = (kind: string, model: Message[] | undefined, data?: EntryRecord['data']) => {
    const entry: EntryRecord = {
      id: parseEntryId(line + ++written),
      conversationId: foreignConversation,
      kind,
      ...(model ? { model } : {}),
      ...(data === undefined ? {} : { data }),
    }
    entries.push(entry)
    return entry
  }
  return {
    entries,
    at(offset: number, record: Json) {
      line = offset
      written = 0
      pictures = picturesIn(record)
    },
    picturesOf: (content: unknown) =>
      picturesAmong(content).map((block) =>
        pictureBlock({ at: line, index: pictures.indexOf(block) }),
      ),
    user: (text: string, timestamp: number, shown: PictureBlock[] = []) =>
      add('pi.user', [
        {
          role: 'user',
          content: shown.length ? withPictures(cut(text), shown) : cut(text),
          timestamp,
        },
      ]),
    fromCockpit: ({ message, text }: { message: string; text: string }, timestamp: number) =>
      add('pi.user', [{ role: 'user', content: cut(text), timestamp }], { message }),
    assistant: (
      content: Block[],
      stopReason: Assistant['stopReason'],
      timestamp: number,
      { provider, model, error }: { provider: string; model?: string; error?: string },
    ) =>
      add('pi.assistant', [
        {
          role: 'assistant',
          api: 'foreign',
          provider,
          model: model ?? provider,
          usage: unknownUsage,
          stopReason,
          timestamp,
          content,
          ...(error ? { errorMessage: cut(error, longestOutput) } : {}),
        },
      ]),
    result: (
      { call, name, shown }: { call: string; name: string; shown: PictureBlock[] },
      text: string,
      isError: boolean,
      timestamp: number,
    ) =>
      add('pi.tool-result', [
        {
          role: 'toolResult',
          toolCallId: call,
          toolName: cut(name, 200),
          content: withPictures(cut(text, longestOutput), shown),
          isError,
          timestamp,
        },
      ]),
    sent: (caption: string | undefined, files: FileSent[]) =>
      add(SentEntry.kind, undefined, { ...(caption ? { caption: cut(caption) } : {}), files }),
    note: (label: string, more: { text?: string; open?: boolean; href?: string } = {}) =>
      add(NoteEntry.kind, undefined, {
        label: cut(label, 400),
        ...(more.text ? { text: cut(more.text, longestOutput) } : {}),
        ...(more.open ? { open: true } : {}),
        ...(more.href ? { href: more.href } : {}),
      }),
  }
}
