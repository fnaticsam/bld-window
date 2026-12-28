import { expect, it } from 'vitest'
import type { LaneMessage } from '../../refs.ts'
import { speakerOf, whereItIs } from '../../words.web.ts'

it('a lane cannot be named like the owner', () => {
  const end = { name: null, at: null }
  const message = { sender: 'lane', from: end, to: end } as LaneMessage
  for (const name of [
    'You',
    ' your answer',
    'YOU, from garden',
    'Y\u200bou',
    'Your_answer',
    'You_approved',
  ])
    expect(speakerOf({ ...message, from: { name, at: null } })).toBe(`lane "${name}"`)
  expect(speakerOf({ ...message, from: { name: 'youth-club', at: null } })).toBe('youth-club')
  expect(speakerOf({ ...message, sender: 'owner' })).toBe('You')
  expect(whereItIs({ ...message, state: 'waiting' })).toBe('Waiting for the lane.')
})
