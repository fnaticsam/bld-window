import { runDirectChild } from '../../lib/direct-child.ts'
import { onlyThere } from '../../lib/only-there.shared.ts'
import type { Answered, Ask, Option, Picture, Question } from './refs.ts'

export type LedgerAsk = Omit<Ask, 'place' | 'laneId' | 'lead'> & {
  tmux: string | null
  askedBy?: string
}

export type Reading = { version: 2 | 3; asks: LedgerAsk[]; unreadable: (string | null)[] }

export type Ledger = (verb: string, args: string[], request?: object) => Promise<unknown>

const timeoutMs = 15_000
const replyBytes = 1024 * 1024
const pictureReplyBytes = 4 * 1024 * 1024
const refusedExit = 2
const hashPattern = /^[0-9a-f]{64}$/
const pictureTypes = ['image/png', 'image/jpeg', 'image/webp']
const longestPicture = 2 * 1024 * 1024

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const isHash = (value: unknown): value is string =>
  typeof value === 'string' && hashPattern.test(value)

export const ledgerAt =
  (command: string): Ledger =>
  async (verb, args, request) => {
    const run = await runDirectChild(command, [verb, ...args], {
      input: request ? `${JSON.stringify(request)}\n` : '',
      timeoutMs,
      maxBytes: verb === 'picture' ? pictureReplyBytes : replyBytes,
    }).catch(() => {
      throw new Error(`${command} could not start. Install it for this user.`)
    })
    if ('stopped' in run || (run.code !== 0 && run.code !== refusedExit))
      throw new Error(`The question ledger ${'stopped' in run ? run.stopped : 'failed'}.`)
    try {
      return JSON.parse(run.stdout)
    } catch {
      throw new Error('The question ledger gave an answer the cockpit cannot read.')
    }
  }

function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Expected text')
  return value
}

function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Expected true or false')
  return value
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Expected a list')
  return value
}

function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('Expected an object')
  return value
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw new Error('Expected a positive number')
  return value
}

function pictureOf(value: unknown): Picture {
  const { hash, type, width, height, alt } = record(value)
  if (!isHash(hash) || !pictureTypes.includes(text(type))) throw new Error('Expected a picture')
  return {
    hash,
    mimeType: text(type),
    width: count(width),
    height: count(height),
    alt: text(alt),
  }
}

const recommendedPrefix = 'Recommended. '

function optionOf(value: unknown, version: 2 | 3): Option {
  const option = record(value)
  const description = text(option.description)
  if (version === 3)
    return {
      label: text(option.label),
      description,
      recommended: flag(option.recommended),
      picture: option.picture === null ? null : pictureOf(option.picture),
    }
  const recommended = description.startsWith(recommendedPrefix)
  return {
    label: text(option.label),
    description: recommended ? description.slice(recommendedPrefix.length) : description,
    recommended,
    picture: null,
  }
}

function questionOf(value: unknown, version: 2 | 3): Question {
  const question = record(value)
  const options = list(question.options).map((option) => optionOf(option, version))
  if (!options.length) throw new Error('Expected options')
  return {
    header: text(question.header),
    question: text(question.question),
    multiSelect: flag(question.multiSelect),
    options,
    pictures: version === 3 ? list(question.pictures).map(pictureOf) : [],
  }
}

function approvalOf(value: unknown): Ask['approval'] {
  if (value === null) return null
  const { categories, action } = record(value)
  return { categories: list(categories).map(text), action: text(action) }
}

function prototypeOf(value: unknown): Ask['prototype'] {
  if (value === null) return null
  const { id, version } = record(value)
  return { id: text(id), version: version === null ? null : count(version) }
}

function askOf(value: unknown, version: 2 | 3): LedgerAsk {
  const card = record(value)
  const at = Date.parse(text(card.opened_at))
  if (!Number.isFinite(at)) throw new Error('Expected a time')
  const truncated = flag(card.truncated)
  const questions = list(card.questions).map((question) => questionOf(question, version))
  const named = [card.qid, card.host, card.lane].map(text)
  if (!questions.length || named.some((name) => !name.trim())) throw new Error('Expected an ask')
  const answerable = !truncated && (card.delivery === 'ready' || card.delivery === 'pending')
  if (answerable && !isHash(card.revision)) throw new Error('Expected a revision')
  return {
    qid: named[0],
    host: named[1],
    lane: named[2],
    tmux: card.tmux === null ? null : text(card.tmux),
    ...(typeof card.lane_id === 'string' ? { askedBy: card.lane_id } : {}),
    at,
    ...(!answerable && typeof card.terminal_only === 'string'
      ? { why: onlyThere(card.terminal_only, named[1]) }
      : {}),
    delivery: answerable ? (card.delivery as 'ready' | 'pending') : 'terminal',
    revision: answerable ? (card.revision as string) : null,
    truncated,
    approval: approvalOf(card.approval),
    comments: version === 3 && answerable && flag(card.comments),
    prototype: version === 3 ? prototypeOf(card.prototype) : null,
    questions,
  }
}

export function decodeCards(value: unknown): Reading {
  if (!isRecord(value) || (value.v !== 2 && value.v !== 3) || !Array.isArray(value.cards))
    throw new Error('The question ledger gave an answer the cockpit cannot read.')
  const { v: version, cards } = value
  const asks = new Map<string, LedgerAsk>()
  const unreadable: (string | null)[] = []
  for (const card of cards) {
    try {
      const ask = askOf(card, version)
      asks.set(ask.qid, ask)
    } catch {
      unreadable.push(isRecord(card) && typeof card.qid === 'string' ? card.qid : null)
    }
  }
  return { version, asks: [...asks.values()].toSorted((a, b) => b.at - a.at), unreadable }
}

export type LedgerAnswered = Omit<Answered, 'ask'> & { ask: LedgerAsk }

function answeredOf(value: unknown): LedgerAnswered {
  const { qid, host, lane, at, answers } = record(value)
  const sentAt = Date.parse(text(at))
  if (!Number.isFinite(sentAt)) throw new Error('Expected a time')
  const given = list(answers).map((each) => {
    const { question, selected, other, notes } = record(each)
    const comment = notes === undefined ? text(other) : text(notes)
    return { question: text(question), labels: list(selected).map(text), comment }
  })
  return {
    ask: {
      qid: text(qid),
      host: text(host),
      lane: text(lane),
      tmux: null,
      at: sentAt,
      delivery: 'ready',
      revision: null,
      truncated: false,
      approval: null,
      comments: true,
      prototype: null,
      questions: given.map(({ question, labels }) => ({
        header: '',
        question,
        multiSelect: labels.length > 1,
        options: labels.map((label) => ({
          label,
          description: '',
          recommended: false,
          picture: null,
        })),
        pictures: [],
      })),
    },
    picks: given.map(({ labels }) => labels.map((_, index) => index)),
    comments: given.map(({ comment }) => comment),
    sentAt,
  }
}

export async function readAnswered(ledger: Ledger): Promise<LedgerAnswered[]> {
  const reply = await ledger('answered', [])
  if (!isRecord(reply) || reply.v !== 1 || !Array.isArray(reply.answered))
    throw new Error('This lane-question cannot list answers. Update it on this host.')
  return reply.answered.map(answeredOf)
}

export async function readCards(ledger: Ledger): Promise<Reading> {
  const reply = await ledger('cards', [], { v: 3 })
  const refused = isRecord(reply) && reply.error === 'invalid_request'
  return decodeCards(refused ? await ledger('cards', [], { v: 2 }) : reply)
}

const starts: Record<string, (data: Buffer) => boolean> = {
  'image/png': (data) => data.subarray(0, 8).toString('latin1') === '\x89PNG\r\n\x1a\n',
  'image/jpeg': (data) => data.subarray(0, 3).toString('latin1') === '\xff\xd8\xff',
  'image/webp': (data) =>
    data.subarray(0, 4).toString('latin1') === 'RIFF' &&
    data.subarray(8, 12).toString('latin1') === 'WEBP',
}

export async function readPicture(ledger: Ledger, asks: LedgerAsk[], qid: string, hash: string) {
  const named = asks
    .find((ask) => ask.qid === qid)
    ?.questions.flatMap(({ pictures, options }) => [
      ...pictures,
      ...options.flatMap(({ picture }) => picture ?? []),
    ])
    .find((picture): picture is Picture => 'mimeType' in picture && picture.hash === hash)
  if (!named) throw new Error('No open question names this picture. Reload the question.')
  const reply = await ledger('picture', [], { v: 3, qid, hash })
  if (!isRecord(reply) || typeof reply.data !== 'string')
    throw new Error('This picture is gone. Ask the lane to send the question again.')
  const data = Buffer.from(reply.data, 'base64')
  if (data.length > longestPicture || !starts[named.mimeType](data))
    throw new Error('This picture is not the type it claims to be, so it is not shown.')
  return { mimeType: named.mimeType, data: data.toString('base64') }
}
