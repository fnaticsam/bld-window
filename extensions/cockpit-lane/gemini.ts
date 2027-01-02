import { constants, lstat, open, realpath } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { ServerLane } from '../cockpit/api.ts'
import { lastPage, longestRead, mostEntries } from './chat.ts'
import { isMessage } from './messages.shared.ts'
import {
  cut,
  cutDeep,
  entryWriter,
  isObject,
  objectsOf,
  parseLine,
  stringOf,
  toolCall,
} from './records.ts'
import type { Block, Json } from './records.ts'
import type { Range } from './files.ts'
import type { RemoteRead } from './remote.ts'
import { isUuid, unavailable } from './sessions.ts'
import { isBroughtByBld } from './wrapped.ts'

function words(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(words).filter(Boolean).join('\n')
  if (!isObject(value) || value.functionCall) return ''
  if (isObject(value.functionResponse)) return words(value.functionResponse.response)
  if (value.inlineData || value.fileData) return '[Attachment]'
  return (
    stringOf(value.text) ??
    stringOf(value.output) ??
    stringOf(value.error) ??
    JSON.stringify(cutDeep(value))
  )
}

function patchMessages(messages: Map<string, Json>, patch: Json) {
  for (const update of [patch, ...objectsOf(patch.updates)]) {
    const message = typeof update.id === 'string' && messages.get(update.id)
    if (!message) continue
    if ('content' in update) {
      message.content = update.content
      delete message.displayContent
    }
    for (const change of objectsOf(update.toolCalls)) {
      const call = objectsOf(message.toolCalls).find(({ id }) => id === change.id)
      if (call && 'result' in change) {
        call.result = change.result
        delete call.resultDisplay
      }
    }
  }
  if (Array.isArray(patch.removeIds)) for (const id of patch.removeIds) messages.delete(id)
  if (Array.isArray(patch.orderIds))
    for (const id of patch.orderIds) {
      const message = messages.get(id)
      if (message) {
        messages.delete(id)
        messages.set(id, message)
      }
    }
}

const isOwn = ({ content }: Json) =>
  !objectsOf(content).some((part) => part.functionResponse) &&
  !words(content).startsWith('<session_context>')

const time = (value: unknown) => Date.parse(stringOf(value) ?? '') || 0

const broughtWithPrompt = /\s*<hook_context>(\[bld message [\s\S]*)<\/hook_context>$/
const unescaped = (text: string) => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>')

const handover = 'Agent execution blocked: [bld message '
const falseFailure = 'This request failed. Press F12'
const isHandover = (message: Json | undefined) =>
  message?.type !== 'user' && words(message?.content).startsWith(handover)

function render(writer: ReturnType<typeof entryWriter>, message: Json) {
  const at = time(message.timestamp)
  const text = words(message.displayContent ?? message.content)
  if (message.type === 'user') {
    const request = words(message.content)
    if (isBroughtByBld(request)) writer.note('Brought by bld', { text: request })
    else if (isOwn(message)) {
      const brought = broughtWithPrompt.exec(request)?.[1]
      const prompt = text.replace(broughtWithPrompt, '')
      if (prompt) writer.user(prompt, at)
      if (brought) writer.note('Brought by bld', { text: unescaped(brought) })
    }
  } else if (message.type === 'gemini') {
    const blocks: Block[] = []
    for (const thought of objectsOf(message.thoughts)) {
      const thinking = [thought.subject, thought.description].filter(Boolean).join('\n')
      if (thinking) blocks.push({ type: 'thinking', thinking: cut(thinking) })
    }
    if (text) blocks.push({ type: 'text', text: cut(text) })
    const calls = objectsOf(message.toolCalls)
    for (const call of calls) blocks.push(toolCall(String(call.id), String(call.name), call.args))
    if (blocks.length)
      writer.assistant(blocks, calls.length ? 'toolUse' : 'stop', at, {
        provider: 'gemini',
        model: stringOf(message.model),
      })
    for (const call of calls) {
      const failed = call.status === 'error' || call.status === 'cancelled'
      const output = words(call.result ?? call.resultDisplay).replace(
        /^<untrusted_context>\n|\n<\/untrusted_context>$/g,
        '',
      )
      if (output || failed || call.status === 'success')
        writer.result(
          { call: String(call.id), name: String(call.name), shown: [] },
          output || String(call.status),
          failed,
          time(call.timestamp) || at,
        )
    }
  } else if (text) writer.note(text)
}

export async function mapGemini(
  lines: AsyncIterable<string> | Iterable<string>,
  session: string,
  before = Infinity,
) {
  const messages = new Map<string, Json>()
  let line = 0
  let revision = 0
  for await (const text of lines) {
    const row = parseLine({ at: line++, text })
    if (line === 1) {
      if (row?.sessionId !== session || (row.kind !== undefined && row.kind !== 'main'))
        return undefined
    } else if (!row) continue
    else if (typeof row.$rewindTo === 'string') {
      revision = line
      let remove = !messages.has(row.$rewindTo)
      for (const id of messages.keys()) {
        if (id === row.$rewindTo) remove = true
        if (remove) messages.delete(id)
      }
    } else if (isObject(row.$patch)) {
      revision = line
      patchMessages(messages, row.$patch)
    } else if (typeof row.id === 'string') {
      if (messages.has(row.id)) revision = line
      messages.set(row.id, row)
    } else if (isObject(row.$set) && Array.isArray(row.$set.messages)) {
      revision = line
      messages.clear()
      for (const message of objectsOf(row.$set.messages))
        if (typeof message.id === 'string') messages.set(message.id, message)
    }
  }
  if (!line) return undefined
  const shown = [...messages.values()].filter(
    (message, at, all) =>
      !isHandover(message) &&
      !(
        message.type === 'info' &&
        words(message.content).startsWith(falseFailure) &&
        isHandover(all[at - 1])
      ),
  )
  const records = []
  let offset = 0
  for (const message of shown) {
    if (offset >= before) break
    records.push({ at: offset, message })
    offset += 1 + objectsOf(message.toolCalls).length
  }
  const tail = records.slice(-mostEntries)
  const writer = entryWriter()
  for (const record of tail) {
    writer.at(record.at, record.message)
    render(writer, record.message)
  }
  const { entries } = writer
  let said = entries.findLast(isMessage)
  for (let i = records.length - tail.length - 1; !said && i >= 0; i--) {
    const { message, at } = records[i]
    if (
      message.type !== 'user' &&
      (message.type !== 'gemini' || objectsOf(message.toolCalls).length)
    )
      continue
    const earlier = entryWriter()
    earlier.at(at, message)
    render(earlier, message)
    said = earlier.entries.findLast(isMessage)
  }
  return {
    identity: session + ':' + revision,
    page: lastPage(tail, { entries, skipped: 0, startsAt: tail[0]?.at }, 0),
    said,
  }
}

export async function readJoinedGemini(
  read: (range: Range) => Promise<RemoteRead>,
  session: string | null,
  before?: number,
) {
  const missing = unavailable('Open the chat in Gemini so its computer can confirm the session.')
  if (!isUuid(session)) return missing
  const result = await read({ length: longestRead })
  if (result.state !== 'read') return result
  const { slice } = result
  if (slice.start !== 0 || slice.bytes.length !== slice.size) return missing
  const got = await mapGemini(slice.bytes.toString().split('\n'), session, before)
  return got ? { ...result, ...got } : missing
}

export async function readGemini(home: string, chat: ServerLane['gemini'], before?: number) {
  const missing = unavailable('Open the chat in Gemini so this computer can confirm its session.')
  if (!chat || !isUuid(chat.session)) return missing
  const { session, path } = chat
  const root = resolve(process.env.GEMINI_CLI_HOME || home, '.gemini')
  if (!path.startsWith(root + sep) || resolve(path) !== path) return missing
  const parts = path.slice(root.length + 1).split(sep)
  if (
    parts.length !== 4 ||
    parts[0] !== 'tmp' ||
    parts[2] !== 'chats' ||
    !parts[3].endsWith('.jsonl')
  )
    return missing
  try {
    if (!(await lstat(root)).isDirectory()) return missing
    let dir = root
    for (const part of parts.slice(0, -1)) {
      dir = join(dir, part)
      if (!(await lstat(dir)).isDirectory()) return missing
    }
    const original = await lstat(path)
    if (!original.isFile() || original.nlink !== 1) return missing
    await using file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    const stat = await file.stat()
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.ino !== original.ino ||
      stat.dev !== original.dev ||
      (await realpath(path)) !== join(await realpath(root), ...parts)
    )
      return missing
    const got = await mapGemini(file.readLines({ autoClose: false }), session, before)
    return got ? { state: 'read' as const, busy: undefined, ...got } : missing
  } catch {
    return unavailable('Cannot read this chat. Check its file in Gemini.')
  }
}
