import { createHash } from 'node:crypto'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import type { Receipt } from './refs.ts'

type Outcome = 'sent' | 'unknown' | 'void'

const keysKept = 200
const onItsWayMs = 5 * 60_000
const unconfirmed: Receipt = {
  state: 'unknown',
  reason: 'It may have arrived. Look for it in the chat before sending it again.',
}
const usedForAnother: Receipt = {
  state: 'refused',
  reason: 'This press was already used for another message. Reload the page and send it again.',
}
export const neverLeft: Receipt = {
  state: 'refused',
  reason: 'It never left this page. Send it again.',
}

const SendsDoc = defineDoc<{
  keys: {
    key: string
    of: string
    outcome: Outcome
    at?: number
    thread?: number
    byCommand?: true
  }[]
  forgottenUntil?: number
}>({
  kind: 'cockpit-lane.sends',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ keys: [] }),
  checkpointWhen: checkpointEvery(100),
})

const sentAs = ({ thread }: { thread?: number }): Receipt => ({
  state: 'sent',
  ...(thread === undefined ? {} : { thread }),
})

type Known = { of: string; outcome: Outcome; thread?: number }
type Deliver = (claimNow: () => Promise<Receipt | undefined>) => Promise<Receipt>
type Message = { lane: string; session: string; text: string }
const nameOf = ({ lane, session, text }: Message) =>
  createHash('sha256')
    .update(JSON.stringify([lane, session, text]))
    .digest('hex')

const mayBeForgotten = (until: number | undefined, age: number | undefined) =>
  until !== undefined && (age === undefined || age < 0 || Date.now() - age <= until + onItsWayMs)

export function sender(harness: () => Harness) {
  const running = new Map<string, { of: string; receipt: Promise<Receipt> }>()

  const claim = (key: string, outcome: Outcome, of = '', age?: number, byCommand?: true) =>
    harness().commit(async (tx) => {
      const doc = await tx.doc(SendsDoc, ROOT_CONVERSATION_ID)
      const known = doc.keys.find((item) => item.key === key)
      if (known) return { ...known }
      if (outcome === 'void' && mayBeForgotten(doc.forgottenUntil, age))
        return { key, of, outcome: 'unknown' as const }
      const at = Date.now()
      const forgotten = doc.keys.slice(0, 1 - keysKept).at(-1)
      if (forgotten) doc.forgottenUntil = forgotten.at ?? at
      doc.keys = [
        ...doc.keys.slice(1 - keysKept),
        { key, of, outcome, at, ...(byCommand && { byCommand }) },
      ]
      return null
    }, BACKGROUND_CONTEXT)

  const settle = (key: string, { state, thread }: Receipt) =>
    harness().commit(async (tx) => {
      const doc = await tx.doc(SendsDoc, ROOT_CONVERSATION_ID)
      if (state === 'refused') doc.keys = doc.keys.filter((item) => item.key !== key)
      else if (state !== 'unknown')
        doc.keys = doc.keys.map((item) =>
          item.key === key
            ? { ...item, outcome: 'sent', ...(thread === undefined ? {} : { thread }) }
            : item,
        )
    }, BACKGROUND_CONTEXT)

  const kept = async (key: string): Promise<Known | undefined> => {
    const doc = await harness().snapshot(SendsDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
    return doc?.keys.find((item) => item.key === key)
  }

  async function sendOnce(
    key: string,
    of: string,
    deliver: Deliver,
    again?: () => Promise<Receipt>,
    claimsItself = false,
  ): Promise<Receipt> {
    const claimNow = () => claim(key, 'unknown', of, undefined, again && true)
    const before = (known: Known | null | undefined) => {
      if (known?.outcome === 'void') return neverLeft
      if (known && known.of !== of) return usedForAnother
      if (known?.outcome === 'sent') return sentAs(known)
      return known && !again ? unconfirmed : undefined
    }
    const known = await (claimsItself ? kept(key) : claimNow())
    const settled = before(known)
    if (settled) return settled
    let isClaimed = !claimsItself
    const result = await (known && again
      ? again()
      : deliver(async () => {
          const taken = before(await claimNow())
          isClaimed = !taken
          return taken
        }))
    if (isClaimed) await settle(key, result)
    return result
  }

  return {
    isRunning: (key: string) => running.has(key),
    async refuseIfNeverUsed(key: string, age?: number) {
      const known = await claim(key, 'void', '', age)
      return known === null || known.outcome === 'void'
    },
    async arrived(key: string, age?: number) {
      const known = await claim(key, 'void', '', age)
      return known === null || known.outcome === 'void' ? 'not_sent' : known.outcome
    },
    async startedBy(key: string) {
      const doc = await harness().snapshot(SendsDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
      const known = doc?.keys.find((item) => item.key === key)
      return known?.thread === undefined ? undefined : sentAs(known)
    },
    async wentByCommand(key: string) {
      const doc = await harness().snapshot(SendsDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
      return doc?.keys.find((item) => item.key === key)?.byCommand === true
    },
    async mayHaveSent(key: string, age?: number) {
      const doc = await harness().snapshot(SendsDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
      const known = doc?.keys.find((item) => item.key === key)
      return known ? known.outcome !== 'void' : mayBeForgotten(doc?.forgottenUntil, age)
    },
    async wasForOneOf(key: string, messages: Message[]) {
      const doc = await harness().snapshot(SendsDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
      const known = doc?.keys.find((item) => item.key === key)
      return !!known && messages.some((message) => known.of === nameOf(message))
    },
    async send(
      key: string,
      message: Message,
      deliver: Deliver,
      again?: () => Promise<Receipt>,
      claimsItself?: boolean,
    ) {
      const of = nameOf(message)
      const same = running.get(key)
      if (same) return same.of === of ? await same.receipt : usedForAnother
      const receipt = sendOnce(key, of, deliver, again, claimsItself)
      running.set(key, { of, receipt })
      try {
        return await receipt
      } finally {
        running.delete(key)
      }
    },
  }
}
