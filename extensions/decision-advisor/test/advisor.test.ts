import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { expect, it, vi } from 'vitest'
import advisor from '../server.ts'

it('isolates a single planning choice and rejects repeated, oversized and invented advice', async () => {
  const request = {
    safeForPlanner: true as const,
    decision: 'D1',
    version: 1,
    goal: 'Ship',
    change: 'Ready',
    constraints: 'One owner',
    options: [
      { id: 'A', summary: 'Finish' },
      { id: 'B', summary: 'Wait' },
    ],
    references: [],
  }
  const answer = { decision: 'D1', version: 1, action: 'choose', id: 'A', reason: 'finish' }
  const streamSimple = vi.fn<() => unknown>(() => ({
    result: async () => ({
      provider: 'claude-code',
      model: 'claude-fable-5-2',
      usage: {},
      stopReason: 'stop',
      content: [{ type: 'text', text: JSON.stringify(answer) }],
    }),
  }))
  const accountResponse = vi.fn<() => void>()
  const session = vi.fn<(id: number) => string>(() => 'claude-side:unique')
  let configured = false
  const host = {
    projectSettings: async () =>
      configured ? { decisionAdvisorModel: 'claude-code/claude-fable-5-2' } : {},
    need: () => ({ accountResponse, session }),
    modelRuntime: { getModel: () => ({}), streamSimple },
  }
  expect((await advisor(host as never)).tools ?? []).toHaveLength(0)
  configured = true
  const tool = (await advisor(host as never)).tools![0]
  const state = { versions: {} }
  const api = {
    conversationId: 1,
    commit: (run: (tx: unknown) => unknown) => run({ doc: async () => state }),
  }
  const ask = (args = request) => tool.execute(args, api as never, BACKGROUND_CONTEXT)
  await expect(ask({ ...request, goal: '🚀'.repeat(150) })).rejects.toThrow('shorten')
  expect((await ask())?.output).toEqual([{ type: 'text', text: JSON.stringify(answer) }])
  expect(streamSimple).toHaveBeenCalledWith(
    {},
    {
      systemPrompt: expect.any(String),
      messages: [{ role: 'user', content: expect.any(String), timestamp: expect.any(Number) }],
    },
    expect.objectContaining({ sessionId: 'claude-side:unique', cacheRetention: 'none' }),
  )
  expect(session).toHaveBeenCalledWith(1)
  expect(accountResponse).toHaveBeenCalledTimes(1)
  await expect(ask()).rejects.toThrow('Already requested')
  expect(streamSimple).toHaveBeenCalledTimes(1)
  answer.version = 2
  answer.id = 'invented'
  await expect(ask({ ...request, version: 2 })).rejects.toThrow('invalid or superseded')
})
