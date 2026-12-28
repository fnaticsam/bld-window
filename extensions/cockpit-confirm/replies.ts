import { notSent } from '../../lib/not-sent.shared.ts'
import type { Refusal } from '../../lib/not-sent.shared.ts'
import type { ConfirmService } from './api.ts'
import type { Confirmation, Prepared, Statement, Status } from './refs.ts'
import { FIELDS } from './statement.shared.ts'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const kinds = ['message', 'picker', 'inbox']
const sha256Pattern = /^[\w-]{43}$/
const encodedBytes = (bytes: number) => new RegExp(`^[\\w-]{1,${Math.ceil((bytes * 4) / 3)}}$`)

const proofShape: Record<Exclude<keyof Confirmation, 'v'>, RegExp> = {
  id: /^[0-9A-HJKMNP-TV-Z]{26}$/,
  issued: /^[1-9]\d{0,11}$/,
  expires: /^[1-9]\d{0,11}$/,
  credential: encodedBytes(1024),
  authenticatorData: encodedBytes(1024),
  clientDataJSON: encodedBytes(4096),
  signature: encodedBytes(256),
}

function statementOf(value: unknown): Statement | undefined {
  if (!isRecord(value) || !FIELDS.every((name) => isText(value[name]))) return undefined
  if (!kinds.includes(value.kind as string)) return undefined
  return Object.fromEntries(FIELDS.map((name) => [name, value[name]])) as Statement
}

const credentialOf = (value: unknown) =>
  isRecord(value) && isText(value.id) && Array.isArray(value.transports)
    ? { id: value.id, transports: value.transports.filter(isText) }
    : undefined

function prepared(reply: unknown): Prepared | undefined {
  if (!isRecord(reply) || reply.result !== 'confirm' || !Array.isArray(reply.credentials))
    return undefined
  const { challenge, rp } = reply
  const statement = statementOf(reply.statement)
  const credentials = reply.credentials.flatMap((item) => credentialOf(item) ?? [])
  if (!statement || !isText(challenge) || !sha256Pattern.test(challenge) || !isText(rp))
    return undefined
  return { statement, challenge, rp, credentials }
}

function proof(value: unknown): Confirmation {
  const names = Object.keys(proofShape) as (keyof typeof proofShape)[]
  if (
    !isRecord(value) ||
    value.v !== 1 ||
    !names.every((name) => isText(value[name]) && proofShape[name].test(value[name]))
  )
    throw new Error('This approval is not in the form the cockpit sends. Reload the page.')
  const fields = Object.fromEntries(names.map((name) => [name, value[name]]))
  return { v: 1, ...fields } as Confirmation
}

const refusals: Record<string, { say: (host: string) => string | Refusal; again?: true }> = {
  confirm_off: {
    say: (host) => notSent(`Approving by scan is not set up on ${host} yet`),
  },
  confirm_needed: { say: () => 'This needs Face ID or Touch ID.', again: true },
  confirm_expired: { say: () => 'That took too long. Check it and scan again.', again: true },
  confirm_failed: {
    say: () => notSent('The scan did not match this approval'),
    again: true,
  },
  confirm_broken: {
    say: (host) => notSent(`The scan setup on ${host} needs repair`),
  },
  already_used: { say: () => 'That scan was already used. Scan again.', again: true },
  host_unreachable: { say: (host) => notSent(`Could not reach ${host}`) },
  hidden_text: {
    say: () => 'This question has hidden characters in it. Ask the lane to send it again.',
  },
}

export const replies: Omit<ConfirmService, 'needed'> = {
  prepared,
  proof,
  refusal(reply, host) {
    if (!isRecord(reply) || !isText(reply.code)) return undefined
    const known = Object.hasOwn(refusals, reply.code) ? refusals[reply.code] : undefined
    if (!known) return undefined
    const said = known.say(isText(reply.host) ? reply.host : host)
    const refusal = typeof said === 'string' ? { message: said } : said
    return { code: reply.code, ...refusal, again: known.again === true }
  },
}

const unreadable = 'The checker did not answer. Install it again.'

export function statusOf(output: string): Status {
  let reply: unknown
  try {
    reply = JSON.parse(output)
  } catch {
    return { state: 'broken', reason: unreadable }
  }
  if (!isRecord(reply) || reply.v !== 1) return { state: 'broken', reason: unreadable }
  if (reply.state === 'off') return { state: 'off' }
  if (
    reply.state === 'on' &&
    Array.isArray(reply.credentials) &&
    isText(reply.rp) &&
    Array.isArray(reply.origins) &&
    reply.origins.every(isText)
  )
    return {
      state: 'on',
      rp: reply.rp,
      origins: reply.origins,
      keys: reply.credentials
        .filter(isRecord)
        .map(({ name }) => ({ name: isText(name) ? name : 'Unnamed key' })),
    }
  return { state: 'broken', reason: isText(reply.reason) ? reply.reason : unreadable }
}
