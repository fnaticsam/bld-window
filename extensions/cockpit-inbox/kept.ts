import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import type { Answered } from './refs.ts'

const mostKept = 60
const mostText = 400_000

const KeptDoc = defineDoc<{ answered: JsonValue[] }>({
  kind: 'cockpit-inbox.answered',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ answered: [] }),
  checkpointWhen: checkpointEvery(100),
})

export function withKept(read: Answered[], kept: Answered[]) {
  const byQid = new Map([...kept, ...read].map((each) => [each.ask.qid, each]))
  let text = 0
  return [...byQid.values()]
    .toSorted((a, b) => b.sentAt - a.sentAt)
    .slice(0, mostKept)
    .filter((each) => (text += JSON.stringify(each).length) <= mostText)
}

export async function keepAnswered(harness: Harness, read: Answered[]) {
  const doc = await harness.snapshot(KeptDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
  const kept = (doc?.answered ?? []) as unknown as Answered[]
  const known = new Set(kept.map(({ ask }) => ask.qid))
  const all = withKept(read, kept)
  if (all.some(({ ask }) => !known.has(ask.qid)))
    await harness.commit(async (tx) => {
      const now = await tx.doc(KeptDoc, ROOT_CONVERSATION_ID)
      now.answered = structuredClone(all)
    }, BACKGROUND_CONTEXT)
  return all
}
