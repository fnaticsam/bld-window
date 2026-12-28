import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { text } from 'node:stream/consumers'
import { runDirectChild } from '../../../lib/direct-child.ts'
import { ignoring, inProcess, meansNone } from '../../../lib/errors.shared.ts'
import { within } from '../../../lib/timers.shared.ts'
import type { Gate } from '../../../server/request-security.ts'
import { page, pageHeaders } from './page.ts'

export type AskBld = (verb: 'pair' | 'verify', request: object) => Promise<Record<string, unknown>>

const cookieName = '__Host-cockpit-device'
const cookiePattern = new RegExp(`(?:^|; )${cookieName}=([A-Za-z0-9_-]{43})(?:;|$)`)
const unusedForSeconds = 30 * 24 * 60 * 60
const cookieOf = (secret: string) =>
  `${cookieName}=${secret}; Path=/; Max-Age=${unusedForSeconds}; HttpOnly; Secure; SameSite=Strict`
const trustedForMs = 20_000
const longestFormBytes = 100
const strangersInLine = { atOnce: 4, waiting: 40 }
const codesTried = { atOnce: 2, waiting: 0 }
const longestWaitMs = 5_000
const sameReasonAgainAfterMs = 60_000
const subscribing = '/api/extensions/cockpit-notify/actions/subscribe'
const cannotCheck = 'This computer cannot check paired devices now. On the computer, run: bld check'

class BldIsTooOld extends Error {
  constructor() {
    super(
      'The bld on this computer is too old for notifications. Get the newest one there and run ./bld setup in its folder.',
    )
  }
}

async function runPhone(command: string, [verb, ...options]: string[], input = '') {
  const limits = { input, timeoutMs: 15_000, maxBytes: 64 * 1024, readsStderr: true }
  const run = await runDirectChild(command, ['phone', verb, ...options], limits)
  if ('stopped' in run) throw new Error(`bld phone ${verb} ${run.stopped}`)
  if (run.code !== 0) {
    const knowsNoSuchOption = options.length > 0 && run.stderr?.includes('| list | remove NAME')
    throw knowsNoSuchOption ? new BldIsTooOld() : new Error(`bld phone ${verb} refused`)
  }
  return answerIn(run.stdout, verb)
}

export const askBldAt =
  (command: string): AskBld =>
  (verb, request) =>
    runPhone(command, [verb], JSON.stringify(request))

export const listFromBld = (command: string) => () =>
  runPhone(command, ['list', '--json']).catch((error: unknown) => {
    throw error instanceof BldIsTooOld ? error : new Error(`${cannotCheck}.`, { cause: error })
  })

function answerIn(output: string, verb: string) {
  const unquotedBecauseItMayHoldASecret = new Error(
    `bld phone ${verb} answered in a form this window does not know. Update both`,
  )
  try {
    const answer: unknown = JSON.parse(output)
    if (typeof answer === 'object' && answer) return answer as Record<string, unknown>
  } catch (error) {
    meansNone(error)
  }
  throw unquotedBecauseItMayHoldASecret
}

class LineIsFull extends Error {}

function lineOf({ atOnce, waiting }: { atOnce: number; waiting: number }) {
  const line: (() => void)[] = []
  let running = 0
  const leave = () => {
    const next = line.shift()
    if (next) next()
    else running--
  }
  async function enter() {
    if (running < atOnce) {
      running++
      return
    }
    if (line.length >= waiting) throw new LineIsFull('too many devices wait')
    const { promise, resolve } = Promise.withResolvers<void>()
    line.push(resolve)
    try {
      await within(longestWaitMs, promise, () => new LineIsFull('a device waited too long'))
    } catch (error) {
      const at = line.indexOf(resolve)
      if (at === -1) leave()
      else line.splice(at, 1)
      throw error
    }
  }
  return async <T>(work: () => Promise<T>) => {
    await enter()
    try {
      return await work()
    } finally {
      leave()
    }
  }
}

function refuse(response: ServerResponse, status: number, message: string) {
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  response.end(message)
  return true
}

function show(response: ServerResponse, problem?: string) {
  response.writeHead(401, pageHeaders)
  response.end(page(problem))
  return true
}

export function pairingGate(
  askBld: AskBld,
  notice: (message: string) => void,
  now: () => number = Date.now,
  knownBefore: string[] = [],
  saveKnown: (keys: string[]) => void = () => {},
) {
  type Device = { secret: string; address: string }
  const checked = new Map<string, { at: number; answer: Promise<string | undefined> }>()
  const known = new Set(knownBefore)
  const strangerInTurn = lineOf(strangersInLine)
  const codeInTurn = lineOf(codesTried)
  const saidAt = new Map<string, number>()
  const open = new Map<ServerResponse, Device>()
  let isClosed = false
  const keyOf = ({ secret, address }: Device) =>
    createHash('sha256').update(`${address} ${secret}`).digest('hex')

  function sayWhy(error: unknown) {
    const reason = error instanceof Error ? error.message : String(error)
    if (now() - (saidAt.get(reason) ?? -Infinity) < sameReasonAgainAfterMs) return
    saidAt.set(reason, now())
    notice(`${cannotCheck}. (${reason})`)
  }

  function remember(key: string, isKnown: boolean) {
    if (known.has(key) === isKnown) return
    if (isKnown) known.add(key)
    else known.delete(key)
    saveKnown([...known])
  }

  async function ask(device: Device) {
    const key = keyOf(device)
    const verify = () => askBld('verify', device)
    const { name } = await (known.has(key) ? verify() : strangerInTurn(verify))
    const pairedAs = typeof name === 'string' ? name : undefined
    remember(key, pairedAs !== undefined)
    return pairedAs
  }

  function check(device: Device) {
    for (const [key, { at }] of checked) if (now() - at >= trustedForMs) checked.delete(key)
    const key = keyOf(device)
    const answer = ask(device).catch((error: unknown) => {
      checked.delete(key)
      throw error
    })
    checked.set(key, { at: now(), answer })
    return answer
  }

  function nameOf(device: Device) {
    const last = checked.get(keyOf(device))
    return last && now() - last.at < trustedForMs ? last.answer : check(device)
  }

  async function pair(request: IncomingMessage, response: ServerResponse, address: string) {
    const isSmall = Number(request.headers['content-length']) <= longestFormBytes
    if (!isSmall) return refuse(response, 413, 'Type only the code that bld phone add shows.')
    const code = new URLSearchParams(await text(request)).get('code') ?? ''
    const attempt = await codeInTurn(() => askBld('pair', { code, address })).catch(
      ignoring((error) => error instanceof LineIsFull),
    )
    if (!attempt) return show(response, 'Too many codes are tried now. Wait a moment, then again.')
    const { secret, left } = attempt
    if (typeof secret !== 'string')
      return show(
        response,
        left
          ? `That is not the code. Tries left: ${Number(left)}.`
          : 'No code is open now. Get a new one with the command above.',
      )
    remember(keyOf({ secret, address }), true)
    response.writeHead(303, {
      Location: '/',
      'Cache-Control': 'no-store',
      'Set-Cookie': cookieOf(secret),
    })
    response.end()
    return true
  }

  const gate: Gate = async (request, response, device) => {
    const { host, cookie, accept } = request.headers
    if (device.login === undefined)
      return refuse(response, 403, 'Open this at its https address, on a paired device.')
    const address = `https://${host}`
    const secret = cookiePattern.exec(cookie ?? '')?.[1]
    try {
      if (request.method === 'POST' && request.url === '/pair')
        return await pair(request, response, address)
      const askAgainAsAnotherMayHaveItsNameNow = request.url === subscribing
      const nameNow = askAgainAsAnotherMayHaveItsNameNow ? check : nameOf
      const pairedAs = secret && (await nameNow({ secret, address }))
      if (secret && pairedAs !== undefined) {
        if (response.destroyed) return true
        if (isClosed) throw new Error('The cockpit is reloading')
        if (/text\/(html|event-stream)/.test(accept ?? ''))
          response.setHeader('Set-Cookie', cookieOf(secret))
        open.set(response, { secret, address })
        response.once('close', () => open.delete(response))
        device.pairedAs = pairedAs
        return false
      }
    } catch (error) {
      sayWhy(error)
      return refuse(response, 503, cannotCheck)
    }
    if (request.method === 'GET' && accept?.includes('text/html')) {
      const strictCookieWasLeftOut = /^(cross|same)-site$/.test(
        String(request.headers['sec-fetch-site']),
      )
      const otherAddress = `${request.url}${request.url?.includes('?') ? '&' : '?'}`
      if (strictCookieWasLeftOut) response.setHeader('Refresh', `0; url=${otherAddress}`)
      return show(response)
    }
    return refuse(response, 401, 'Pair this device first: open this address in its browser.')
  }

  async function closeRemoved() {
    const devices = new Map([...open.values()].map((device) => [keyOf(device), device]))
    const closeUnlessPaired = async ([key, device]: [string, Device]) => {
      const pairedAs = await check(device).catch(sayWhy)
      if (pairedAs === undefined)
        for (const [response, of] of open) if (keyOf(of) === key) response.destroy()
    }
    await Promise.all([...devices].map(closeUnlessPaired))
  }

  return {
    gate,
    recheck: () => inProcess('a check of paired devices repeats', closeRemoved()),
    close: () => {
      isClosed = true
      for (const response of open.keys()) response.destroy()
    },
  }
}
