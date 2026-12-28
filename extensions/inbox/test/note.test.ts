import type { ConversationId } from '@earendil-works/pi-durable'
import { InboxDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, temp } from '../../../test/helpers.ts'
import { add, Inbox, LastOpenListCommittedWithInput as Seen, mark, update } from '../server.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

/** @ultimate on a faux server with two open to-dos; an input holding HOLD stays busy until `release`. */
async function launch(home?: string) {
  const state = home ?? (await temp('ultimate-inbox-note-'))
  const server = await fauxServer({ ultimateRoot: resolve('.'), home: state, userHome: state })
  servers.push(server)
  const entered = Promise.withResolvers<void>()
  const hold = Promise.withResolvers<void>()
  const answer: FauxResponseFactory = async (request) => {
    server.host.faux!.appendResponses([answer])
    if (JSON.stringify(request.messages.at(-1)).includes('HOLD')) {
      entered.resolve()
      await hold.promise
    }
    return fauxAssistantMessage('Answer')
  }
  server.host.faux!.setResponses([answer])
  const id = (
    await post(server, '/api/extensions/subagents/actions/standing', { args: { name: 'ultimate' } })
  ).data.result as ConversationId
  const conversation = (await server.harness.conversation(id, context))!
  if (!home)
    await server.harness.commit(async (tx) => {
      await add(tx, 'Mine', 'ultimate')
      await add(tx, 'Theirs', 'user')
    }, context)
  const todos = (await server.harness.snapshot(Inbox, ROOT_CONVERSATION_ID, context))!.items
  const mine = todos.find((item) => item.text === 'Mine')!.id
  const theirs = todos.find((item) => item.text === 'Theirs')!.id
  const list = `Yours:\n- ${mine}: Mine\nThe user's:\n- ${theirs}: Theirs`
  const submit = (content: string) => conversation.submit({ type: 'input', content }, context)
  const say = async (text: string) =>
    expect((await (await submit(text)).wait(context)).status).toBe('done')
  /** Every note the conversation stored, also those no longer in its context. */
  const notes = async () =>
    (await conversation.entries({}, 1000, undefined, context)).items
      .filter((entry) => entry.kind === 'todos.note' && entry.conversationId === id)
      .toSorted((a, b) => a.id - b.id)
      .map((entry) => entry.model![0].content)
  const inContext = async () =>
    (await conversation.context(context)).entries
      .filter((entry) => entry.kind === 'todos.note')
      .map((entry) => entry.model![0].content)
  /** Enough history for Pi to summarize rather than skip a short context. */
  const fill = () =>
    server.harness.commit(async (tx) => {
      for (let n = 0; n < 8; n++)
        await tx.appendEntry(id, {
          kind: 'pi.user',
          model: [{ role: 'user', content: `Part ${n} ${'word '.repeat(4000)}`, timestamp: n }],
        })
    }, context)
  const compact = async () =>
    server.harness.waitForTask(await conversation.compact(undefined, context), context)
  const marker = () => server.harness.commit((tx) => tx.latestHeadMarker(id), context)
  const queuedWrites = async () =>
    (await server.harness.snapshot(InboxDoc, id, context))!.items.filter(
      (item) => item.mode === 'write',
    )
  return {
    server,
    home: state,
    mine,
    theirs,
    list,
    whole: `Open to-dos (todo tool: done when finished):\n${list}`,
    id,
    conversation,
    submit,
    say,
    notes,
    inContext,
    fill,
    compact,
    marker,
    queuedWrites,
    entered: entered.promise,
    release: hold.resolve,
  }
}

const CHANGED = 'To-dos changed (2 open; those not listed here are as before):'

it('tells the whole list once per context, then only changes, across compaction, reset and reopening', async () => {
  const first = await launch()
  await first.say('One')
  await first.say('Two')
  expect(await first.notes()).toEqual([first.whole])

  await first.fill()
  await first.compact()
  await first.server.harness.waitForIdle(context)
  expect((await first.marker())?.kind).toBe('pi.compaction')
  await first.say('After compaction')
  await first.say('Again')
  expect(await first.notes()).toEqual([first.whole, first.whole])

  await first.conversation.reset(undefined, context)
  await first.say('After reset')
  await first.say('Again')
  expect(await first.inContext()).toEqual([first.whole])

  await first.server.close()
  servers.splice(servers.indexOf(first.server), 1)
  const again = await launch(first.home)
  await again.say('Reopened')
  expect(await again.inContext()).toEqual([first.whole])
  await again.server.harness.commit((tx) => update(tx, first.mine, 'Mine, reworded'), context)
  await again.say('Changed')
  expect(await again.inContext()).toEqual([
    first.whole,
    `${CHANGED}\nYours:\n- ${first.mine}: Mine, reworded`,
  ])
})

it.each(['compaction', 'reset'] as const)(
  'tells the whole list once when a %s was queued before the input',
  async (kind) => {
    const f = await launch()
    await f.say('First')
    await f.fill()
    const before = (await f.marker())?.id
    const busy = await f.submit('HOLD')
    await f.entered
    if (kind === 'compaction') await f.compact()
    else await f.conversation.reset(undefined, context)
    expect(await f.queuedWrites()).toHaveLength(1)
    const next = await f.submit('Next')
    f.release()
    expect((await busy.wait(context)).status).toBe('done')
    expect((await next.wait(context)).status).toBe('done')
    await f.server.harness.waitForIdle(context)
    const marker = await f.marker()
    expect(marker?.kind).toBe(`pi.${kind}`)
    expect(marker?.id).not.toBe(before)
    expect(await f.notes()).toEqual([f.whole, f.whole])
    await f.say('Later')
    expect(await f.notes()).toEqual([f.whole, f.whole])
    await f.server.harness.commit((tx) => mark(tx, f.mine), context)
    await f.say('Changed')
    expect((await f.notes()).slice(2)).toEqual([`${CHANGED.replace('2', '1')}\nDone: ${f.mine}`])
  },
)

it('tells the whole list once over a state that only kept the text last told', async () => {
  const f = await launch()
  await f.server.harness.commit(async (tx) => {
    ;(await tx.doc(Seen, f.id)).key = f.list
  }, context)
  await f.say('First')
  await f.say('Second')
  expect(await f.notes()).toEqual([f.whole])
  await f.server.harness.commit(async (tx) => {
    const seen = await tx.doc(Seen, f.id)
    for (const field of ['told', 'head', 'queuedHeads'] as const) delete seen[field]
    await mark(tx, f.mine)
    await mark(tx, f.theirs)
  }, context)
  await f.say('Third')
  await f.say('Fourth')
  expect(await f.notes()).toEqual([f.whole, 'No to-dos are open.'])
})

it("gives a thread its own whole list and leaves @ultimate's context alone", async () => {
  const f = await launch()
  await f.say('First')
  const started = await post(f.server, '/api/extensions/threads/actions/start', {
    args: { source: f.id, text: 'Why?' },
  })
  const thread = started.data.result.id as ConversationId
  await f.server.harness.waitForIdle(context)
  const own = async () =>
    (
      await f.server.harness.commit(
        (tx) => tx.scanEntries({ conversationId: thread }, 100),
        context,
      )
    ).items
      .filter((entry) => entry.kind === 'todos.note' && entry.conversationId === thread)
      .map((entry) => entry.model![0].content)
  expect(await own()).toEqual([f.whole])
  await f.say('Second')
  expect(await f.notes()).toEqual([f.whole])
})
