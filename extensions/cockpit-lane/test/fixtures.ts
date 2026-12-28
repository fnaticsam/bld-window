import type { EntryRecord } from '@earendil-works/pi-durable'
import { foreignConversation, parseEntryId } from '../../../lib/ids.shared.ts'
import type { Session } from '../refs.ts'

const at = Date.parse('2026-01-05T10:00:00Z')
const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}
type Assistant = Extract<NonNullable<EntryRecord['model']>[number], { role: 'assistant' }>

const entry = (id: number, kind: string, message: NonNullable<EntryRecord['model']>[number]) => ({
  id: parseEntryId(id),
  conversationId: foreignConversation,
  kind,
  model: [message],
})
const assistant = (
  id: number,
  stopReason: Assistant['stopReason'],
  content: Assistant['content'],
): EntryRecord =>
  entry(id, 'pi.assistant', {
    role: 'assistant',
    api: 'foreign',
    provider: 'claude',
    model: 'claude',
    usage,
    stopReason,
    timestamp: at + id * 1000,
    content,
  })

export const entries: EntryRecord[] = [
  entry(1, 'pi.user', { role: 'user', content: 'How are the tomatoes?', timestamp: at }),
  assistant(2, 'toolUse', [
    { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls greenhouse' } },
  ]),
  entry(3, 'pi.tool-result', {
    role: 'toolResult',
    toolCallId: 'call-1',
    toolName: 'bash',
    content: [{ type: 'text', text: 'tomatoes\nbasil' }],
    isError: false,
    timestamp: at + 3000,
  }),
  assistant(4, 'stop', [{ type: 'text', text: 'They are **ripe**. <img src=x onerror=alert(1)>' }]),
]

export const session: Session = {
  state: 'open',
  lane: 'l-1',
  lead: 'claude',
  session: 's-1',
  entries,
  busy: false,
  skipped: 0,
  freshness: { state: 'fresh', at },
  sending: {
    state: 'unavailable',
    reason: 'Sending from here isn’t switched on yet. Write in its terminal on box.',
  },
}
