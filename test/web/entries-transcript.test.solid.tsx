import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'

vi.mock('../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../web/src/sdk/ui-state.ts')
  return {
    store: createStore(),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {},
    reportWhen: () => {},
  }
})

import { entries } from '../../extensions/cockpit-lane/test/fixtures.ts'
import { EntriesTranscript, picturesAsLinks } from '../../web/src/app/entries-transcript.solid.tsx'
import { renderSolid } from './solid-dom-setup.ts'

it("draws another harness's entries like a conversation, with no actions and no live markup", () => {
  const container = renderSolid(() => <EntriesTranscript busy={false} entries={entries} />)
  flush()
  expect(container.textContent).toContain('How are the tomatoes?')
  expect(container.querySelector('strong, [data-streamdown="strong"]')?.textContent).toBe('ripe')
  expect(container.querySelector('[data-tool-call-id="call-1"]')).not.toBeNull()
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelector('[data-message-actions]')).toBeNull()
})

it('never fetches a picture another harness names, and keeps its address readable', () => {
  const text = [
    '![shed](https://example.com/a.png)',
    '![by name][shed]',
    '<img src="https://example.com/b.png">',
    '<p><IMG SRC=https://example.com/c.png></p>',
    '<video src="https://example.com/v.mp4" poster="https://example.com/p.png"></video>',
    '<div style="background:url(https://example.com/s.png)">styled</div>',
    '[![badge](https://example.com/d.png)](https://example.com)',
    '`![code](https://example.com/e.png)`',
    '',
    '[shed]: https://example.com/f.png',
  ].join('\n\n')
  const said = entries.map((entry) => {
    const [message] = entry.model ?? []
    if (message?.role === 'user') return { ...entry, model: [{ ...message, content: text }] }
    if (message?.role !== 'assistant' || message.stopReason !== 'stop') return entry
    return { ...entry, model: [{ ...message, content: [{ type: 'text' as const, text }] }] }
  })
  const container = renderSolid(() => <EntriesTranscript busy={false} entries={said} />)
  flush()
  expect(container.querySelector('img, picture, video, iframe, object, embed')).toBeNull()
  expect(container.querySelector('[style*="url"]')).toBeNull()
  expect(container.textContent).toContain('shed')
  expect(picturesAsLinks('`![code](x)` and ![shed](https://a.example/b)')).toBe(
    '`![code](x)` and [shed](https://a.example/b)',
  )
})
