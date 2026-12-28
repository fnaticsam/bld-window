import { createHash, createPublicKey, verify } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [folder, command, verb] = process.argv.slice(2)
const file = (name: string) => join(folder, name)
const read = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'))
const reply = (value: object) => {
  process.stdout.write(`${JSON.stringify(value)}\n`)
  process.exit(0)
}
const refuse = (code: string) =>
  reply(
    command === 'lane-message'
      ? { v: 1, result: 'refused', id: null, code, reason: code }
      : { v: 2, decision: 'refused', code },
  )
const setup = read('setup.json')
const card = read('card.json')
const settled = existsSync(file('answer.json'))

if (command === 'checker')
  reply(
    setup.state === 'on'
      ? { v: 1, state: 'on', rp: setup.rp, origins: [setup.origin], credentials: setup.credentials }
      : { v: 1, state: setup.state, reason: 'keys.json is not owned by root. Install it again.' },
  )

const indented = (text: string, spaces: number) =>
  text.split('\n').map((line) => ' '.repeat(spaces) + line)
const textOf = (questions: any[], selections: number[][], comments: (string | null)[] = []) =>
  questions
    .flatMap((question, at) => [
      'Question',
      ...indented(question.question, 2),
      'Answer',
      ...selections[at].flatMap((option) => {
        const { label, description, preview } = question.options[option]
        const words = [description, preview].filter(Boolean).join('\n\n')
        return [`  - ${label}`, ...(words ? indented(words, 6) : [])]
      }),
      ...(comments[at] ? ['Comment', `  ${comments[at]}`] : []),
    ])
    .join('\n')

function signedBy(confirmation: any, lifetime: number, fields: Record<string, string>) {
  const now = Math.floor(Date.now() / 1000)
  const {
    id = `01KD${String(Date.now()).padStart(22, '0')}`,
    issued = String(now),
    expires = String(now + lifetime),
  } = confirmation ?? {}
  const statement = {
    id,
    kind: '',
    actor: '',
    host: '',
    lane: '',
    session: '',
    question: '',
    revision: '',
    category: '',
    issued,
    expires,
    text: '',
    ...fields,
  }
  const bytes = Buffer.from(
    `fleet-confirm/1\n${Object.entries(statement)
      .map(([name, value]) => `${name} ${Buffer.byteLength(value)}\n${value}\n`)
      .join('')}`,
  )
  return { statement, challenge: createHash('sha256').update(bytes).digest('base64url') }
}
type Signed = ReturnType<typeof signedBy>

const toScan = ({ statement, challenge }: Signed) =>
  reply({
    v: 1,
    result: 'confirm',
    statement,
    challenge: setup.swapped ? createHash('sha256').digest('base64url') : challenge,
    rp: setup.rp,
    credentials: setup.credentials,
  })

function check(confirmation: any, { challenge }: Signed) {
  if (!confirmation) refuse('confirm_needed')
  if (setup.expired) {
    writeFileSync(file('setup.json'), JSON.stringify({ ...setup, expired: false }))
    refuse('confirm_expired')
  }
  const decoded = (name: string) => Buffer.from(confirmation[name], 'base64url')
  const client = JSON.parse(decoded('clientDataJSON').toString())
  const authenticator = decoded('authenticatorData')
  const key = setup.credentials.find((item: any) => item.id === confirmation.credential)
  const signed = Buffer.concat([
    authenticator,
    createHash('sha256').update(decoded('clientDataJSON')).digest(),
  ])
  const userVerified = (authenticator[32] & 5) === 5
  const publicKey =
    key && createPublicKey({ key: Buffer.from(key.spki, 'base64'), format: 'der', type: 'spki' })
  if (
    client.challenge !== challenge ||
    client.origin !== setup.origin ||
    !userVerified ||
    !publicKey ||
    !verify('sha256', signed, publicKey, decoded('signature'))
  )
    refuse('confirm_failed')
}

function ledger() {
  if (verb === 'delegate') reply({ v: 1, reason: 'on' })
  if (verb === 'cards') reply({ v: 3, cards: [card] })
  if (verb === 'answered')
    reply({ v: 1, answered: existsSync(file('answered.json')) ? read('answered.json') : [] })
  if (verb === 'state')
    reply(settled ? { state: 'settled', settlement: { reason: 'answered' } } : { state: 'open' })
  if (verb === 'admission') reply({ admission: settled ? 'admitted' : 'not_admitted' })
  if (verb === 'close-key')
    reply(settled ? { admission: 'admitted' } : { admission: 'not_admitted', closed: true })
  const request = JSON.parse(readFileSync(0, 'utf8'))
  const { confirmation } = request
  const signed = signedBy(confirmation, 86_400, {
    kind: 'inbox',
    actor: request.actor,
    host: card.host,
    lane: card.lane,
    question: card.qid,
    revision: request.revision,
    category: card.approval?.categories[0] ?? '',
    text: textOf(card.questions, request.selections, request.comments),
  })
  if (settled) reply({ v: 2, decision: 'accepted' })
  if (request.revision !== card.revision) refuse('stale_card')
  if (setup.state === 'broken') refuse('confirm_broken')
  if (verb === 'confirm') toScan(signed)
  if (card.approval && setup.state === 'on') check(confirmation, signed)
  const { text } = signed.statement
  writeFileSync(file('answer.json'), JSON.stringify({ text, proven: !!confirmation }))
  reply({ v: 2, decision: 'accepted' })
}

function messages() {
  const options = process.argv.slice(5)
  const option = (name: string) => {
    const at = options.indexOf(`--${name}`)
    return at < 0 ? '' : options[at + 1]
  }
  const chat = read('chat.json')
  const sent = existsSync(file('sent.json')) ? read('sent.json') : undefined
  const isOpen = chat.prompt && !sent?.prompt
  if (verb === 'cards') reply({ v: 1, prompts: isOpen ? [chat.prompt] : [] })
  if (verb === 'status')
    reply(
      sent?.key === option('key')
        ? { v: 1, id: sent.id, state: 'sent' }
        : { v: 1, id: null, state: 'unknown' },
    )
  if (option('session') !== chat.session || option('lane') !== chat.lane) refuse('invalid_request')
  const body = readFileSync(0, 'utf8')
  const { text, confirmation } = options.includes('--confirmed')
    ? JSON.parse(body)
    : { text: body, confirmation: undefined }
  const [prompt, approves] = [option('prompt'), option('approves')]
  const about = { actor: option('actor'), host: chat.host, lane: chat.lane, session: chat.session }
  const signed = signedBy(
    confirmation,
    1800,
    prompt
      ? {
          ...about,
          kind: 'picker',
          question: prompt,
          revision: option('revision'),
          text: textOf(chat.prompt.questions, JSON.parse(text)),
        }
      : { ...about, kind: 'message', category: approves, text },
  )
  if (prompt && !isOpen) refuse('already_answered')
  if (verb === 'confirm') toScan(signed)
  if (prompt || approves) check(confirmation, signed)
  const { id } = signed.statement
  const recorded = { id, key: option('key'), prompt, approves, text: signed.statement.text }
  writeFileSync(file('sent.json'), JSON.stringify({ ...recorded, proven: !!confirmation }))
  const quoted = text
    .split('\n')
    .map((line: string) => `> ${line}`)
    .join('\n')
  const content = [
    `Message from the owner, checked. Session: ${chat.session}; message id: ${id}. Lines start with "> ".\n\n${quoted}`,
  ]
  if (!prompt)
    appendFileSync(
      chat.transcript,
      `${JSON.stringify({ type: 'attachment', attachment: { type: 'hook_additional_context', content } })}\n`,
    )
  reply({ v: 1, result: 'sent', id })
}

if (command === 'lane-message') messages()
else ledger()
