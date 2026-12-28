import {
  cut,
  entryWriter,
  isObject,
  objectsOf,
  parseLine,
  pullRequestIn,
  stringOf,
  textOf,
  toolCall,
  wordsOf,
} from './records.ts'
import type { Json, Line, Mapped } from './records.ts'
import { automatic, fromCockpit, isBroughtByBld } from './wrapped.ts'

const bookkeeping = new Set([
  'event_msg',
  'inter_agent_communication_metadata',
  'session_meta',
  'token_usage_record',
  'turn_context',
  'world_state',
])
const quietItems = new Set([
  'additional_tools',
  'compaction',
  'configuration_update',
  'ghost_snapshot',
  'image_generation_call',
])
const injected =
  /^\s*(# AGENTS\.md instructions|<(environment_context|user_instructions|turn_aborted|skill|subagent_notification)\b)/

const codex = { provider: 'codex' }

function tagAround(text: string) {
  const trimmed = text.trim()
  const name = /^<(\w+)>/.exec(trimmed)?.[1]
  const close = `</${name}>`
  return name && trimmed.endsWith(close)
    ? { name, body: trimmed.slice(name.length + 2, -close.length).trim() }
    : undefined
}

function argumentsOf(item: Json): unknown {
  if (item.type === 'custom_tool_call') return { command: item.input }
  if (typeof item.arguments !== 'string') return {}
  return parseLine({ at: 0, text: item.arguments }) ?? { input: item.arguments }
}

export function mapCodex(lines: Line[], { assignment }: { assignment?: string } = {}): Mapped {
  const writer = entryWriter()
  const calls = new Map<string, { name: string; input: unknown }>()
  const toldUser = new Set<string>()
  let skipped = 0
  let busy: boolean | undefined
  let failedAt: number | undefined
  let assigned = false
  let lastSaid: number | undefined
  const answers: number[] = []

  function message(item: Json, at: number) {
    const text = textOf(item.content)
    if (!text) return
    const sent = item.role === 'user' ? fromCockpit(text) : undefined
    if (sent) writer.fromCockpit(sent, at)
    else if (item.role === 'assistant') {
      lastSaid = at
      writer.assistant(
        [{ type: 'text', text: cut(text) }],
        item.phase === 'commentary' ? 'toolUse' : 'stop',
        at,
        codex,
      )
    } else if (item.role === 'user' && !injected.test(text)) {
      const tag = tagAround(text)
      const told = automatic(text)
      if (isBroughtByBld(text)) writer.note('Brought by bld', { text })
      else if (tag?.name === 'send_user_message_question_reply')
        writer.note('Your answer', { text: tag.body })
      else if (tag?.name === 'user_shell_command')
        writer.note('A command run in the terminal', { text: tag.body })
      else if (tag) writer.note('Added to the session', { text })
      else if (assignment !== undefined && !assigned)
        writer.note(`From ${assignment}`, { text, open: true })
      else if (told) writer.note(told)
      else writer.user(wordsOf(item.content), at, writer.picturesOf(item.content))
      assigned = true
    }
  }

  function call(item: Json, at: number) {
    const id = String(item.call_id)
    const name = stringOf(item.name) ?? 'tool'
    const input = argumentsOf(item)
    const args = isObject(input) ? input : {}
    const told =
      name === 'send_message_to_user_async'
        ? stringOf(args.message)
        : name === 'request_user_input_async'
          ? objectsOf(args.questions)
              .map((question) => stringOf(question.question))
              .filter(Boolean)
              .join('\n\n')
          : undefined
    if (told) {
      toldUser.add(id)
      writer.assistant([{ type: 'text', text: cut(told) }], 'stop', at, codex)
      return
    }
    const block = toolCall(id, name, input)
    calls.set(id, { name, input })
    writer.assistant([block], 'toolUse', at, codex)
    if (name === 'spawn_agent')
      writer.note(`Started ${stringOf(args.task_name) ?? 'a helper'}`, {
        text: stringOf(args.message),
      })
  }

  function output(item: Json, at: number) {
    const id = String(item.call_id)
    if (toldUser.has(id)) return
    const text = wordsOf(item.output)
    const shown = writer.picturesOf(item.output)
    writer.result({ call: id, name: calls.get(id)?.name ?? 'tool', shown }, text, false, at)
    const opened = pullRequestIn(calls.get(id)?.input, text)
    if (opened) writer.note(opened.label, opened)
  }

  function event(payload: Json, at: number) {
    if (payload.type === 'task_started') {
      busy = true
      lastSaid = undefined
      failedAt = undefined
    } else if (payload.type === 'task_complete') {
      busy = false
      failedAt = payload.error ? at : undefined
      if (payload.last_agent_message && lastSaid !== undefined) answers.push(lastSaid)
    } else if (payload.type === 'turn_aborted') {
      busy = false
      writer.note('Stopped before it finished')
    }
  }

  for (const line of lines) {
    const record = parseLine(line)
    if (!record) {
      skipped++
      continue
    }
    writer.at(line.at, record)
    const item = isObject(record.payload) ? record.payload : {}
    const at = Date.parse(String(record.timestamp)) || 0
    if (record.type === 'event_msg') event(item, at)
    else if (record.type === 'compacted') writer.note('Earlier conversation was condensed')
    else if (record.type !== 'response_item') {
      if (!bookkeeping.has(String(record.type))) skipped++
    } else if (item.type === 'message') message(item, at)
    else if (item.type === 'function_call' || item.type === 'custom_tool_call') call(item, at)
    else if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output')
      output(item, at)
    else if (item.type === 'reasoning') {
      const thinking = textOf(item.summary)
      if (thinking)
        writer.assistant([{ type: 'thinking', thinking: cut(thinking) }], 'toolUse', at, codex)
    } else if (item.type === 'agent_message') {
      const text = textOf(item.content)
      const from = String(item.author).split('/').at(-1)
      if (text) writer.note(`From ${from}`, { text })
    } else if (item.type === 'web_search_call')
      writer.assistant(
        [toolCall(`search-${line.at}`, 'web search', item.action)],
        'toolUse',
        at,
        codex,
      )
    else if (!quietItems.has(String(item.type))) skipped++
  }
  return { entries: writer.entries, startsAt: lines[0]?.at, skipped, busy, failedAt, answers }
}
