import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { partsOf } from '../../attach.web.ts'
import { arrived, finished, useDraft, withReceipts } from '../../drafts.web.ts'
import type { Outgoing } from '../../drafts.web.ts'
import { withEarlier, withLatest } from '../../loaded.web.ts'
import { entries, session } from '../fixtures.ts'

beforeEach(() => localStorage.clear())

it('keeps a draft with the session it was started in until the user moves it', () => {
  const draft = useDraft(() => 'tools/l-1')
  draft.write('Water', 's-1')
  flush()
  draft.write('Water it', 's-2')
  flush()
  expect(draft.kept()).toMatchObject({ text: 'Water it', session: 's-1' })
  draft.sendTo('s-2')
  flush()
  expect(draft.kept()).toMatchObject({ text: 'Water it', session: 's-2' })
  expect(localStorage.getItem('cockpit-lane.drafts')).toContain('Water it')
})

it('empties the box when its message goes out, also when it ended in a space', () => {
  const draft = useDraft(() => 'tools/l-3')
  draft.write('Water it \n', 's-1')
  flush()
  draft.start({ key: 'a', session: 's-1', text: 'Water it', after: 0, state: 'sending' })
  flush()
  expect(draft.kept()).toMatchObject({ text: '', session: undefined, outgoing: [{ key: 'a' }] })
})

it('empties the box when another tab sent the same words', () => {
  const draft = useDraft(() => 'tools/l-4')
  draft.write('Water it', 's-1')
  flush()
  localStorage.setItem('cockpit-lane.drafts', '{}')
  dispatchEvent(new StorageEvent('storage', { key: 'cockpit-lane.drafts' }))
  flush()
  expect(draft.kept().text).toBe('')
})

it('drops a receipt once its message shows in the chat, one message for one receipt', () => {
  const item = (key: string, after: number): Outgoing => ({
    key,
    session: 's-1',
    text: 'How are the tomatoes?',
    after,
    state: 'sent',
  })
  const chat = { session: 's-1', entries }
  expect(arrived([item('a', 0), item('b', 0)], chat).map(({ key }) => key)).toEqual(['a'])
  expect(arrived([item('c', 4)], chat)).toEqual([])
  expect(arrived([item('a', 0)], { ...chat, session: 's-2' })).toEqual([])
  const secret = { ...item('d', 0), text: 'Use API_KEY=tomato' }
  const shown = {
    ...entries[0],
    model: [{ role: 'user' as const, content: 'Use API_KEY=[hidden]', timestamp: 0 }],
  }
  expect(arrived([secret], { ...chat, entries: [shown] })).toEqual([secret])
})

it('drops a sent message whose place is above the page, and never one that may still wait', () => {
  const item = (state: Outgoing['state'], change: Partial<Outgoing> = {}): Outgoing => ({
    key: 'a',
    session: 's-1',
    text: 'Water it',
    after: 5,
    state,
    ...change,
  })
  const isDropped = (sent: Outgoing, before = '9', isResting = true, now = 's-1') =>
    finished([sent], { session: now, before }, isResting).length > 0
  expect(isDropped(item('read'))).toBe(true)
  expect(isDropped(item('sent'))).toBe(true)
  expect(isDropped(item('read'), '1', true, 's-2')).toBe(true)
  expect(isDropped(item('sent'), '9', true, 's-2')).toBe(false)
  expect(isDropped(item('sent'), '5')).toBe(false)
  expect(isDropped(item('sent'), '9', false)).toBe(false)
  expect(isDropped(item('sent', { followed: true }))).toBe(false)
  expect(isDropped(item('sent', { thread: true }))).toBe(false)
  for (const state of ['sending', 'queued', 'unknown', 'refused', 'withdrawn'] as const)
    expect(isDropped(item(state))).toBe(false)
})

it('keeps earlier pages while the chat grows, and starts over when a read missed some', () => {
  const [first, ...rest] = entries
  const tail = withLatest(undefined, { ...session, entries: rest, before: '1' })
  const whole = withEarlier(tail, { entries: [first], skipped: 0 })
  expect(whole).toMatchObject({ entries, before: undefined })
  const grown = withLatest(whole, { ...session, entries: rest.slice(1), before: '2' })
  expect(grown).toMatchObject({ entries, before: undefined })
  expect(grown.entries.at(-1)).toBe(entries.at(-1))
  const missed = withLatest(whole, { ...session, entries: [], before: '90' })
  expect(missed).toMatchObject({ entries: [], before: '90' })
})

it('puts a receipt under the very message the session holds, never under its twin', () => {
  const item = (id: string, state: Outgoing['state']): Outgoing => ({
    key: id,
    id,
    session: 's-1',
    text: 'How are the tomatoes?',
    after: 0,
    state,
    followed: true,
  })
  const failed = item('m-1', 'withdrawn')
  const again = item('m-2', 'queued')
  const held = [{ ...entries[0], data: { message: 'm-2' } }, ...entries.slice(1)]
  expect(arrived([failed, again], { session: 's-2', entries: held })).toEqual([again])
  const words = (state: Outgoing['state']) =>
    withReceipts(held, [failed, { ...again, state }]).find(
      ({ kind }) => kind === 'cockpit-lane.receipt',
    )?.data
  expect(words('queued')).toEqual({ words: 'Sent' })
  expect(words('read')).toEqual({ words: 'Read' })
  for (const state of ['unknown', 'withdrawn', 'refused'] as const)
    expect(words(state)).toBeUndefined()
})

it('keeps what another tab saved while this one types', () => {
  const draft = useDraft(() => 'tools/l-2')
  draft.write('Water', 's-1')
  flush()
  const outgoing: Outgoing[] = [
    { key: 'a', session: 's-1', text: 'Sow', after: 0, state: 'queued', followed: true },
  ]
  const other = { text: 'Other draft', session: 's-1', outgoing }
  localStorage.setItem('cockpit-lane.drafts', JSON.stringify({ 'tools/l-2': other }))
  draft.settle('a', { state: 'read' })
  flush()
  expect(draft.kept()).toMatchObject({ text: 'Water', outgoing: [{ key: 'a', state: 'read' }] })
  expect(localStorage.getItem('cockpit-lane.drafts')).toContain('Other draft')
  draft.write('Water it', 's-1')
  flush()
  expect(draft.kept()).toMatchObject({ text: 'Water it', outgoing: [{ key: 'a' }] })
})

it('calls a message interrupted only when its page closed, not while another tab still sends it', async () => {
  const load = async () => {
    vi.resetModules()
    return (await import('../../drafts.web.ts')).useDraft(() => 'tools/u')
  }
  const other = await load()
  const mine = useDraft(() => 'tools/u')
  mine.start({ key: 'k', session: 's-1', text: 'Water it', after: 0, state: 'sending' })
  dispatchEvent(new StorageEvent('storage', { key: 'cockpit-lane.drafts' }))
  flush()
  expect(other.kept().outgoing).toMatchObject([{ key: 'k', state: 'sending' }])
  expect((await load()).kept().outgoing).toMatchObject([{ key: 'k', state: 'unknown' }])
  mine.settle('k', { state: 'sent' })
  dispatchEvent(new StorageEvent('storage', { key: 'cockpit-lane.drafts' }))
  flush()
  expect(other.kept().outgoing).toMatchObject([{ key: 'k', state: 'sent' }])
})

const file = (letter: string) =>
  `Attached file: \`${letter}.txt\` (1 KB, text/plain) at \`0000000000005-${letter.repeat(32)}.txt\``

it('keeps the files of a message that did not go, and clears a draft that did', () => {
  const draft = useDraft(() => 'tools/l-3')
  const item = (text: string): Outgoing => ({
    key: 'a',
    session: 's-1',
    text,
    after: 0,
    state: 'refused',
  })
  draft.write(`Water \n\n${file('a')}`, 's-1')
  flush()
  draft.start(item(`Water\n\n${file('a')}`))
  flush()
  expect(draft.kept().text).toBe('')
  draft.write(`Sow\n\n${file('b')}`, 's-1')
  flush()
  draft.putBack(item(`Water\n\n${file('a')}`))
  flush()
  expect(draft.kept().text).toBe(`Water\n\nSow\n\n${file('a')}\n${file('b')}`)
  expect(partsOf(draft.kept().text)).toMatchObject({
    text: 'Water\n\nSow',
    files: [{ name: 'a.txt' }, { name: 'b.txt' }],
  })
})

it('knows a message to an Ultimate again although its file has another path there', () => {
  const text = `Water\n\n${file('a')}`
  const item: Outgoing = { key: 'a', session: 's-1', text, after: 0, state: 'sent' }
  const said = (content: string) => ({
    session: 's-1',
    entries: [{ ...entries[0], model: [{ role: 'user' as const, content, timestamp: 0 }] }],
  })
  const there = 'Attached file: `a.txt` (1 KB, text/plain) at `/srv/attachments/u/a.txt`'
  expect(arrived([item], said(`Water\n\n${there}`))).toEqual([item])
  expect(arrived([item], said('Water'))).toEqual([])
})

it('keeps a message meant for a new thread out of the chat it was written in', () => {
  const draft = useDraft(() => 'tools/ultimate:tools')
  draft.asThread(true)
  flush()
  draft.write('How are the tomatoes?', 's-1')
  flush()
  expect(localStorage.getItem('cockpit-lane.drafts')).toContain('"thread":true')
  const item: Outgoing = {
    key: 'a',
    session: 's-1',
    text: 'How are the tomatoes?',
    after: 0,
    state: 'unknown',
    thread: true,
  }
  draft.start(item)
  flush()
  expect(draft.kept().thread).toBeUndefined()
  expect(arrived(draft.kept().outgoing, { session: 's-1', entries })).toEqual([])
  draft.write('For this chat', 's-1')
  flush()
  expect(draft.putBack(item)).toBe(false)
  flush()
  expect(draft.kept()).toMatchObject({ text: 'For this chat', outgoing: [item] })
  draft.write('', 's-1')
  flush()
  expect(draft.putBack(item)).toBe(true)
  flush()
  expect(draft.kept()).toMatchObject({ text: item.text, thread: true, outgoing: [] })
})
