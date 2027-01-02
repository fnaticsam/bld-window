import { expect, it } from 'vitest'
import { lastMessage, readPage } from '../chat.ts'
import { lineOf } from '../line.ts'
import { mapClaude } from '../claude.ts'
import { mapGemini } from '../gemini.ts'
import { mapCodex } from '../codex.ts'
import { linesOf, rangeIn } from '../files.ts'
import { mapUltimate } from '../ultimate.ts'
import { automatic } from '../wrapped.ts'

const jsonl = (...records: unknown[]) => records.map((record) => JSON.stringify(record)).join('\n')
const linesIn = (text: string) => linesOf({ start: 0, bytes: Buffer.from(text) })
const timestamp = '2026-01-05T10:00:00Z'

const shown = ({ entries }: ReturnType<typeof mapClaude>) =>
  entries.map(({ kind, model, data }) => {
    const [message] = model ?? []
    if (!message) return `${kind} ${(data as { label: string }).label}`
    const { content } = message
    return `${kind} ${typeof content === 'string' ? content : content.map((block) => ('text' in block ? block.text : 'name' in block ? block.name : block.type)).join('+')}`
  })

it('reads a Claude Code session, counting what it does not know and leaving a half-written line', () => {
  const text = `${jsonl(
    { type: 'mode', mode: 'default' },
    {
      type: 'user',
      timestamp,
      origin: { kind: 'human' },
      message: { role: 'user', content: 'How are the tomatoes?' },
    },
    {
      type: 'assistant',
      timestamp,
      message: {
        id: 'm1',
        stop_reason: 'tool_use',
        content: [{ type: 'text', text: 'Looking.' }],
      },
    },
    {
      type: 'assistant',
      timestamp,
      message: {
        id: 'm1',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'gh pr create' } }],
      },
    },
    {
      type: 'user',
      timestamp,
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: 'https://github.com/example/garden/pull/7',
          },
        ],
      },
    },
    { type: 'from-the-future', payload: 1 },
    {
      type: 'user',
      timestamp,
      origin: { kind: 'peer' },
      message: { content: 'Not the user speaking' },
    },
    {
      type: 'assistant',
      timestamp,
      message: { id: 'm2', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ripe.' }] },
    },
  )}\n{"type":"assistant","mess`
  const mapped = mapClaude(linesIn(text), { cutStart: false })
  expect(shown(mapped)).toEqual([
    'pi.user How are the tomatoes?',
    'pi.assistant Looking.+bash',
    'pi.tool-result https://github.com/example/garden/pull/7',
    'cockpit-lane.note Pull request 7 opened',
    'cockpit-lane.note Message from peer',
    'pi.assistant Ripe.',
  ])
  expect(mapped.skipped).toBe(1)
  const ids = mapped.entries.map((entry) => entry.id)
  expect(ids).toEqual(ids.toSorted((a, b) => a - b))
  expect(mapClaude(linesIn(`${text}age":{}}\n`), { cutStart: false }).entries.slice(0, 6)).toEqual(
    mapped.entries,
  )
})

it('reads a Codex session, counting what it does not know and leaving a half-written line', () => {
  const item = (payload: object) => ({ type: 'response_item', timestamp, payload })
  const text = `${jsonl(
    { type: 'session_meta', payload: {} },
    { type: 'event_msg', payload: { type: 'task_started' } },
    item({
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: '<environment_context>x</environment_context>' }],
    }),
    item({
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: 'Water the basil' }],
    }),
    item({ type: 'function_call', call_id: 'c1', name: 'shell', arguments: '{"command":"ls"}' }),
    item({ type: 'function_call_output', call_id: 'c1', output: 'basil' }),
    item({ type: 'from_the_future' }),
    item({
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'Watered.' }],
    }),
  )}\n{"type":"resp`
  const mapped = mapCodex(linesIn(text))
  expect(shown(mapped)).toEqual([
    'pi.user Water the basil',
    'pi.assistant shell',
    'pi.tool-result basil',
    'pi.assistant Watered.',
  ])
  expect(mapped).toMatchObject({ skipped: 1, busy: true })
})

it('reads another Ultimate, oldest first, with what the user wrote as theirs', () => {
  const assistant = (id: number, stopReason: string, text: string) => ({
    id,
    kind: 'pi.assistant',
    model: [
      { role: 'assistant', stopReason, diagnostics: ['x'], content: [{ type: 'text', text }] },
    ],
  })
  const mapped = mapUltimate(
    [
      assistant(5, 'stop', 'Ripe.'),
      { id: 4, kind: 'surprise.record' },
      { id: 3, kind: 'board.message', data: { from: 9, text: 'Shed is tidy' } },
      { id: 2, kind: 'board.message', data: { from: 'user', text: 'How are the tomatoes?' } },
    ],
    (id) => (id === 9 ? { title: 'Tidy up', feature: 'The Shed' } : undefined),
    42,
  )
  expect(shown({ ...mapped, startsAt: 0 })).toEqual([
    'pi.user How are the tomatoes?',
    'cockpit-lane.note Message from',
    'pi.assistant Ripe.',
  ])
  expect(mapped.entries[1].data).toEqual({
    label: 'Message from',
    text: 'Shed is tidy',
    from: { id: 9, title: 'Tidy up', feature: 'The Shed' },
  })
  expect(mapped).toMatchObject({ skipped: 1, busy: false })
  expect(JSON.stringify(mapped)).not.toContain('diagnostics')
})

it('opens a chat of many steps with one read, and the last message before them', async () => {
  const steps = Array.from({ length: 300 }, (_, index) =>
    codexItem({ type: 'function_call', call_id: `c${index}`, name: 'shell', arguments: '{}' }),
  )
  const bytes = Buffer.from(`${jsonl(codexMessage('user', 'Water the basil'), ...steps)}\n`)
  let reads = 0
  const got = await readPage(
    'codex',
    async () => {
      reads++
      return {
        state: 'read',
        identity: 's-1',
        busy: true,
        slice: { start: 0, size: bytes.length, bytes },
      }
    },
    { isFar: true },
  )
  if (got.state !== 'read') throw new Error(got.state)
  expect(reads).toBe(1)
  expect(got.page.entries).toHaveLength(100)
  expect(JSON.stringify(got.said)).toContain('Water the basil')
})

it('shows an automatic mail count as a note in every kind of chat, and the user’s words as theirs', () => {
  const count = 'FIRE unread count: 3 (lane mail for garden)'
  const typed = `${count}?`
  const claude = [count, typed].map((content) => ({
    type: 'user',
    timestamp,
    origin: { kind: 'human' },
    message: { content },
  }))
  const id = '01ABCDEFGHJKMNPQRSTVWXYZ00'
  expect(
    [`New mail ${id} from shed. `, 'New mail from shed. ', '', 'Please '].map((start) =>
      automatic(`${start}Run: mail read garden`),
    ),
  ).toEqual(['Lane mail: new from shed', 'Lane mail: new from shed', 'Lane mail: new', undefined])
  const codex = [count, typed].map((text) => codexMessage('user', text))
  const ultimate = [typed, count].map((content, index) => ({
    id: 2 - index,
    kind: 'pi.user',
    model: [{ role: 'user', content }],
  }))
  const expected = ['cockpit-lane.note Lane mail: 3 unread', `pi.user ${typed}`]
  expect(shown(mapClaude(linesIn(`${jsonl(...claude)}\n`), { cutStart: false }))).toEqual(expected)
  expect(shown(mapCodex(linesIn(`${jsonl(...codex)}\n`)))).toEqual(expected)
  expect(shown({ ...mapUltimate(ultimate, () => undefined, 42), startsAt: 0 })).toEqual(expected)
})

it('gives the question a Claude Code session waits on in full, until it is answered', () => {
  const options = [{ label: 'Rows', description: 'Easy to weed.' }, { label: 'Squares' }]
  const question = { header: 'Beds', question: 'Which layout?', options }
  const input = { questions: [question] }
  const asks = {
    type: 'assistant',
    timestamp,
    message: {
      id: 'm1',
      content: [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input }],
    },
  }
  const reply = { type: 'tool_result', tool_use_id: 't1', content: 'Rows' }
  const read = (...records: object[]) =>
    mapClaude(linesIn(`${jsonl(...records)}\n`), { cutStart: false })
  const open = read(asks)
  expect(open.asking).toEqual({
    call: 't1',
    pictures: [],
    at: Date.parse(timestamp),
    questions: [
      {
        ...question,
        multiSelect: false,
        options: [options[0], { label: 'Squares', description: '' }],
      },
    ],
  })
  expect(open.entries.filter(({ kind }) => kind === 'cockpit-lane.note')).toEqual([])
  const answered = read(asks, { type: 'user', timestamp, message: { content: [reply] } })
  expect(answered.asking).toBeUndefined()
  expect(shown(answered)).toContain('cockpit-lane.note Asked you a question')
})

const codexItem = (payload: object) => ({ type: 'response_item', timestamp, payload })
const codexMessage = (role: string, text: string) =>
  codexItem({ type: 'message', role, content: [{ type: 'input_text', text }] })

it('reads tags that never close, on long text, without stalling', () => {
  const long = `<a>${' '.repeat(100_000)}`
  const unclosed = '<command-name>'.repeat(20_000)
  const started = performance.now()
  expect(shown(mapCodex(linesIn(`${jsonl(codexMessage('user', `${long}x`))}\n`)))).toHaveLength(1)
  mapClaude(linesIn(`${jsonl({ type: 'user', timestamp, message: { content: unclosed } })}\n`), {
    cutStart: false,
  })
  expect(performance.now() - started).toBeLessThan(1000)
  const answer = '<user_shell_command> ls </user_shell_command>'
  expect(mapCodex(linesIn(`${jsonl(codexMessage('user', answer))}\n`)).entries[0].data).toEqual({
    label: 'A command run in the terminal',
    text: 'ls',
  })
})

it('hides secrets in a command, an output, a reply, a field, a note and a label', () => {
  const secret = 'sk-ant-Ab3dEf6hIj9kLm2nOp5q'
  const codex = mapCodex(
    linesIn(
      `${jsonl(
        codexItem({
          type: 'function_call',
          call_id: 'c1',
          name: 'shell',
          arguments: JSON.stringify({
            command: `X=${secret} run`,
            password: 'tomato',
            env: [{ name: 'API_TOKEN', value: 'basil' }],
            argv: ['--token', 'parsley'],
          }),
        }),
        codexItem({
          type: 'function_call_output',
          call_id: 'c1',
          output: `${'x'.repeat(7990)} ${secret}`,
        }),
        codexItem({ type: 'reasoning', summary: [{ text: secret }] }),
        codexItem({
          type: 'function_call',
          call_id: 'c2',
          name: 'spawn_agent',
          arguments: JSON.stringify({ task_name: secret, message: secret }),
        }),
        codexMessage('assistant', `It is ${secret}`),
      )}\n`,
    ),
  )
  const message = { role: 'assistant', stopReason: 'error', errorMessage: secret }
  const ultimate = mapUltimate(
    [
      { id: 3, kind: 'board.message', data: { from: 'user', text: secret } },
      { id: 2, kind: 'board.message', data: { from: 9, text: secret } },
      {
        id: 1,
        kind: 'pi.assistant',
        model: [{ ...message, content: [{ type: 'text', text: secret }] }],
      },
    ],
    () => undefined,
    42,
  )
  const browser = JSON.stringify([codex.entries, ultimate.entries])
  expect(browser).not.toMatch(/sk-|Ab3|tomato|basil|parsley/)
  expect(browser.match(/\[hidden\]/g)?.length).toBeGreaterThan(10)
})

it('gives the landing log to its own cards without secrets, and says what it cannot read', () => {
  const secret = 'TOKEN=sk-ant-abcdefgh1234567890'
  const log = {
    submission: 's-1',
    conversationId: 500,
    tip: 'a'.repeat(40),
    target: 'main',
    at: 1000,
    surprise: secret,
  }
  const check = { command: `${secret} pnpm test`, result: 'passed', summary: secret }
  const failed = {
    outcome: 'failed',
    reason: 'the tests failed',
    output: `${secret}\n${'x'.repeat(20_000)}`,
  }
  const steps = [{ step: 'started', at: 1000 }]
  const report = { ...failed, target: 'main', tip: log.tip, lander: 28, at: 9, steps }
  const { entries } = mapUltimate(
    [
      { id: 5, kind: 'ultimate.lander', data: { ...log, step: 'checked', check: { result: '?' } } },
      { id: 4, kind: 'workspaces.lander-report', data: { id: 's-1', outcome: report } },
      { id: 3, kind: 'ultimate.lander', data: { ...log, ...failed } },
      { id: 2, kind: 'ultimate.lander', data: { ...log, step: `checked: ${secret}`, check } },
    ],
    () => undefined,
    500,
  )
  expect(entries.map(({ kind }) => kind)).toEqual([
    'ultimate.lander',
    'ultimate.lander',
    'workspaces.lander-report',
    'cockpit-lane.note',
  ])
  expect(entries[0].data).toMatchObject({ conversationId: 500, check: { result: 'passed' } })
  expect(entries[1].data).toMatchObject({ outcome: 'failed', reason: 'the tests failed' })
  expect(entries[2].data).toMatchObject({ outcome: { conversationId: 500, lander: 28, steps } })
  expect(entries[3].data).toEqual({ label: 'Part of the landing log could not be read' })
  const browser = JSON.stringify(entries)
  expect(browser).not.toMatch(/sk-ant|surprise/)
  expect(browser.length).toBeLessThan(20_000)
})

it('finds the last message before a long run of Codex steps', async () => {
  const step = codexItem({ type: 'function_call_output', call_id: 'c', output: 'x'.repeat(1000) })
  const reply = { ...codexMessage('assistant', 'Watered.'), padding: 'x'.repeat(5 * 1024 * 1024) }
  const text = `${jsonl(codexMessage('user', 'Water the basil'), reply, ...Array.from({ length: 5000 }, () => step))}\n`
  const file = Buffer.from(text)
  const said = await lastMessage(
    async (range) => {
      const { start, end } = rangeIn(file.length, range)
      const slice = { size: file.length, start, bytes: file.subarray(start, end) }
      return { state: 'read', identity: 'i', busy: undefined, slice }
    },
    { before: file.length },
  )
  expect(shown({ entries: [said!], startsAt: 0, skipped: 0 })).toEqual(['pi.assistant Watered.'])
})

it('knows a turn that ended on an error, until the next one starts', () => {
  const user = { type: 'user', timestamp, origin: { kind: 'human' }, message: { content: 'Go' } }
  const failed = {
    type: 'assistant',
    timestamp,
    isApiErrorMessage: true,
    message: { id: 'm1', content: [{ type: 'text', text: 'API Error: 500' }] },
  }
  const claude = (...records: object[]) =>
    mapClaude(linesIn(jsonl(...records, {})), { cutStart: false }).failedAt
  expect(claude(user, failed)).toBe(Date.parse(timestamp))
  expect(claude(user, failed, user)).toBeUndefined()

  const event = (payload: object) => ({ type: 'event_msg', timestamp, payload })
  const ended = event({ type: 'task_complete', error: { message: 'Stream closed' } })
  const codex = (...records: object[]) => mapCodex(linesIn(jsonl(...records, {}))).failedAt
  expect(codex(ended)).toBe(Date.parse(timestamp))
  expect(codex(ended, event({ type: 'task_started' }))).toBeUndefined()
  expect(codex(event({ type: 'task_complete' }))).toBeUndefined()
})

it('says what a lane last said: its recap, a newer answer, or that its allowance is used up', () => {
  const at = (minute: number) => `2026-01-05T10:0${minute}:00.000Z`
  const answer = (minute: number, text: string, more = {}) => ({
    type: 'assistant',
    timestamp: at(minute),
    message: { id: `m${minute}`, stop_reason: 'end_turn', content: [{ type: 'text', text }] },
    ...more,
  })
  const content = 'The beds are live. Next, water them. (turn off recaps in /config)'
  const recap = { type: 'system', subtype: 'away_summary', timestamp: at(2), content }
  const limit = {
    isApiErrorMessage: true,
    apiError: 'usage_limit_reached',
    quotaLimits: { resetsAt: 60 },
  }
  const line = (...records: object[]) => {
    const { entries, latest } = mapClaude(linesIn(jsonl(...records, {})), { cutStart: false })
    return lineOf(entries, latest)
  }
  const first = answer(1, '## Done\n\n**Planted** the [roses](https://example.com). More later.')
  expect(line(first)?.text).toBe('Planted the roses. More later.')
  expect(line(first, recap)).toEqual({
    text: 'The beds are live. Next, water them.',
    at: Date.parse(at(2)),
  })
  expect(line(first, recap, answer(3, 'Watered.'))?.text).toBe('Watered.')
  expect(line(first, recap, answer(3, 'You are out', limit))?.out).toEqual({ until: 60_000 })
})

it('says in its place that a record is too large', async () => {
  const bytes = Buffer.from(`${'x'.repeat(8 * 1024 * 1024 - 1)}\n`)
  const slice = { size: 2 * bytes.length, start: bytes.length, bytes }
  const read = async () => ({ state: 'read' as const, identity: 'i', busy: undefined, slice })
  expect(await readPage('codex', read, {})).toMatchObject({
    page: { entries: [{ data: { label: 'It is too large to show here.' } }] },
  })
})

it('replays Gemini edits and rewinds up to a broken last line', async () => {
  const text = jsonl(
    { sessionId: 'chat' },
    { type: 'user', id: 'x', content: [{ text: '<session_context>\nhidden' }] },
    { type: 'user', id: 'a', content: 'Hi' },
    { type: 'user', id: 'y', content: [{ functionResponse: { response: { output: 'z' } } }] },
    { type: 'gemini', id: 'b', content: 'Old' },
    { $patch: { id: 'b', content: [{ text: 'New' }] } },
    { type: 'user', id: 'c', content: 'Undo' },
    { $rewindTo: 'c' },
  )
  const chat = await mapGemini([...text.split('\n'), '{"type":'], 'chat')
  expect(shown({ ...chat!.page, startsAt: 0 })).toEqual(['pi.user Hi', 'pi.assistant New'])
})
