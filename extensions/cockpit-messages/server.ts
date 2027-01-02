import { realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { inProcess, keepLast, meansNone, settled } from '../../lib/errors.shared.ts'
import { laneName, shownLane } from '../../lib/lane-name.shared.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { CockpitApi } from '../cockpit/api.ts'
import type { ServerLane } from '../cockpit/api.ts'
import type { Deaf } from '../cockpit/refs.ts'
import { LaneMessagesApi } from './api.ts'
import {
  answeringIn,
  askBld,
  commandOf,
  lastingName,
  messageOf,
  noteIn,
  openedAs,
  servedBy,
  ultimateAt,
  ultimatesIn,
  troubleOf,
  words,
} from './bld.ts'
import type { BldLane, Message, Row } from './bld.ts'
import { mostShown } from './limits.shared.ts'
import { HealthAction, MessagesAction, MessagesOfferedAction } from './refs.ts'
import type { LaneMessage, MessageEnd } from './refs.ts'

export const traceSealed = true
export const pollActions = ['offered', 'messages', 'health']

type Placed = {
  place: string
  lane: ServerLane
  folder: string | undefined
  readAt: number | undefined
}

const sharedForMs = 2500
const mostMessages = 200
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const realFolder = (path: string) => realpath(path).catch(meansNone)

async function placedLanes(ctx: ActionContext): Promise<Placed[]> {
  const cockpit = ctx.host.need(CockpitApi)
  const each = await Promise.all(
    (await cockpit.places()).map(async ({ id, repo, ultimate }) => {
      const folder = repo && ultimate !== undefined ? await realFolder(repo) : undefined
      const { lanes, hosts } = await cockpit.lanes(id)
      const readAt = new Map(
        hosts.map(({ host, freshness }) => [
          host,
          freshness.state === 'fresh' ? freshness.at : undefined,
        ]),
      )
      return lanes.map((lane) => ({ place: id, lane, folder, readAt: readAt.get(lane.host) }))
    }),
  )
  return each.flat()
}

const isThat =
  ({ id, folder, isUltimate }: BldLane) =>
  (placed: Placed) =>
    placed.lane.lead === 'ultimate'
      ? isUltimate && folder !== null && placed.folder === folder
      : placed.lane.id === id

const waits = ({ state }: Pick<Message, 'state'>) => state === 'waiting' || state === 'woken'

export function hasEnded({ sender, state, created, to }: Message, lanes: Placed[]) {
  const found = to && lanes.find(isThat(to))
  if (
    !found?.readAt ||
    !to?.session ||
    sender === 'lane' ||
    !waits({ state }) ||
    created >= found.readAt
  )
    return false
  const { lead, claudeSession, thread, state: now } = found.lane
  const running = claudeSession ?? thread ?? found.lane.gemini?.session
  return lead !== 'ultimate' && (now === 'offline' || (!!running && running !== to.session))
}

type Names = ReadonlyMap<string, string | null>
function namesOf(messages: Message[], lanes: Placed[]): Names {
  const ends = new Map(
    messages.flatMap(({ from, to }) => [from, to].flatMap((end) => (end ? [[end.id, end]] : []))),
  )
  const named = [...ends.values()].map((end) => {
    const lane = lanes.find(isThat(end))?.lane
    const own = end.name && laneName(end.name)
    const name = lane ? shownLane({ lane: lane.name, label: lane.label }) : own
    return { id: end.id, name, folder: words(end.folder) }
  })
  return new Map(
    named.map(({ id, name, folder }) => {
      const twins = named.filter((one) => one.id !== id && one.name === name)
      if (!name || !folder || !twins.length) return [id, name]
      const short = basename(folder)
      const isClear = twins.every((one) => !one.folder || basename(one.folder) !== short)
      return [id, `${name} in ${isClear ? short : folder}`]
    }),
  )
}

export function shownIn(
  message: Message,
  lanes: Placed[],
  names: Names,
  known: Row[],
): LaneMessage {
  const find = (end: BldLane | null) => (end ? lanes.find(isThat(end)) : undefined)
  const shown = (end: BldLane | null, found = find(end)): MessageEnd => ({
    name: (end && names.get(end.id)) ?? null,
    at: found ? { place: found.place, lane: found.lane.id } : null,
  })
  return {
    ...message,
    from: shown(message.from),
    to: shown(message.to),
    ...(waits(message) &&
    message.to &&
    servedBy(known, message.to.id) &&
    find(message.to)?.lane.lead !== 'gemini' &&
    find(message.to)?.lane.state === 'working'
      ? { isNext: true as const }
      : {}),
  }
}

const saidOnlyWhenOneWaits = new Set<Deaf['reason']>(['lane_closed', 'without_bld'])
const deafIn = (lanes: Placed[], messages: Message[]) =>
  lanes.flatMap((placed) => {
    const { place, lane } = placed
    const waited = () => messages.some((one) => waits(one) && one.to && isThat(one.to)(placed))
    return lane.deaf && (!saidOnlyWhenOneWaits.has(lane.deaf.reason) || waited())
      ? [
          {
            place,
            lane: lane.id,
            name: shownLane({ lane: lane.name, label: lane.label }),
            deaf: lane.deaf,
          },
        ]
      : []
  })

const shortText = 600
const start = (text: string) => (text.length > shortText ? `${text.slice(0, shortText)}…` : text)
function shortened(message: LaneMessage): LaneMessage {
  const { text, note } = message
  const cut = { text: start(text), ...(note ? { note: start(note) } : {}) }
  return cut.text === text && cut.note === note ? message : { ...message, ...cut, isCut: true }
}

type Asked = { message?: string; thread?: string; place?: string; lane?: string }
function askedOf(args: unknown): Asked {
  const { message, thread, place, lane } = (args ?? {}) as Record<string, unknown>
  if (args === null) return {}
  if (typeof message === 'string') return { message }
  if (typeof thread === 'string') return { thread }
  if (typeof place === 'string' && typeof lane === 'string') return { place, lane }
  throw new Error('Give null, a message, a thread, or a place with its lane.')
}

export function chosen(messages: LaneMessage[], { message: id, thread, place, lane }: Asked) {
  if (id !== undefined) return messages.filter((message) => message.id === id)
  if (thread !== undefined) return messages.filter((message) => message.thread === thread)
  const isHere = ({ at }: MessageEnd) => at?.place === place && at?.lane === lane
  return messages
    .filter(({ sender, to }) => lane === undefined || (sender !== 'lane' && isHere(to)))
    .slice(0, lane === undefined ? mostShown : undefined)
    .map(shortened)
}

const reads = new Map<string, { endedAt: number; rows: ReturnType<typeof askBld> }>()
function read(command: string, part: Parameters<typeof askBld>[1]) {
  const key = `${part} ${command}`
  const known = reads.get(key)
  if (known && performance.now() < known.endedAt + sharedForMs) return known.rows
  const run = { endedAt: Infinity, rows: askBld(command, part) }
  reads.set(key, run)
  inProcess(
    'who asked gets the reason, and the next read asks again',
    settled(run.rows).then(() => (run.endedAt = performance.now())),
  )
  return run.rows
}

const setting = ({ host }: ActionContext) => host.need(CockpitApi).setting('bld')

export const actions = {
  offered: implementAction(MessagesOfferedAction, async (_, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    return { offered: (await setting(ctx)) !== undefined }
  }),
  messages: implementAction(MessagesAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const asked = askedOf(args)
    try {
      const command = commandOf(await setting(ctx))
      if (command === undefined) return { state: 'off' as const }
      const rows = (await read(command, 'messages')).slice(0, mostMessages).map(messageOf)
      const lanes = await placedLanes(ctx)
      const messages = rows.map((message) =>
        hasEnded(message, lanes) ? { ...message, state: 'ended' as const } : message,
      )
      const names = namesOf(messages, lanes)
      const { known, unread } = lastAnswer(command, 'lanes')
      return {
        state: 'read' as const,
        messages: chosen(
          messages
            .map((message) => shownIn(message, lanes, names, known))
            .toSorted((a, b) => b.created - a.created),
          asked,
        ),
        deaf: args === null ? deafIn(lanes, messages) : [],
        ...(unread === undefined ? {} : { unreadLanes: unread }),
        note: noteOf(command),
      }
    } catch (error) {
      return { state: 'unread' as const, reason: reasonOf(error) }
    }
  }),
  health: implementAction(HealthAction, async (_, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    try {
      const command = commandOf(await setting(ctx))
      const rows = command === undefined ? [] : await read(command, 'health')
      const answering = answeringIn(rows)
      const known = command === undefined ? [] : lastAnswer(command, 'lanes').known
      return {
        parts: rows.flatMap((row) => troubleOf(row, known)),
        ...(answering ? { answering } : {}),
      }
    } catch (error) {
      return { parts: [], unread: reasonOf(error) }
    }
  }),
}

const askedAgainMs = 15_000
type LastAnswer = { asked: number; known: Row[]; isKnown?: true; unread?: string }
const lastRead = new Map<string, LastAnswer>()
function lastAnswer(command: string, part: 'lanes' | 'health') {
  const key = `${part} ${command}`
  const last: LastAnswer = lastRead.get(key) ?? { asked: 0, known: [] }
  if (Date.now() - last.asked < askedAgainMs) return last
  const asked = Date.now()
  lastRead.set(key, { ...last, asked })
  inProcess(
    'the next chat or page that is read uses the answer',
    read(command, part).then(
      (known) => lastRead.set(key, { asked, known, isKnown: true }),
      (error: unknown) => lastRead.set(key, { ...last, asked, unread: reasonOf(error) }),
    ),
  )
  return last
}

function noteOf(command: string) {
  const { isKnown, known } = lastAnswer(command, 'health')
  return isKnown ? noteIn(known) : undefined
}

export default function laneMessages(host: ExtensionHost) {
  const cockpit = host.need(CockpitApi)
  const ultimateOf = async (command: string, place: string) => {
    const own = (await cockpit.places()).find(({ id }) => id === place)
    const folder = own?.repo && (await realFolder(own.repo))
    return ultimateAt(ultimatesIn(lastAnswer(command, 'lanes').known), {
      folder,
      port: own?.ultimate,
    })
  }
  host.implement(LaneMessagesApi, {
    async carries(place, lead) {
      const command = commandOf(await cockpit.setting('bld'))
      if (command === undefined || lead === 'terminal') return command !== undefined
      const found = await ultimateOf(command, place)
      return !!found?.isRunning && found.isSameFolder
    },
    async startsAs(lane) {
      try {
        const command = commandOf(await cockpit.setting('bld'))
        return command && lastingName(await read(command, 'lanes'), lane)
      } catch (error) {
        return meansNone(error)
      }
    },
    async opensAs(lane) {
      const command = commandOf(await cockpit.setting('bld'))
      return command && openedAs(lastAnswer(command, 'lanes').known, lane)
    },
  })
  cockpit.nameUltimates(async (place) => {
    const command = commandOf(await cockpit.setting('bld'))
    return command === undefined
      ? undefined
      : ((await ultimateOf(command, place))?.name ?? undefined)
  })
  inProcess(
    'the first chat or page asks again',
    cockpit
      .setting('bld')
      .then(commandOf)
      .then((command) => {
        if (command === undefined) return
        lastAnswer(command, 'lanes')
        lastAnswer(command, 'health')
      }, keepLast),
  )
  return defineExtension({ name: 'cockpit-messages' })
}
