import { expect, it } from 'vitest'
import { partsOf } from '../looks.shared.ts'
import { ask } from './fixtures.ts'

const text =
  'Before you start.\n\n**1. Beds.**\n- **Today:** open.\n\n**2. Pond.**\n- **Risk:** ice.'

it('gives each question its own numbered part, but never splits what may be an approval', () => {
  const one = ask('q-1')
  const two = { ...one, questions: [one.questions[0], one.questions[0]] }
  expect(partsOf(two, text)).toEqual({
    top: 'Before you start.',
    parts: ['**Beds.**\n- **Today:** open.', '**Pond.**\n- **Risk:** ice.'],
  })
  expect(partsOf({ ...two, mayApprove: true }, text)).toEqual({ top: text, parts: [] })
  expect(partsOf(one, text).parts).toEqual([])
  expect(partsOf(two, '1. Mow.\n\n2. Rake.\n3. Water.').parts).toEqual([])
})
