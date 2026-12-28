import type { EntryRecord } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { askedIn, askedLast, lastSaid } from '../asked.shared.ts'
import { entryWriter } from '../records.ts'

it.each([
  ['Shall I plant the beans now?', 'Shall I plant the beans now?'],
  [
    'The beds are dug.\n\n**Do you want roses or herbs in the last one?**',
    'Do you want roses or herbs in the last one?',
  ],
  [
    'Two things:\n1. Should the path be gravel?\n2. Gravel or bark for the beds?',
    'Gravel or bark for the beds?',
  ],
  ['Should I prune it?\n\nI recommend yes. Let me know.', 'Should I prune it?'],
  [
    'Do you want me to run `./water.sh` once? Say yes and I will.',
    'Do you want me to run `./water.sh` once?',
  ],
  ['The bed is ready. Merge it now?', 'The bed is ready. Merge it now?'],
  ['Which one: rows or squares?', 'Which one: rows or squares?'],
  ['What should the shed be called?', 'What should the shed be called?'],
  ['Do you want me to plant it? It is dry enough.', 'Do you want me to plant it?'],
  ['Shall I plant it?\n\n| a | b |\n|---|---|\n| 1 | 2 |', 'Shall I plant it?'],
  ['Shall I plant it?\n\nSeen:\n- a\n- b\n- c\n- d', 'Shall I plant it?'],
])('finds the question a message ends with: %s', (text, asked) => {
  expect(askedIn(text)).toBe(asked)
})

it.each([
  'The beds are dug. Let me know if you want anything changed.',
  'Everything is planted. Anything else?',
  'Why did the hose leak? The washer was worn, so I replaced it.',
  'Do you know why it failed? No water reached it.',
  'The gate now asks “Do you want to lock it?” before it closes.',
  '> Should I water it?\n\nI did, as you asked.',
  'The label says:\n> Do you want more water?',
  'It now reads:\n```ts\nconst dry = soil.moisture < 3 ? you() : or()\n// should I water?\n```',
  'The last line is `ok ? you : me ?`',
  '    should I water?',
  'See https://garden.example/search?you=1?',
  '## Should you water in winter?',
  'Should I water it first?\n\nI looked at the soil and it was wet, so I did not.\n\nThen I dug the beds.\n\nAll is done.',
  'Who planted this?',
  'What changed for you?\n- The gate is faster.\n- The hose is blue.',
  'Should we worry? I checked and there is no risk.',
])('leaves out what is not a direct question to the user: %s', (text) => {
  expect(askedIn(text)).toBeUndefined()
})

it('hides a secret in the question, and reads a hostile message in no time', () => {
  expect(askedIn('Should I use API_KEY=tomato1234567890 for it?')).not.toContain('tomato')
  const started = performance.now()
  for (const part of [
    '"',
    '“',
    '`',
    '[',
    '](',
    "'",
    '*',
    '? ',
    'you or ',
    '1. ',
    '```\n',
    '> ',
    '\t',
  ])
    askedIn(`${part.repeat(60_000 / part.length - 40)} should I?`)
  expect(performance.now() - started).toBeLessThan(2000)
})

const chat = (write: (writer: ReturnType<typeof entryWriter>) => void): EntryRecord[] => {
  const writer = entryWriter()
  write(writer)
  return writer.entries
}
const says = (text: string, stop: 'stop' | 'toolUse' | 'aborted' = 'stop') =>
  chat((writer) => writer.assistant([{ type: 'text', text }], stop, 5, { provider: 'test' }))

it('counts only the last finished message of the agent, until the user replies', async () => {
  const question = 'Shall I plant the beans?'
  expect(askedLast(says(question))).toEqual({ text: question, at: 5 })
  expect(askedLast(says(question, 'aborted'))).toBeUndefined()
  const replied = chat((writer) => {
    writer.assistant([{ type: 'text', text: question }], 'stop', 5, { provider: 'test' })
    writer.user('Yes', 6)
  })
  expect(askedLast(replied)).toBeUndefined()

  const fresh = { state: 'fresh' as const, at: 1 }
  const open = { state: 'chat' as const, busy: false, freshness: fresh, entries: says(question) }
  expect(await lastSaid(async () => open)).toMatchObject({ state: 'asked' })
  expect(await lastSaid(async () => ({ ...open, busy: true }))).toEqual({ state: 'none' })
  expect(
    await lastSaid(async () => ({ ...open, freshness: { state: 'unavailable', reason: 'Off' } })),
  ).toEqual({ state: 'unread' })
})
