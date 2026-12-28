import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineDoc, defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Tx } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { defineEffect } from '../../lib/effect.ts'
import { inProcess, overshadowed } from '../../lib/errors.shared.ts'
import { readSecret } from '../../lib/secrets.ts'
import { every } from '../../lib/timers.shared.ts'
import { mayHaveArrived, newKey, publicKey, sendPush } from '../../lib/web-push.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import type { Device } from '../../shared/events.ts'
import { CockpitApi } from '../cockpit/api.ts'
import { CockpitInboxApi } from '../cockpit-inbox/api.ts'
import { CockpitLaneApi } from '../cockpit-lane/api.ts'
import { SecretsApi } from '../secrets/api.ts'
import { endpointOf, subscriptionOf } from './devices.ts'
import { StateAction, SubscribeAction, TestAction, UnsubscribeAction } from './refs.ts'
import type { Asker, Subscription } from './refs.ts'
import { emptyWatch, follow, isHeldNoLonger, readWaiting, waitsOf } from './waiting.ts'
import type { Message, Watch } from './waiting.ts'

export const traceSealed = true
export const pollActions = ['state']

type Subscribed = Subscription & {
  device: Device | null
  pairing?: string
  isBehind: boolean
  unheard: string[]
  sending: { id: number; at: number; keys: string[]; isStarted: boolean } | null
  failures: number
  rest: { since: number; forMs: number } | null
}
type Kept = { devices: Subscribed[]; watch: Watch; sent: number }
type Delivery = { message: Message; id: number }
type Delivered = {
  result: 'taken' | 'perhaps' | 'refused' | 'dropped' | 'gone'
  retryAfterMs?: number
}

const KEY = 'COCKPIT_PUSH_KEY'
const contactNamingNobody = 'https://example.com'
const lookEveryMs = 15_000
const glanceEveryMs = 2500
const firstRetryMs = 15_000
const longestWaitMs = 5 * 60_000
const longestAskedWaitMs = 60 * 60_000
const sizeStep = 1024
const mostDevices = 10
const refusedKey = 403
const topics = { waiting: 'wait', test: 'test' }

const PrivateNotify = defineDoc<Kept>({
  kind: 'cockpit.notify',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ devices: [], watch: emptyWatch(), sent: 0 }),
  checkpointWhen: checkpointEvery(100),
})

const keptBy = async (host: ExtensionHost) =>
  await host.harness().snapshot(PrivateNotify, ROOT_CONVERSATION_ID, context)

const change = (host: ExtensionHost, apply: (doc: Kept, tx: Tx) => void | Promise<void>) =>
  host
    .harness()
    .commit(async (tx) => apply(await tx.doc(PrivateNotify, ROOT_CONVERSATION_ID), tx), context)

const shared = (host: ExtensionHost) =>
  host.resource('cockpit-notify', () => ({
    keying: undefined as Promise<string> | undefined,
    looking: undefined as Promise<void> | undefined,
    glancing: undefined as Promise<void> | undefined,
    glanced: undefined as Set<string> | undefined,
    failure: undefined as string | undefined,
    askers: new Map<string, Asker>(),
  }))

function publicKeyOf(host: ExtensionHost) {
  const state = shared(host)
  state.keying ??= (async () => {
    let scalar = await readSecret(host.userHome, KEY)
    if (!scalar) {
      scalar = newKey()
      await host.need(SecretsApi).set(KEY, scalar)
    }
    try {
      return publicKey(scalar).toString('base64url')
    } catch (error) {
      throw new Error(`${KEY}: ${wordsOfError(error)}`, { cause: error })
    }
  })().finally(() => {
    state.keying = undefined
  })
  return state.keying
}

const admitDevice = async (host: ExtensionHost, { device }: Subscribed) =>
  await host
    .need(CockpitApi)
    .admit({ device: device ?? undefined, by: { source: 'person' } }, 'read')

const isStillPaired = (host: ExtensionHost, { pairing }: Subscribed) =>
  host.need(CockpitApi).isStillPaired(pairing)

const wordsOfError = (error: unknown) => (error instanceof Error ? error.message : String(error))

const untilAborted = <T>(signal: AbortSignal, work: () => Promise<T>) => {
  const { promise, reject } = Promise.withResolvers<never>()
  const stop = () => reject(signal.reason)
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  return Promise.race([work(), promise]).finally(() => signal.removeEventListener('abort', stop))
}

async function sendTo(
  host: ExtensionHost,
  { endpoint, keys }: Subscribed,
  message: Message,
  signal?: AbortSignal,
) {
  const privateKey = await readSecret(host.userHome, KEY)
  if (!privateKey)
    throw new Error(`${KEY} is missing. Turn notifications off and on again on each device.`)
  return await sendPush(
    { endpoint: endpointOf(endpoint), keys },
    privateKey,
    message,
    {
      urgency: message.quiet ? 'normal' : 'high',
      subject: contactNamingNobody,
      topic: topics[message.cockpit],
      sizeStep,
    },
    signal,
  )
}

async function isAdmitted(host: ExtensionHost, device: Subscribed) {
  const isOwners = await admitDevice(host, device).then(
    () => true,
    () => false,
  )
  return isOwners && (await isStillPaired(host, device))
}

async function admittedOf(host: ExtensionHost, devices: Subscribed[]) {
  try {
    await host.need(CockpitApi).isStillPaired(undefined)
    return { admitted: await Promise.all(devices.map((device) => isAdmitted(host, device))) }
  } catch (error) {
    return { unread: wordsOfError(error) }
  }
}

function knownPushReason(error: string) {
  const badTopic = 'BadWebPushTopic'
  try {
    const body = JSON.parse(error) as { reason?: unknown } | null
    return body?.reason === badTopic ? badTopic : undefined
  } catch {
    return undefined
  }
}

function refusalOf(status: number, error: string) {
  const reason = knownPushReason(error)
  const detail = reason ? `${status}: ${reason}` : String(status)
  return status === refusedKey
    ? `The push service refused this server’s key (${detail}). Turn notifications off and on again.`
    : `The push service refused it (${detail}). Try again later.`
}

const isTemporary = (status: number) => status === 429 || status >= 500

const waitAfter = (failures: number, askedForMs = 0) =>
  Math.max(
    Math.min(firstRetryMs * 2 ** failures, longestWaitMs),
    Math.min(askedForMs, longestAskedWaitMs),
  )

const deliver = (host: ExtensionHost) =>
  defineEffect<Delivery, Delivered>(
    'cockpit-notify.deliver',
    async ({ message: asked, id }, { signal }) => {
      const device = (await keptBy(host))?.devices.find(({ sending }) => sending?.id === id)
      if (!device) return { result: 'dropped' }
      const mayHaveBuzzed = device.sending!.isStarted
      const message = mayHaveBuzzed ? { ...asked, quiet: true } : asked
      try {
        await admitDevice(host, device)
      } catch (error) {
        host.notice(`Cockpit notification not sent: ${wordsOfError(error)}`)
        return { result: 'dropped' }
      }
      const failed = mayHaveBuzzed ? 'perhaps' : 'refused'
      try {
        if (!(await untilAborted(signal, () => isStillPaired(host, device))))
          return { result: 'gone' }
      } catch (error) {
        signal.throwIfAborted()
        host.notice(`Cockpit notification waits: ${wordsOfError(error)}`)
        return { result: failed }
      }
      await change(host, (doc) => {
        doc.devices = doc.devices.map((each) =>
          each.sending?.id === id
            ? { ...each, sending: { ...each.sending, isStarted: true } }
            : each,
        )
      })
      try {
        const push = await sendTo(host, device, message, signal)
        if (push.gone) return { result: 'gone' }
        if (push.error === undefined) return { result: 'taken' }
        host.notice(`Cockpit notification: ${refusalOf(push.status, push.error)}`)
        return isTemporary(push.status)
          ? { result: failed, retryAfterMs: push.retryAfterMs }
          : { result: 'dropped' }
      } catch (error) {
        signal.throwIfAborted()
        host.notice(`Cockpit notification not sent, trying again: ${wordsOfError(error)}`)
        return { result: mayHaveArrived(error) ? 'perhaps' : failed }
      }
    },
    async (tx, { id }, outcome) => {
      const { result, retryAfterMs }: Delivered = outcome.ok ? outcome.value : { result: 'perhaps' }
      const doc = await tx.doc(PrivateNotify, ROOT_CONVERSATION_ID)
      doc.devices = doc.devices.flatMap((device) => {
        const { sending, failures, unheard } = device
        if (sending?.id !== id) return [device]
        if (result === 'gone') return []
        const isHeard = result === 'taken' || result === 'perhaps'
        const isFailed = result === 'refused' || result === 'perhaps'
        const isOver = (key: string) =>
          sending.keys.includes(key) &&
          (isHeard || (result === 'dropped' && isToldMove(doc.watch, key)))
        return [
          {
            ...device,
            sending: null,
            unheard: unheard.filter((key) => !isOver(key)),
            isBehind: device.isBehind || isFailed,
            failures: isFailed ? failures + 1 : 0,
            rest: isFailed ? { since: sending.at, forMs: waitAfter(failures, retryAfterMs) } : null,
          },
        ]
      })
    },
  )

const deliveries = new WeakMap<ExtensionHost, ReturnType<typeof deliver>>()

const titlesOf = async (host: ExtensionHost) =>
  new Map((await host.need(CockpitApi).places()).map(({ id, title }) => [id, title]))

const isToldMove = ({ toldMoves = [] }: Watch, key: string) =>
  toldMoves.some((move) => move.startsWith(`${key} `))

const isResting = ({ rest }: Subscribed, now: number) =>
  rest !== null && now >= rest.since && now - rest.since < rest.forMs

export async function look(host: ExtensionHost, now: number) {
  if (!(await keptBy(host))?.devices.length) return
  const [reading, titles] = await Promise.all([
    readWaiting(host.need(CockpitApi), host.need(CockpitInboxApi), host.need(CockpitLaneApi), now),
    titlesOf(host),
  ])
  const state = shared(host)
  const askers = new Map([...state.askers, ...reading.askers])
  await change(host, async (doc, tx) => {
    if (!doc.devices.length) return
    const unheard = doc.devices.flatMap((device) => device.unheard)
    const { watch, send, fresh } = follow(doc.watch, reading, titles, now, unheard)
    const { last } = watch
    state.askers = new Map(
      [...askers].filter(([key]) => watch.items.some((item) => item.key === key)),
    )
    const before = new Set(doc.watch.items.map(({ key }) => key))
    const isBack = (key: string) =>
      !before.has(key) && isToldMove(watch, key) && watch.items.some((item) => item.key === key)
    const hasReturned = unheard.some(isBack)
    const due: Delivery[] = []
    const devices = doc.devices.map((known) => {
      const device = send
        ? { ...known, isBehind: true, unheard: [...known.unheard, ...fresh] }
        : { ...known, isBehind: known.isBehind || known.unheard.some(isBack) }
      if (!last || !device.isBehind || device.sending || isResting(device, now)) return device
      const keys = device.unheard.filter((key) => watch.items.some((item) => item.key === key))
      const id = ++doc.sent
      due.push({ message: { ...last, quiet: !keys.length }, id })
      const sending = { id, at: now, keys, isStarted: false }
      const isAway = (key: string) => !keys.includes(key) && isToldMove(watch, key)
      return {
        ...device,
        isBehind: false,
        unheard: [...keys, ...device.unheard.filter(isAway)],
        sending,
      }
    })
    if (due.some(({ message }) => !message.quiet)) watch.buzzedAt = now
    if (JSON.stringify(watch) !== JSON.stringify(doc.watch)) doc.watch = watch
    if (send || due.length || hasReturned) doc.devices = devices
    for (const delivery of due)
      await tx.createTask(deliveries.get(host)!, delivery, {
        conversationId: ROOT_CONVERSATION_ID,
        ownership: { kind: 'conversation' },
        background: true,
      })
  })
  host.harness().resume()
}

function lookOnce(host: ExtensionHost, now = Date.now()) {
  const state = shared(host)
  state.looking ??= look(host, now)
    .then(
      () => {
        state.failure = undefined
      },
      (error: unknown) => {
        const failure = wordsOfError(error)
        if (failure !== state.failure)
          console.warn('Cockpit: what waits was not read for the notification:', failure)
        state.failure = failure
      },
    )
    .finally(() => {
      state.looking = undefined
    })
  return state.looking
}

export async function glance(host: ExtensionHost, clock: () => number) {
  const kept = await keptBy(host)
  if (!kept?.devices.length) return
  const theNextLookReports = overshadowed
  const open = await host.need(CockpitInboxApi).openIds().catch(theNextLookReports)
  if (!open) return
  const state = shared(host)
  const { glanced } = state
  state.glanced = new Set(open)
  const now = clock()
  const isDue = kept.devices.some(
    (device) => device.isBehind && !device.sending && !isResting(device, now),
  )
  if (!isDue && !isHeldNoLonger(kept.watch, now) && open.every((qid) => glanced?.has(qid))) return
  await state.looking
  await lookOnce(host, clock())
}

function glanceOnce(host: ExtensionHost) {
  const state = shared(host)
  state.glancing ??= glance(host, Date.now).finally(() => {
    state.glancing = undefined
  })
  return state.glancing
}

const argOf = (args: unknown, name: string) =>
  typeof args === 'object' && args ? (args as Record<string, unknown>)[name] : undefined

export const actions = {
  state: implementAction(StateAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const key = await publicKeyOf(ctx.host)
    const given = argOf(args, 'endpoint')
    const devices = (await keptBy(ctx.host))?.devices ?? []
    const { admitted, unread } = await admittedOf(ctx.host, devices)
    if (!admitted) {
      const on = devices.some(({ endpoint }) => endpoint === given) ? null : false
      return { key, on, anyOn: devices.length ? null : false, waits: null, unread }
    }
    const anyOn = admitted.includes(true)
    if (!devices.some(({ endpoint }, at) => endpoint === given && admitted[at]))
      return { key, on: false, anyOn, waits: null }
    await lookOnce(ctx.host)
    const { watch } = (await keptBy(ctx.host))!
    const waits =
      watch.isAdopting || shared(ctx.host).failure !== undefined
        ? null
        : waitsOf(watch.items, await titlesOf(ctx.host), shared(ctx.host).askers)
    return { key, on: true, anyOn, waits }
  }),
  subscribe: implementAction(SubscribeAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    const subscription = subscriptionOf(argOf(args, 'subscription'))
    const replaced = argOf(args, 'replaces')
    const { device } = ctx
    const pairing = await ctx.host.need(CockpitApi).pairingOf(device)
    await change(ctx.host, (doc) => {
      if (!doc.devices.length) doc.watch = emptyWatch()
      doc.devices = [
        ...doc.devices.filter(
          ({ endpoint }) => endpoint !== subscription.endpoint && endpoint !== replaced,
        ),
        {
          ...subscription,
          device: device ? { ...device } : null,
          ...(pairing === undefined ? {} : { pairing }),
          isBehind: false,
          unheard: [],
          sending: null,
          failures: 0,
          rest: null,
        },
      ].slice(-mostDevices)
    })
    return null
  }),
  unsubscribe: implementAction(UnsubscribeAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    const gone = argOf(args, 'endpoint')
    await change(ctx.host, (doc) => {
      doc.devices = doc.devices.filter(({ endpoint }) => endpoint !== gone)
    })
    return null
  }),
  test: implementAction(TestAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    const given = argOf(args, 'endpoint')
    const device = (await keptBy(ctx.host))?.devices.find(({ endpoint }) => endpoint === given)
    if (!device) return { sent: false as const, reason: 'Turn notifications on first.' }
    await admitDevice(ctx.host, device)
    if (!(await isStillPaired(ctx.host, device)))
      return { sent: false as const, reason: 'Turn notifications off and on again.' }
    try {
      const { status, gone, error } = await sendTo(ctx.host, device, {
        cockpit: 'test',
        title: 'Notifications work',
        count: null,
        quiet: false,
        path: '/',
      })
      if (gone)
        return {
          sent: false as const,
          reason: 'This device’s subscription has ended. Turn notifications off and on again.',
        }
      return error === undefined
        ? { sent: true as const }
        : { sent: false as const, reason: refusalOf(status, error) }
    } catch {
      return {
        sent: false as const,
        reason: 'The push service could not be reached. Check this server’s connection.',
      }
    }
  }),
}

export default function notify(host: ExtensionHost) {
  host.need(CockpitApi)
  host.need(CockpitInboxApi)
  host.need(CockpitLaneApi)
  host.need(SecretsApi)
  const Deliver = deliver(host)
  deliveries.set(host, Deliver)
  host.onOpen(async (opened) => {
    opened.defer(
      every(lookEveryMs, () => inProcess('the next look reads it all again', lookOnce(host)), {
        unref: true,
      }),
    )
    opened.defer(
      every(glanceEveryMs, () => inProcess('the next glance sees it too', glanceOnce(host)), {
        unref: true,
      }),
    )
  })
  return defineExtension({ name: 'cockpit-notify', tasks: [Deliver] })
}
