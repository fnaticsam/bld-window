import type { Statement } from './refs.ts'

export const FIELDS = [
  'id',
  'kind',
  'actor',
  'host',
  'lane',
  'session',
  'question',
  'revision',
  'category',
  'issued',
  'expires',
  'text',
] as const satisfies (keyof Statement)[]

const utf8 = new TextEncoder()

export const toBase64url = (data: ArrayBuffer | Uint8Array) =>
  new Uint8Array(data as ArrayBuffer).toBase64({ alphabet: 'base64url', omitPadding: true })

export const fromBase64url = (text: string) =>
  Uint8Array.fromBase64(text, { alphabet: 'base64url' })

export function statementBytes(statement: Statement) {
  const broken = FIELDS.find((name) => !statement[name].isWellFormed())
  if (broken) throw new Error(`The ${broken} of this approval is not valid text. Ask for it again.`)
  return utf8.encode(
    `fleet-confirm/1\n${FIELDS.map((name) => `${name} ${utf8.encode(statement[name]).length}\n${statement[name]}\n`).join('')}`,
  )
}

export const challengeOf = async (statement: Statement) =>
  toBase64url(await crypto.subtle.digest('SHA-256', statementBytes(statement)))
