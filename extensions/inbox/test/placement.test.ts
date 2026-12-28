import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { defineExtension, GenerationTask, hook } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { prepareHarness } from '../../../server/harness.ts'
import { temp } from '../../../test/helpers.ts'
import { add, noteFor } from '../server.ts'

it.each(['while busy', 'after failure'])(
  'restores open to-dos exactly once when a compaction arrives %s with an input queued',
  async (timing) => {
    const home = await temp()
    const prepared = await prepareHarness({
      ultimateRoot: home,
      userHome: home,
      home,
      faux: fauxProvider(),
    })
    prepared.registry.install(
      defineExtension({
        name: 'placement-test',
        hooks: [
          hook(GenerationTask, {
            beforeInput: (_input, { tx, conversationId }) => noteFor(tx, conversationId, 0),
          }),
        ],
      }),
    )
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const failed = timing === 'after failure'
    prepared.faux!.setResponses([
      async () => {
        entered.resolve()
        await release.promise
        return failed
          ? fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'bad request 400' })
          : fauxAssistantMessage('Answer')
      },
      fauxAssistantMessage('Queued answer'),
      fauxAssistantMessage('Next answer'),
    ])
    const f = await prepared.open()
    try {
      await f.harness.commit((tx) => add(tx, 'Check the release', 'ultimate'), context)
      const first = await f.root.submit({ type: 'input', content: 'Start' }, context)
      await entered.promise
      const queued = await f.root.submit({ type: 'input', content: 'Follow up' }, context)
      if (failed) {
        release.resolve()
        await first.wait(context)
      }
      const write = await f.root.submit(
        {
          type: 'write',
          entry: {
            kind: 'pi.compaction',
            head: 'self',
            model: [{ role: 'user', content: 'New context', timestamp: 0 }],
          },
        },
        context,
      )
      release.resolve()
      expect((await first.wait(context)).status).toBe(failed ? 'unanswered' : 'done')
      expect((await write.wait(context)).status).toBe('done')
      expect((await queued.wait(context)).status).toBe('done')
      const notes = async () =>
        (await f.root.context(context)).entries.filter((entry) => entry.kind === 'todos.note')
      expect(await notes()).toHaveLength(1)
      const next = await f.root.submit({ type: 'input', content: 'Another' }, context)
      expect((await next.wait(context)).status).toBe('done')
      expect(await notes()).toHaveLength(1)
    } finally {
      release.resolve()
      await f.close()
    }
  },
)
