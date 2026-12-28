import { expect, it } from 'vitest'
import { starsIn } from '../stars.shared.ts'

const drawn = (text: string) => {
  const pieces = starsIn(text)
  const bold = pieces.filter(({ as }) => as === 'bold').map((piece) => piece.text)
  return { joined: pieces.map((piece) => piece.text).join(''), bold }
}

it('makes the words between two pairs of stars bold and keeps every character', () => {
  const text = '* **Risk:** `*.jpg` goes\n  Delete **3 files**?'
  expect(drawn(text)).toEqual({ joined: text, bold: ['Risk:', '3 files'] })
})

it.each([
  '**',
  '2 ** 3 ** 4',
  'Delete **/*.jpg and old/**',
  '/tmp/**cache**/x',
  'Delete **/cache and logs/** now?',
  'Send “**Delete” and “now**” to my-app?',
  '**Not\nsafe** to delete',
  '**Not **safe** to delete**',
  '***Risk***',
  '**Risk:** and one more **',
  '`**Risk:**`',
  '```\n**Risk:**\n```',
  '**Risk: `a** b`',
  '**Ri\u200Bsk:** gone',
  '**Risk:** \u202Eenog',
])('leaves odd stars plain, every character in place: %j', (text) => {
  expect(drawn(text)).toEqual({ joined: text, bold: [] })
})
