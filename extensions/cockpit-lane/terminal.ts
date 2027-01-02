import { dirname, join } from 'node:path'
import { runDirectChild } from '../../lib/direct-child.ts'
import { errnoCode, inProcess, isMissing, meansNone, settled } from '../../lib/errors.shared.ts'
import type { ServerLane } from '../cockpit/api.ts'
import type { CockpitLaneService, Stray } from './api.ts'
import type { Asking } from '../cockpit/refs.ts'
import type { ConfirmService } from '../cockpit-confirm/api.ts'
import type { Confirmation, Preparing } from '../cockpit-confirm/refs.ts'
import { hideSecrets } from '../../lib/hide-secrets.shared.ts'
import { notSent } from '../../lib/not-sent.shared.ts'
import { onlyOursToChange, UnsafeCommand } from '../../lib/own-command.ts'
import { inItsTerminal, onlyThere } from '../../lib/only-there.shared.ts'
import { pace } from '../../lib/timers.shared.ts'
import { cannotForward } from './messages.shared.ts'
import { cut, isObject, objectsOf, parseLine, stringOf } from './records.ts'
import type { Json } from './records.ts'
import type {
  AnswerPermissionAction,
  Forwarded,
  NeedsScan,
  Permission,
  PermissionEnding,
  Receipt,
  Sending,
} from './refs.ts'

type Kept<T> = { at: number; value: T }
export type OpenPicker = Asking & {
  host: string
  lane: string
  session: string
  onlyThere?: string
}
export type PickerAnswer = {
  host: string
  session: string
  revision: string
  key: string
  selections: number[][]
  comments: (string | null)[]
}
export type PickerResult = { state: 'sent' } | { state: 'refused' | 'unknown'; reason: string }
type OpenPermission = { host: string; lane: string; session: string; shown: Permission }
type Sessions = Pick<ServerLane, 'id' | 'host' | 'claudeSession' | 'isSessionUnsure'>
type PermissionAnswer = NonNullable<(typeof AnswerPermissionAction)['args']>
type PermissionResult = NonNullable<(typeof AnswerPermissionAction)['result']>
export type Delivery = { receipt: Receipt & { scan?: true }; heldForMs?: number }
export type PassedOn = {
  note: string
  source: { lane: string; session: string; writer: Forwarded['writer'] }
}
export type TerminalMessage = {
  actor: string
  host: string
  lane: string
  session: string
  key: string
  text: string
  needs?: NeedsScan | { permission: string; revision: string }
  forwarded?: PassedOn
}

const second = 1000
const minute = 60 * second
const replyBytes = 1024 * 1024
const keysFollowed = 200
const checkedForMs = minute
const questionsKeptMs = 10 * second
const permissionsKeptMs = 2 * second
const looksForAnswer = 8
const looksForEnding = 4

const inTerminal = (host: string) => `Write in its terminal on ${host}.`
const notOn = (host: string) => `Sending from here isn’t switched on yet. ${inTerminal(host)}`
const switchedOff = (host: string) => `Sending from here is switched off. ${inTerminal(host)}`

const otherLogin = () => 'Only the login that owns this cockpit can send. Sign in with that one.'

const questionChanged = notSent('This question changed', 'Read it again.')

const tooLong = { say: () => 'It is too long for one message. Send it in parts.' }
const refusals: Record<
  string,
  { say: (host: string) => string; reason?: string; heldForMs?: number }
> = {
  forbidden: { say: notOn },
  no_identity: { say: notOn },
  not_owner: { say: otherLogin },
  switched_off: { say: switchedOff },
  switch_unreadable: {
    say: () => 'Nothing was sent, because the switch could not be read. Try again.',
    reason: 'The switch could not be read. Try again.',
  },
  invalid_text: { say: () => 'It has a hidden or control character in it. Type that part again.' },
  too_long: tooLong,
  answer_too_long: tooLong,
  lane_gone: { say: () => 'This session has ended.', heldForMs: 2 * minute },
  session_changed: {
    say: () => 'Another session runs in this lane now. Read its chat, then send again.',
  },
  lane_ambiguous: {
    say: (host) => `More than one agent runs in this lane. ${inTerminal(host)}`,
    heldForMs: 2 * minute,
  },
  hook_missing: {
    say: (host) =>
      `This session can take messages from here after its next turn. ${inTerminal(host)}`,
    heldForMs: minute,
  },
  codex_several: {
    say: (host) => `This Codex terminal has several conversations open. ${inTerminal(host)}`,
    heldForMs: 10 * minute,
  },
  codex_shared: {
    say: (host) => `This Codex session runs on a shared server. ${inTerminal(host)}`,
    heldForMs: 10 * minute,
  },
  codex_refused: { say: (host) => `Codex did not take it. ${inTerminal(host)}` },
  key_closed: { say: () => nothingSent },
  stale_card: { say: () => questionChanged.message, reason: questionChanged.reason },
  already_answered: { say: () => 'This question was already answered.' },
  terminal_only: { say: (host) => `This question takes no answer from here. ${inTerminal(host)}` },
  invalid_selection: { say: () => 'Those choices do not fit the question. Choose again.' },
  hub_unreachable: { say: () => 'The other machine could not confirm it. Try again in a minute.' },
}
const nothingSent = 'Nothing was sent. Send it again.'
const notAnswered = 'Nothing was sent. Read it again, then answer.'
const noForwards =
  'The message command does not pass on words with their source now. Reload the page and send it again.'
export const toUltimate = 'ultimate'
const maybe = 'It may have arrived. Look in the chat before sending it again.'

const reasonOf = (reply: Json | undefined) => cut(stringOf(reply?.reason) ?? nothingSent, 400)

const sureSession = ({ claudeSession, isSessionUnsure }: Sessions) =>
  isSessionUnsure ? undefined : claudeSession

export const isRequestOf = (item: Omit<OpenPermission, 'shown'>, lane: Sessions) =>
  item.lane ? item.lane === lane.id : item.host === lane.host && item.session === sureSession(lane)

export function receiptOf(reply: Json): Receipt {
  const id = stringOf(reply.id)
  return { ...(id ? { id } : {}), ...stateOf(reply) }
}

function stateOf(reply: Json): Receipt {
  const { state } = reply
  if (state === 'queued' || state === 'sent' || state === 'read') return { state }
  if (state === 'withdrawn')
    return { state, reason: 'The session ended first, or sending was switched off.' }
  if (state === 'expired')
    return { state: 'withdrawn', reason: 'The session did not take it within 12 hours.' }
  if (state === 'refused') return { state, reason: reasonOf(reply) }
  return { state: 'unknown', reason: maybe }
}

function flagsOf({ actor, lane, session, key, needs }: TerminalMessage) {
  const flags = ['--actor', actor, '--lane', lane, '--session', session, '--key', key]
  if (!needs) return flags
  if ('approves' in needs) return [...flags, '--approves', needs.approves]
  return 'permission' in needs
    ? [...flags, '--permission', needs.permission, '--revision', needs.revision]
    : [...flags, '--prompt', needs.prompt, '--revision', needs.revision]
}

function permissionOf(card: Json): OpenPermission {
  const fields = objectsOf(card.fields).map(({ name, text }) => ({
    name: String(name),
    text: String(text),
  }))
  const shown = {
    tool: stringOf(card.tool) ?? '',
    folder: stringOf(card.folder) ?? '',
    warning: stringOf(card.warning) ?? null,
    fields,
  }
  const safe = {
    tool: hideSecrets(shown.tool),
    folder: hideSecrets(shown.folder),
    warning: shown.warning && hideSecrets(shown.warning),
    fields: fields.map(({ name, text }) => ({ name: hideSecrets(name), text: hideSecrets(text) })),
  }
  const [host, lane] = [String(card.host), stringOf(card.lane)]
  const why = () => {
    if (typeof card.terminal_only === 'string') return onlyThere(card.terminal_only, host)
    if (!Array.isArray(card.fields) || !lane)
      return inItsTerminal('It cannot be read whole here.', host)
    if (JSON.stringify(safe) !== JSON.stringify(shown))
      return inItsTerminal(
        'Something in it looks like a password or key, so that part is hidden here.',
        host,
      )
    return undefined
  }
  const reason = why()
  const helper = stringOf(card.helper)
  return {
    host,
    lane: lane ?? '',
    session: String(card.session),
    shown: {
      id: String(card.id),
      revision: String(card.revision),
      at: Date.parse(String(card.opened)),
      ...safe,
      ...(card.codex === true ? { codex: true as const } : {}),
      warningKnown: card.warning_known === true,
      ourWarning: stringOf(card.fleet_warning) ?? null,
      refusedAt: typeof card.blocks_at === 'string' ? Date.parse(card.blocks_at) : null,
      ...(reason ? { onlyThere: reason } : {}),
      ...(helper ? { helper } : {}),
    },
  }
}

const withoutText = (card: Json): Json => ({
  ...card,
  lane: null,
  tool: 'terminal',
  fields: [],
  terminal_only: String(card.terminal_only),
  warning_known: true,
})

const endings: Record<string, PermissionEnding> = {
  answered_here: 'here',
  passed: 'passed',
  handed_over: 'handedOver',
  answered_in_terminal: 'terminal',
  timed_out: 'refused',
  gone: 'gone',
}
function askingOf(prompt: Json): Asking {
  const words = (value: unknown) => cut(stringOf(value) ?? '')
  return {
    prompt: stringOf(prompt.id) ?? '',
    revision: stringOf(prompt.revision) ?? '',
    questions: objectsOf(prompt.questions).map((question) => ({
      header: words(question.header),
      question: words(question.question),
      multiSelect: question.multiSelect === true,
      options: objectsOf(question.options).map(({ label, description, preview }) => ({
        label: words(label),
        description: [description, preview].map(words).filter(Boolean).join('\n\n'),
      })),
    })),
  }
}

const isWhole = ({ questions }: Json) =>
  objectsOf(questions).every((question) =>
    [question, ...objectsOf(question.options)]
      .flatMap((item) =>
        ['header', 'question', 'label', 'description', 'preview'].map((name) => item[name]),
      )
      .every((value) => typeof value !== 'string' || cut(value) === value),
  )

type Checked = { blocked?: (host: string) => Sending; knows: unknown[] }

export function terminalMessages(
  command: string,
  scans: Pick<ConfirmService, 'prepared' | 'refusal'>,
  now = () => Date.now(),
) {
  const checks = new Map<string, Kept<Promise<Checked>>>()
  const followed = new Map<string, Kept<Receipt> & { since: number }>()
  let questions: Kept<ReadonlyMap<string, Asking>> = { at: 0, value: new Map() }
  let pickers: OpenPicker[] = []
  let permissions: Kept<OpenPermission>[] = []
  let unreachable: unknown[] = []
  let closed: ReadonlyMap<string, PermissionEnding> = new Map()
  const answered = new Map<string, { id: string; revision: string; at: number }>()
  let sweeping: Promise<void> | undefined
  const answering = new Map<string, Promise<PermissionResult>>()
  const sendingPicks = new Map<string, Promise<PickerResult>>()

  const ledger = join(dirname(command), 'lane-question')

  async function ask(args: string[], timeoutMs: number, input?: string, program = command) {
    await Promise.all([command, ledger].map(onlyOursToChange))
    const run = await runDirectChild(program, args, { input, timeoutMs, maxBytes: replyBytes })
    return 'stopped' in run ? undefined : parseLine({ at: 0, text: run.stdout })
  }

  const block =
    (state: 'paused' | 'unavailable', say: (host: string) => string) =>
    (host: string): Sending => ({ state, reason: say(host) })

  async function check(actor: string): Promise<Checked> {
    const nowhere = ['--lane', 'none', '--session', 'none', '--key', 'none']
    const answeredWithoutSending = 'invalid_request'
    try {
      const reply = await ask(['send', '--actor', actor, ...nowhere], 10 * second)
      const code = stringOf(reply?.code)
      if (code !== answeredWithoutSending)
        return { blocked: block('unavailable', refusals[code ?? '']?.say ?? notOn), knows: [] }
      const grant = await ask(['delegate', 'status'], 10 * second, undefined, ledger)
      return grant?.reason === 'on'
        ? { knows: Array.isArray(reply?.knows) ? reply.knows : [] }
        : { blocked: block('unavailable', switchedOff), knows: [] }
    } catch (error) {
      if (!isMissing(error))
        console.warn(
          'Cockpit: messages to terminals cannot be sent:',
          error instanceof UnsafeCommand ? error.message : (errnoCode(error) ?? 'no reason given'),
        )
      return { blocked: block('unavailable', notOn), knows: [] }
    }
  }

  const lastKnown = new Map<string, Checked>()
  const checked = (actor: string) => {
    const kept = checks.get(actor)
    const value = kept && now() - kept.at < checkedForMs ? kept.value : check(actor)
    if (value !== kept?.value) checks.set(actor, { at: now(), value })
    return value
  }
  const takes = ({ knows }: Checked, lead: 'ultimate' | 'terminal') =>
    knows.includes(lead === 'ultimate' ? 'forwarded_ultimate' : 'forwarded')

  function remember(key: string, receipt: Receipt) {
    const since = followed.get(key)?.since ?? now()
    followed.delete(key)
    followed.set(key, { at: now(), since, value: receipt })
    for (const oldest of followed.keys()) if (followed.size > keysFollowed) followed.delete(oldest)
    return receipt
  }

  function rememberNews(key: string, reply: Json | undefined) {
    const kept = followed.get(key)?.value
    const next = receiptOf(reply ?? {})
    return remember(key, kept?.state === 'sent' && next.state === 'unknown' ? kept : next)
  }

  function forgetWhereAnotherIsOpen() {
    for (const { value } of permissions) {
      const last = answered.get(value.lane)
      const { id, revision } = value.shown
      if (last?.id !== id || last.revision !== revision) answered.delete(value.lane)
    }
  }

  function noteAnswered(lane: string, id: string, revision: string) {
    answered.set(lane, { id, revision, at: now() })
    forgetWhereAnotherIsOpen()
  }

  async function sweep() {
    const current = await ask(['cards', '--codex'], 20 * second)
    const reply = Array.isArray(current?.prompts) ? current : await ask(['cards'], 20 * second)
    if (!Array.isArray(reply?.prompts))
      throw new Error('The command gave an answer the cockpit cannot read. Update it.')
    const open = reply.prompts
      .filter(isObject)
      .map((prompt): [string, Asking] => [String(prompt.session), askingOf(prompt)])
    questions = { at: now(), value: new Map(open) }
    pickers = reply.prompts.filter(isObject).flatMap((prompt) => {
      const [host, lane, session] = [prompt.host, prompt.lane, prompt.session].map(stringOf)
      return host && lane && session && isWhole(prompt)
        ? [{ ...askingOf(prompt), host, lane, session }]
        : []
    })
    for (const { host, session, terminal_only: why } of objectsOf(reply.in_terminal))
      pickers.push({
        ...askingOf({}),
        host: String(host),
        lane: '',
        session: String(session),
        onlyThere: onlyThere(String(why), String(host)),
      })
    unreachable = Array.isArray(reply.unreachable) ? reply.unreachable : []
    const lastSeen = permissions.filter(({ value }) => unreachable.includes(value.host))
    const withKnownWords = (entry: OpenPermission) => {
      const { id, revision, onlyThere: why } = entry.shown
      const known = lastSeen.find(({ value }) => value.shown.id === id)?.value
      return known?.lane && known.shown.revision === revision
        ? { ...known, shown: { ...known.shown, onlyThere: why } }
        : entry
    }
    const reported = [
      ...objectsOf(reply.permissions).map(permissionOf),
      ...objectsOf(reply.in_terminal).map(withoutText).map(permissionOf).map(withKnownWords),
    ]
    const ids = new Set(reported.map(({ shown }) => shown.id))
    permissions = [
      ...reported.map((value) => ({ at: now(), value })),
      ...lastSeen.filter(({ value }) => !ids.has(value.shown.id)),
    ]
    forgetWhereAnotherIsOpen()
    closed = new Map(
      objectsOf(reply.ended).map(({ id, how }) => [String(id), endings[String(how)] ?? 'unknown']),
    )
  }

  async function sweepOnce() {
    sweeping ??= sweep()
      .catch((error: unknown) => {
        for (const entry of permissions) entry.at = Number.NEGATIVE_INFINITY
        throw error
      })
      .finally(() => (sweeping = undefined))
    await sweeping
  }

  const readAgain = () =>
    sweepOnce().catch((error: unknown) => {
      questions = { ...questions, at: now() }
      console.warn('Cockpit:', error instanceof Error ? error.message : error)
    })

  const openPermissions = () =>
    permissions.flatMap(({ at, value }) => (now() - at < minute ? [value] : []))

  const lastSeenOnlyThere = ({ host, shown }: OpenPermission) =>
    unreachable.includes(host)
      ? onlyThere('no_answer', host)
      : (shown.onlyThere ?? onlyThere('', host))

  const lastSeenPermissions = () =>
    permissions.flatMap(({ at, value }) => {
      const { refusedAt } = value.shown
      const isOver = refusedAt !== null && now() >= refusedAt
      if (now() - at < minute || isOver) return []
      const why = lastSeenOnlyThere(value)
      return [{ ...value, shown: { ...value.shown, onlyThere: why } }]
    })

  async function endingOf(id: string): Promise<PermissionEnding> {
    for (let look = 0; look < looksForEnding; look++) {
      if (look) await pace(second)
      await readAgain()
      const ending = closed.get(id) ?? 'unknown'
      if (ending !== 'unknown') return ending
    }
    return 'unknown'
  }

  async function lookUp(key: string, closeAs?: string) {
    const found = await ask(['status', '--key', key], 25 * second).catch(meansNone)
    const mayBeClosed = found?.id === null || found?.state === 'refused'
    if (!closeAs || !mayBeClosed) return found
    return await ask(['close', '--key', key, '--actor', closeAs], 25 * second).catch(meansNone)
  }

  async function whatBecameOf(key: string, actor: string): Promise<PermissionResult> {
    for (let look = 0; look < looksForAnswer; look++) {
      if (look) await pace(second)
      const reply = await lookUp(key, actor)
      const state = stringOf(reply?.state) ?? ''
      if (reply?.closed === true) return { state: 'refused', reason: notAnswered }
      if (reply?.id === null) return { state: 'unknown' }
      if (state === 'read' || state === 'passed') return { state: 'used' }
      if (state === 'handed_over') return { state: 'ended', ending: 'handedOver' }
      if (state === 'answered_in_terminal' || state === 'timed_out')
        return { state: 'ended', ending: endings[state] }
      if (state === 'withdrawn') return { state: 'ended', ending: 'gone' }
      if (state === 'expired' || state === 'refused')
        return { state: 'refused', reason: 'It did not arrive in time, so it does not count.' }
    }
    return { state: 'unknown' }
  }

  async function sendAnswer(
    actor: string,
    { id, revision, key, answer, words }: PermissionAnswer,
  ): Promise<PermissionResult> {
    const refused = (reason: string): PermissionResult => ({ state: 'refused', reason })
    if (!openPermissions().some(({ shown }) => shown.id === id)) await readAgain()
    const open = openPermissions().find(({ shown }) => shown.id === id)
    const lastSeen = permissions.find(({ value }) => value.shown.id === id)
    if (!open && lastSeen) return refused(`${lastSeenOnlyThere(lastSeen.value)} Nothing was sent.`)
    if (!open) return { state: 'ended', ending: closed.get(id) ?? 'unknown' }
    const { host, lane, session, shown } = open
    const { onlyThere: why, refusedAt } = shown
    if (shown.revision !== revision)
      return refused('This request changed. Nothing was sent. Read it again.')
    if (why) return refused(why)
    if (refusedAt !== null && now() >= refusedAt)
      return refused('Its two minutes are over. Nothing was sent.')
    const needs = { permission: id, revision }
    const flags = flagsOf({ actor, host, lane, session, key, text: '', needs })
    const text = JSON.stringify({ answer, ...(words ? { words } : {}) })
    let reply: Json | undefined
    try {
      reply = await ask(['send', ...flags], minute, text)
    } catch {
      return refused(notOn(host))
    }
    if (reply?.result !== 'refused') {
      const became = await whatBecameOf(key, actor)
      if (became.state === 'used') noteAnswered(lane, id, revision)
      return became
    }
    const code = stringOf(reply.code) ?? ''
    if (code === 'timed_out') return { state: 'ended', ending: 'refused' }
    if (code === 'already_answered') return { state: 'ended', ending: await endingOf(id) }
    if (code === 'key_closed') return refused(notAnswered)
    if (code === 'stale_card') return refused('This request changed. Nothing was sent.')
    if (code === 'invalid_text')
      return refused('Your words have a hidden or control character in them. Type them again.')
    return refused(
      scans.refusal(reply, host)?.message ?? refusals[code]?.say(host) ?? reasonOf(reply),
    )
  }

  async function pickerOutcome(
    key: string,
    closeAs?: string,
  ): Promise<'sent' | 'closed' | 'not_sent' | 'unknown'> {
    for (let look = 0; look < looksForAnswer; look++) {
      if (look) await pace(second)
      const reply = await lookUp(key, closeAs)
      if (reply?.closed === true) return 'closed'
      if (reply?.id === null) return 'unknown'
      const state = stringOf(reply?.state) ?? ''
      if (state === 'read') return 'sent'
      if (['answered_in_terminal', 'withdrawn', 'expired', 'refused'].includes(state))
        return 'not_sent'
    }
    return 'unknown'
  }

  async function openPickers() {
    if (now() - questions.at > permissionsKeptMs) await readAgain()
    return pickers
  }

  async function sendPicks(
    actor: string,
    { host, session, revision, key, selections }: Omit<PickerAnswer, 'comments'>,
    commentsThere: () => Promise<PickerAnswer['comments']>,
  ): Promise<PickerResult> {
    const refused = (reason: string): PickerResult => ({ state: 'refused', reason })
    const open = (await openPickers()).find(
      (item) =>
        item.host === host &&
        item.session === session &&
        item.revision === revision &&
        !item.onlyThere,
    )
    const notSentNow = async (reason: string): Promise<PickerResult> => {
      const before = await pickerOutcome(key, actor)
      if (before === 'sent') return { state: 'sent' }
      return before === 'unknown' ? { state: 'unknown', reason: maybe } : refused(reason)
    }
    if (!open)
      return await notSentNow(
        'This question changed or was answered in its terminal. Nothing was sent.',
      )
    let comments: PickerAnswer['comments']
    try {
      comments = await commentsThere()
    } catch (error) {
      return await notSentNow(error instanceof Error ? error.message : String(error))
    }
    const needs = { prompt: open.prompt, revision }
    const flags = flagsOf({ actor, host, lane: open.lane, session, key, text: '', needs })
    const rows = selections.map((picked, at) => [
      ...picked,
      ...(comments[at] ? [comments[at]] : []),
    ])
    noteAnswered(open.lane, open.prompt, revision)
    let reply: Json | undefined
    try {
      reply = await ask(['send', ...flags], minute, JSON.stringify(rows))
    } catch {
      return refused(notOn(host))
    }
    if (reply?.result === 'refused') {
      const say = refusals[stringOf(reply.code) ?? '']?.say
      return refused(scans.refusal(reply, host)?.message ?? say?.(host) ?? reasonOf(reply))
    }
    const outcome = await pickerOutcome(key, actor)
    if (outcome === 'sent') {
      noteAnswered(open.lane, open.prompt, revision)
      return { state: 'sent' }
    }
    if (outcome === 'closed') return refused(nothingSent)
    return outcome === 'not_sent'
      ? refused('It did not arrive in time or was answered in its terminal, so it does not count.')
      : { state: 'unknown', reason: maybe }
  }

  async function deliver(message: TerminalMessage, confirmation?: Confirmation): Promise<Delivery> {
    const { host, key, text, forwarded } = message
    followed.delete(key)
    let reply: Json | undefined
    try {
      reply = await ask(
        [
          'send',
          ...flagsOf(message),
          ...(confirmation ? ['--confirmed'] : []),
          ...(forwarded ? ['--forwarded'] : []),
        ],
        minute,
        confirmation || forwarded
          ? JSON.stringify({ v: 1, text, ...(forwarded ?? { confirmation }) })
          : text,
      )
    } catch {
      return { receipt: { state: 'refused', reason: notOn(host) } }
    }
    const { result } = reply ?? {}
    const id = stringOf(reply?.id)
    if (result === 'sent' || result === 'queued')
      return { receipt: remember(key, { id, state: result }) }
    if (result !== 'refused') return { receipt: { id, state: 'unknown', reason: maybe } }
    const about = message.needs && scans.refusal(reply, host)
    if (about) {
      const receipt: Receipt = { id, state: 'refused', reason: about.message }
      return { receipt: about.again ? { ...receipt, scan: true } : remember(key, receipt) }
    }
    const code = stringOf(reply?.code) ?? ''
    if (code === 'switched_off' || code === 'forbidden' || code === 'no_identity') checks.clear()
    if (forwarded && code === 'too_long')
      return { receipt: remember(key, { id, state: 'refused', reason: cannotForward }) }
    const { say, heldForMs } = (message.session !== toUltimate && refusals[code]) || {
      say: () => reasonOf(reply),
    }
    return { receipt: remember(key, { id, state: 'refused', reason: say(host) }), heldForMs }
  }

  return {
    pickers: openPickers,
    pickerOutcome: async (key: string, closeAs?: string) =>
      sendingPicks.has(key) ? 'unknown' : await pickerOutcome(key, closeAs),

    async answerPicker(
      actor: string,
      { comments, ...answer }: PickerAnswer,
      commentsThere = async () => comments,
    ) {
      const running = sendingPicks.get(answer.key)
      if (running) return await running
      const sending = sendPicks(actor, answer, commentsThere).finally(() => {
        sendingPicks.delete(answer.key)
        questions = { ...questions, at: 0 }
      })
      sendingPicks.set(answer.key, sending)
      return await sending
    },

    async ready(actor: string, host: string): Promise<Sending> {
      return (await checked(actor)).blocked?.(host) ?? { state: 'ready' }
    },

    takesForwards(actor: string, lead: 'ultimate' | 'terminal') {
      inProcess(
        'the next read of a chat asks again',
        checked(actor).then((answer) => lastKnown.set(actor, answer)),
      )
      const last = lastKnown.get(actor)
      return !!last && takes(last, lead)
    },

    async forward(message: TerminalMessage & { forwarded: PassedOn }): Promise<Delivery> {
      const lead = message.session === toUltimate ? 'ultimate' : 'terminal'
      return takes(await check(message.actor), lead)
        ? await deliver(message)
        : { receipt: { state: 'refused', reason: noForwards } }
    },

    async prepare(message: TerminalMessage): Promise<Preparing> {
      const { host, text } = message
      const reply = await ask(['confirm', ...flagsOf(message)], minute, text)
      const prepared = scans.prepared(reply)
      if (prepared) return { state: 'ready', prepared }
      if (reply?.result === 'sent' || reply?.result === 'queued') return { state: 'sent' }
      if (reply?.result === 'unknown') return { state: 'refused', message: maybe, reason: '' }
      const known = scans.refusal(reply, host)
      const { say, reason } = refusals[stringOf(reply?.code) ?? ''] ?? {}
      return {
        state: 'refused',
        message: known?.message ?? say?.(host) ?? reasonOf(reply),
        reason: known?.reason ?? reason ?? (say !== undefined || reply?.reason ? undefined : ''),
        ...(reply?.code === 'key_closed' ? { newKey: true as const } : {}),
      }
    },

    send: deliver,

    async receipt(key: string): Promise<Receipt | 'no record'> {
      const kept = followed.get(key)
      if (kept) {
        const isSettled = ['read', 'refused', 'withdrawn'].includes(kept.value.state)
        const often = now() - kept.since < minute
        if (isSettled || now() - kept.at < (often ? 3 : 30) * second) return kept.value
      }
      const reply = await lookUp(key)
      const hasNoRecord = reply?.id === null && reply.state === 'unknown'
      return hasNoRecord ? 'no record' : rememberNews(key, reply)
    },

    async close(key: string, actor: string): Promise<Receipt> {
      const reply = await lookUp(key, actor)
      return reply?.closed === true
        ? remember(key, { state: 'refused', reason: nothingSent })
        : rememberNews(key, reply)
    },

    sweep: sweepOnce,

    async permissions() {
      if (now() - questions.at > permissionsKeptMs) await readAgain()
      return [...openPermissions(), ...lastSeenPermissions()]
    },

    asksPermission: (lane: ServerLane) =>
      [...openPermissions(), ...lastSeenPermissions()].some((item) => isRequestOf(item, lane)),

    async strays(lanes: Parameters<CockpitLaneService['strays']>[0]): Promise<Stray[]> {
      const cannotTell = new Set(
        lanes
          .filter(
            (lane) => lane.lead === 'claude' && lane.state !== 'offline' && !sureSession(lane),
          )
          .map(({ host }) => host),
      )
      return (await this.permissions())
        .filter((item) => !lanes.some((lane) => isRequestOf(item, lane)))
        .filter((item) => item.lane || !cannotTell.has(item.host))
        .map(({ host, session, shown }) => ({ host, session, permission: shown }))
    },

    answeredAt: (lane: string) => answered.get(lane)?.at,

    async permissionsHere() {
      const reply = await ask(['_cards'], 10 * second, '{}')
      if (!Array.isArray(reply?.permissions))
        throw new Error('The command did not name the permission requests here. Update it.')
      const ids = objectsOf(reply.permissions).map(({ id }) => String(id))
      if (ids.some((id) => !permissions.some(({ value }) => value.shown.id === id))) {
        if (sweeping) await settled(sweeping)
        questions = { ...questions, at: 0 }
      }
      return ids
    },

    async permissionEnding(id: string): Promise<PermissionEnding> {
      if ((closed.get(id) ?? 'unknown') === 'unknown') await readAgain()
      return closed.get(id) ?? 'unknown'
    },

    async answerPermission(actor: string, asked: PermissionAnswer) {
      const { key } = asked
      const running =
        answering.get(key) ?? (asked.check ? whatBecameOf(key, actor) : sendAnswer(actor, asked))
      answering.set(key, running)
      try {
        const result = await running
        if (result.state === 'used' || result.state === 'ended') {
          const remove = () =>
            (permissions = permissions.filter(({ value }) => value.shown.id !== asked.id))
          remove()
          if (sweeping) inProcess('sweeps are only kept in memory', settled(sweeping).then(remove))
        }
        return result
      } finally {
        answering.delete(key)
        questions = { ...questions, at: 0 }
      }
    },

    openQuestions(session: string) {
      if (now() - questions.at > questionsKeptMs && !sweeping)
        inProcess('the next read of the chat asks again', readAgain())
      return questions.value.get(session)
    },
  }
}
