import { settle } from '@ui-sdk/core/testing'
import { createSignal, flush, For, Show } from 'solid-js'
import { expect, it, onTestFinished, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { UiWrite } from '../../../../web/src/sdk/ui-state.ts'
import { Dictation, provide, ROOT, useAction } from '../../../../web/src/sdk/solid.ts'
import { places } from '../../../cockpit/test/fixtures.ts'
import { AnsweredAction, AsksAction } from '../../refs.ts'
import type { Ask } from '../../refs.ts'
import { ask, moveAsk } from '../fixtures.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  answers: {} as Record<string, unknown>,
  sent: [] as unknown[],
  looked: [] as unknown[],
}))
Element.prototype.scrollIntoView = () => {}
vi.stubGlobal('matchMedia', () => ({
  matches: true,
  addEventListener() {},
  removeEventListener() {},
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(async (input, init) => {
    const path = input as string
    const name = path.replace('/api/extensions/', '').replace('/actions', '')
    if (/^cockpit-(inbox\/answer|lane\/answerPermission)$/.test(name))
      harness.sent.push(JSON.parse(init!.body as string).args)
    if (name === 'cockpit-inbox/outcome') harness.looked.push(JSON.parse(init!.body as string).args)
    const answer = await harness.answers[name]
    if (answer instanceof Error) throw answer
    if (answer) return Response.json({ result: answer })
    return harness.server?.handle(path, init) ?? Response.json({ ok: true })
  })
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(vi.fn<UiWrite>()),
  }
})

import { registry, store } from '../../../../web/src/sdk/client.ts'
import {
  answerToApprove,
  approve,
  check,
  comment as writeComment,
  discard,
  draftOf,
  isComplete,
  pick,
  prepare,
  putStored,
  sendUnlessScanNeeded,
  storedDraft,
  unsureOf,
} from '../../drafts.web.ts'
import { InboxPage, LaneQuestions } from '../../inbox.solid.tsx'
import { PermissionCard } from '../../permission.solid.tsx'
import { isOver } from '../../permission.web.ts'
import { Card, Sent } from '../../question.solid.tsx'
import { throughTerminal } from '../../route.web.ts'
import type { Route } from '../../route.web.ts'
import { ExactText } from '../../exact.solid.tsx'

harness.server = fakeSubscriptions(harness.sources)
let clock = 0
const time = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000))

it('shows a question with pictures, preselects nothing, and sends the choice with its comment', async () => {
  Object.assign(harness.answers, {
    'cockpit/places': { places },
    'cockpit-inbox/asks': {
      asks: [
        ask('q-1'),
        ask('q-2', { place: 'garden', lane: 'orchard' }),
        ask('q-3', { place: null, lane: 'shed' }),
        ask('q-4', { delivery: 'pending' }),
      ],
      said: [],
      unread: [],
      freshness: { state: 'fresh', at: 0 },
    },
    'cockpit-inbox/picture': { mimeType: 'image/png', data: 'AAAA' },
    'cockpit-inbox/answer': { sent: true },
  })
  store.start()
  harness.sources.at(-1)?.open()
  const page = renderSolid(() => <InboxPage page={{ page: 'inbox' }} place="tools" />)
  const button = (label: string) => page.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)
  await vi.waitFor(() => {
    flush()
    expect(page.querySelectorAll('img')).toHaveLength(2)
  })
  expect(page.textContent).toMatch(/^InboxTools.*Which.*Garden.*In no project.*Answer on its way/)
  expect(page.textContent).not.toMatch(/orchard|shed/)
  expect(page.querySelector('fieldset input:checked')).toBeNull()
  expect(page.textContent).toContain('Recommended')
  expect(button('Send your answer to tools')!.disabled).toBe(true)

  page.querySelector<HTMLInputElement>('fieldset input[type="radio"]')!.click()
  flush()
  const comment = page.querySelector<HTMLTextAreaElement>('textarea[placeholder^="Add a comment"]')!
  comment.setRangeText('Leave a path')
  comment.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  await settle()
  button('Send “Rows” to tools')!.click()
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toContain('Sent to tools')
  })
  expect(page.querySelector('nav [aria-current]')!.getAttribute('aria-label')).toContain('orchard')
  expect(harness.sent).toMatchObject([
    { qid: 'q-1', selections: [[0]], comments: ['Leave a path'] },
  ])
})

function pasteInto(page: Element, ...names: string[]) {
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2, height: 2, close() {} }))
  const convertToBlob = async () => new Blob(['small'], { type: 'image/png' })
  const drawn = { getContext: () => ({ drawImage() {} }), convertToBlob }
  vi.stubGlobal('OffscreenCanvas', function OffscreenCanvas() {
    return drawn
  })
  const paste = new Event('paste', { bubbles: true, cancelable: true })
  const items = (names.length ? names : ['bed.png']).map((name) => {
    const file = new File(['picture'], name, { type: 'image/png' })
    return { kind: 'file', type: file.type, getAsFile: () => file }
  })
  Object.assign(paste, { clipboardData: { items, getData: () => '' } })
  page.querySelector('textarea')!.dispatchEvent(paste)
}

it('sends a pasted picture alone as the answer, and takes none for an approval', async () => {
  const id = `1760000000000-${'b'.repeat(32)}.png`
  Object.assign(harness.answers, {
    'cockpit-lane/uploadFile': { id },
    'cockpit-inbox/answer': { sent: true },
  })
  const asked = ask('q-pasted')
  const refresh = async () => {}
  const page = renderSolid(() => <Card ask={asked} place="tools" refresh={refresh} />)
  pasteInto(page)
  await vi.waitFor(() => {
    flush()
    expect(draftOf(asked).comments[0]).toContain(id)
  })
  await sendUnlessScanNeeded(asked, async () => {})
  expect(harness.sent.at(-1)).toMatchObject({
    comments: [null],
    files: [[{ id, name: 'bed.png' }]],
  })

  const approval = ask('q-yes', {
    approval: { categories: ['deploy'], action: 'Go' },
    lane: 'shed',
    questions: [{ ...asked.questions[0], question: 'Go?', options: [] }],
  })
  const card = renderSolid(() => <Card ask={approval} place="tools" refresh={refresh} />)
  expect(card.querySelector('textarea')).not.toBeNull()
  expect(card.querySelector('input[type="file"]')).toBeNull()
})

it('keeps uploading a picture when its question is left, and holds Send until then', async () => {
  const id = `1760000000001-${'c'.repeat(32)}.png`
  const { promise, resolve } = Promise.withResolvers<{ id: string }>()
  harness.answers['cockpit-lane/uploadFile'] = promise
  const [one] = ask('q').questions
  const asked = ask('q-left', {
    app: { port: 4900, conversation: 42, message: 4 },
    questions: [one, { ...one, question: 'And the paths?' }],
  })
  const page = renderSolid(() => (
    <Card ask={asked} place="tools" refresh={() => Promise.resolve()} />
  ))
  pick(asked, 0, [0])
  flush()
  pasteInto(page)
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toContain('Uploading bed.png')
  })
  page.querySelector<HTMLButtonElement>('[aria-label^="Question 2 of 2"]')!.click()
  flush()
  pick(asked, 1, [1])
  await vi.waitFor(() => {
    flush()
    page.querySelectorAll('button').forEach((each) => each.textContent === 'Next' && each.click())
    flush()
    expect(page.textContent).toMatch(/Your answers.*Uploading bed\.png/)
  })
  expect(isComplete(draftOf(asked))).toBe(false)
  resolve({ id })
  await vi.waitFor(() => {
    flush()
    expect(isComplete(draftOf(asked))).toBe(true)
  })
  expect(draftOf(asked).comments[0]).toContain(id)
})

it('keeps every picture of one paste, and holds Send for one after a pasted file line', async () => {
  const foreign = 'Look\n\nAttached file: `plan.pdf` (1 KB, application/pdf) at `/garden/plan.pdf`'
  harness.answers['cockpit-lane/uploadFile'] = new Promise(() => {})
  const asked = ask('q-several')
  const page = renderSolid(() => (
    <Card ask={asked} place="tools" refresh={() => Promise.resolve()} />
  ))
  writeComment(asked, 0, foreign)
  flush()
  pasteInto(page, 'a.png', 'b.png')
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toMatch(/Uploading a\.png.*Uploading b\.png/)
  })
  expect(draftOf(asked).comments[0]).toContain(foreign)
  expect(isComplete(draftOf(asked))).toBe(false)
  discard('q-several')
})

it('keeps dictated words that arrive after the question changed and was left', async () => {
  let microphone = () => (_words: string) => {}
  const dictation = provide(Dictation, (input) => {
    microphone = () => input.insert
    return null
  })
  await registry.setLoaders({
    '/extensions/test/web.solid.tsx': async () => ({ default: { provides: [dictation] } }),
  })
  const [asked, setAsked] = createSignal(ask('q-changed'))
  const [isOpen, setOpen] = createSignal(true)
  renderSolid(() => (
    <Show when={isOpen()}>
      <Card ask={asked()} place="tools" refresh={() => Promise.resolve()} />
    </Show>
  ))
  flush()
  const started = microphone()
  const changed = ask('q-changed', { revision: 'b'.repeat(64) })
  setAsked(changed)
  flush()
  setOpen(false)
  flush()
  started('Rows, please')
  flush()
  expect(draftOf(changed).comments).toEqual(['Rows, please'])
  await registry.setLoaders({})
})

it('shows an answer as sent when it was recorded but its reply was lost', async () => {
  harness.sent.length = 0
  Object.assign(harness.answers, {
    'cockpit-inbox/answer': new TypeError('Failed to fetch'),
    'cockpit-inbox/outcome': { outcome: 'answered', answer: 'sent' },
  })
  const page = renderSolid(() => (
    <InboxPage page={{ page: 'inbox', question: 'q-3' }} place="tools" />
  ))
  await vi.waitFor(() => {
    flush()
    expect(page.querySelector('fieldset input[type="radio"]')).not.toBeNull()
  })
  page.querySelector<HTMLInputElement>('fieldset input[type="radio"]')!.click()
  flush()
  await settle()
  page.querySelector<HTMLButtonElement>('[aria-label="Send “Rows” to shed"]')!.click()
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toContain('You chose Rows')
  })
  expect(harness.sent).toHaveLength(1)
})

it('says an answer was approved only when no request without a scan could have recorded it', async () => {
  const answer = (qid: string) => ({
    qid,
    revision: 'a'.repeat(64),
    key: storedDraft(qid)!.key,
    selections: [[0]],
    comments: [null],
  })
  const recorded = {
    prepare: async () => ({ state: 'sent' as const }),
    send: async () => ({ sent: false as const, message: 'Lost', lost: true as const }),
  } as unknown as Route
  const proof = {} as Parameters<typeof approve>[1]
  const shown = (qid: string) => renderSolid(() => <Sent draft={storedDraft(qid)!} />).textContent
  const lostWithoutScan = async (qid: string) => {
    Object.assign(harness.answers, {
      'cockpit-inbox/answer': new TypeError('Failed to fetch'),
      'cockpit-inbox/outcome': { outcome: 'open', answer: 'unknown' },
    })
    await sendUnlessScanNeeded(ask(qid), async () => {})
    flush()
  }
  for (const qid of ['q-10', 'q-11', 'q-12']) pick(ask(qid), 0, [0])
  flush()

  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('The quota has been exceeded.')
  })
  const send = vi.fn<Route['send']>()
  expect(await approve(answer('q-10'), proof, { ...recorded, send })).toEqual({
    state: 'refused',
    message: expect.stringMatching(/^Not sent\. .*storage.*exceeded\.$/) as string,
  })
  expect(send).not.toHaveBeenCalled()
  full.mockRestore()

  await approve(answer('q-10'), proof, recorded)
  flush()
  expect(shown('q-10')).toContain('· Approved')
  await prepare(answer('q-10'), recorded)
  flush()
  expect(shown('q-10')).toContain('· Approved')

  const { key } = answer('q-11')
  const again = { sent: false as const, message: 'Scan again.', newKey: true as const, scan: true }
  await approve(answer('q-11'), proof, { ...recorded, send: async () => again } as Route)
  await approve({ ...answer('q-11'), key }, proof, recorded)
  expect(storedDraft('q-11')).toMatchObject({ key, lost: true })
  await lostWithoutScan('q-11')
  await prepare(answer('q-11'), recorded)
  flush()
  expect(shown('q-11')).toMatch(/Sent[^·]*$/)

  await approve(answer('q-12'), proof, recorded)
  flush()
  await lostWithoutScan('q-12')
  expect(shown('q-12')).toMatch(/Sent[^·]*$/)
})

it('shows a question open in a terminal with its choices and no way to answer, and never calls a gap empty', async () => {
  const reason = 'orchard on far waits for you, but its question cannot be read here.'
  harness.answers['cockpit-inbox/asks'] = {
    asks: [],
    said: [],
    unread: [{ place: 'garden', laneId: 'l-9', reason }],
    freshness: { state: 'fresh', at: 0 },
  }
  const { host, lane, at, questions } = ask('q-4', { host: 'far' })
  const asking = { qid: 'far:session:call', host, lane, at, questions }
  const chat = renderSolid(() => <LaneQuestions asking={asking} lane="l-1" place="tools" />)
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(AsksAction, null, { conversation: ROOT }))
    return null
  })
  await refetch!()
  const inbox = renderSolid(() => <InboxPage page={{ page: 'inbox' }} place="garden" />)
  await vi.waitFor(() => {
    flush()
    expect(inbox.textContent).toContain(reason)
  })
  expect(inbox.textContent).toContain('Questions may be missing.')
  expect(inbox.textContent).not.toContain('Nothing needs you')
  expect(chat.textContent).toMatch(/Which layout for the beds\?.*Rows.*Squares/)
  expect(chat.textContent).toContain('Answer in its terminal on far.')
  expect(chat.querySelector('input, [aria-label^="Send"]')).toBeNull()
})

it('sends an answer that was not recorded under a new key, because the old one is refused', async () => {
  const [picker, card] = [ask('picker:p-1'), ask('q-20')]
  const lost = { find: async () => 'not_sent' as const } as unknown as Route
  for (const each of [picker, card]) pick(each, 0, [0])
  flush()
  const keys = () => [picker, card].map(({ qid }) => storedDraft(qid)!.key)
  const spent = keys()
  for (const each of [picker, card]) await check(each, lost, async () => {})
  flush()
  for (const [at, { qid }] of [picker, card].entries()) {
    expect(keys()[at]).not.toBe(spent[at])
    expect(storedDraft(qid)).toMatchObject({
      picks: [[0]],
      message: 'It was not recorded. Send it again.',
    })
  }
  const { key } = storedDraft(card.qid)!
  const closed = {
    prepare: async () => ({ state: 'refused', message: 'Closed', newKey: true }),
  } as unknown as Route
  await prepare({ qid: card.qid, key } as Parameters<typeof prepare>[0], closed)
  expect(storedDraft(card.qid)!.key).not.toBe(key)
})

it('says what a check found when the answer is still unconfirmed, and keeps what was typed meanwhile', async () => {
  const waiting = ask('q-21')
  const { promise, resolve } = Promise.withResolvers<'unknown'>()
  const route = { find: () => promise } as unknown as Route
  pick(waiting, 0, [0])
  flush()
  await check(waiting, { find: async () => 'unknown' } as unknown as Route, async () => {})
  flush()
  expect(storedDraft('q-21')!.message).toMatch(/^Checked at .+ still not known/)
  const checking = check(waiting, route, async () => {})
  writeComment(waiting, 0, 'Leave a path')
  flush()
  resolve('unknown')
  await checking
  flush()
  expect(storedDraft('q-21')).toMatchObject({ comments: ['Leave a path'], message: undefined })
  discard('q-21')
})

it('keeps a choice and a comment when the phone drops the page, and checks an answer cut off by it', async () => {
  localStorage.clear()
  const { promise, resolve } = Promise.withResolvers<{ sent: boolean }>()
  harness.answers['cockpit-inbox/answer'] = promise
  const [open, cutOff] = [ask('q-30'), ask('q-31')]
  for (const each of [open, cutOff]) pick(each, 0, [1])
  flush()
  writeComment(open, 0, 'Leave a path')
  flush()
  const sending = sendUnlessScanNeeded(cutOff, async () => {})
  flush()
  const key = storedDraft('q-30')!.key
  vi.resetModules()
  const next = await import('../../drafts.web.ts')
  expect(next.unsentTexts()).toMatchObject([
    { ask: { qid: 'q-30', lane: 'tools', questions: [] }, comments: ['Leave a path'] },
  ])
  expect(next.draftOf(open)).toMatchObject({
    state: 'open',
    key,
    picks: [[1]],
    comments: ['Leave a path'],
  })
  expect(next.answerToApprove(open)).toMatchObject({ key, selections: [[1]] })
  flush()
  expect(next.storedDraft('q-30')).toMatchObject({ key })
  expect(next.draftOf(cutOff)).toMatchObject({
    state: 'open',
    picks: [[1]],
    message: expect.stringContaining("won't be sent twice") as string,
  })
  expect(next.draftOf({ ...open, revision: 'b'.repeat(64) })).toMatchObject({
    changed: true,
    picks: [[]],
    comments: ['Leave a path'],
  })
  next.discard('q-30')
  discard('q-30')
  flush()
  expect(next.unsentTexts()).toEqual([])
  expect(localStorage.getItem('cockpit-inbox.drafts')).not.toContain('Leave a path')
  resolve({ sent: true })
  await sending
})

it('forgets words another tab kept once that tab no longer has them', async () => {
  const question = ask('q-35')
  writeComment(question, 0, 'Leave a path')
  flush()
  vi.resetModules()
  const other = await import('../../drafts.web.ts')
  expect(other.unsentTexts()).toMatchObject([{ comments: ['Leave a path'] }])
  discard('q-35')
  dispatchEvent(new StorageEvent('storage', { key: 'cockpit-inbox.drafts' }))
  flush()
  expect(other.unsentTexts()).toEqual([])
})

it('says that a picture was not sent when its question closed first', async () => {
  const closed = ask('q-41', { place: 'shed', laneId: 'l-41' })
  const id = `1760000000002-${'d'.repeat(32)}.png`
  writeComment(closed, 0, `Attached file: \`bed.png\` (4 KB, image/png) at \`${id}\``)
  flush()
  Object.assign(harness.answers, {
    'cockpit-inbox/asks': { asks: [], said: [], unread: [], freshness: { state: 'fresh', at: 0 } },
    'cockpit-inbox/outcome': { outcome: 'answered', answer: 'not_sent' },
  })
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(AsksAction, null, { conversation: ROOT }))
    return null
  })
  await refetch!()
  const page = renderSolid(() => (
    <InboxPage page={{ page: 'inbox', question: 'q-41' }} place="shed" />
  ))
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toMatch(/Closed before you sent.*Only a picture/)
    expect(page.textContent).toContain('Your picture was not sent.')
  })
  page.querySelector<HTMLButtonElement>('[aria-label="Discard the picture"]')!.click()
  flush()
  expect(page.textContent).not.toContain('Your picture was not sent.')
  expect(storedDraft('q-41')).toBeUndefined()
})

it('lists text typed for a question that closed before it was sent, to copy or discard', async () => {
  const closed = ask('q-40', { place: 'shed', laneId: 'l-40' })
  writeComment(closed, 0, 'Leave a wide path')
  flush()
  Object.assign(harness.answers, {
    'cockpit-inbox/asks': { asks: [], said: [], unread: [], freshness: { state: 'fresh', at: 0 } },
    'cockpit-inbox/outcome': { outcome: 'withdrawn', answer: 'not_sent' },
  })
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(AsksAction, null, { conversation: ROOT }))
    return null
  })
  await refetch!()
  const list = renderSolid(() => <InboxPage page={{ page: 'inbox' }} place="shed" />)
  await vi.waitFor(() => {
    flush()
    expect(list.textContent).toMatch(/Closed before you sent.*“Leave a wide path”/)
  })
  list.remove()
  const page = renderSolid(() => (
    <InboxPage page={{ page: 'inbox', question: 'q-40' }} place="shed" />
  ))
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toContain('Your comment was not sent.')
  })
  expect(harness.looked.at(-1)).toEqual({ qid: 'q-40' })
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => {})
  vi.stubGlobal('navigator', { platform: navigator.platform, clipboard: { writeText } })
  page.querySelector<HTMLButtonElement>('[aria-label="Copy the text you typed"]')!.click()
  expect(writeText).toHaveBeenCalledWith('Leave a wide path')
  page.querySelector<HTMLButtonElement>('[aria-label="Discard the text you typed"]')!.click()
  flush()
  expect(page.textContent).not.toContain('Leave a wide path')
})

it('formats the context of a question, keeps its line breaks and loads nothing it names', () => {
  const about = ask('q-5')
  about.questions[0].question =
    '**Two** beds are free.\nOne is wet.\n\n![](https://example.com/seen.png)\n\nWhich bed?'
  const page = renderSolid(() => (
    <Card ask={about} place="tools" refresh={() => Promise.resolve()} />
  ))
  expect(page.querySelector('.markdown strong')?.textContent).toBe('Two')
  expect(page.querySelector('.markdown p')?.textContent).toBe('Two beds are free.\nOne is wet.')
  expect(page.textContent).not.toContain('**')
  expect(page.querySelector('img[src^="https:"]')).toBeNull()
})

it('shows every word of what an approval covers, and markup in other questions as text', () => {
  const words = 'Delete <old-photos>.\n<!-- and the backups -->\n[a]: https://example.com "all"'
  const about = ask('q-6')
  about.questions[0].question = `${words}\n\nGo ahead?`
  const show = (change: Partial<Ask>) => {
    const page = renderSolid(() => (
      <Card ask={{ ...about, ...change }} place="tools" refresh={() => Promise.resolve()} />
    ))
    const { textContent } = page
    page.remove()
    return textContent
  }
  expect(show({ approval: { categories: ['deletion'], action: words } })).toContain(words)
  const partly = 'Go ahead?\nDelete the backups too.'
  expect(show({ approval: { categories: ['deletion'], action: partly } })).toContain(partly)
  expect(show({ approval: { categories: ['deletion'], action: 'Go ahead.' } })).not.toContain(
    'Go ahead.',
  )
  expect(show({ mayApprove: true })).toContain(words)
  const drawn = (text: string) => {
    const page = renderSolid(() => <ExactText text={text} />)
    const { textContent, innerHTML } = page
    page.remove()
    return { textContent, innerHTML }
  }
  expect(drawn('**Still blocks:**\n- spending;\n- run `rm **/*.jpg`').textContent).toBe(
    'Still blocks:• spending;• run `rm **/*.jpg`',
  )
  expect(drawn('- keep\n  - not this').textContent).toBe('• keep  • not this')
  expect(drawn('**1. The gate.** It shuts.').textContent).toBe('1. The gate. It shuts.')
  expect(drawn('- **1. The gate.** x').textContent).toBe('- 1. The gate. x')
  for (const exact of [
    'Delete **/*.jpg and old/**',
    'Delete /tmp/**cache**/x',
    'Pay 2**3**4',
    'Pay 2 **3** 4',
    '`1``0` GBP',
    'rm `ls` /tmp',
    'rm -rf **cache**',
    'rm -rf **1. cache**',
    'rm -rf **1. cache dir**',
    'cp **2. log.txt** /x',
    '- `500` GBP',
    '* * * * * /bin/wipe',
    '- 500 GBP',
    'Wipe [a](https://b.c)',
  ])
    expect(drawn(exact).textContent).toBe(exact)
  const shown = show({})
  expect(shown).toContain('<old-photos>')
  expect(shown).toContain('<!-- and the backups -->')
})

it('calls a text closed only when the whole list was read, and unconfirmed when it may have been sent', async () => {
  localStorage.clear()
  const typed = (qid: string, laneId: string) => ask(qid, { place: 'pond', laneId })
  writeComment(typed('q-80', 'l-80'), 0, 'Still wanted')
  flush()
  writeComment(typed('q-81', 'l-81'), 0, 'Perhaps sent')
  flush()
  pick(typed('q-81', 'l-81'), 0, [0])
  flush()
  harness.answers['cockpit-inbox/answer'] = new TypeError('Failed to fetch')
  harness.answers['cockpit-inbox/outcome'] = { outcome: 'answered', answer: 'unknown' }
  await sendUnlessScanNeeded(typed('q-81', 'l-81'), async () => {})
  flush()
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(AsksAction, null, { conversation: ROOT }))
    return null
  })
  const list = renderSolid(() => <InboxPage page={{ page: 'inbox' }} place="pond" />)
  const read = async (unread: object[], freshness: object) => {
    harness.answers['cockpit-inbox/asks'] = { asks: [], said: [], unread, freshness }
    await refetch!()
    await settle()
    flush()
    return list.textContent
  }
  const fresh = { state: 'fresh', at: 0 }
  const gap = { place: 'pond', laneId: 'l-80', reason: 'Its question cannot be read here.' }
  expect(await read([gap], fresh)).toMatch(/Not confirmed.*“Perhaps sent”/)
  expect(list.textContent).not.toContain('Still wanted')
  expect(await read([], { state: 'stale', at: 0, reason: 'Late.' })).not.toContain('“')
  expect(await read([], fresh)).toMatch(
    /Closed before you sent.*“Still wanted”.*Not confirmed.*“Perhaps sent”/,
  )
})

const fromUltimate = (qid: string, change: Partial<Ask> = {}) =>
  ask(qid, {
    lane: '@ultimate',
    place: 'garden',
    laneId: 'ultimate:garden',
    lead: 'ultimate',
    app: { port: 4900, conversation: 42, message: 3 },
    ...change,
  })
const shownInbox = async (question: string | undefined, answers: object) => {
  harness.answers['cockpit-inbox/asks'] = {
    asks: [],
    said: [],
    unread: [],
    freshness: { state: 'fresh', at: 0 },
    ...answers,
  }
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(AsksAction, null, { conversation: ROOT }))
    return null
  })
  await refetch!()
  const [isOpen, setIsOpen] = createSignal(true)
  const page = renderSolid(() => (
    <Show when={isOpen()}>
      <InboxPage page={{ page: 'inbox', question }} place="garden" />
    </Show>
  ))
  flush()
  await settle()
  const close = async () => {
    setIsOpen(false)
    flush()
    await settle()
  }
  return Object.assign(page, { close })
}

it('never calls a question closed while its computer or its lane cannot be read', async () => {
  const qid = 'far:11111111-2222-4333-8444-555555555555:t1'
  const card = ask(qid, { host: 'far', laneId: 'l-2', place: 'garden' })
  const line = { place: 'garden', laneId: 'l-2', reason: 'far does not answer.' }
  const shows = async (words: RegExp, more: object = {}, asks: Ask[] = []) => {
    const page = await shownInbox(qid, { asks, unread: [{ ...line, ...more }] })
    await vi.waitFor(() => {
      flush()
      expect(page.textContent).toMatch(words)
    })
    const { textContent } = page
    await page.close()
    return textContent
  }
  const ends = (outcome: string) =>
    (harness.answers['cockpit-inbox/outcome'] = { outcome, answer: 'not_sent' })
  ends('unknown')
  await shows(/This question cannot be read/, { cannotRead: 'far' })
  await shows(/no longer open/, { cannotRead: 'box' })
  writeComment(card, 0, 'Water it first')
  flush()
  const words = await shows(/This question cannot be read/, { cannotRead: 'far' })
  expect(words).not.toMatch(/no longer open|Discard/)
  expect(harness.looked.at(-1)).toEqual({ qid })
  const mailed = (laneId: string) => [ask('q-mailed', { host: 'far', laneId, offSince: 1 })]
  await shows(/This question cannot be read/, {}, mailed('l-2'))
  await shows(/no longer open/, {}, mailed('l-3'))
  const mail = [ask('q-mailed', { host: 'far', laneId: 'l-2', place: 'garden' })]
  const besides = [{ behind: [{ ...line, cannotRead: 'far' }] }, { asks: mailed('l-2') }]
  for (const more of besides) {
    const page = await shownInbox(qid, { asks: mail, ...more })
    expect(page.textContent).toContain('This question cannot be read')
    expect(page.querySelector('[class*="inbox:hidden"] [role="alert"]')).toBeNull()
    expect(page.textContent).not.toContain('Water it first')
    await page.close()
  }
  ends('answered')
  writeComment(card, 0, 'Water both')
  flush()
  await shows(/already answered.*Discard/, { cannotRead: 'far' })
  await shows(/already answered.*Discard/)
  discard(qid)
})

it('takes a typed answer to a question of an Ultimate that offers no choices', async () => {
  harness.sent.length = 0
  harness.answers['cockpit-inbox/answer'] = { sent: true }
  const [question] = ask('q').questions
  const typed = fromUltimate('board.ask:garden:3', {
    questions: [{ ...question, question: 'What is the shed called?', options: [] }],
  })
  const page = await shownInbox(typed.qid, { asks: [typed] })
  const send = () => page.querySelector<HTMLButtonElement>('[aria-label^="Send your answer"]')!
  expect(send().disabled).toBe(true)
  const words = page.querySelector<HTMLTextAreaElement>('textarea[placeholder="Type your answer"]')!
  words.setRangeText('Potting shed')
  words.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
  await settle()
  send().click()
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toMatch(/You answered.*“Potting shed”/)
  })
  expect(harness.sent).toMatchObject([{ selections: [[]], comments: ['Potting shed'] }])
})

it('marks a possible approval with its project, and sends it only after a choice', async () => {
  harness.sent.length = 0
  harness.answers['cockpit-inbox/answer'] = { sent: true }
  const approval = fromUltimate('board.ask:garden:5', {
    mayApprove: true,
    asksApproval: true,
    project: 'Garden',
  })
  const page = await shownInbox(approval.qid, { asks: [approval] })
  expect(page.textContent).toContain('Possible approval')
  expect(page.querySelector('fieldset input:checked')).toBeNull()
  const button = (label: string) =>
    page.querySelector<HTMLButtonElement>(`[aria-label="${label} to @ultimate in Garden"]`)
  expect(button('Send your answer')!.disabled).toBe(true)
  page.querySelector<HTMLInputElement>('fieldset input[type="radio"]')!.click()
  flush()
  await settle()
  expect(harness.sent).toEqual([])
  expect(page.textContent).toContain('This may count as your approval.')
  button('Send “Rows”')!.click()
  await vi.waitFor(() => expect(harness.sent).toHaveLength(1))
})

it('draws the title of a possible approval bold without stars, and other exact titles as written', async () => {
  const asking = (words: string) => ({
    questions: [{ ...ask('q').questions[0], question: words }],
    mayApprove: true as const,
  })
  const title = '**Shared version**: does everything work as before?'
  const possible = fromUltimate('board.ask:garden:70', asking(title))
  const page = await shownInbox(possible.qid, { asks: [possible] })
  const bold = [...page.querySelectorAll('strong')].map(({ textContent }) => textContent)
  expect(bold).toEqual(['Shared version', 'Shared version'])
  expect(page.innerHTML).not.toContain('**')
  page.remove()
  for (const exact of [
    ask('q-71', { ...asking(title), approval: { categories: ['deletion'], action: title } }),
    ask('q-72', asking(title)),
    fromUltimate('board.ask:garden:74', asking('Clear **/cache now?')),
  ]) {
    const card = cardOf(exact, true)
    expect(card.querySelector('h3')!.textContent).toBe(exact.questions[0].question)
    card.remove()
  }
})

it('drops a typed answer when its question changes, so one tap cannot send it', () => {
  const [question] = ask('q').questions
  const asked = (words: string, revision: string) =>
    fromUltimate('board.ask:garden:6', {
      revision,
      questions: [{ ...question, question: words, options: [] }],
    })
  writeComment(asked('What is the shed called?', 'a'.repeat(64)), 0, 'Yes, that one')
  flush()
  const changed = asked('Shall I delete the shed?', 'b'.repeat(64))
  expect(draftOf(changed)).toMatchObject({ comments: [''], changed: true })
  writeComment(changed, 0, 'No')
  flush()
  expect(draftOf(changed)).toMatchObject({ comments: ['No'], changed: false })
})

it('links a possible approval of an Ultimate to its own chat, without a way to answer', async () => {
  const why = 'This could be an approval.'
  const linked = fromUltimate('board.ask:garden:4', { delivery: 'chat', revision: null, why })
  const page = await shownInbox(linked.qid, { asks: [linked] })
  expect(page.textContent).toContain(why)
  expect(page.querySelector('fieldset input, [aria-label^="Send"]')).toBeNull()
  expect([...page.querySelectorAll('a')].map((link) => link.href)).toEqual([
    'http://localhost:4900/?conversation=42&message=3',
  ])
})

it('links a question to the address of its own app, in its chat too', async () => {
  const linked = fromUltimate('board.ask:garden:8', {
    questions: [{ ...ask('q').questions[0], options: [] }],
    delivery: 'chat',
    revision: null,
    app: { origin: 'https://garden.example.com', port: 4900, conversation: 42, message: 8 },
  })
  const page = await shownInbox(linked.qid, { asks: [linked] })
  const chat = renderSolid(() => <LaneQuestions lane="ultimate:garden" place="garden" />)
  flush()
  for (const shown of [page, chat]) {
    const link = shown.querySelector<HTMLAnchorElement>('a[target="_blank"]')!
    expect(link.href).toBe('https://garden.example.com/?conversation=42&message=8')
    expect(link.rel).toBe('noopener noreferrer')
  }
})

it('says on every step of a locked card that it takes no answer here, and offers nothing to choose', async () => {
  const [question] = ask('q').questions
  const why = 'It has a quotation mark in it. Answer in its terminal on box.'
  const locked = { delivery: 'terminal', revision: null, why } as const
  const card = ask('locked', { place: 'garden', ...locked, questions: [question, question] })
  const page = await shownInbox(card.qid, { asks: [card] })
  const isLocked = () => {
    const pane = page.querySelector('section[aria-label^="Question from"]')!
    expect(pane.textContent).toMatch(/quotation mark in it\. Answer in its terminal on box\..*Rows/)
    expect(pane.querySelector('input, label, textarea, [aria-label^="Send"]')).toBeNull()
  }
  isLocked()
  page.querySelector<HTMLButtonElement>('[aria-label^="Question 2 of 2"]')!.click()
  flush()
  isLocked()
})

it('keeps the question of a computer that does not answer, without dead buttons, and an unconfirmed answer unconfirmed', async () => {
  const card = ask('far:s-1:t-1', { host: 'far' })
  pick(card, 0, [0])
  flush()
  const cutOff = { send: async () => ({ sent: false, message: '', lost: true }) }
  const { key } = storedDraft(card.qid)!
  const answer = {
    qid: card.qid,
    revision: card.revision!,
    key,
    selections: [[0]],
    comments: [null],
  }
  await approve(answer, {} as never, cutOff as unknown as Route)
  flush()
  const gone = { ...card, delivery: 'terminal', revision: null, offSince: Date.now() } as const
  const page = await shownInbox(card.qid, { asks: [gone] })
  const pane = () => page.querySelector('section[aria-label^="Question from"]')!
  expect(pane().textContent).toMatch(
    /far does not answer.*Last seen .*if it is still open.*Rows.*Not confirmed/,
  )
  expect(pane().textContent).not.toContain('in its terminal')
  expect(pane().querySelector('input, [aria-label^="Send"]')).toBeNull()
  discard(card.qid)
})

it('promises an answer to a computer that does not answer only what really happens to it', () => {
  const about = ask('far:mail-1:ask', { host: 'far', offSince: Date.now() })
  const words = (card: Ask) => {
    const page = cardOf(card)
    const { textContent } = page.querySelector('output')!
    page.remove()
    return textContent
  }
  expect(words(about)).toContain('It gets your answer when it is back.')
  const id = `1798275691691-${'a'.repeat(32)}.png`
  writeComment(about, 0, `Like this\n\nAttached file: \`beds.png\` (1 KB, image/png) at \`${id}\``)
  flush()
  expect(words(about)).toContain('Your picture can only go when it is back.')
  discard(about.qid)
  const approval = { categories: ['spending'], action: 'Buy it' }
  expect(words({ ...about, qid: 'far:mail-2:ask', approval })).toContain('approval may run out')
})

it('folds the open questions of the lead into one line that opens the Inbox', async () => {
  const two = [1, 2].map((id) => fromUltimate(`board.ask:garden:${id}`, { lane: `Bed ${id}` }))
  await shownInbox(undefined, { asks: two })
  const chat = renderSolid(() => <LaneQuestions folded lane="ultimate:garden" place="garden" />)
  flush()
  expect(chat.textContent).toBe('2 questions from this chat wait for you')
  expect(chat.querySelector('fieldset')).toBeNull()
})

it('lists a question asked in plain words as a way into that chat, never as one to answer', async () => {
  const said = { place: 'garden', laneId: 'l-1', lane: 'shed', host: 'box', lead: 'claude', at: 1 }
  const page = await shownInbox(undefined, { said: [{ ...said, text: 'Shall I water it?' }] })
  expect(page.textContent).toMatch(/^InboxGardenShall I water it\?/)
  expect(page.textContent).not.toContain('Nothing needs you')
  expect(page.querySelector('fieldset, [aria-label^="Send"]')).toBeNull()
})

it('says for how long a lane left its mail unread, unless it waits for an answer', async () => {
  const silent = (laneId: string, lane: string, unreachable = false) => ({
    place: 'garden',
    laneId,
    lane,
    host: 'box',
    unreachable,
    since: Date.now() - 14 * 3_600_000,
  })
  const page = await shownInbox(undefined, {
    asks: [
      ask('q', { place: 'garden', lane: 'orchard', laneId: 'l-1' }),
      ask('sent', { place: 'garden', lane: 'shed', laneId: 'l-2', delivery: 'pending' }),
      ask('far', { place: 'garden', lane: 'pond', laneId: 'l-3' }),
    ],
    silent: [
      silent('l-1', 'lane-orchard'),
      silent('l-2', 'lane-shed'),
      silent('l-3', 'lane-pond', true),
    ],
  })
  expect(page.textContent).toContain('shed on box has not taken its mail for 14 hours.')
  expect(page.textContent).toContain('pond on box has not taken its mail for 14 hours. It takes no')
  expect(page.textContent).not.toMatch(/orchard on box|lane-/)
})

const typeInto = (page: Element, placeholder: string, text: string) => {
  const field = page.querySelector<HTMLTextAreaElement>(`textarea[placeholder="${placeholder}"]`)!
  field.setRangeText(text)
  field.dispatchEvent(new InputEvent('input', { bubbles: true }))
  flush()
}

it('sends own words to a question with choices, and part of a card', async () => {
  harness.sent.length = 0
  harness.answers['cockpit-inbox/answer'] = { sent: true }
  const [question] = ask('q').questions
  const two = fromUltimate('board.ask:garden:30', {
    lane: 'Beds',
    questions: [question, { ...question, question: 'Which fence?' }],
  })
  const one = fromUltimate('board.ask:garden:29')
  const single = await shownInbox(one.qid, { asks: [one] })
  const radio = single.querySelector<HTMLInputElement>('fieldset input[type="radio"]')!
  radio.click()
  flush()
  expect(draftOf(one).picks).toEqual([[0]])
  radio.click()
  flush()
  expect(draftOf(one).picks).toEqual([[]])
  single.remove()
  const page = await shownInbox(two.qid, { asks: [two] })
  typeInto(page, 'Or type your own answer', 'Neither, plant a tree')
  await settle()
  for (const label of ['Next', 'Skip']) {
    ;[...page.querySelectorAll('button')].find((each) => each.textContent === label)!.click()
    flush()
  }
  const send = page.querySelector<HTMLButtonElement>('[aria-label^="Send 1 of 2"]')!
  expect(send.textContent).toBe('Send 1 of 2 to Beds')
  expect(page.textContent).toContain('Which fence?Not answered')
  expect(page.textContent).toContain('The other one stays unanswered.')
  send.click()
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toMatch(/You answered.*plant a tree.*Which fence\?Not answered/)
  })
  expect(harness.sent).toMatchObject([
    { selections: [[], []], comments: ['Neither, plant a tree', null] },
  ])
})

it('holds an answer that is too long in all and keeps its text', async () => {
  const page = await shownInbox('q-long', { asks: [ask('q-long')] })
  typeInto(page, 'Or type your own answer', '€'.repeat(8000))
  expect(page.textContent).toMatch(/too long to send in one go, by about 7,738 characters/)
  expect(page.querySelector('textarea')!.value).toHaveLength(8000)
})

it('says the ledger cannot be read also when an Ultimate has a question', async () => {
  const page = await shownInbox(undefined, {
    asks: [fromUltimate('board.ask:garden:31', { lane: 'Shed' })],
    freshness: { state: 'unavailable', reason: 'The ledger is down.' },
  })
  expect(page.querySelector('[role="alert"]')!.textContent).toContain('The ledger is down.')
})

it('keeps an answer that may have arrived unconfirmed when only its next try is refused', async () => {
  const refusal = { sent: false, message: 'Its clock is wrong.', newKey: true, onlyThisTry: true }
  const sendTwice = async (qid: string, first: unknown) => {
    pick(ask(qid), 0, [0])
    flush()
    const { key } = storedDraft(qid)!
    for (const reply of [first, refusal]) {
      Object.assign(harness.answers, {
        'cockpit-inbox/answer': reply,
        'cockpit-inbox/outcome': { outcome: 'open', answer: 'unknown' },
      })
      await sendUnlessScanNeeded(ask(qid), async () => {})
      flush()
    }
    return { hasOldKey: storedDraft(qid)!.key === key, message: storedDraft(qid)!.message }
  }
  expect(await sendTwice('q-lost', new TypeError('Failed to fetch'))).toEqual({
    hasOldKey: true,
    message: expect.stringMatching(/^Its clock is wrong\. Couldn't confirm/) as string,
  })
  expect(await sendTwice('q-refused', refusal)).toEqual({
    hasOldKey: false,
    message: 'Its clock is wrong.',
  })
})

const refusedNow = { sent: false, message: 'No.', newKey: true, onlyThisTry: true }

it('counts a try from another tab when its own next one is refused', async () => {
  const card = ask('q-tabs')
  pick(card, 0, [0])
  flush()
  vi.resetModules()
  const other = await import('../../drafts.web.ts')
  harness.answers['cockpit-inbox/answer'] = new TypeError('Failed to fetch')
  harness.answers['cockpit-inbox/outcome'] = { outcome: 'open', answer: 'unknown' }
  await sendUnlessScanNeeded(card, async () => {})
  harness.answers['cockpit-inbox/answer'] = refusedNow
  await other.sendUnlessScanNeeded(card, async () => {})
  flush()
  const { key, message } = other.storedDraft(card.qid)!
  expect(key).toBe(storedDraft(card.qid)!.key)
  expect(message).toMatch(/^No\. Couldn't confirm/)
  discard(card.qid)
})

it('counts a scan that is still on its way when the next one is refused', async () => {
  const card = ask('q-scans')
  pick(card, 0, [0])
  flush()
  const answer = answerToApprove(card)!
  const first = Promise.withResolvers<typeof refusedNow>()
  const through = (reply: unknown) => ({ send: () => reply }) as unknown as Route
  const running = approve(answer, {} as never, through(first.promise))
  expect(await approve(answer, {} as never, through(refusedNow))).toEqual({ state: 'unknown' })
  first.resolve(refusedNow)
  expect(await running).toEqual({ state: 'unknown' })
  expect(storedDraft(card.qid)).toMatchObject({ key: answer.key, lost: true })
  discard(card.qid)
})

it('keeps the key and claims nothing when a terminal answer is tried again on a silent computer', async () => {
  const card = ask('picker:p-9', { host: 'far' })
  const open = { name: 'orchard', prompt: 'p-9', revision: card.revision }
  const route = throughTerminal(open as never)
  pick(card, 0, [0])
  flush()
  const answer = answerToApprove(card)!
  const reason = 'far did not answer.'
  const silent = { state: 'refused', message: `${reason} Nothing was sent.`, reason }
  harness.answers['cockpit-lane/prepare'] = silent
  expect(await prepare(answer, route)).toEqual(silent)
  harness.answers['cockpit-lane/send'] = { state: 'unknown', reason: 'Maybe.' }
  expect(await approve(answer, {} as never, route)).toEqual({ state: 'unknown' })
  const unsure = unsureOf(answer)!
  expect(await prepare(answer, route)).toMatchObject({ message: `${reason} ${unsure}` })
  harness.answers['cockpit-lane/prepare'] = { ...silent, message: 'Maybe.', reason: '' }
  expect(await prepare(answer, route)).toMatchObject({ message: unsure })
  expect(answerToApprove(card)!.key).toBe(answer.key)
  discard(card.qid)
})

it('never says of a scan that nothing was sent once an earlier try may have arrived', async () => {
  const card = ask('q-prepare')
  pick(card, 0, [0])
  flush()
  const answer = answerToApprove(card)!
  const reason = 'The scan did not match this approval.'
  const message = `${reason} Nothing was sent.`
  const mismatch = { sent: false, message, reason, onlyThisTry: true, scan: true }
  const through = (reply: object) => ({ send: () => reply, prepare: () => reply }) as never
  const isRefused = { state: 'refused', message }
  const isUnconfirmed = { message: expect.stringMatching(/^The scan[^.]+\. Couldn't/) as string }
  expect(unsureOf(answer)).toBeUndefined()
  expect(await prepare(answer, through(isRefused))).toEqual(isRefused)
  expect(await approve(answer, {} as never, through(mismatch))).toMatchObject(isRefused)
  await approve(answer, {} as never, through({ sent: false, message: '', lost: true }))
  expect(await approve(answer, {} as never, through(mismatch))).toMatchObject(isUnconfirmed)
  expect(await prepare(answer, through({ ...isRefused, reason }))).toMatchObject(isUnconfirmed)
  const isOff = { state: 'refused', message: 'Run bld answers on.' }
  const { message: off } = (await prepare(answer, through(isOff))) as typeof isOff
  expect(off).toMatch(/^Run bld answers on\. Couldn't confirm/)
  expect(unsureOf(answer)).toMatch(/^Couldn't confirm/)
  discard(card.qid)
})

it('gives an answer that never left the page a new key, so the next Send works', async () => {
  const asked = fromUltimate('board.ask:garden:32')
  pick(asked, 0, [0])
  flush()
  const { key } = storedDraft(asked.qid)!
  Object.assign(harness.answers, {
    'cockpit-inbox/answer': new TypeError('Failed to fetch'),
    'cockpit-inbox/outcome': { outcome: 'open', answer: 'not_sent' },
  })
  await sendUnlessScanNeeded(asked, async () => {})
  flush()
  expect(harness.looked.at(-1)).toMatchObject({ key, close: true })
  expect(storedDraft(asked.qid)).toMatchObject({ message: 'It was not sent. Send it again.' })
  expect(storedDraft(asked.qid)!.key).not.toBe(key)
})

it('keeps typed words over a reload, but never the choice on a card that could approve', async () => {
  harness.sent.length = 0
  harness.answers['cockpit-inbox/answer'] = { sent: true }
  const [question] = ask('q').questions
  const plain = fromUltimate('board.ask:garden:33')
  const possible = fromUltimate('board.ask:garden:34', { mayApprove: true })
  const wordsOnly = fromUltimate('board.ask:garden:36', {
    mayApprove: true,
    questions: [{ ...question, options: [] }],
  })
  const photo = { ...wordsOnly, qid: 'board.ask:garden:37' }
  const approval = ask('q-90', { approval: { categories: ['deletion'], action: 'Clear it' } })
  for (const each of [plain, possible, approval]) pick(each, 0, [0])
  flush()
  for (const each of [plain, possible, approval, wordsOnly]) writeComment(each, 0, 'Yes, clear it')
  const line = `Attached file: \`a.png\` (4 KB, image/png) at \`1760000000003-${'e'.repeat(32)}.png\``
  writeComment(photo, 0, line)
  flush()
  vi.resetModules()
  const reloaded = await import('../../drafts.web.ts')
  expect(reloaded.draftOf(plain)).toMatchObject({ picks: [[0]], comments: ['Yes, clear it'] })
  for (const each of [possible, approval, wordsOnly]) {
    const draft = reloaded.draftOf(each)
    expect(draft).toMatchObject({ picks: [[]], comments: ['Yes, clear it'] })
    expect(reloaded.isComplete(draft)).toBe(false)
    await reloaded.sendUnlessScanNeeded(each, async () => {})
  }
  expect(harness.sent).toEqual([])
  expect(reloaded.draftOf({ ...possible, revision: 'b'.repeat(64) })).toMatchObject({
    comments: [''],
    changed: true,
  })
  const { Card: CardAgain } = await import('../../question.solid.tsx')
  const refresh = () => Promise.resolve()
  const page = renderSolid(() => <CardAgain ask={wordsOnly} place="garden" refresh={refresh} />)
  flush()
  const send = () => page.querySelector<HTMLButtonElement>('[data-agent-confirm]')!
  expect(page.querySelector('textarea')!.value).toBe('Yes, clear it')
  expect(send().disabled).toBe(true)
  page.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
  flush()
  await settle()
  expect(send().disabled).toBe(false)
  expect(harness.sent).toEqual([])
  const pictured = renderSolid(() => <CardAgain ask={photo} place="garden" refresh={refresh} />)
  expect(pictured.textContent).toMatch(/picture stayed attached.*Use the picture I/s)
  pictured.remove()
  reloaded.pick(possible, 0, [0])
  flush()
  expect(reloaded.isComplete(reloaded.draftOf(possible))).toBe(true)
  for (const { qid } of [plain, possible, approval, wordsOnly]) discard(qid)
  flush()
})

it('never calls text for an Ultimate closed while that Ultimate cannot be read', async () => {
  const asked = fromUltimate('board.ask:garden:35', { laneId: 'ultimate:garden:42' })
  writeComment(asked, 0, 'Move the bench')
  flush()
  const gap = { place: 'garden', laneId: 'ultimate:garden', reason: 'It cannot be read.' }
  const page = await shownInbox(undefined, { unread: [gap] })
  expect(page.textContent).not.toContain('Move the bench')
  page.remove()
  const read = await shownInbox(undefined, {})
  expect(read.textContent).toMatch(/Closed before you sent.*“Move the bench”/)
})

it('still lists what was answered before this page opened, up to twenty', async () => {
  harness.answers['cockpit/places'] = places
  harness.answers['cockpit-inbox/asks'] = {
    asks: [],
    said: [],
    unread: [],
    freshness: { state: 'fresh', at: Date.now() },
  }
  harness.answers['cockpit-inbox/answered'] = {
    answered: Array.from({ length: 25 }, (_, index) => ({
      ask: ask(`q-before-${index}`, { place: 'garden' }),
      picks: [[0]],
      comments: ['Leave a path'],
      sentAt: Date.now() + (25 - index) * 60_000,
    })),
    missing: [],
  }
  const page = renderSolid(() => (
    <InboxPage place="garden" page={{ page: 'inbox', question: 'q-before-3' }} />
  ))
  const rows = () => page.querySelectorAll('button[aria-label^="Answered, "]')
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(AnsweredAction, null, { conversation: ROOT }))
    return null
  })
  await refetch!()
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toContain('You chose')
  })
  const button = (text: string) =>
    [...page.querySelectorAll('button')].find((one) => one.textContent === text)!
  expect(rows()).toHaveLength(0)
  button('Answered').click()
  flush()
  expect(rows().length).toBeLessThan(7)
  expect(rows().length).toBeGreaterThan(4)
  button('Show more').click()
  flush()
  expect(rows()).toHaveLength(20)
  expect([...rows()].filter((row) => row.getAttribute('aria-current'))).toHaveLength(1)
  expect(page.textContent).toContain('You chose')
  expect(page.textContent).toContain('Leave a path')
})

it('starts a later question of the lane at its first step, where a card without words stood', async () => {
  const permission = { id: '01Q', fields: [], refusedAt: null, mayBeQuestion: true } as never
  const about = { place: 'garden', laneId: 'l-1', delivery: 'terminal', revision: null } as const
  const { questions } = ask('q')
  const [first, later] = ['a', 'b'].map((id) =>
    ask(`box:11111111-2222-4333-8444-555555555555:${id}`, {
      ...about,
      questions: [...questions, ...questions],
    }),
  )
  const page = await shownInbox('permission:box:01Q', {
    asks: [ask('permission:box:01Q', { ...about, permission })],
  })
  const stepOf = () => page.querySelector('[aria-current="step"]')?.getAttribute('aria-label')
  const shows = async (item: Ask) => {
    const list = await shownInbox(undefined, { asks: [item] })
    list.remove()
  }
  await shows(first)
  page.querySelector<HTMLButtonElement>('[aria-label^="Question 2 of 2"]')!.click()
  flush()
  expect(stepOf()).toContain('Question 2')
  await shows(later)
  expect(stepOf()).toContain('Question 1')
  page.remove()
})

it('never calls a card closed on a page opened after it left the list, unless its ending is known', async () => {
  const about = { place: 'garden', laneId: 'l-1', host: 'box' } as const
  const question = ask('box:11111111-2222-4333-8444-555555555555:anew', about)
  const line = { ...about, reason: 'box does not answer.', cannotRead: true }
  const says = async (id: string, ending: string, words: RegExp, more: object) => {
    harness.answers['cockpit-lane/permissionEnding'] = { ending }
    const page = await shownInbox(`permission:box:${id}`, more)
    await vi.waitFor(() => {
      flush()
      expect(page.textContent).toMatch(words)
    })
    expect(page.textContent).not.toContain('no longer open')
    page.remove()
  }
  const away = /not in the list now.*the list shows it/
  await says('01A', 'unknown', away, { asks: [question] })
  await says('01B', 'unknown', away, { unread: [line] })
  await says('01C', 'terminal', /answered in the terminal/, { asks: [question] })
})

it('stays on the question being answered where a card without words stood, until that one is gone', async () => {
  const permission = { id: '01S', fields: [], refusedAt: null, mayBeQuestion: true } as never
  const about = { place: 'garden', laneId: 'l-1' } as const
  const card = ask('permission:box:01S', { ...about, delivery: 'terminal', permission })
  const [first, other] = ['1', '9'].map((digit) =>
    ask(`box:${digit.repeat(8)}-2222-4333-8444-555555555555:stay`, about),
  )
  const page = await shownInbox(card.qid, { asks: [card] })
  const shows = async (asks: Ask[]) => (await shownInbox(undefined, { asks })).remove()
  const isChosen = () => !!page.querySelector('fieldset input:checked')
  await shows([first])
  pick(first, 0, [0])
  flush()
  await shows([other, first])
  expect(isChosen()).toBe(true)
  await shows([other])
  expect(isChosen()).toBe(false)
  expect(page.querySelector('fieldset input')).not.toBeNull()
  discard(first.qid)
  page.remove()
})

it('says Sent after an answer where a card without words stood, and never that it closed while its lane cannot be read', async () => {
  const permission = { id: '01Q', fields: [], refusedAt: null, mayBeQuestion: true } as never
  const about = { place: 'garden', laneId: 'l-1', delivery: 'terminal', revision: null } as const
  const card = ask('permission:box:01Q', { ...about, permission })
  const question = ask('box:11111111-2222-4333-8444-555555555555:sent', about)
  const page = await shownInbox(card.qid, { asks: [card] })
  const shows = async (asks: Ask[], unread: object[] = []) =>
    (await shownInbox(undefined, { asks, unread })).remove()
  await shows([question])
  const { place, laneId } = about
  const line = { place, laneId, reason: 'box does not answer.', cannotRead: true }
  await shows([], [line])
  expect(page.textContent).toContain('This question cannot be read')
  expect(page.textContent).not.toContain('no longer open')
  harness.answers['cockpit-inbox/answered'] = {
    answered: [{ ask: question, picks: [[0]], comments: [''], sentAt: Date.now() }],
    missing: [],
  }
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(AnsweredAction, null, { conversation: ROOT }))
    return null
  })
  await refetch!()
  for (const unread of [[line], []]) {
    await shows([], unread)
    expect(page.textContent).toContain('You chose')
  }
  expect(page.textContent).not.toContain('no longer open')
  page.remove()
})

it('answers exactly the request on the card once, and no tap in its first 0.7 seconds or after it changed', async () => {
  harness.sent.length = 0
  vi.stubGlobal('ResizeObserver', vi.fn())
  const permission = { id: '01P', fields: [], refusedAt: null } as unknown as Ask['permission']
  const about = { ...ask('permission:box:01P', { revision: 'a1' }), permission }
  const [shown, change] = createSignal<Ask>(about)
  harness.answers['cockpit-lane/answerPermission'] = { state: 'used' }
  const refresh = async () => null
  time.mockReturnValue(5000)
  const page = renderSolid(() => <PermissionCard ask={shown()} header={null} refresh={refresh} />)
  const yes = [...page.querySelectorAll('button')].find((each) => each.textContent === 'Yes, once')!
  const tapAt = (ms: number) => {
    time.mockReturnValue(ms)
    yes.click()
  }
  tapAt(5699)
  time.mockReturnValue(9000)
  change({ ...about, revision: 'a2' })
  flush()
  tapAt(9699)
  expect(harness.sent).toEqual([])
  tapAt(9700)
  yes.click()
  await vi.waitFor(() => expect(isOver(about.qid)).toBe(true))
  expect(harness.sent).toMatchObject([{ id: '01P', revision: 'a2', answer: 'yes' }])
})

it('ignores a second tap on the card that slides under it when the one before it is answered', async () => {
  harness.sent.length = 0
  vi.stubGlobal('ResizeObserver', vi.fn())
  const asks = ['01A', '01B'].map((id) => {
    const permission = { id, fields: [], refusedAt: null } as unknown as Ask['permission']
    return { ...ask(`permission:box:${id}`, { revision: id, laneId: 'l-1' }), permission }
  })
  harness.answers['cockpit-lane/answerPermission'] = { state: 'used' }
  time.mockReturnValue(5000)
  const freshness = { state: 'fresh', at: 0 }
  harness.answers['cockpit-inbox/asks'] = { asks, said: [], unread: [], freshness }
  let refetch: (() => Promise<unknown>) | undefined
  renderSolid(() => {
    ;({ refetch } = useAction(AsksAction, null, { conversation: ROOT }))
    return null
  })
  await refetch!()
  const chat = renderSolid(() => <LaneQuestions lane="l-1" place="tools" />)
  flush()
  const yes = () =>
    [...chat.querySelectorAll('button')].filter((each) => each.textContent === 'Yes, once')
  expect(yes()).toHaveLength(2)
  time.mockReturnValue(9000)
  yes()[0].click()
  await vi.waitFor(() => {
    flush()
    expect(chat.querySelectorAll('textarea')).toHaveLength(1)
  })
  time.mockReturnValue(9699)
  yes()[0].click()
  expect(harness.sent).toHaveLength(1)
  time.mockReturnValue(9700)
  yes()[0].click()
  await vi.waitFor(() => expect(harness.sent).toHaveLength(2))
})

const tapAfter = (ms: number, target: Element, clientX = 0) => {
  time.mockReturnValue(performance.now() + ms)
  target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX }))
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
  flush()
}

const wait = () => Promise.resolve()
const cardOf = (about: Ask, inChat = false) =>
  renderSolid(() => <Card ask={about} inChat={inChat} place="tools" refresh={wait} />)
const sendOf = (page: Element) => page.querySelector('[data-agent-confirm^="Send this answer"]')!

it('never sends the next question with a second tap on Send', () => {
  harness.sent.length = 0
  const [first, next] = [ask('q-tap-1'), ask('q-tap-2')]
  for (const each of [first, next]) pick(each, 0, [0])
  flush()
  const page = cardOf(first)
  tapAfter(5000, sendOf(page))
  page.remove()
  const send = sendOf(cardOf(next))
  for (const gap of [600, 700]) tapAfter(gap, send)
  expect(harness.sent).toMatchObject([{ qid: first.qid }])
})

it('remembers the tap on Yes when another spot is tapped before the second one', async () => {
  harness.sent.length = 0
  harness.answers['cockpit-lane/answerPermission'] = { state: 'used' }
  const cardFor = (id: string) => {
    const permission = { id, fields: [], refusedAt: null } as unknown as Ask['permission']
    const about = ask(`permission:box:${id}`, { permission })
    return renderSolid(() => <PermissionCard ask={about} header={null} refresh={wait} />)
  }
  const button = (page: Element, text: string) =>
    [...page.querySelectorAll('button')].find((each) => each.textContent === text)!
  const page = cardFor('02A')
  tapAfter(5000, button(page, 'Yes, once'))
  page.remove()
  const next = cardFor('02B')
  tapAfter(400, button(next, 'No'), 300)
  tapAfter(450, button(next, 'Yes, once'))
  await settle()
  expect(harness.sent).toMatchObject([{ id: '02A' }])
})

it('never sends the next approval while the taps on Send go on', () => {
  harness.sent.length = 0
  const approval = { categories: ['spending'], action: 'Buy a hose' }
  const [first, next] = ['q-tap-3', 'q-tap-4'].map((qid) => ask(qid, { approval }))
  for (const each of [first, next]) {
    pick(each, 0, [0])
    flush()
  }
  const page = cardOf(first)
  tapAfter(5000, sendOf(page))
  page.remove()
  const send = sendOf(cardOf(next))
  for (let tap = 0; tap < 10; tap++) tapAfter(600, send)
  expect(harness.sent).toMatchObject([{ qid: first.qid }])
  tapAfter(1500, send)
  expect(harness.sent).toMatchObject([{ qid: first.qid }, { qid: next.qid }])
})

it('never sends a card with a second tap on its last choice', async () => {
  harness.sent.length = 0
  const [question] = ask('q').questions
  const card = ask('q-last', { questions: [question, { ...question, question: 'Fence?' }] })
  pick(card, 0, [0])
  flush()
  const page = cardOf(card)
  tapAfter(5000, page.querySelector('fieldset input')!)
  await vi.waitFor(() => expect(sendOf(page)).not.toBeNull())
  for (const gap of [600, 700]) tapAfter(gap, sendOf(page))
  expect(harness.sent).toEqual([])
})

const layCardsOut = () => {
  const box = vi.spyOn(Element.prototype, 'getBoundingClientRect')
  box.mockImplementation(function (this: Element) {
    return new DOMRect(0, [...document.querySelectorAll('section')].indexOf(this as HTMLElement))
  })
  onTestFinished(() => box.mockRestore())
}

it.each([undefined, true as const])('waits less only if it may not approve: %s', (mayApprove) => {
  layCardsOut()
  const about = ask(`q-early-${mayApprove}`, { mayApprove })
  const [question] = about.questions
  const other = { lane: 'other', questions: [{ ...question, question: 'Else?', options: [] }] }
  const [asks, setAsks] = createSignal([about])
  tapAfter(5000, document.body, 300)
  const page = renderSolid(() => (
    <For each={asks()}>{(each) => <Card ask={each} inChat place="tools" refresh={wait} />}</For>
  ))
  const [rows, squares] = page.querySelectorAll('fieldset input')
  tapAfter(300, rows)
  expect(draftOf(about).picks).toEqual([[]])
  tapAfter(1000, rows)
  expect(draftOf(about).picks).toEqual(mayApprove ? [[]] : [[0]])
  time.mockReturnValue(performance.now() + 3000)
  setAsks([about, ask(`q-else-${mayApprove}`, other)])
  flush()
  tapAfter(300, squares, 100)
  expect(draftOf(about).picks).toEqual(mayApprove ? [[]] : [[1]])
})

it('takes no tap in a chat on a card that only just moved there', () => {
  layCardsOut()
  const [first, next] = [ask('q-chat-1'), ask('q-chat-2')]
  const [asks, setAsks] = createSignal([first, next])
  const page = renderSolid(() => (
    <For each={asks()}>{(each) => <Card ask={each} inChat place="tools" refresh={wait} />}</For>
  ))
  const choice = page.querySelectorAll('section')[1].querySelector('input')!
  time.mockReturnValue(performance.now() + 5000)
  setAsks([next])
  flush()
  for (const gap of [300, 300]) {
    tapAfter(gap, choice)
    expect(draftOf(next).picks).toEqual([[]])
  }
  tapAfter(2000, choice)
  expect(draftOf(next).picks).toEqual([[0]])
})

it.each([false, true])('never sends or approves by a picture just uploaded, chat %s', (inChat) => {
  harness.sent.length = 0
  const about = ask(`q-uploaded-${inChat}`, {
    app: { port: 4900, conversation: 42, message: 4 },
    asksApproval: true,
  })
  const line = (id: string) => `Attached file: \`bed.png\` (4 KB, image/png) at \`${id}\``
  const waiting = `${'0'.repeat(13)}-${'e'.repeat(32)}.png`
  writeComment(about, 0, line(waiting))
  flush()
  const page = cardOf(about, inChat)
  time.mockReturnValue(performance.now() + 5000)
  putStored(about.qid, waiting, `1760000000003-${'e'.repeat(32)}.png`)
  flush()
  tapAfter(600, sendOf(page))
  expect(harness.sent).toEqual([])
  expect(page.textContent).not.toContain('may count as your approval')
  tapAfter(20, page.querySelector('fieldset input')!)
  expect(draftOf(about).picks).toEqual([[0]])
  expect(page.textContent).toContain('may count as your approval')
  tapAfter(1600, sendOf(page))
  expect(harness.sent).toHaveLength(1)
})

it('takes a tap that begins on the icon of a choice', () => {
  const about = ask('q-icon')
  const page = cardOf(about)
  const choice = page.querySelector<HTMLInputElement>('fieldset input')!
  time.mockReturnValue(performance.now() + 5000)
  const icon = choice.closest('label')!.querySelector('i')!
  icon.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  icon.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
  flush()
  expect(draftOf(about).picks).toEqual([[0]])
})

it.each([
  ['one question', 1],
  ['the last view of several', 2],
])('keeps Send and the focus on it when a poll brings %s again unchanged', (_, count) => {
  const [question] = ask('q').questions
  const about = ask(`q-poll-${count}`, {
    questions: [question, { ...question, question: 'Which fence?' }].slice(0, count),
  })
  about.questions.forEach((__, at) => {
    pick(about, at, [0])
    flush()
  })
  const [shown, poll] = createSignal<Ask>(about)
  const page = renderSolid(() => (
    <Card ask={shown()} place="tools" refresh={() => Promise.resolve()} />
  ))
  const send = sendOf(page) as HTMLElement
  send.focus()
  poll(structuredClone(about))
  flush()
  expect(sendOf(page)).toBe(send)
  expect(document.activeElement).toBe(send)
})

it('still says in the chat that a question cannot be shown while a card for an account switch stands', async () => {
  harness.answers['cockpit-inbox/asks'] = {
    asks: [moveAsk('tried')],
    said: [],
    unread: [{ place: 'tools', laneId: 'l-1', reason: 'Its question cannot be read.' }],
    freshness: { state: 'fresh', at: 0 },
  }
  const chat = renderSolid(() => <LaneQuestions lane="l-1" place="tools" />)
  await vi.waitFor(() => {
    flush()
    expect(chat.textContent).toContain('It stays on Rose.')
  })
  expect(chat.textContent).toContain('Its question cannot be read.')
  const old = renderSolid(() => <LaneQuestions lane="l-1" place="garden" />)
  flush()
  expect(old.textContent).not.toMatch(/It stays on Rose|Its question cannot be read/)
})

it('sends nothing for a tap right after the buttons of a request come back', () => {
  harness.sent.length = 0
  const permission = { id: '03P', fields: [], refusedAt: null } as unknown as Ask['permission']
  const about = { ...ask('permission:far:03P', { host: 'far' }), permission }
  const [shown, change] = createSignal<Ask>({ ...about, offSince: 1 })
  const page = renderSolid(() => <PermissionCard ask={shown()} header={null} refresh={wait} />)
  time.mockReturnValue(performance.now() + 60_000)
  change(about)
  flush()
  tapAfter(100, page.querySelector('[data-agent-confirm^="Let "]')!)
  expect(harness.sent).toEqual([])
})

it('sends nothing for a tap right after a refused answer brings the buttons of a request back', async () => {
  harness.sent.length = 0
  const permission = { id: '03P', fields: [], refusedAt: null } as unknown as Ask['permission']
  const about = { ...ask('permission:far:03P', { host: 'far' }), permission }
  const page = renderSolid(() => <PermissionCard ask={about} header={null} refresh={wait} />)
  const { promise, resolve } = Promise.withResolvers<object>()
  harness.answers['cockpit-lane/answerPermission'] = promise
  const yes = page.querySelector('[data-agent-confirm^="Let "]')!
  tapAfter(5000, yes)
  time.mockReturnValue(performance.now() + 60_000)
  resolve({ state: 'refused', reason: 'Nothing was sent.' })
  await vi.waitFor(() => {
    flush()
    expect(page.textContent).toContain('Nothing was sent.')
  })
  tapAfter(100, yes)
  expect(harness.sent).toHaveLength(1)
  tapAfter(5000, yes)
  expect(harness.sent).toHaveLength(2)
})

it('names a question that cannot be answered here by what it asks, with its context below', async () => {
  const [question] = ask('q').questions
  const questions = [{ ...question, question: 'Rain is coming on Monday.\n\nWhat shall go in?' }]
  const about = { place: 'garden', delivery: 'terminal', revision: null, questions } as const
  const card = cardOf(ask('with-context', about))
  expect(card.querySelector('h3')!.textContent).toBe('What shall go in?')
  expect(card.textContent).toContain('Rain is coming on Monday.')
})

it('keeps an unconfirmed terminal answer and its key while its buttons are gone, after a check and a reload', async () => {
  const qid = 'far:11111111-2222-4333-8444-555555555555:toolu_1'
  const card = ask(qid, { mayApprove: true })
  harness.answers['cockpit-inbox/answer'] = {
    sent: false,
    message: 'Perhaps. Send it again to check.',
    lost: true,
  }
  pick(card, 0, [0])
  flush()
  const { key } = storedDraft(qid)!
  await sendUnlessScanNeeded(card, wait)
  flush()
  const away = { ...card, delivery: 'terminal', revision: null } as const
  const page = cardOf(away)
  expect(page.textContent).toMatch(/Not confirmed.*Check/)
  expect(page.textContent).not.toContain('Send it again')
  page.remove()
  await check(away, { find: async () => 'unknown' } as unknown as Route, wait)
  flush()
  const kept = { key, picks: [[0]], lost: true, sentUnscanned: true, changed: false }
  expect(draftOf(card)).toMatchObject(kept)
  expect(cardOf(card).querySelector('fieldset')!.disabled).toBe(true)
  vi.resetModules()
  const next = await import('../../drafts.web.ts')
  expect(next.draftOf(card)).toMatchObject(kept)
  expect(next.draftOf({ ...card, revision: 'd'.repeat(64) }).picks).toEqual([[]])
  await check(away, { find: async () => 'not_sent' } as unknown as Route, wait)
  flush()
  expect(draftOf(card)).toMatchObject({
    ...kept,
    message: expect.stringContaining('still not known') as string,
  })
  await check(away, { find: async () => 'closed' } as unknown as Route, wait)
  flush()
  const told = cardOf(away)
  expect(told.textContent).toMatch(/Nothing was sent\.$/)
  told.remove()
  expect(draftOf(card).picks).toEqual([[0]])
  expect(draftOf(card).key).not.toBe(key)
  discard(qid)
})
