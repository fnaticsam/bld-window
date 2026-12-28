import { createSignal } from 'solid-js'
import { api, errorMessage, ROOT } from '@/sdk/solid'
import { replyWasLost } from '../cockpit/ui.solid.tsx'
import { AnswerPermissionAction } from '../cockpit-lane/refs.ts'
import type { PermissionEnding } from '../cockpit-lane/refs.ts'
import { permissionIn } from './permission.shared.ts'
import type { Ask } from './refs.ts'

export type Given = {
  ask: Ask
  key: string
  answer: 'yes' | 'no'
  words?: string
  at: number
} & (
  | { state: 'sending' | 'used' | 'unknown' }
  | { state: 'refused'; reason: string }
  | { state: 'ended'; ending: PermissionEnding }
)

const pressed = new Set<string>()
const [given, setGiven] = createSignal<Readonly<Record<string, Given>>>({})
const [typed, setTyped] = createSignal<Readonly<Record<string, string>>>({})

export const givenTo = (qid: string): Given | undefined => given()[qid]
export const allGiven = () => Object.values(given())
export const isOver = (qid: string) => ['used', 'ended'].includes(givenTo(qid)?.state ?? '')
export const wordsFor = (qid: string) => typed()[qid] ?? ''
export const typeWords = (qid: string, text: string) => setTyped((all) => ({ ...all, [qid]: text }))

const show = (now: Given) => setGiven((all) => ({ ...all, [now.ask.qid]: now }))

async function ask(now: Given, check?: true): Promise<Given> {
  const { ask: about, key, answer, words } = now
  try {
    const result = await api.action(
      AnswerPermissionAction,
      {
        id: permissionIn(about.qid),
        revision: about.revision!,
        key,
        answer,
        ...(words ? { words } : {}),
        ...(check ? { check } : {}),
      },
      { conversationId: ROOT, timeoutMs: 90_000 },
    )
    return { ...now, ...result }
  } catch (error) {
    return check || replyWasLost(error)
      ? { ...now, state: 'unknown' }
      : { ...now, state: 'refused', reason: errorMessage(error) }
  }
}

async function settle(now: Given, check: true | undefined, refresh: () => Promise<unknown>) {
  const { qid } = now.ask
  if (pressed.has(qid)) return
  pressed.add(qid)
  show({ ...now, state: 'sending' })
  const found = await ask(now, check)
  show(found)
  if (found.state === 'refused' || found.state === 'unknown') pressed.delete(qid)
  await refresh()
}

export async function answerPermission(
  about: Ask,
  answer: 'yes' | 'no',
  refresh: () => Promise<unknown>,
) {
  if (givenTo(about.qid)?.state === 'unknown') return
  const words = answer === 'no' ? wordsFor(about.qid).trim() : ''
  const mine = { ask: about, key: crypto.randomUUID(), answer, at: Date.now() }
  await settle({ ...mine, ...(words ? { words } : {}), state: 'sending' }, undefined, refresh)
}

export const checkPermission = (now: Given, refresh: () => Promise<unknown>) =>
  settle(now, true, refresh)
