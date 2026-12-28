import type { PrototypePageAction } from './refs.ts'

export type SavedPage = Extract<(typeof PrototypePageAction)['result'], { state: 'saved' }>

const mostLetters = 24_000_000
const opened = new Map<string, SavedPage>()

export const openedPage = (key: string) => opened.get(key)

export function keepPage(key: string, page: SavedPage) {
  opened.delete(key)
  opened.set(key, page)
  let letters = 0
  for (const [each, { html }] of [...opened].toReversed()) {
    letters += html.length
    if (letters > mostLetters) opened.delete(each)
  }
}
