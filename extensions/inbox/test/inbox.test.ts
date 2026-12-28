import type { ConversationId, GenerationHooks, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { expect, it } from 'vitest'
import inboxExtension, {
  add,
  append,
  Inbox,
  DONE_LIMIT,
  KEY_LIMIT,
  mark,
  notice,
  noteFor,
  update,
} from '../server.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'
import { RunFailed } from '../api.ts'

const ULTIMATE = 5 as ConversationId

/** A transaction over plain documents, keyed by kind and conversation; @ultimate is conversation 5. */
function fakeTx() {
  const docs = new Map<string, object>()
  let head = 0
  return {
    docs,
    compact: (id: number) => (head = id),
    tx: {
      latestHeadMarker: async () => (head ? { id: head } : undefined),
      doc: async (
        { definition: def }: { definition: { kind: string; initial: () => object } },
        id: number,
      ) => {
        const key = `${def.kind}:${id}`
        if (!docs.has(key))
          docs.set(
            key,
            def.kind === 'ultimate.standing-agents' ? { ultimate: ULTIMATE } : def.initial(),
          )
        return docs.get(key)
      },
    } as unknown as Tx,
  }
}
const list = async (tx: Tx) => (await tx.doc(Inbox, 1 as ConversationId)).items

it('adds to-dos by owner and refuses empty text or an unknown owner', async () => {
  const { tx } = fakeTx()
  expect(await add(tx, '  Deploy fleet  ', 'ultimate')).toMatchObject({
    id: 1,
    text: 'Deploy fleet',
  })
  expect(await add(tx, 'Rotate the key', 'user')).toMatchObject({ id: 2, owner: 'user' })
  await expect(add(tx, ' ', 'user')).rejects.toThrow('nonempty')
  await expect(add(tx, 'x', 'lander')).rejects.toThrow('owner')
  expect((await list(tx)).map((todo) => todo.id)).toEqual([1, 2])
})

it('files a keyed to-do once, remembering the newest keys', async () => {
  const { tx } = fakeTx()
  const first = await add(tx, 'Capture 1', 'user', 'cap-1')
  expect(await add(tx, 'Capture 1 retried', 'user', 'cap-1')).toMatchObject({
    id: first.id,
    text: 'Capture 1',
  })
  await add(tx, 'Capture 2', 'user', 'cap-2')
  await add(tx, 'Plain', 'user')
  await add(tx, 'Plain', 'user')
  expect((await list(tx)).map((item) => item.text)).toEqual([
    'Capture 1',
    'Capture 2',
    'Plain',
    'Plain',
  ])
  for (let i = 3; i <= KEY_LIMIT + 1; i++) await add(tx, `c${i}`, 'user', `cap-${i}`)
  expect((await add(tx, 'Capture 2 again', 'user', 'cap-2')).text).toBe('Capture 2')
  expect((await add(tx, 'Capture 1 again', 'user', 'cap-1')).text).toBe('Capture 1 again')
  await expect(add(tx, 'x', 'user', '')).rejects.toThrow('key must be a nonempty string')
  await expect(add(tx, 'x', 'user', 'k'.repeat(201))).rejects.toThrow('at most 200')
})

it('ticks an item, keeping only the newest done ones', async () => {
  const { tx } = fakeTx()
  for (let i = 0; i < DONE_LIMIT + 2; i++) await add(tx, `t${i}`, 'ultimate')
  expect((await mark(tx, 1)).done).toBeTypeOf('number')
  // Everything but the last was ticked long ago, in id order; ticking the last drops the two oldest ticks.
  for (const item of (await list(tx)).slice(0, -1)) item.done = item.id
  await mark(tx, DONE_LIMIT + 2)
  const ids = (await list(tx)).map((item) => item.id)
  expect(ids).toEqual(Array.from({ length: DONE_LIMIT }, (_, i) => i + 3))
  await expect(mark(tx, 999)).rejects.toThrow('No inbox item 999')
})

it('reads a stored v1 to-do list as v2 inbox items', () => {
  const stored = { next: 3, items: [{ id: 2, text: 'Rotate the key', owner: 'user', at: 1 }] }
  expect(Inbox.definition.migrate!(stored, 1)).toEqual({
    next: 3,
    items: [{ id: 2, kind: 'todo', text: 'Rotate the key', owner: 'user', at: 1 }],
  })
})

it('keeps one open notice per text, and leaves notices and failures out of the to-do note', async () => {
  const { tx } = fakeTx()
  await notice(tx, 'Missing KEY')
  await notice(tx, 'Missing KEY')
  await append(tx, { kind: 'failure', text: '#4 failed', owner: 'user', conversation: 4 as never })
  expect((await list(tx)).map((item) => item.kind)).toEqual(['notice', 'failure'])
  expect(await noteFor(tx, ULTIMATE, 0)).toBeUndefined()
  await mark(tx, 1)
  await notice(tx, 'Missing KEY')
  expect((await list(tx)).filter((item) => item.done === undefined)).toHaveLength(2)
})

it('updates an open to-do in place, refusing unknown ids, bad text and done ones', async () => {
  const { tx } = fakeTx()
  const added = await add(tx, 'Log in at the old address', 'ultimate')
  const updated = await update(tx, added.id, '  Log in at the new address  ')
  expect(updated).toMatchObject({
    id: added.id,
    text: 'Log in at the new address',
    owner: added.owner,
    at: added.at,
  })
  expect(await list(tx)).toEqual([updated])
  await expect(update(tx, 999, 'Nope')).rejects.toThrow('No to-do 999')
  await expect(update(tx, added.id, ' ')).rejects.toThrow('nonempty')
  await expect(update(tx, added.id, 'x'.repeat(301))).rejects.toThrow('at most 300')
  await mark(tx, added.id)
  await expect(update(tx, added.id, 'Too late')).rejects.toThrow('already done')
})

it('tells @ultimate the open list once, then only what changed', async () => {
  const { tx } = fakeTx()
  const content = async () => (await noteFor(tx, ULTIMATE, 0))?.entries[0].model[0].content
  expect(await content()).toBeUndefined()
  await add(tx, 'Mine', 'ultimate')
  await add(tx, 'Theirs', 'user')
  expect(await content()).toBe(
    "Open to-dos (todo tool: done when finished):\nYours:\n- 1: Mine\nThe user's:\n- 2: Theirs",
  )
  expect(await content()).toBeUndefined()
  await update(tx, 1, 'Mine, now cheaper')
  expect(await content()).toBe(
    'To-dos changed (2 open; those not listed here are as before):\nYours:\n- 1: Mine, now cheaper',
  )
  expect(await content()).toBeUndefined()
  await add(tx, 'Another', 'user')
  await mark(tx, 1)
  expect(await content()).toBe(
    "To-dos changed (2 open; those not listed here are as before):\nThe user's:\n- 3: Another\nDone: 1",
  )
  await mark(tx, 2)
  await mark(tx, 3)
  expect(await content()).toBe('Done: 2, 3\nNo to-dos are open.')
  expect(await content()).toBeUndefined()
})

it('sends changes by owner and restores the whole list across compactions', async () => {
  const { tx, compact } = fakeTx()
  await add(tx, 'Unchanged '.repeat(27), 'ultimate')
  await add(tx, 'Review', 'user')
  await add(tx, 'Check', 'ultimate')
  const note = () => noteFor(tx, ULTIMATE, 0)
  expect((await note())?.entries[0].model[0].content).toContain('Unchanged')
  await mark(tx, 2)
  await update(tx, 3, 'Check again')
  await add(tx, 'Decide', 'user')
  await notice(tx, 'Server notice')
  const delta = (await note())!.entries[0]
  expect(delta.data.open).toBe(3)
  expect(delta.model[0].content).toBe(
    "To-dos changed (3 open; those not listed here are as before):\nYours:\n- 3: Check again\nThe user's:\n- 4: Decide\nDone: 2",
  )
  expect(await note()).toBeUndefined()
  compact(10)
  const full = (await note())!.entries[0].model[0].content
  expect(full).toContain('Unchanged')
  expect(full).toContain('Yours:\n- 1:')
  expect(full).toContain("3: Check again\nThe user's:\n- 4: Decide")
  expect(full).not.toContain('Review')
  expect(full).not.toContain('Server notice')
  expect(await note()).toBeUndefined()
})

it("keeps the todo tool to @ultimate and the note to @ultimate's inputs", async () => {
  const { tx } = fakeTx()
  const extension = inboxExtension(
    createTestExtensionHost({
      doc: () => undefined,
      implement: () => {},
      onOpen: () => {},
      react: () => {},
    }),
  )
  const tool = extension.tools!.find((candidate) => candidate.name === 'todo')!
  // Models only learned the 300-character limit from a rejected call.
  expect(tool.parameters).toMatchObject({ properties: { text: { maxLength: 300 } } })
  const run = (conversationId: number, args: object) =>
    tool.execute(
      args as never,
      { conversationId, commit: (fn: (tx: Tx) => unknown) => fn(tx) } as never,
      undefined as never,
    )
  await expect(run(9, { action: 'list' })).rejects.toThrow('Only @ultimate')
  expect(await run(ULTIMATE, { action: 'add', text: 'Ship it', owner: 'user' })).toEqual({
    output: [{ type: 'text', text: 'Added 1 for user: Ship it' }],
  })
  expect(await run(ULTIMATE, { action: 'update', id: 1, text: 'Ship it today' })).toEqual({
    output: [{ type: 'text', text: 'Updated 1: Ship it today' }],
  })
  expect(await run(ULTIMATE, { action: 'list' })).toEqual({
    output: [{ type: 'text', text: "The user's:\n- 1: Ship it today" }],
  })
  const hooks = extension.hooks![0].handlers as GenerationHooks
  const before = (conversationId: ConversationId) =>
    hooks.beforeInput(
      {} as never,
      { tx, conversationId, agent: () => Promise.reject(new Error('Unused')) },
      BACKGROUND_CONTEXT,
    )
  expect(await before(9 as ConversationId)).toBeUndefined()
  expect(await before(ULTIMATE)).toBeDefined()
})

it('keeps each reported failed run as a failure item', async () => {
  const reactors: { handler: (tx: Tx, event: { data: unknown }) => Promise<void> }[] = []
  inboxExtension(
    createTestExtensionHost({
      onOpen: () => {},
      react: (_name: string, events: readonly unknown[], handler: never) => {
        if (events.includes(RunFailed)) reactors.push({ handler })
      },
    }),
  )
  const { tx } = fakeTx()
  await reactors[0].handler(tx, {
    data: { conversation: 4, text: '#4 "Fix" failed: no model', owner: 'user' },
  })
  expect(await list(tx)).toMatchObject([
    { id: 1, kind: 'failure', owner: 'user', conversation: 4, text: '#4 "Fix" failed: no model' },
  ])
})

it('keeps one open quota alert per owner and conversation and reports a new incident after dismissal', async () => {
  const { tx } = fakeTx()
  const limit = {
    kind: 'failure',
    owner: 'user',
    conversation: 4 as ConversationId,
    text: '#4 "Fix" failed: You have hit your ChatGPT usage limit (prolite plan). Try again in ~8720 min.',
  } as const
  const next = { ...limit, text: '#4 "Fix" failed: Codex error: The usage limit has been reached' }
  const first = await append(tx, limit)
  await append(tx, { ...limit, text: limit.text.replace('8720', '8708') })
  await append(tx, next)
  expect(await list(tx)).toMatchObject([{ id: first.id, text: next.text }])
  await append(tx, { ...next, owner: 'ultimate' })
  await append(tx, { ...next, conversation: 5 as ConversationId })
  await append(tx, { ...next, text: '#4 "Fix" failed: no model' })
  await mark(tx, first.id)
  await append(tx, next)
  expect((await list(tx)).filter((item) => item.done === undefined)).toHaveLength(4)
})

it('groups unreadable Claude status separately from a quota failure', async () => {
  const { tx } = fakeTx()
  const item = {
    kind: 'failure',
    owner: 'user',
    conversation: 42 as ConversationId,
    text: '#42 "Lead" failed: Claude Code status check failed (exit 0): unparsable auth status (stderr: (no output))',
  } as const
  const first = await append(tx, item)
  const quota = await append(tx, {
    ...item,
    text: '#42 "Lead" failed: Codex error: The usage limit has been reached',
  })
  const next = await append(tx, {
    ...item,
    text: '#42 "Lead" failed: Claude Code status check failed (exit 0): unreadable sign-in status. Refresh the account status.',
  })
  expect(next.id).toBe(first.id)
  await mark(tx, first.id)
  expect((await list(tx)).filter((entry) => entry.done === undefined)).toEqual([quota])
})

it('dismissing the oldest quota alert closes existing copies only once', async () => {
  const { tx } = fakeTx()
  const item = {
    kind: 'failure',
    owner: 'user',
    conversation: 4 as ConversationId,
    text: '#4 "Fix" failed: Codex error: The usage limit has been reached',
    at: 1,
  } as const
  const inbox = await tx.doc(Inbox, 1 as ConversationId)
  inbox.items.push(...[1, 2, 3].map((id) => ({ ...item, id })))
  inbox.next = 4
  await mark(tx, 1)
  await append(tx, item)
  await mark(tx, 1)
  expect(
    (await list(tx)).filter((entry) => entry.done === undefined).map((entry) => entry.id),
  ).toEqual([4])
})
