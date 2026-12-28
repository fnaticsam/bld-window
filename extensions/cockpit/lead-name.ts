import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export const defaultLeadName = 'Ultimate'
const longest = 24

const LeadNameDoc = defineDoc<{ name: string; isCleared?: boolean }>({
  kind: 'cockpit.lead-name',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ name: defaultLeadName }),
  checkpointWhen: checkpointEvery(100),
})

export function leadNameFrom(value: unknown) {
  const name = typeof value === 'string' ? value.trim().replaceAll(/\s+/g, ' ') : ''
  if (!name) return defaultLeadName
  if (name.length > longest) throw new Error(`Use at most ${longest} characters.`)
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'’&-]*$/u.test(name))
    throw new Error('Start with a letter or number, and use only letters, numbers and spaces.')
  return name
}

export async function chosenLeadName(harness: Harness, setting: unknown) {
  const doc = await harness.snapshot(LeadNameDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
  const isCleared = !doc || (doc.isCleared && doc.name === defaultLeadName)
  const chosen = isCleared ? setting : doc.name
  return typeof chosen === 'string' && chosen.trim() ? leadNameFrom(chosen) : undefined
}

export const leadName = async (harness: Harness, setting: unknown) =>
  (await chosenLeadName(harness, setting)) ?? defaultLeadName

export const nameLead = (harness: Harness, name: string | undefined) =>
  harness.commit(async (tx) => {
    const doc = await tx.doc(LeadNameDoc, ROOT_CONVERSATION_ID)
    doc.name = name ?? defaultLeadName
    doc.isCleared = name === undefined
  }, BACKGROUND_CONTEXT)
