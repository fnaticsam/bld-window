import type { Ask, Option, Picture } from '../refs.ts'

const at = Date.parse('2026-01-05T10:00:00Z')

export const picture = (digit: string, alt: string): Picture => ({
  hash: digit.repeat(64),
  mimeType: 'image/png',
  width: 390,
  height: 760,
  alt,
})
const option = (label: string, change: Partial<Option> = {}): Option => ({
  label,
  description: `${label}, in one line.`,
  recommended: false,
  picture: null,
  ...change,
})

export const ask = (qid: string, change: Partial<Ask> = {}): Ask => ({
  qid,
  revision: 'a'.repeat(64),
  place: 'tools',
  host: 'box',
  lane: 'tools',
  lead: 'claude',
  at,
  delivery: 'ready',
  truncated: false,
  approval: null,
  comments: true,
  prototype: null,
  questions: [
    {
      header: 'Beds',
      question: 'Which layout for the beds?',
      multiSelect: false,
      pictures: [],
      options: [
        option('Rows', { recommended: true, picture: picture('1', 'Beds in rows') }),
        option('Squares', { picture: picture('2', 'Beds in squares') }),
      ],
    },
  ],
  ...change,
})

export const asks: Ask[] = [
  ask('q-pictures'),
  ask('q-approval', {
    approval: { categories: ['spending'], action: 'Buy a watering can for $20' },
  }),
  ask('q-pending', { delivery: 'pending' }),
  ask('q-terminal', { delivery: 'terminal', revision: null, comments: false }),
  ask('q-elsewhere', { place: null, lane: 'orchard' }),
]

export const moveAsk = (state: 'answer' | 'tried', change: Partial<Ask> = {}) => {
  const id = 'switch:box:tools:fern'
  const words = {
    title: '{lane} stays',
    words: 'It stays on Rose.',
    help: null,
    run: null,
    asked: null,
  }
  const move = { id, host: 'box', name: 'tools', at, state, cause: state, askAgain: null, ...words }
  return ask(id, { laneId: 'l-1', delivery: 'terminal', move, ...change })
}
