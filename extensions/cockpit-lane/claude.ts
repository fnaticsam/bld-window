import type { EntryRecord } from '@earendil-works/pi-durable'
import {
  cut,
  entryWriter,
  isObject,
  objectsOf,
  parseLine,
  pullRequestIn,
  sendsIn,
  sentFiles,
  stringOf,
  textOf,
  toolCall,
  wordsOf,
} from './records.ts'
import { automatic, fromCockpit, isWake, ownWordsFromBld } from './wrapped.ts'
import type { LaneLine } from '../cockpit/refs.ts'
import { NoteEntry, SentEntry } from './refs.ts'
import type { FileSent } from './refs.ts'
import type { Assistant, Block, Json, Line, Mapped, OpenAsk } from './records.ts'

const bookkeeping = new Set([
  'agent-name',
  'ai-title',
  'api-request',
  'api-request-blob',
  'api-request-route',
  'api-request-shape',
  'artifact-autoreact-ledger',
  'artifact-comment-monitor',
  'atis-latch',
  'bridge-session',
  'call-started',
  'cost-state',
  'custom-title',
  'data-flow-incomplete',
  'data-flow-records',
  'derived-from',
  'file-history-delta',
  'file-history-snapshot',
  'frame-link',
  'history-suppression',
  'last-prompt',
  'launched',
  'mode',
  'permission-mode',
  'pr-link',
  'progress',
  'queue-operation',
  'session-owner',
  'started',
  'result',
  'summary',
  'tools-used',
])
const quietBlocks = new Set(['fallback', 'redacted_thinking'])
const stops: Record<string, Assistant['stopReason']> = {
  end_turn: 'stop',
  stop_sequence: 'stop',
  max_tokens: 'length',
  refusal: 'error',
}

function blocksOf(content: unknown) {
  const blocks: Block[] = []
  let unknown = 0
  for (const block of objectsOf(content)) {
    if (block.type === 'text' && typeof block.text === 'string')
      blocks.push({ type: 'text', text: cut(block.text) })
    else if (block.type === 'thinking') {
      if (block.thinking && typeof block.thinking === 'string')
        blocks.push({ type: 'thinking', thinking: cut(block.thinking) })
    } else if (String(block.type).endsWith('tool_use') && typeof block.id === 'string')
      blocks.push(toolCall(block.id, stringOf(block.name) ?? 'tool', block.input))
    else if (!quietBlocks.has(String(block.type))) unknown++
  }
  return { blocks, unknown }
}

const questionsOf = (input: Json): OpenAsk['questions'] =>
  objectsOf(input.questions).map((item) => ({
    header: cut(stringOf(item.header) ?? ''),
    question: cut(stringOf(item.question) ?? ''),
    multiSelect: item.multiSelect === true,
    options: objectsOf(item.options).map((option) => ({
      label: cut(stringOf(option.label) ?? ''),
      description: cut(stringOf(option.description) ?? ''),
    })),
  }))

function tagged(text: string, tag: string) {
  const open = text.indexOf(`<${tag}>`)
  if (open < 0) return undefined
  const from = open + tag.length + 2
  const end = text.indexOf(`</${tag}>`, from)
  return end < 0 ? undefined : text.slice(from, end).trim()
}

const slashCommand = (text: string) => {
  const name = tagged(text, 'command-name')
  return name && [name, tagged(text, 'command-args')].filter(Boolean).join(' ')
}

const mostBesideQuestion = 8
const longestCaption = 1000
const picturesSent = (entry: EntryRecord) => {
  if (!SentEntry.is(entry)) return []
  const { caption, files } = entry.data
  const said = caption && { caption: cut(caption, longestCaption) }
  return files.flatMap((file) => (file.from ? { ...file, ...said } : []))
}
const hasWords = ({ kind, model }: EntryRecord) =>
  kind === NoteEntry.kind ||
  !!model?.some(
    ({ role, content }) =>
      role === 'assistant' && content.some((block) => block.type === 'text' && block.text.trim()),
  )
const numbered = /^ *\d+[\t→]/gm
const recapHint = /\s*\(turn off recaps in [^)]*\)\s*$/

function usedUp(record: Json, text: string, at: number): LaneLine | undefined {
  if (record.apiError !== 'usage_limit_reached') return undefined
  const { resetsAt } = isObject(record.quotaLimits) ? record.quotaLimits : {}
  return {
    text: cut(text),
    at,
    out: typeof resetsAt === 'number' ? { until: resetsAt * 1000 } : {},
  }
}

export function mapClaude(
  lines: Line[],
  { cutStart, assignment }: { cutStart: boolean; assignment?: string },
): Mapped {
  const writer = entryWriter()
  const messages = new Map<string, { entry: EntryRecord; message: Assistant }>()
  const calls = new Map<string, { name: string; input: unknown }>()
  const filesOf = new Map<string, FileSent[]>()
  let started: { label: string; text?: string; ask?: Omit<OpenAsk, 'at' | 'pictures'> }[] = []
  let skipped = 0
  let startsAt: number | undefined
  let cutMessage: unknown
  let latest: LaneLine | undefined
  let asking: (Omit<OpenAsk, 'pictures'> & { message: unknown; note: EntryRecord }) | undefined

  function said(record: Json, content: unknown, at: number, origin: unknown) {
    const text = textOf(content)
    const kind = isObject(origin) ? stringOf(origin.kind) : undefined
    const command = slashCommand(text)
    if (isWake(text)) return
    const told = automatic(text)
    if (told) writer.note(told)
    else if (command) writer.user(command, at)
    else if (!text || /^<(local-command-|system-reminder>|command-message>)/.test(text)) return
    else if (kind === 'human') writer.user(wordsOf(content), at, writer.picturesOf(content))
    else if (kind === 'task-notification' || text.startsWith('<task-notification>'))
      writer.note(cut(tagged(text, 'summary') ?? 'A helper reported', 200), {
        text: tagged(text, 'result'),
      })
    else if (assignment !== undefined && record.parentUuid === null)
      writer.note(`From ${assignment}`, { text, open: true })
    else writer.note(kind ? `Message from ${kind}` : 'Added to the session', { text })
  }

  function assistant(record: Json, message: Json, at: number) {
    const { blocks, unknown } = blocksOf(message.content)
    skipped += unknown
    for (const block of blocks)
      if (block.type === 'toolCall')
        calls.set(block.id, { name: block.name, input: block.arguments })
    noteStarts(message.content)
    if (asking && asking.message !== message.id) asking = undefined
    const failed = record.isApiErrorMessage === true
    if (failed) latest = usedUp(record, textOf(message.content), at) ?? latest
    const stopReason = failed ? 'error' : (stops[String(message.stop_reason)] ?? 'toolUse')
    const known = typeof message.id === 'string' ? messages.get(message.id) : undefined
    if (known) {
      known.message.content.push(...blocks)
      known.message.stopReason = stopReason
      return
    }
    if (!blocks.length) return
    const entry = writer.assistant(failed ? [] : blocks, stopReason, at, {
      provider: 'claude',
      model: stringOf(message.model),
      error: failed ? textOf(message.content) : undefined,
    })
    if (typeof message.id === 'string')
      messages.set(message.id, { entry, message: entry.model![0] as Assistant })
  }

  function noteStarts(content: unknown) {
    for (const block of objectsOf(content)) {
      const input = isObject(block.input) ? block.input : {}
      if (block.type !== 'tool_use') continue
      if (block.name === 'Agent' || block.name === 'Task')
        started.push({
          label: `Started ${cut(stringOf(input.description) ?? 'a helper', 200)}`,
          text: stringOf(input.prompt),
        })
      else if (block.name === 'AskUserQuestion')
        started.push({
          label: 'Asked you a question',
          ask: { call: String(block.id), questions: questionsOf(input) },
          text: objectsOf(input.questions)
            .map((question) => stringOf(question.question))
            .filter(Boolean)
            .join('\n\n'),
        })
    }
  }

  function sends(record: Json, line: number) {
    for (const { id, input } of sendsIn(record)) {
      const files = sentFiles(record, String(id), line)
      if (files.length) writer.sent(stringOf(isObject(input) ? input.caption : undefined), files)
      filesOf.set(String(id), files)
    }
  }

  function results(record: Json, content: unknown, { at, line }: { at: number; line: number }) {
    for (const block of objectsOf(content)) {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      if (block.tool_use_id === asking?.call) asking = undefined
      const files = filesOf.get(block.tool_use_id)
      const checked = files ? sentFiles(record, block.tool_use_id, line) : []
      if (checked.length === files?.length) files.splice(0, files.length, ...checked)
      const call = calls.get(block.tool_use_id)
      const output = wordsOf(block.content)
      writer.result(
        {
          call: block.tool_use_id,
          name: call?.name ?? 'tool',
          shown: writer.picturesOf(block.content),
        },
        call?.name === 'read' ? output.replace(numbered, '') : output,
        block.is_error === true,
        at,
      )
      const opened = block.is_error === true ? undefined : pullRequestIn(call?.input, output)
      if (opened) writer.note(opened.label, opened)
    }
  }

  const startsHere = (record: Json, message: Json, hasResults: boolean) => {
    if (record.type === 'user') return !hasResults && !record.isMeta
    if (record.type !== 'assistant') return false
    cutMessage ??= message.id
    return message.id !== cutMessage
  }

  for (const line of lines) {
    const record = parseLine(line)
    const message = isObject(record?.message) ? record.message : {}
    const hasResults = objectsOf(message.content).some((block) => block.type === 'tool_result')
    if (startsAt === undefined) {
      if (cutStart && !(record && startsHere(record, message, hasResults))) continue
      startsAt = line.at
    }
    if (!record) {
      skipped++
      continue
    }
    writer.at(line.at, record)
    const at = Date.parse(String(record.timestamp)) || 0
    if (record.type === 'assistant') {
      assistant(record, message, at)
      sends(record, line.at)
      for (const { label, text, ask } of started) {
        const note = writer.note(label, { text })
        if (ask?.questions.length) asking = { ...ask, at, message: message.id, note }
      }
      started = []
    } else if (record.type === 'user') {
      if (hasResults) results(record, message.content, { at, line: line.at })
      else if (!record.isMeta && !record.isCompactSummary) {
        asking = undefined
        said(record, message.content, at, record.origin)
      }
    } else if (record.type === 'attachment') {
      const { attachment } = record
      if (isObject(attachment) && attachment.type === 'queued_command' && !attachment.isMeta)
        said(record, attachment.prompt, at, attachment.origin)
      if (isObject(attachment) && attachment.type === 'hook_additional_context') {
        const sent = [attachment.content]
          .flat()
          .flatMap((part) => fromCockpit(part) ?? ownWordsFromBld(part))
        for (const own of sent) writer.fromCockpit(own, at)
      }
    } else if (record.type === 'system') {
      if (record.subtype === 'compact_boundary') writer.note('Earlier conversation was condensed')
      else if (record.subtype === 'local_command' && slashCommand(String(record.content)))
        writer.user(slashCommand(String(record.content))!, at)
      else if (record.subtype === 'away_summary' && typeof record.content === 'string') {
        const text = cut(record.content.replace(recapHint, ''))
        writer.note('Recap', { text })
        latest = { text, at }
      }
    } else if (!bookkeeping.has(String(record.type))) skipped++
  }
  const last = writer.entries.findLast(({ model }) => model?.length)?.model?.[0]
  const failedAt =
    last?.role === 'assistant' && last.stopReason === 'error' ? last.timestamp : undefined
  if (!asking) return { entries: writer.entries, startsAt, skipped, failedAt, latest }
  const { call, at, questions, note } = asking
  const entries = writer.entries.filter((entry) => entry !== note)
  const lastSaid = entries.findLastIndex(({ kind }) => kind === 'pi.user')
  const since = entries.slice(lastSaid + 1)
  const pictures = since.flatMap(picturesSent).slice(-mostBesideQuestion)
  const firstSent = since.findIndex((entry) => picturesSent(entry).length)
  const isBelowPictures = firstSent >= 0 && !since.slice(firstSent).some(hasWords)
  return {
    entries,
    startsAt,
    skipped,
    latest,
    asking: { call, at, questions, pictures, ...(isBelowPictures ? { isBelowPictures } : {}) },
  }
}
