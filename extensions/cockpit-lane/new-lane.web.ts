import { cell } from '../../lib/cell.web.ts'
import { pace } from '../../lib/timers.shared.ts'
import { api, ROOT } from '@/sdk/solid'
import { replyWasLost, whyFailed } from '../cockpit/ui.solid.tsx'
import { deliver } from './composer.solid.tsx'
import { canSendFirst } from './messages.shared.ts'
import { useDraft } from './drafts.web.ts'
import type { Outgoing } from './drafts.web.ts'
import {
  NewLaneOfferedAction,
  NewLaneRequestAction,
  SessionAction,
  StartLaneAction,
} from './refs.ts'
import type { LaneStart, NewLaneChoices, Started } from './refs.ts'

export type Start = LaneStart & {
  computer: string
  text: string
  key: string
  at: number
  from: string
  now: Started | { state: 'asked' }
  told?: string
  unsent?: string
  handed?: true
  isShown?: true
}
export type Picked = Pick<LaneStart, 'agent' | 'project' | 'kind' | 'repo'>
export type Form = {
  agent?: LaneStart['agent']
  picked?: Picked
  host?: string
  isNew?: true
  text: string
}
type Wanted = Picked & Pick<Start, 'host' | 'computer' | 'text'>
export type Unfinished = NewLaneChoices['unfinished'][number]

const storageKey = 'cockpit-lane.start'
export const agentKey = 'cockpit-lane.last-agent'
const formKey = 'cockpit-lane.new-lane'
export const goesByItselfMs = 15 * 60_000
const doIn = { conversationId: ROOT }
const emptyForm: Form = { text: '' }

function stored() {
  const saved = localStorage.getItem(storageKey)
  return saved ? (JSON.parse(saved) as Start) : undefined
}

export const madeNothing = ({ now }: Start) => now.state === 'refused' && !now.left
export const goesOn = ({ now }: Start) =>
  now.state === 'asked' || now.state === 'starting' || now.state === 'unknown'

export const hasNews = ({ now, told }: Start) =>
  now.state === 'opened' && !!now.notes && !told?.includes(now.notes)

export const messageFor = ({ picked, text }: Form, project: string) =>
  picked?.project === project ? text.trim() : ''

const formOf = ({ agent, project, kind, repo, host, text }: Start): Form => ({
  agent,
  picked: { project, kind, repo },
  host,
  text,
  isNew: true,
})

export const newLane = cell(false)
export const offered = cell(false)
export const creates = cell(false)
export const start = cell(stored())
export const busy = cell<'opening' | 'checking' | 'looking' | undefined>(undefined)
export const problem = cell<string | undefined>(undefined)
const savedForm = localStorage.getItem(formKey)
export const form = cell(savedForm ? (JSON.parse(savedForm) as Form) : emptyForm)

export function writeForm(next: Form) {
  form.set(next)
  localStorage.setItem(formKey, JSON.stringify(next))
}

function show(next: Start | undefined) {
  start.set(next)
  const { picked, text } = form.get()
  if (next && madeNothing(next) && !picked && !text) writeForm(formOf(next))
}
const restored = start.get()
if (restored?.agent && restored.now.state === 'opened')
  change(restored.request, { now: { state: 'asked' } })
else show(restored)

addEventListener('storage', ({ key }) => {
  if (key === storageKey || key === null) show(stored())
})

function keep(next: Start) {
  localStorage.setItem(storageKey, JSON.stringify(next))
  show(next)
}

function change(request: string, more: Partial<Start>) {
  const now = stored()
  if (now?.request === request) keep({ ...now, ...more })
}

function clear() {
  localStorage.removeItem(storageKey)
  show(undefined)
}

let looking: AbortController | undefined

export function leave() {
  looking?.abort()
  const left = start.get()
  if (left?.text && left.now.state !== 'opened') writeForm({ text: left.text })
  clear()
}

export async function askIfOffered() {
  try {
    const answer = await api.action(NewLaneOfferedAction, {}, doIn)
    creates.set(answer.creates)
    offered.set(answer.offered)
  } catch (error) {
    console.warn('Cockpit: New lane is not shown:', whyFailed(error))
  }
}

async function alone(act: () => Promise<void>) {
  if (busy.get()) return
  const held = async (lock: unknown) => {
    show(stored())
    if (!lock) return
    try {
      await act()
    } finally {
      busy.set(undefined)
    }
  }
  if ('locks' in navigator) await navigator.locks.request(storageKey, { ifAvailable: true }, held)
  else await held(true)
}

async function ask(
  { request, host, project, kind, repo, agent }: LaneStart,
  check?: true,
  signal?: AbortSignal,
): Promise<Started> {
  const lane = { request, host, project, kind, ...(agent && { agent }), ...(repo && { repo }) }
  try {
    return await api.action(
      StartLaneAction,
      { ...lane, ...(check && { check }) },
      { ...doIn, signal },
    )
  } catch (error) {
    if (check || replyWasLost(error)) return { state: 'unknown', reason: whyFailed(error) }
    return {
      state: 'refused',
      code: '',
      reason: whyFailed(error),
      left: null,
      again: true,
      open: null,
      request: null,
    }
  }
}

function settle(request: string, now: Started) {
  const told = now.state === 'starting' && now.reason ? { told: now.reason } : {}
  change(request, { now, ...told })
}

async function run(next: Omit<Start, 'at' | 'from' | 'now'>, check?: true) {
  const asked = { ...next, at: Date.now(), from: location.hash, now: { state: 'asked' as const } }
  busy.set(check ? 'checking' : 'opening')
  keep(asked)
  if (form.get().text.trim() === next.text) writeForm(emptyForm)
  const first = await ask(next, check)
  if (first.state !== 'unknown' || check) {
    settle(next.request, first)
    return
  }
  busy.set('checking')
  settle(next.request, await ask(next, true))
}

async function pressed(go: () => Promise<void>) {
  problem.set(undefined)
  try {
    await alone(go)
  } catch (error) {
    problem.set(whyFailed(error))
  }
}

const isFree = () => {
  const before = start.get()
  return !before || madeNothing(before)
}

const isSame = (a: Wanted, b: Wanted) =>
  a.host === b.host &&
  a.project === b.project &&
  a.kind === b.kind &&
  a.repo === b.repo &&
  a.agent === b.agent

export const begin = (wanted: Wanted) =>
  pressed(async () => {
    if (!isFree()) return
    busy.set('opening')
    const before = start.get()
    const goesFurther =
      before?.now.state === 'refused' && before.now.again && isSame(before, wanted)
    const { request } = goesFurther ? before : await api.action(NewLaneRequestAction, {}, doIn)
    await run({ ...wanted, request, key: crypto.randomUUID() })
  })

export const tryAgain = () =>
  pressed(async () => {
    const before = start.get()
    if (before?.now.state === 'refused' && before.now.again) await run(before)
  })

export const goOnWith = (
  { request, host, name: project, kind, repo, agent, state }: Unfinished,
  computer: string,
) =>
  pressed(async () => {
    if (!isFree()) return
    const text = agent ? '' : messageFor(form.get(), project)
    const lane = { request, host, project, kind, ...(agent && { agent }), ...(repo && { repo }) }
    const isStarting = state === 'starting' || undefined
    await run({ ...lane, computer, text, key: crypto.randomUUID() }, isStarting)
  })

export async function look(isPressed: boolean) {
  if (isPressed && busy.get() === 'looking') busy.set('checking')
  await alone(async () => {
    const now = start.get()
    if (!now || !goesOn(now)) return
    busy.set(isPressed ? 'checking' : 'looking')
    looking = new AbortController()
    settle(now.request, await ask(now, true, looking.signal))
  })
}

export const isShown = (request: string) => change(request, { isShown: true })

const tries = 15
const betweenTriesMs = 2000

const isOut = new Set<Outgoing['state'] | undefined>(['queued', 'sent', 'read', undefined])

export function messageOf({ now, key }: Start) {
  if (now.state !== 'opened') return undefined
  const { place, lane } = now
  return useDraft(() => `${place}/${lane}`)
    .kept()
    .outgoing.find((item) => item.key === key)
}
export const isHanded = (opened: Start) => !!opened.handed || !!messageOf(opened)
export const isDelivered = (opened: Start) => !!opened.handed && isOut.has(messageOf(opened)?.state)

export function forgetSent(opened: Start) {
  const { request } = opened
  if (hasNews(opened)) change(request, { text: '', unsent: undefined, handed: undefined })
  else if (stored()?.request === request) clear()
}

async function sendFirst({ request, key, text }: Start, place: string, lane: string) {
  for (let tried = 1; ; tried++) {
    const chat = await api
      .action(SessionAction, { place, lane }, doIn)
      .catch((error: unknown) => ({ state: 'unavailable' as const, reason: whyFailed(error) }))
    const still = stored()
    if (still?.request !== request || !still.text) return undefined
    const sending = chat.state === 'open' ? chat.sending : chat
    if (chat.state === 'open' && sending.state === 'ready') {
      const after = chat.entries.at(-1)?.id ?? 0
      const message = { key, session: chat.session, text, after, state: 'sending' as const }
      const draft = useDraft(() => `${place}/${lane}`)
      const delivered = deliver(draft, place, lane, { ...message, followed: true })
      change(request, { handed: true })
      await delivered
      return undefined
    }
    if (tried === tries) return 'reason' in sending ? sending.reason : ''
    await pace(betweenTriesMs)
  }
}

export const finish = (isPressed: boolean) =>
  alone(async () => {
    const opened = start.get()
    if (opened?.now.state !== 'opened') return
    const { request, at, text, now } = opened
    if (text && canSendFirst(opened.agent, true) && !isHanded(opened)) {
      const isLate = !isPressed && Date.now() - at > goesByItselfMs
      busy.set('opening')
      const unsent = isLate
        ? 'The lane took more than 15 minutes to open.'
        : await sendFirst(opened, now.place, now.lane).catch(whyFailed)
      if (unsent !== undefined) {
        change(request, { unsent })
        return
      }
    }
    if (isOut.has(messageOf(opened)?.state)) forgetSent(opened)
    else change(request, { unsent: '' })
  })

export const forgetRefused = () => {
  const now = start.get()
  if (now && madeNothing(now)) clear()
}
