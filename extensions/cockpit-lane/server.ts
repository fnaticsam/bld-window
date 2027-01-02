import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { defineExtension } from '@earendil-works/pi-durable'
import type { EntryRecord } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { helpCommand } from '../../lib/help-commands.ts'
import { isHere } from '../../lib/is-here.ts'
import { actorOf } from '../../lib/actor.ts'
import { inProcess, meansNone, overshadowed } from '../../lib/errors.shared.ts'
import { shownLane } from '../../lib/lane-name.shared.ts'
import { notSent } from '../../lib/not-sent.shared.ts'
import { asShellWord } from '../../lib/shell-word.ts'
import { otherPlace, ownerOf } from '../../lib/place-of.shared.ts'
import { every, pace } from '../../lib/timers.shared.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { CockpitApi } from '../cockpit/api.ts'
import type { PlaceSetting, ServerLane } from '../cockpit/api.ts'
import type { Freshness, TerminalAsk } from '../cockpit/refs.ts'
import { ConfirmApi } from '../cockpit-confirm/api.ts'
import { LaneMessageEntry, LaneMessagesApi } from '../cockpit-messages/api.ts'
import type { Confirmation, Preparing } from '../cockpit-confirm/refs.ts'
import { CockpitLaneApi } from './api.ts'
import type {
  AgentCall,
  AnswerFiles,
  ChatQuestion,
  CockpitLaneService,
  Stopped,
  Waiting,
} from './api.ts'
import { askedReader, lastSaid } from './asked.shared.ts'
import type { Resting } from './asked.shared.ts'
import { isOpenAsk } from './board.ts'
import { turns } from './turns.ts'
import { watchedBy } from '../../lib/transcribe.ts'
import { attachedFiles, filesOf, picturesOf } from './attach.ts'
import type { FarRun } from './attach-far.ts'
import { readGemini, readJoinedGemini } from './gemini.ts'
import { lastMessage, readPage } from './chat.ts'
import { pictureInFile, pictureInUltimate, pictureSent, pictureShown } from './chat-picture.ts'
import type { Range } from './files.ts'
import { lineOf } from './line.ts'
import {
  answersIn,
  isMessage,
  takesMessages,
  takesNotes,
  tooLong,
  tooLongToForward,
  writeInTerminal,
} from './messages.shared.ts'
import { chatLane, chatNamed } from '../../lib/chat-lane.shared.ts'
import { cut, cutDeep, objectsOf } from './records.ts'
import { isInstalled, laneCloser, recordIn } from './close.ts'
import { laneStarter, laneToStart, newRequest } from './start.ts'
import type { Reply } from './start.ts'
import { askUltimate, UltimateRefusal } from './stream.ts'
import { branchChanges, imageIn, isSha } from './changes.ts'
import type { Changes } from './changes.ts'
import { linuxProcesses, macProcesses } from './processes.ts'
import type { Processes } from './processes.ts'
import { headIn, pictureMaker, pictureSetting } from './pictures.ts'
import type { PictureMaker } from './pictures.ts'
import { sides, sizes } from './pictures-job.ts'
import { keptPictures } from './pictures-kept.ts'
import {
  AnswerPermissionAction,
  AttachedPictureAction,
  BranchPictureAction,
  ChangedImageAction,
  ChangesAction,
  CheckMessageAction,
  ChatPictureAction,
  CloseLaneAction,
  ClosedLanesAction,
  ClosedOfferedAction,
  DropFileAction,
  EarlierAction,
  GithubProjectsAction,
  JobsAction,
  LookToCloseAction,
  MakePicturesAction,
  MemoryAction,
  NewLaneChoicesAction,
  NewLaneOfferedAction,
  NewLaneRequestAction,
  PermissionEndingAction,
  PicturesAction,
  PrepareAction,
  ReceiptsAction,
  ReopenLaneAction,
  SendAction,
  SessionAction,
  SetPausedAction,
  StartLaneAction,
  StopAction,
  StopPicturesAction,
  UploadFileAction,
  WorkAction,
} from './refs.ts'
import type {
  Category,
  Closed,
  Closing,
  Forwarded,
  LaneStart,
  NeedsScan,
  NewLaneChoices,
  Receipt,
  Reopened,
  Sending,
  SentFile,
  Session,
  Started,
} from './refs.ts'
import { boardQuestions } from './questions.ts'
import { remoteSessions } from './remote.ts'
import { neverLeft, sender } from './sends.ts'
import { endedId, localSessions, missing, unavailable } from './sessions.ts'
import type { Missing, Target } from './sessions.ts'
import { isRequestOf, terminalMessages, toUltimate } from './terminal.ts'
import type { Delivery } from './terminal.ts'
import {
  findUltimate,
  modelsOfUltimate,
  readUltimate,
  startThread,
  stopInUltimate,
  submitToUltimate,
} from './ultimate.ts'
import type { UltimateLead } from './ultimate.ts'
import { ultimateTools } from './tools.ts'
import type { About } from './work.ts'
import { ultimateWorks } from './works.ts'
import type { UltimateWorks } from './works.ts'

export const traceSealed = true
export const pollActions = [
  'session',
  'earlier',
  'receipts',
  'work',
  'changes',
  'changedImage',
  'pictures',
  'branchPicture',
  'attachedPicture',
  'chatPicture',
  'permissionEnding',
  'closedOffered',
]

const agentCalls: Record<AgentCall, [extension: string, action: string]> = {
  'models/families': ['models', 'families'],
  'subagents/definitions': ['subagents', 'definitions'],
  'subagents/definition': ['subagents', 'definition'],
  'models/saveFamilies': ['models', 'saveFamilies'],
  'subagents/saveDefinition': ['subagents', 'saveDefinition'],
}

type Sources = {
  hostname: () => string
  processes: () => Processes
  remote: ReturnType<typeof remoteSessions>
  works: UltimateWorks
  maker: PictureMaker
  copy?: FarRun
  now: () => number
}
type Chat = Pick<Session, 'entries' | 'busy' | 'before' | 'skipped' | 'freshness'> & {
  state: 'chat'
  session: string
  identity?: string
  lastMessage?: Session['lastMessage']
  answers?: readonly number[]
  failedAt?: number
  ranOut?: boolean
  about?: Session['about']
  running?: boolean
  waits?: boolean
  sending?: Sending
  asking?: TerminalAsk
}
type Asked = {
  lane: ServerLane
  hostFreshness: Freshness | undefined
  worker?: string
  conversation?: number
}

const newest = Number.MAX_SAFE_INTEGER
const mostKeys = 20
const readChatMs = 5000
const sweepEveryMs = 60_000
const sweepFilesEveryMs = 60 * 60_000
const keyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const tookOver = 'Another session took over this chat. Read it, then send again.'
const noApprovalsHere = 'This lane takes no approvals. Send it as an ordinary message.'
const noFilesInApproval =
  'An approval takes no files. Remove them, or send it as an ordinary message.'
const namesFile = /^\s*Attached file: `/m
const hasFiles = ({ text, files }: { text: string; files: unknown[] }) =>
  files.length > 0 || namesFile.test(text)
const notSetUp = (host: string) =>
  `Sending from here isn’t switched on yet. Write in its terminal on ${host}.`

const aboutShown = (id: number, about: About | Missing): Pick<Chat, 'about' | 'sending'> =>
  'state' in about
    ? {
        about: null,
        sending: { state: 'paused', reason: `This may have closed. ${about.reason}` },
      }
    : { about: { id, title: about.title, feature: about.feature }, sending: about.sending }

const isKey = (value: unknown): value is string =>
  typeof value === 'string' && keyPattern.test(value)

const messageOf = (error: unknown) =>
  cut(error instanceof Error ? error.message : String(error), 400)

const sessionHash = ({ lane, worker }: Asked, identity: string) =>
  createHash('sha256')
    .update(JSON.stringify([lane.lead, lane.host, lane.id, worker ?? null, identity]))
    .digest('hex')
    .slice(0, 32)
const ultimateSession = (asked: Asked, { root, conversation }: UltimateLead) =>
  sessionHash(asked, `${root}:${conversation}`)

const nameArg = (args: object, name: string, required: boolean) => {
  const value = (args as Record<string, unknown>)[name]
  if (value === undefined && !required) return undefined
  if (typeof value !== 'string' || !/^[\w:.-]{1,128}$/.test(value))
    throw new Error(`Give ${name} as the cockpit names it.`)
  return value
}

function argsOf(args: unknown, needsLane: boolean) {
  if (typeof args !== 'object' || !args) throw new Error('Name the place whose chat to open.')
  return {
    place: nameArg(args, 'place', true)!,
    lane: nameArg(args, 'lane', needsLane),
    worker: nameArg(args, 'worker', false),
  }
}

const categories: Category[] = ['spending', 'deletion', 'external-message', 'credentials']

function needsOf(value: unknown): NeedsScan | undefined {
  if (value === undefined) return undefined
  const { approves, prompt, revision } = (value ?? {}) as Record<string, unknown>
  const category = categories.find((item) => item === approves)
  if (category) return { approves: category }
  if (isName(prompt) && isName(revision)) return { prompt, revision }
  throw new Error('Say what this message approves as the cockpit names it. Reload the page.')
}

function forwardedOf(value: unknown): Forwarded | undefined {
  if (value === undefined) return undefined
  const { place, lane, worker } = argsOf(value, true)
  const { session, writer, note } = value as Record<string, unknown>
  if (writer !== 'owner' && writer !== 'another agent')
    throw new Error('Give writer as owner or another agent.')
  if (typeof session !== 'string' || (note !== undefined && typeof note !== 'string'))
    throw new Error('Name the session the words come from, and give note as text or leave it out.')
  return { place, lane: lane!, worker, session, writer, note }
}

function messageArgs(args: unknown) {
  const named = argsOf(args, true)
  const { session, key, text, needs, ...more } = args as Record<string, unknown>
  if (!isKey(key)) throw new Error('Give key as a UUID.')
  const files = filesOf(more.files)
  if (typeof text !== 'string' || !(text.trim() || files.length))
    throw new Error('Write a message to send.')
  if (more.thread !== undefined && more.thread !== true)
    throw new Error('Give thread as true, or leave it out.')
  const { thread } = more
  const forwarded = forwardedOf(more.forwarded)
  if (forwarded && (files.length || thread || needs !== undefined))
    throw new Error('Words that are passed on take no files, thread or approval.')
  return {
    named,
    session: String(session),
    key,
    text,
    files,
    thread,
    needs: needsOf(needs),
    forwarded,
  }
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9A-Za-z]{1,128}$/.test(value)
const mostWords = 2000

function permissionArgs(args: unknown): NonNullable<(typeof AnswerPermissionAction)['args']> {
  const { id, revision, key, answer, words, ...more } = (args ?? {}) as Record<string, unknown>
  if (!isName(id) || !isName(revision) || !isKey(key))
    throw new Error('Name the request as the cockpit does. Reload the page.')
  if (answer !== 'yes' && answer !== 'no') throw new Error('Give answer as yes or no.')
  const asked = {
    id,
    revision,
    key,
    answer,
    ...(more.check === true ? { check: true as const } : {}),
  } as const
  if (words === undefined) return asked
  if (answer !== 'no' || typeof words !== 'string' || !words.trim() || words.length > mostWords)
    throw new Error(`Give words only with no, at most ${mostWords} characters.`)
  return { ...asked, words }
}

function branchArgs(args: unknown) {
  const { place } = argsOf(args, false)
  const { conversation, landing } = args as { conversation?: unknown; landing?: unknown }
  if (typeof conversation !== 'number' || !Number.isSafeInteger(conversation) || conversation < 1)
    throw new Error('Give conversation as the number of a branch.')
  if (landing !== undefined && !isSha(landing))
    throw new Error('Give landing as the commit the landing names.')
  return { place, conversation, landing }
}

const canMakePictures = process.platform === 'linux'
const settingFor = async ({ host }: ActionContext, place: string) =>
  canMakePictures
    ? pictureSetting(await host.need(CockpitApi).setting('pictures'), place)
    : undefined

async function endedWords(host: ExtensionHost, lane: ServerLane) {
  const name = await host.need(LaneMessagesApi).startsAs(lane.id)
  const words = 'This lane has ended.'
  return name === undefined ? words : `${words} Start it with: bld start ${asShellWord(name)}`
}

async function placeLead({ host }: Pick<ActionContext, 'host'>, place: string) {
  const setting = (await host.need(CockpitApi).places()).find((item) => item.id === place)
  return setting?.ultimate === undefined
    ? unavailable('This place has no Ultimate.')
    : await findUltimate(await host.projects(), setting.repo, setting.ultimate)
}

async function findLane(
  { host }: ActionContext,
  { place, lane: named, worker }: ReturnType<typeof argsOf>,
): Promise<({ state: 'asked' } & Asked) | Missing> {
  const { lanes, main, hosts } = await host.need(CockpitApi).lanes(place)
  const id = named ?? ('lane' in main ? main.lane : undefined)
  if (id === undefined) return unavailable(main.reason)
  const chat = chatNamed(id)
  const lane = lanes.find((item) => item.id === (chat?.lane ?? id))
  if (!lane)
    return unavailable(
      'This lane is not in the list. It may have ended, or moved to another project.',
    )
  return {
    state: 'asked',
    lane: chat ? { ...lane, id } : lane,
    worker,
    ...(chat ? { conversation: chat.id } : {}),
    hostFreshness: hosts.find((item) => item.host === lane.host)?.freshness,
  }
}

function report<Page extends Pick<Session, 'entries'>>(
  host: ExtensionHost,
  place: string,
  lane: ServerLane,
  { root, conversation }: UltimateLead,
  page: Page,
) {
  const session = `${root}:${conversation}`
  const { entries } = page
  host.need(CockpitApi).answered(place, lane.id, session, answersIn(entries), lineOf(entries))
  return page
}

async function ultimateOf({ host }: ActionContext, place: string, port: number) {
  const setting = (await host.need(CockpitApi).places()).find((item) => item.id === place)
  return await findUltimate(await host.projects(), setting?.repo, port)
}

const terminals = new Map<string, ReturnType<typeof terminalMessages>>()
async function terminalsOf(host: ExtensionHost) {
  const command = await host.need(CockpitApi).setting('laneMessage')
  if (command === undefined) return undefined
  if (typeof command !== 'string' || !command.startsWith('/'))
    throw new Error(
      'Set cockpit.laneMessage to an absolute path in the cockpit project .ultimate/settings.json.',
    )
  const known = terminals.get(command) ?? terminalMessages(command, host.need(ConfirmApi))
  terminals.set(command, known)
  return known
}

const closer = laneCloser()
const starter = laneStarter()
async function closerOf({ host, device }: ActionContext) {
  const message = await host.need(CockpitApi).setting('laneMessage')
  if (typeof message !== 'string' || !message.startsWith('/'))
    throw new Error(
      'Lanes cannot be started, closed or reopened from here yet. Set cockpit.laneMessage, or use the lane’s terminal.',
    )
  return [message, actorOf(device?.login)] as const
}
async function toClose(ctx: ActionContext, lane: Pick<ServerLane, 'id' | 'host'>) {
  const [message, actor] = await closerOf(ctx)
  return [message, { actor, host: lane.host, lane: lane.id }] as const
}

const comesBackWithinMs = 5 * 60_000
const mostClosed = 10
const looksForIt = 15
const betweenLooks = 2000
async function isListed(
  { host, signal }: ActionContext,
  {
    place,
    lane,
    on,
    at,
    agent,
  }: {
    place: string
    lane: string
    on: string
    at: number
    agent?: LaneStart['agent']
  },
) {
  for (let looks = 0; looks < looksForIt; looks++) {
    if (looks) await pace(betweenLooks, signal)
    const { lanes, hosts } = await host.need(CockpitApi).lanes(place, { again: true })
    const read = hosts.find((item) => item.host === on)?.freshness
    const found = lanes.find(
      (row) => row.id === lane && row.host === on && (!agent || row.lead === agent),
    )
    if (read?.state === 'fresh' && read.at > at && found && found.state !== 'offline') return true
  }
  return false
}

const placeOf = (places: PlaceSetting[], project: string) => ownerOf(places, project)?.id ?? null

async function newLaneChoices(ctx: ActionContext): Promise<NewLaneChoices> {
  const asked = await closerOf(ctx)
  const listed = await starter.list(...asked)
  const { lanes } = listed.agents
    ? { lanes: [] }
    : await closer.closed(...asked).catch((error: unknown) => {
        throw new Error('The closed lanes could not be read. Try again.', { cause: error })
      })
  const places = await ctx.host.need(CockpitApi).places()
  const closed = new Map<string, NewLaneChoices['closed'][number]>()
  for (const { project, ...lane } of lanes.toSorted((a, b) => b.at - a.at)) {
    const name = project ?? lane.name
    if (lane.reason === null && !closed.has(name))
      closed.set(name, { ...lane, project: name, place: placeOf(places, name) })
  }
  return {
    ...listed,
    projects: listed.projects.map((row) => ({ ...row, place: placeOf(places, row.name) })),
    closed: [...closed.values()],
  }
}

async function takenBy(
  ctx: ActionContext,
  { kind, project }: LaneStart,
): Promise<Started | undefined> {
  if (kind === 'project') return undefined
  const taken = (await ctx.host.need(CockpitApi).places()).find(
    ({ id, lanes, added }) => !added && (id === project || lanes.includes(project)),
  )
  return (
    taken && {
      state: 'refused',
      code: 'name_used',
      reason: `That name is already used by ${taken.title}. Choose another name.`,
      left: null,
      again: false,
      open: null,
      request: null,
    }
  )
}

async function whereItIs(
  ctx: ActionContext,
  lane: LaneStart,
  { project, ...now }: Reply,
  at: number,
): Promise<Started> {
  const cockpit = ctx.host.need(CockpitApi)
  if (project) await cockpit.addPlace(project.name, project.color)
  const places = await cockpit.places()
  if (now.state === 'refused')
    return { ...now, open: now.open && { ...now.open, place: placeOf(places, lane.project) } }
  if (now.state !== 'opened') return now
  const stillStarting = { state: 'starting' as const, step: 'open' as const, reason: now.notes }
  if (!project) return stillStarting
  const place = placeOf(places, project.name)
  if (!place)
    return {
      ...stillStarting,
      reason: `It is open, but no project here shows it. Add ${project.name} to the lanes of its place in cockpit.places.`,
    }
  const listed = await isListed(ctx, {
    place,
    lane: now.lane,
    on: lane.host,
    at,
    agent: lane.agent,
  })
  return listed ? { ...now, place } : stillStarting
}

async function startLane(ctx: ActionContext, args: Record<string, unknown>): Promise<Started> {
  const lane = laneToStart(args)
  const check = args.check === true
  const taken = check ? undefined : await takenBy(ctx, lane)
  if (taken) return taken
  const asked = await closerOf(ctx)
  if (lane.agent && !check) {
    const choices = await starter.list(...asked)
    if (!choices.agents?.includes(lane.agent))
      throw new Error('Choose an available agent in New lane.')
  }
  const at = Date.now()
  const reply = await starter[check ? 'check' : 'start'](...asked, lane)
  return await whereItIs(ctx, lane, reply, at).catch((error: unknown) => {
    const reason = messageOf(error)
    console.warn('Cockpit: a started lane could not be placed:', reason)
    return { state: 'unknown' as const, reason }
  })
}

const wordsOf = ({ questions }: Pick<TerminalAsk, 'questions'>) =>
  JSON.stringify(questions.map(({ question }) => question))

async function pickerOf(host: ExtensionHost, identity: string | undefined, asking: TerminalAsk) {
  const terminal = await terminalsOf(host).catch(overshadowed)
  const found = identity && terminal?.openQuestions(endedId(identity))
  return found && wordsOf(found) === wordsOf(asking) ? found : undefined
}

async function withoutLanes(host: ExtensionHost, place: string, entries: EntryRecord[]) {
  const isSet = await host.need(LaneMessagesApi).carries(place, 'terminal').catch(overshadowed)
  if (isSet === false) return entries
  const isOfLane = ({ kind, data }: EntryRecord) =>
    kind === LaneMessageEntry.kind && (data as { sender?: string }).sender === 'lane'
  return entries.filter((entry) => !isOfLane(entry))
}

async function takesForwardsIn(
  { host, device }: ActionContext,
  place: string,
  { lead }: Pick<ServerLane, 'lead'>,
) {
  if (lead === 'gemini') return false
  const kind = lead === 'ultimate' ? 'ultimate' : 'terminal'
  if (!(await host.need(LaneMessagesApi).carries(place, kind))) return false
  const terminal = await terminalsOf(host)
  return terminal?.takesForwards(actorOf(device?.login), kind)
}

function neverHere({ lane, worker }: Asked): Sending | undefined {
  if (!takesNotes(lane.lead)) return { state: 'unavailable', reason: writeInTerminal }
  if (worker !== undefined)
    return { state: 'unavailable', reason: 'This worker takes messages through its lane.' }
  if (lane.state === 'offline')
    return {
      state: 'unavailable',
      reason: 'This lane has ended. Its conversation stays here.',
      ended: true,
    }
  if (lane.lead === 'gemini' && !lane.gemini)
    return {
      state: 'unavailable',
      reason: lane.thread
        ? 'Write to this lane in Gemini on its own computer.'
        : 'This lane takes messages once a chat has started in Gemini.',
    }
  return undefined
}

async function sendingOf({ host, device }: ActionContext, asked: Asked): Promise<Sending> {
  const { lane, hostFreshness } = asked
  const never = neverHere(asked)
  if (never) return never
  if (lane.lead !== 'ultimate') {
    try {
      const terminal = await terminalsOf(host)
      if (!terminal) return { state: 'unavailable', reason: notSetUp(lane.host) }
      const sending = await terminal.ready(actorOf(device?.login), lane.host)
      if (sending.state !== 'ready') return sending
    } catch (error) {
      return { state: 'unavailable', reason: messageOf(error) }
    }
  }
  if (hostFreshness && hostFreshness.state !== 'fresh')
    return { state: 'paused', reason: hostFreshness.reason }
  return { state: 'ready' }
}

export function laneActions(sources: Sources) {
  const attached = attachedFiles({ run: sources.copy, now: sources.now })
  const reads = new Map<string, { content: string; at: number }>()
  const firstRead = (key: string, content: unknown) => {
    const text = createHash('sha256').update(JSON.stringify(content)).digest('hex')
    const known = reads.get(key)
    if (known?.content === text) return known.at
    const at = sources.now()
    reads.delete(key)
    reads.set(key, { content: text, at })
    for (const oldest of reads.keys()) if (reads.size > 50) reads.delete(oldest)
    return at
  }
  const senders = new WeakMap<ExtensionHost, ReturnType<typeof sender>>()
  const senderOf = (host: ExtensionHost) => {
    const known = senders.get(host) ?? sender(() => host.harness())
    senders.set(host, known)
    return known
  }

  const inTurn = turns()

  const held = new Map<string, { reason: string; until: number }>()
  const heldBack = (session: string): Sending | undefined => {
    const found = held.get(session)
    if (!found) return undefined
    if (sources.now() < found.until) return { state: 'unavailable', reason: found.reason }
    held.delete(session)
    return undefined
  }

  async function ultimateLead(ctx: ActionContext, place: string, { lane, conversation }: Asked) {
    if (lane.port === null) return unavailable('The feed does not say where this Ultimate runs.')
    const lead = await ultimateOf(ctx, place, lane.port)
    if (lead.state === 'unavailable') return lead
    const main = await sources.works.main(lead)
    if (main.state === 'unavailable') return main
    const { nameOf } = main
    if (conversation === undefined) {
      const { busy, running, waits } = main
      return { lead, busy, running, waits, nameOf }
    }
    const about = await sources.works.about(lead, conversation)
    if (about === 'gone') return unavailable('This chat is no longer in this Ultimate.')
    const { busy, running, waits } = 'state' in about ? { running: false, waits: false } : about
    return { lead: { ...lead, conversation }, about, busy, running, waits, nameOf }
  }

  async function openChatOf(
    ctx: ActionContext,
    place: string,
    asked: Asked,
    session: string,
    replaced = tookOver,
  ) {
    const refused = (reason: string) => ({ state: 'refused' as const, reason })
    const found = await ultimateLead(ctx, place, asked)
    if ('state' in found) return refused(found.reason)
    const { lead, about, running } = found
    const open = about && aboutShown(lead.conversation, about).sending
    if (open && open.state !== 'ready') return refused(open.reason)
    return ultimateSession(asked, lead) === session
      ? { state: 'found' as const, lead, running }
      : refused(replaced)
  }

  async function ultimateChat(ctx: ActionContext, place: string, asked: Asked, before?: number) {
    if (asked.worker !== undefined)
      return unavailable('This worker’s chat cannot be opened from here.')
    const found = await ultimateLead(ctx, place, asked)
    if ('state' in found) return found
    const { lead, about, busy, running, waits, nameOf } = found
    const session = ultimateSession(asked, lead)
    try {
      const page = await readUltimate(lead, before ?? newest, nameOf, ctx.signal)
      const entries = await withoutLanes(ctx.host, place, page.entries)
      if (!about) report(ctx.host, place, asked.lane, lead, page)
      return {
        state: 'chat',
        session,
        ...page,
        entries,
        busy: busy ?? page.busy,
        running,
        waits,
        before: page.before === undefined ? undefined : String(page.before),
        freshness: { state: 'fresh', at: firstRead(session, page.entries) },
        ...(about ? aboutShown(lead.conversation, about) : {}),
      } satisfies Chat
    } catch (error) {
      ctx.signal.throwIfAborted()
      return unavailable(`This Ultimate did not answer: ${messageOf(error)}.`)
    }
  }

  function terminalReader(host: ExtensionHost, { lane, worker }: Asked, live?: true) {
    const here = isHere(lane.host, sources.hostname())
    const worked = lane.workers?.find((item) => item.id === worker)
    if (lane.lead === 'codex' && worker !== undefined && worked?.kind !== 'codex-agent')
      return unavailable(missing.worker)
    if (!takesMessages(lane.lead) && lane.state === 'offline')
      return unavailable('This lane has ended.')
    if (lane.lead === 'gemini' && worker !== undefined) return unavailable(missing.worker)
    if (lane.lead === 'codex' && !worker && !lane.thread) return unavailable(missing.thread)
    const lead = worked?.kind === 'codex-agent' ? 'codex' : lane.lead
    if (lead !== 'claude' && lead !== 'codex' && lead !== 'gemini')
      return unavailable('The cockpit cannot tell what runs in this lane.')
    const ended = lane.ended ?? undefined
    const target: Target = {
      host: lane.host,
      lane: lane.id,
      lead,
      thread: lane.thread,
      worker,
      ...(lead === 'claude'
        ? { ended, session: lane.claudeSession, pid: lane.pid, tmux: lane.tmux }
        : {}),
    }
    const local = localSessions({ home: host.userHome, processes: sources.processes() })(target)
    const read = async (range: Range) =>
      here
        ? await local(range)
        : await sources.remote(
            target,
            range,
            live,
            await host.need(CockpitApi).setting('laneChat'),
            helpCommand(await host.need(CockpitApi).setting('helpCommands'), 'check', (message) =>
              host.notice(message),
            ),
          )
    return { state: 'reader' as const, read, lead, here, worked, ended }
  }

  async function terminalChat(
    { host }: Pick<ActionContext, 'host'>,
    place: string,
    asked: Asked,
    { before, live }: { before?: number; live?: true } = {},
  ) {
    const { lane, worker, hostFreshness } = asked
    const reader = terminalReader(host, asked, live)
    if (reader.state === 'unavailable') return reader
    const { lead, here, worked, ended } = reader
    const assignment = worker === undefined ? {} : { assignment: lane.name }
    const got =
      lead === 'gemini'
        ? here
          ? await readGemini(host.userHome, lane.gemini, before)
          : await readJoinedGemini(reader.read, lane.thread, before)
        : await readPage(lead, reader.read, { before, isFar: !here, ...assignment })
    if (got.state === 'unavailable') {
      const hasEnded = got.noSession && lane.state === 'offline' && hostFreshness?.state === 'fresh'
      return unavailable(hasEnded ? await endedWords(host, lane) : got.reason)
    }
    if (got.state === 'failed')
      return {
        ...unavailable(`Chats on ${lane.host} are not connected: ${got.reason}`),
        noAnswer: true as const,
      }
    const { answers, line, entries, skipped, asking } = got.page
    if (worker === undefined && lane.ended === null) {
      if (takesMessages(lead)) await host.need(CockpitApi).seen(place, lane.id, got.identity)
      host.need(CockpitApi).answered(place, lane.id, got.identity, answers, line)
    }
    const session = sessionHash(asked, got.identity)
    const isOpen = asking && worker === undefined && !ended && lane.state !== 'idle'
    const onlySteps = before === undefined && got.page.before && !entries.some(isMessage)
    const saidBefore =
      got.said ??
      (here && lead === 'codex' && onlySteps
        ? await lastMessage(reader.read, { before: Number(got.page.before), ...assignment })
        : undefined)
    const said = onlySteps ? saidBefore : undefined
    const freshness: Freshness =
      'staleSince' in got && got.staleSince !== undefined
        ? {
            state: 'stale',
            at: got.staleSince,
            reason: got.reason ?? `${lane.host} did not answer.`,
          }
        : !takesMessages(lead) && hostFreshness?.state === 'stale'
          ? hostFreshness
          : { state: 'fresh', at: firstRead(session, entries) }
    return {
      state: 'chat',
      session,
      identity: got.identity,
      ...(isOpen
        ? {
            asking: {
              qid: `${lane.host}:${endedId(got.identity)}:${asking.call}`,
              host: lane.host,
              lane: lane.name,
              at: asking.at,
              questions: asking.questions,
              ...(asking.isBelowPictures ? { isBelowPictures: true as const } : {}),
              pictures: asking.pictures.flatMap(({ name, from, caption, width = 4, height = 3 }) =>
                from
                  ? {
                      hash: `${from.at}.${from.index}`,
                      width,
                      height,
                      alt: name,
                      ...(caption ? { caption } : {}),
                      from: { place, lane: lane.id, session, ...from },
                    }
                  : [],
              ),
            },
          }
        : {}),
      entries,
      skipped,
      ...(said ? { lastMessage: said } : {}),
      before: got.page.before,
      answers,
      failedAt: got.page.failedAt,
      ranOut: line?.out !== undefined,
      freshness,
      busy:
        worker !== undefined
          ? worked?.state === 'working'
          : !takesMessages(lead) && lane.state === 'unknown'
            ? null
            : (got.busy ?? got.page.busy ?? lane.state === 'working'),
    } satisfies Chat
  }

  const chatOf = (
    ctx: ActionContext,
    place: string,
    asked: Asked,
    before?: number,
  ): Promise<Chat | Missing> =>
    asked.lane.lead === 'ultimate'
      ? ultimateChat(ctx, place, asked, before)
      : terminalChat(ctx, place, asked, { before })

  async function closableLane(ctx: ActionContext, { place, lane }: ReturnType<typeof argsOf>) {
    const refused = (reason: string) => ({ state: 'refused' as const, reason })
    const asked = await findLane(ctx, { place, lane, worker: undefined })
    if (asked.state === 'unavailable') return refused(asked.reason)
    if (asked.hostFreshness?.state !== 'fresh' || !asked.lane.closable)
      return refused('It is in use, must stay open, or cannot be read now. Look at it again.')
    if (asked.lane.state !== 'offline') {
      const chat = await lastSaid(() => terminalChat(ctx, place, asked))
      if (chat.state === 'asked') return refused('Its last message asks you something.')
      if (chat.state === 'unread')
        return refused('Its chat could not be read, so it may be asking you something. Try again.')
    }
    return { state: 'closable' as const, lane: asked.lane }
  }

  async function pictureOf(ctx: ActionContext, args: unknown) {
    const named = argsOf(args, true)
    const { session, at, index } = args as Record<string, unknown>
    if (![at, index].every((each) => Number.isSafeInteger(each) && Number(each) >= 0))
      throw new Error('Name a picture as its chat does.')
    const from = { at: Number(at), index: Number(index) }
    const asked = await findLane(ctx, named)
    if (asked.state === 'unavailable') return asked
    const replaced = unavailable('Another session took over this chat.')
    if (asked.lane.lead === 'ultimate') {
      if (asked.worker !== undefined) return unavailable('This chat cannot be opened from here.')
      const found = await ultimateLead(ctx, named.place, asked)
      if ('state' in found) return found
      const { lead } = found
      return ultimateSession(asked, lead) === session
        ? pictureShown(await pictureInUltimate(lead, from, ctx.signal))
        : replaced
    }
    const reader = terminalReader(ctx.host, asked)
    if (reader.state === 'unavailable') return reader
    if (reader.lead === 'gemini') return unavailable('Open attachments in Gemini itself.')
    const got = await pictureInFile(reader.read, from, { isFar: !reader.here })
    if (got.state === 'failed') return unavailable(got.reason)
    if (got.state !== 'read') return got
    if (sessionHash(asked, got.identity) !== session) return replaced
    return got.file
      ? await pictureSent(got.file, reader.here ? undefined : asked.lane.host)
      : got.picture
  }

  async function terminalFor(
    ctx: ActionContext,
    place: string,
    asked: Asked,
    { session, key, text, needs }: Omit<ReturnType<typeof messageArgs>, 'named' | 'files'>,
  ) {
    const { id, host } = asked.lane
    const refused = (reason: string, unclaimed?: string) => ({
      state: 'refused' as const,
      receipt: { state: 'refused' as const, reason },
      unclaimed,
    })
    if (needs && asked.lane.lead === 'gemini') return refused(noApprovalsHere)
    const chat = await terminalChat(ctx, place, asked, { live: true })
    if (chat.state === 'unavailable') return refused(chat.reason)
    if (chat.freshness.state !== 'fresh') {
      const { message, reason } = notSent(chat.freshness.reason.replace(/\.$/, ''))
      return refused(message, reason)
    }
    if (chat.session !== session) return refused(tookOver)
    const terminal = await terminalsOf(ctx.host)
    if (!terminal) return refused(notSetUp(host))
    const actor = actorOf(ctx.device?.login)
    const message = { actor, host, lane: id, session: endedId(chat.identity), key, text, needs }
    return { state: 'found' as const, terminal, message }
  }

  function noted(session: string, { receipt, heldForMs }: Delivery) {
    if (heldForMs && receipt.state === 'refused')
      held.set(session, { reason: receipt.reason, until: sources.now() + heldForMs })
    return receipt
  }

  async function sourceOf(ctx: ActionContext, from: Forwarded) {
    const refused = (reason: string) => ({ state: 'refused' as const, reason })
    const unread = (reason: string) =>
      refused(`The chat these words come from cannot be read now. ${reason}`)
    const writer = from.worker === undefined ? from.writer : 'another agent'
    const found = (session: string, lane: string, real: string) =>
      session === from.session
        ? { state: 'found' as const, source: { lane, session: real, writer } }
        : refused('Another session took over the chat these words come from. Open it again.')
    const { place, lane, worker } = from
    const asked = await findLane(ctx, { place, lane, worker })
    if (asked.state === 'unavailable') return unread(asked.reason)
    if (asked.lane.lead === 'gemini') return refused('Copy the words from Gemini yourself.')
    if (asked.lane.lead === 'ultimate') {
      const known = await ultimateLead(ctx, place, asked)
      return 'state' in known
        ? unread(known.reason)
        : found(ultimateSession(asked, known.lead), `ultimate:${known.lead.root}`, toUltimate)
    }
    const chat = await terminalChat(ctx, place, asked)
    return chat.state === 'unavailable'
      ? unread(chat.reason)
      : found(chat.session, asked.lane.id, endedId(chat.identity))
  }

  async function forward(
    ctx: ActionContext,
    place: string,
    asked: Asked,
    asking: Omit<ReturnType<typeof messageArgs>, 'named' | 'files'>,
    from: Forwarded,
  ): Promise<Receipt> {
    const refused = (reason: string) => ({ state: 'refused' as const, reason })
    if (!(await ctx.host.need(LaneMessagesApi).carries(place, 'terminal')))
      return refused('Words are passed on with their source only while cockpit.bld is set.')
    const origin = await sourceOf(ctx, from)
    if (origin.state === 'refused') return origin
    const forwarded = { note: from.note?.trim() ?? '', source: origin.source }
    if (asked.lane.lead !== 'ultimate') {
      const found = await terminalFor(ctx, place, asked, asking)
      if (found.state === 'refused') return found.receipt
      const delivery = await found.terminal.forward({ ...found.message, forwarded })
      return noted(asking.session, delivery)
    }
    if (asked.conversation !== undefined)
      return refused('Words can only be passed on to the @ultimate itself, not to its branches.')
    const found = await openChatOf(ctx, place, asked, asking.session)
    if (found.state === 'refused') return found
    const terminal = await terminalsOf(ctx.host)
    if (!terminal) return refused(notSetUp(asked.lane.host))
    try {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
    } catch (error) {
      return refused(messageOf(error))
    }
    const { receipt } = await terminal.forward({
      actor: actorOf(ctx.device?.login),
      host: asked.lane.host,
      lane: `ultimate:${found.lead.root}`,
      session: toUltimate,
      key: asking.key,
      text: asking.text,
      forwarded,
    })
    return receipt
  }

  async function sendToTerminal(
    ctx: ActionContext,
    place: string,
    asked: Asked,
    asking: Omit<ReturnType<typeof messageArgs>, 'named' | 'files'>,
    confirmation?: Confirmation,
  ): Promise<Receipt & { scan?: true }> {
    const found = await terminalFor(ctx, place, asked, asking)
    if (found.state === 'refused') return found.receipt
    return noted(asking.session, await found.terminal.send(found.message, confirmation))
  }

  const notKnown: Receipt = {
    state: 'unknown',
    reason: 'It may have arrived. Look in the chat before sending it again.',
  }
  async function recorded(host: ExtensionHost, key: string) {
    const now = await (await terminalsOf(host))?.receipt(key)
    return now === 'no record' ? undefined : now
  }

  const receiptNow = async (host: ExtensionHost, key: string): Promise<Receipt> =>
    senderOf(host).isRunning(key)
      ? { state: 'sending' }
      : ((await senderOf(host).startedBy(key)) ?? (await recorded(host, key)) ?? notKnown)

  async function checkedNow(
    { host, device }: ActionContext,
    key: string,
    age?: number,
  ): Promise<Receipt> {
    const sends = senderOf(host)
    if (sends.isRunning(key)) return { state: 'sending' }
    const started = await sends.startedBy(key)
    if (started) return started
    const terminal = await terminalsOf(host)
    if (terminal && (await sends.wentByCommand(key)))
      return await terminal.close(key, actorOf(device?.login))
    const known = await recorded(host, key)
    return known ?? ((await sends.refuseIfNeverUsed(key, age)) ? neverLeft : notKnown)
  }

  const lastAsked = new Map<
    string,
    { place: string; asking: TerminalAsk; listed?: string; readAt: number }
  >()
  async function questionOf(
    host: ExtensionHost,
    place: string,
    lane: ServerLane,
    hostFreshness: Freshness | undefined,
    answeredAt: number | undefined,
    live?: true,
  ): Promise<Waiting | undefined> {
    const why = (reason: string) =>
      `${shownLane({ lane: lane.name, label: lane.label })} on ${lane.host} waits for you, but its question cannot be read here. ${reason}`
    const isOwn = isHere(lane.host, sources.hostname())
    const unread = (reason: string): Waiting => ({
      laneId: lane.id,
      reason: why(reason),
      ...(isOwn ? {} : { cannotRead: lane.host }),
    })
    if (lane.lead !== 'claude') return { laneId: lane.id, reason: why('Look in its terminal.') }
    const known = lastAsked.get(lane.id)
    const isOfSession =
      !lane.claudeSession ||
      lane.claudeSession === known?.listed ||
      known?.asking.qid.startsWith(`${lane.host}:${lane.claudeSession}:`)
    const lastSeen = (reason: string): Waiting =>
      known && isOfSession && !isOwn
        ? { laneId: lane.id, asking: known.asking, kept: why(reason), readAt: known.readAt }
        : unread(reason)
    if (hostFreshness && hostFreshness.state !== 'fresh') return lastSeen(hostFreshness.reason)
    try {
      const chat = await terminalChat({ host }, place, { lane, hostFreshness }, { live })
      if (chat.state === 'unavailable' && chat.noAnswer) return lastSeen(chat.reason)
      lastAsked.delete(lane.id)
      if (chat.state === 'unavailable') return unread(chat.reason)
      if (chat.asking) {
        const { asking, freshness } = chat
        const readAt = freshness.state === 'stale' ? freshness.at : sources.now()
        lastAsked.set(lane.id, { place, asking, listed: lane.claudeSession, readAt })
        return { laneId: lane.id, asking: chat.asking }
      }
      if (chat.freshness.state !== 'fresh') return unread(chat.freshness.reason)
      if (chat.busy) return undefined
      const isListOlder =
        answeredAt !== undefined && hostFreshness && hostFreshness.at <= answeredAt
      if (isListOlder) return undefined
      const paused = `${shownLane({ lane: lane.name, label: lane.label })} on ${lane.host} is paused at a check in its own terminal, such as a permission.`
      const runsInBld = lane.tmux?.socket === 'lanes'
      const opensAs = runsInBld && (await host.need(LaneMessagesApi).opensAs(lane.id))
      return {
        laneId: lane.id,
        reason: opensAs
          ? `${paused} Answer it on that computer. Run there: bld open ${opensAs}`
          : `${paused} bld cannot show this one.`,
        ...(lane.claudeLink ? { link: lane.claudeLink } : {}),
      }
    } catch (error) {
      return unread(messageOf(error))
    }
  }

  const isRunning = ({ state }: ServerLane) => state !== 'offline'
  async function runningOutside(host: ExtensionHost, place: string) {
    const cockpit = host.need(CockpitApi)
    const others = (await cockpit.places()).filter(({ id }) => id !== place)
    const read = await Promise.all(others.map(({ id }) => cockpit.lanes(id)))
    return read.flatMap(({ lanes }) => lanes.filter(isRunning))
  }

  async function waiting(host: ExtensionHost, place: string) {
    const { lanes, hosts } = await host.need(CockpitApi).lanes(place)
    for (const [id, last] of lastAsked)
      if (last.place === place && !lanes.some((lane) => lane.id === id)) lastAsked.delete(id)
    const terminal = await terminalsOf(host).catch(overshadowed)
    const permissions = (await terminal?.permissions()) ?? []
    const over = lanes.filter((lane) => !isRunning(lane))
    const mayHaveMoved = over.some(({ id }) => permissions.some((item) => item.lane === id))
    const outside = mayHaveMoved ? await runningOutside(host, place) : []
    const found = await Promise.all(
      lanes.map(async (lane): Promise<(Waiting | undefined)[]> => {
        const asRequest = ({ shown }: (typeof permissions)[number]) => ({
          laneId: lane.id,
          lane: lane.name,
          host: lane.host,
          permission: shown,
        })
        if (!isRunning(lane) && outside.some(({ id }) => id === lane.id)) return []
        const named = permissions.filter((item) => item.lane === lane.id).map(asRequest)
        if (lane.lead === 'codex') return named.filter((item) => item.permission.codex)
        if (!takesMessages(lane.lead)) return []
        const withoutWords = permissions
          .filter((item) => !item.lane && isRequestOf(item, lane))
          .map(asRequest)
        if (lane.state !== 'waiting' && !withoutWords.length) {
          lastAsked.delete(lane.id)
          return named
        }
        const freshness = hosts.find((item) => item.host === lane.host)?.freshness
        const read = async (live?: true) =>
          await questionOf(host, place, lane, freshness, terminal?.answeredAt(lane.id), live)
        const isAsking = (item: Waiting | undefined) => !!item && 'asking' in item
        const isElsewhere = !!lane.claudeSession && !!terminal?.openQuestions(lane.claudeSession)
        const mayHideOne = !!withoutWords.length && !isElsewhere
        const question = await read(mayHideOne || undefined)
        const [first, ...others] = withoutWords
        const mayBeQuestion = { ...first?.permission, mayBeQuestion: true as const }
        const unsure = isAsking(question) ? [] : [{ ...first, permission: mayBeQuestion }]
        const unexplained = mayHideOne ? [...unsure, ...others] : withoutWords
        const requests = [...named, ...unexplained]
        return requests.length && question && 'reason' in question && !question.cannotRead
          ? requests
          : [...requests, question]
      }),
    )
    return found.flat().filter((item) => item !== undefined)
  }

  const rested = new Map<string, { seen: string; stopped: Stopped }>()
  const endings = new Map<string, { laneId: string; at: number }>()
  async function stopped(host: ExtensionHost, place: string): Promise<Stopped> {
    const { lanes, main, hosts } = await host.need(CockpitApi).lanes(place)
    if (main.state !== 'set' && main.state !== 'ended') return { state: 'no' }
    const lane = lanes.find((item) => item.id === main.lane)!
    const hostFreshness = hosts.find((item) => item.host === lane.host)?.freshness
    if (main.state === 'ended' && hostFreshness?.state === 'fresh') {
      const known = endings.get(place)
      const ending = known?.laneId === lane.id ? known : { laneId: lane.id, at: sources.now() }
      endings.set(place, ending)
      const mayComeBack = sources.now() - ending.at < comesBackWithinMs
      return mayComeBack ? { state: 'unknown' } : { state: 'ended', ...ending }
    }
    endings.delete(place)
    const since = (failedAt: number | undefined, ranOut = false): Stopped =>
      failedAt === undefined
        ? { state: 'no' }
        : { state: 'stopped', laneId: lane.id, at: failedAt, ranOut }
    if (lane.lead === 'ultimate') {
      const lead = await placeLead({ host }, place)
      if (lead.state === 'unavailable') return { state: 'unknown' }
      const read = await sources.works.main(lead)
      return read.state === 'unavailable' ? { state: 'unknown' } : since(read.failedAt)
    }
    if (hostFreshness?.state !== 'fresh') return { state: 'unknown' }
    if (lane.state === 'working') return { state: 'no' }
    const seen = JSON.stringify([lane.id, lane.state, lane.lastActivity])
    const known = rested.get(place)
    if (known?.seen === seen && lane.lastActivity !== null) return known.stopped
    const chat = await terminalChat({ host }, place, { lane, hostFreshness })
    if (chat.state === 'unavailable' || chat.freshness.state !== 'fresh')
      return { state: 'unknown' }
    const now = since(chat.busy ? undefined : chat.failedAt, chat.ranOut)
    rested.set(place, { seen, stopped: now })
    return now
  }

  async function fromUltimate(
    host: ExtensionHost,
    place: string,
    read: (port: number) => Promise<unknown>,
  ): ReturnType<CockpitLaneService['ask']> {
    const lead = await placeLead({ host }, place)
    if (lead.state === 'unavailable') return { ...lead, refused: true }
    try {
      return { state: 'answered', answer: await read(lead.port) }
    } catch (error) {
      const isRefusal = error instanceof UltimateRefusal
      return {
        ...unavailable(
          isRefusal && error.said
            ? cut(error.said, 400)
            : `This Ultimate did not answer: ${messageOf(error)}.`,
        ),
        ...(isRefusal ? { refused: true as const } : {}),
      }
    }
  }

  const ask = (
    host: ExtensionHost,
    ...[place, action, args, signal]: Parameters<CockpitLaneService['ask']>
  ) =>
    fromUltimate(host, place, async (port) =>
      cutDeep(await askUltimate(port, action, args, signal)),
    )

  async function agents(
    host: ExtensionHost,
    ...[place, call, args, signal]: Parameters<CockpitLaneService['agents']>
  ) {
    if (!Object.hasOwn(agentCalls, call))
      throw new Error(`${call} is not a setting of agents. Use one of AgentCall.`)
    return await fromUltimate(host, place, (port) =>
      askUltimate(port, agentCalls[call], args, signal),
    )
  }

  const models = (
    host: ExtensionHost,
    ...[place, signal]: Parameters<CockpitLaneService['models']>
  ) => fromUltimate(host, place, (port) => modelsOfUltimate(port, signal))

  async function todos(host: ExtensionHost, place: string) {
    const lead = await placeLead({ host }, place)
    return lead.state === 'unavailable' ? lead : await sources.works.todos(lead)
  }

  const tools = ultimateTools({
    works: sources.works,
    leadOf: (host, place) => placeLead({ host }, place),
    now: sources.now,
  })

  type AnswerWithFiles = { comments: (string | null)[]; mayApprove?: true } & AnswerFiles
  const withPictures = (
    { comments, files, mayApprove }: AnswerWithFiles,
    whole: (message: { text: string; files: SentFile[]; mayApprove?: true }) => Promise<string>,
  ) =>
    Promise.all(
      comments.map(async (text, at) => {
        const pictures = picturesOf(files?.[at])
        return pictures.length
          ? await whole({ text: text ?? '', files: pictures, mayApprove })
          : text
      }),
    )
  const commentsOn = ({ home }: ExtensionHost, computer: string, answer: AnswerWithFiles) =>
    withPictures(answer, (message) =>
      attached.forTerminal(
        home,
        isHere(computer, sources.hostname()) ? undefined : computer,
        message,
      ),
    )

  const board = boardQuestions({
    works: sources.works,
    senderOf,
    submit: (lead, place, text) =>
      inTurn(`${place}/ultimate:${place}`, () => submitToUltimate(lead, text)),
    commentsFor: ({ home }, answer, port) =>
      withPictures(answer, (message) =>
        port === undefined
          ? attached.byId(home, message)
          : attached.forUltimate(home, port, message),
      ),
    scansNeeded: (host, options) => host.need(ConfirmApi).needed(options),
    now: sources.now,
    async leadOf(host, place) {
      const setting = (await host.need(CockpitApi).places()).find((item) => item.id === place)
      return setting?.ultimate === undefined ? undefined : await placeLead({ host }, place)
    },
  })

  const chatsAsked = askedReader(sources.now)
  async function askedInChats(host: ExtensionHost, place: string) {
    const { lanes, hosts } = await host.need(CockpitApi).lanes(place)
    const unread: { laneId: string; reason: string }[] = []
    const isMissing = (lane: ServerLane) => {
      const reason = `Chats on ${lane.host} cannot be read, so a question asked there may be missing.`
      if (!unread.some((item) => item.reason === reason)) unread.push({ laneId: lane.id, reason })
    }
    const resting = (
      await Promise.all(
        lanes.map(async (lane): Promise<(Resting & { lane: ServerLane })[]> => {
          const isTerminal = !!lane.lead && lane.lead !== 'ultimate' && takesMessages(lane.lead)
          const id = `${place} ${lane.id}`
          if (isTerminal && lane.state === 'idle' && !lane.ended && !lane.questions) {
            const hostFreshness = hosts.find((item) => item.host === lane.host)?.freshness
            if (hostFreshness && hostFreshness.state !== 'fresh') {
              isMissing(lane)
              return [{ lane, id, of: String(lane.lastActivity) }]
            }
            const read = () =>
              lastSaid(() => terminalChat({ host }, place, { lane, hostFreshness }))
            return [{ lane, id, of: String(lane.lastActivity), read }]
          }
          if (isTerminal && lane.state === 'unknown') return [{ lane, id }]
          if (lane.lead !== 'ultimate') return []
          const lead = await placeLead({ host }, place)
          const main = lead.state === 'found' ? await sources.works.board(lead) : lead
          if (main.state === 'read') await host.need(CockpitApi).activeAt(place, main.latestAt)
          if (lead.state !== 'found' || main.state !== 'read') return [{ lane, id }]
          if (main.resting === null) return []
          const hasCard = main.messages.some(
            (message) => isOpenAsk(message) && message.from === lead.conversation,
          )
          const read = () =>
            lastSaid(async () => ({
              state: 'chat',
              freshness: { state: 'fresh', at: 0 },
              ...report(
                host,
                place,
                lane,
                lead,
                await readUltimate(lead, newest, main.nameOf, AbortSignal.timeout(readChatMs)),
              ),
            }))
          return hasCard ? [] : [{ lane, id, of: `${lead.conversation} ${main.resting}`, read }]
        }),
      )
    ).flat()
    const { saidIn, checking } = chatsAsked(place, resting)
    const found = resting.flatMap((item): ChatQuestion[] => {
      const { lane } = item
      const { chat, isUnread } = saidIn(item) ?? {}
      if (item.read && isUnread) isMissing(lane)
      return chat?.state === 'asked' && lane.lead
        ? [
            {
              laneId: lane.id,
              lane: lane.name,
              host: lane.host,
              lead: lane.lead,
              at: chat.at,
              since: chat.since,
              text: chat.text,
              ...(!item.read || isUnread ? { isOld: true as const } : {}),
            },
          ]
        : []
    })
    return { asked: found, unread, ...(checking ? { checking: true as const } : {}) }
  }

  const branches = branchChanges(sources.now)
  async function changesOf(
    ctx: ActionContext,
    { place, conversation, landing }: ReturnType<typeof branchArgs>,
    kept = false,
  ): Promise<{ state: 'open'; lead: UltimateLead; changes: Changes } | Missing> {
    try {
      const lead = await placeLead(ctx, place)
      if (lead.state === 'unavailable') return lead
      const main = await sources.works.main(lead)
      if (main.state === 'unavailable') return main
      const moves = await sources.works.moves(lead, conversation)
      if (moves === 'gone') return unavailable('This branch is no longer in this Ultimate.')
      if (moves.state === 'unavailable') return moves
      const changes = await branches.read(lead, conversation, moves, kept)
      if (!changes)
        return unavailable(
          'This branch has no changes to show: it has no copy of the code, or it closed without landing.',
        )
      if (landing !== undefined && changes.diff.head !== landing)
        return unavailable('Its branch has moved on, so this landing cannot be shown here.')
      return { state: 'open', lead, changes }
    } catch (error) {
      ctx.signal.throwIfAborted()
      return unavailable(`These changes cannot be read: ${messageOf(error)}`)
    }
  }

  async function commitNow(ctx: ActionContext, place: string, conversation: number) {
    const lead = await placeLead(ctx, place)
    if (lead.state === 'unavailable') return undefined
    const moves = await sources.works.moves(lead, conversation)
    if (moves === 'gone' || moves.state === 'unavailable') return undefined
    return moves.copy ? await headIn(lead.root, moves.copy) : moves.landed
  }

  async function uncommittedIn(lead: UltimateLead, conversation: number, signal: AbortSignal) {
    const kept = await askUltimate(
      lead.port,
      ['workspaces', 'progress'],
      { ids: [conversation] },
      signal,
    ).catch(meansNone)
    const count = objectsOf(kept).find(({ id }) => id === conversation)?.uncommitted
    return typeof count === 'number' ? count : null
  }

  async function askForPictures(ctx: ActionContext, args: unknown) {
    const { place, conversation } = branchArgs(args)
    const setting = await settingFor(ctx, place)
    if (!setting) return unavailable('This place makes no pictures.')
    const found = await changesOf(ctx, { place, conversation, landing: undefined })
    if (found.state === 'unavailable') return found
    const { lead, changes } = found
    const { base, head, state } = changes.diff
    const commit = head ?? (await commitNow(ctx, place, conversation))
    if (!commit) return unavailable('The commit of this branch cannot be found. Try again.')
    sources.maker.ask({
      place,
      conversation,
      setting,
      home: ctx.host.home,
      repo: lead.root,
      commit,
      base,
      uncommitted: state === 'landed' ? 0 : await uncommittedIn(lead, conversation, ctx.signal),
    })
    return { state: 'asked' as const }
  }

  const actions = {
    pictures: implementAction(PicturesAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      const { place, conversation } = branchArgs(args)
      if (!(await settingFor(ctx, place))) return { state: 'off' as const }
      const branch = { place, conversation }
      const kept = await keptPictures(ctx.host.home).read(branch)
      const commit = kept && (await commitNow(ctx, place, conversation))
      return {
        state: 'on' as const,
        job: sources.maker.job(branch) ?? null,
        failure: sources.maker.failure(branch) ?? null,
        made: kept && { ...kept, moved: commit ? commit !== kept.commit : null },
      }
    }),
    makePictures: implementAction(MakePicturesAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      try {
        return await askForPictures(ctx, args)
      } catch (error) {
        ctx.signal.throwIfAborted()
        return unavailable(messageOf(error))
      }
    }),
    stopPictures: implementAction(StopPicturesAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const { place, conversation } = branchArgs(args)
      sources.maker.stop({ place, conversation })
      return { state: 'stopped' as const }
    }),
    branchPicture: implementAction(BranchPictureAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      const { place, conversation } = branchArgs(args)
      const { commit, entry, ...at } = args as Record<string, unknown>
      const side = sides.find((each) => each === at.side)
      const size = sizes.find((each) => each === at.size)
      if (!isSha(commit) || !Number.isSafeInteger(entry) || !side || !size)
        throw new Error('Name a picture as the list of pictures gives it.')
      const png = await keptPictures(ctx.host.home).picture({ place, conversation }, commit, {
        entry: Number(entry),
        side,
        size,
      })
      return { data: png?.toString('base64') ?? null }
    }),
    session: implementAction(SessionAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      const named = argsOf(args, false)
      try {
        const asked = await findLane(ctx, named)
        if (asked.state === 'unavailable') return asked
        const chat = await chatOf(ctx, named.place, asked)
        if (chat.state === 'unavailable') return chat
        const {
          identity,
          sending: ownSending,
          answers: _answers,
          failedAt: _failedAt,
          ranOut: _ranOut,
          running,
          waits,
          ...shown
        } = chat
        const sending =
          ownSending && ownSending.state !== 'ready' ? ownSending : await sendingOf(ctx, asked)
        const { lead } = asked.lane
        const seenIn = await ctx.host.need(CockpitApi).seenIn(named.place)
        const takesForwards = await takesForwardsIn(ctx, named.place, asked.lane).catch(
          overshadowed,
        )
        const terminal = await terminalsOf(ctx.host).catch(overshadowed)
        const isWorker = named.worker !== undefined
        const asksPermission =
          !isWorker &&
          (takesMessages(lead) || lead === 'codex') &&
          terminal?.asksPermission(asked.lane)
        const picker = shown.asking && (await pickerOf(ctx.host, identity, shown.asking))
        return {
          ...shown,
          ...(picker ? { picker } : {}),
          ...(running && sending.state === 'ready' ? { canStop: true as const } : {}),
          ...(waits ? { waits: true as const } : {}),
          ...(asksPermission ? { asksPermission: true as const } : {}),
          ...(takesForwards ? { takesForwards: true as const } : {}),
          ...(named.worker === undefined ? { seenAt: seenIn(asked.lane.id) } : {}),
          state: 'open' as const,
          lane: asked.lane.id,
          lead: lead!,
          sending: sending.state === 'ready' ? (heldBack(chat.session) ?? sending) : sending,
        }
      } catch (error) {
        ctx.signal.throwIfAborted()
        return unavailable(`This chat cannot be read: ${messageOf(error)}`)
      }
    }),
    earlier: implementAction(EarlierAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      const named = argsOf(args, true)
      const { session, before } = args as { session?: unknown; before?: unknown }
      if (typeof before !== 'string' || !/^[1-9]\d{0,15}$/.test(before))
        throw new Error('Give before as the last page named it.')
      const asked = await findLane(ctx, named)
      const chat =
        asked.state === 'unavailable'
          ? asked
          : await chatOf(ctx, named.place, asked, Math.min(Number(before), newest))
      if (chat.state === 'unavailable') return { state: 'refused' as const, reason: chat.reason }
      if (chat.session !== session)
        return { state: 'refused' as const, reason: 'Another session took over this chat.' }
      const { entries, skipped } = chat
      return { state: 'page' as const, entries, skipped, before: chat.before }
    }),
    chatPicture: implementAction(ChatPictureAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      try {
        return await pictureOf(ctx, args)
      } catch (error) {
        ctx.signal.throwIfAborted()
        return unavailable(messageOf(error))
      }
    }),
    work: implementAction(WorkAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      const { place } = argsOf(args, false)
      const lead = await placeLead(ctx, place)
      if (lead.state === 'unavailable') return lead
      const seenAt = await ctx.host.need(CockpitApi).seenIn(place)
      return await sources.works.work(lead, (id) => seenAt(chatLane(`ultimate:${place}`, id)))
    }),
    setPaused: implementAction(SetPausedAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const { place } = argsOf(args, false)
      const { paused } = args as { paused?: unknown }
      if (typeof paused !== 'boolean') throw new Error('Give paused as true or false.')
      return await tools.setPaused(ctx.host, place, paused)
    }),
    memory: implementAction(MemoryAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      return await tools.memory(ctx.host, argsOf(args, false).place, ctx.signal)
    }),
    jobs: implementAction(JobsAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      return await tools.jobs(ctx.host, argsOf(args, false).place, ctx.signal)
    }),
    changes: implementAction(ChangesAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      const found = await changesOf(ctx, branchArgs(args))
      return found.state === 'open' ? { state: found.state, diff: found.changes.diff } : found
    }),
    changedImage: implementAction(ChangedImageAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      const branch = branchArgs(args)
      const { path, side } = args as { path?: unknown; side?: unknown }
      if (typeof path !== 'string' || (side !== 'before' && side !== 'after'))
        throw new Error('Give path as the changes list it, and side as before or after.')
      const found = await changesOf(ctx, branch, true)
      if (found.state === 'unavailable') return found
      const at = imageIn(found.changes, path, side)
      if (!at) return unavailable('This branch did not change an image at that path.')
      try {
        return {
          state: 'open' as const,
          src: await branches.image(found.lead, branch.conversation, at, ctx.signal),
        }
      } catch (error) {
        ctx.signal.throwIfAborted()
        return unavailable(`This image cannot be read: ${messageOf(error)}`)
      }
    }),
    prepare: implementAction(PrepareAction, async (args, ctx): Promise<Preparing> => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const { named, ...asking } = messageArgs(args)
      if (!asking.needs) throw new Error('This message needs no scan. Send it.')
      const refused = (message: string) => ({ state: 'refused' as const, message })
      const long = tooLong(asking.text)
      if (long) return refused(long)
      if (hasFiles(asking)) return refused(noFilesInApproval)
      const asked = await findLane(ctx, named)
      if (asked.state === 'unavailable') return refused(asked.reason)
      const sending = await sendingOf(ctx, asked)
      if (sending.state !== 'ready') return refused(sending.reason)
      if (asked.lane.lead === 'ultimate') return refused(noApprovalsHere)
      const found = await terminalFor(ctx, named.place, asked, asking)
      return found.state === 'refused'
        ? { ...refused(found.receipt.reason), reason: found.unclaimed }
        : await found.terminal.prepare(found.message)
    }),
    send: implementAction(SendAction, async (args, ctx): Promise<Receipt & { scan?: true }> => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const { named, ...asking } = messageArgs(args)
      const { session, key, text, files, thread, needs, forwarded } = asking
      const { confirmation } = args as { confirmation?: unknown }
      const proof =
        confirmation === undefined ? undefined : ctx.host.need(ConfirmApi).proof(confirmation)
      const long = forwarded ? tooLongToForward(text, forwarded.note) : tooLong(text)
      if (long) return { state: 'refused', reason: long }
      if (needs && hasFiles(asking)) return { state: 'refused', reason: noFilesInApproval }
      const notStored = (error: unknown) => ({
        state: 'refused' as const,
        reason: messageOf(error),
      })
      const target = await findLane(ctx, named)
      if (target.state !== 'unavailable' && !takesNotes(target.lane.lead))
        return { state: 'refused', reason: writeInTerminal }
      let isRepeated = true
      const deliver = async (claimNow: () => Promise<Receipt | undefined>): Promise<Receipt> => {
        isRepeated = false
        const asked = await findLane(ctx, named)
        if (asked.state === 'unavailable') return { state: 'refused', reason: asked.reason }
        const sending = await sendingOf(ctx, asked)
        if (sending.state !== 'ready') return { state: 'refused', reason: sending.reason }
        if (asked.lane.lead === 'gemini' && (needs || proof || forwarded))
          return { state: 'refused', reason: 'Send a note only. Give permission in Gemini itself.' }
        if (thread && asked.lane.id !== `ultimate:${named.place}`)
          return {
            state: 'refused',
            reason: 'Only an @ultimate can start a thread. Open its chat.',
          }
        if (forwarded) return await forward(ctx, named.place, asked, asking, forwarded)
        const { home, userHome } = ctx.host
        const watch = watchedBy(userHome)
        if (asked.lane.lead !== 'ultimate') {
          const far = isHere(asked.lane.host, sources.hostname()) ? undefined : asked.lane.host
          if (far && files.length) {
            const found = await terminalFor(ctx, named.place, asked, asking)
            if (found.state === 'refused') return found.receipt
          }
          const whole = await attached.forTerminal(home, far, asking, watch).catch(notStored)
          return typeof whole === 'string'
            ? await sendToTerminal(ctx, named.place, asked, { ...asking, text: whole }, proof)
            : whole
        }
        if (needs) return { state: 'refused', reason: noApprovalsHere }
        const found = await openChatOf(ctx, named.place, asked, session)
        if (found.state === 'refused') return found
        const { lead } = found
        const whole = await attached.forUltimate(home, lead.port, asking, watch).catch(notStored)
        if (typeof whole !== 'string') return whole
        try {
          await ctx.host.need(CockpitApi).admit(ctx, 'write')
        } catch (error) {
          return { state: 'refused', reason: messageOf(error) }
        }
        return (await claimNow()) ?? (await (thread ? startThread : submitToUltimate)(lead, whole))
      }
      const lane = `${named.place}/${named.lane}`
      const inTerminal = !named.lane!.startsWith('ultimate:')
      const byCommand = inTerminal || !!forwarded
      const stateNow = async () => (await recorded(ctx.host, key)) ?? notKnown
      const receipt = await senderOf(ctx.host).send(
        key,
        {
          lane,
          session,
          text:
            needs || files.length || thread || forwarded
              ? JSON.stringify([needs ?? forwarded ?? files, text, ...(thread ? ['thread'] : [])])
              : text,
        },
        (claimNow) => inTurn(lane, () => deliver(claimNow)),
        byCommand ? stateNow : undefined,
        !byCommand,
      )
      return isRepeated && byCommand && receipt.state === 'sent' ? await stateNow() : receipt
    }),
    answerPermission: implementAction(AnswerPermissionAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const actor = actorOf(ctx.device?.login)
      const asked = permissionArgs(args)
      const terminal = await terminalsOf(ctx.host)
      return terminal
        ? await terminal.answerPermission(actor, asked)
        : { state: 'refused' as const, reason: 'Answering from here isn’t switched on yet.' }
    }),
    permissionEnding: implementAction(PermissionEndingAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      const { id } = (args ?? {}) as Record<string, unknown>
      if (!isName(id)) throw new Error('Name the request to look up.')
      const terminal = await terminalsOf(ctx.host)
      return { ending: (await terminal?.permissionEnding(id)) ?? ('unknown' as const) }
    }),
    stop: implementAction(StopAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const named = argsOf(args, true)
      const refused = (reason: string) => ({ state: 'refused' as const, reason })
      const asked = await findLane(ctx, named)
      if (asked.state === 'unavailable') return refused(asked.reason)
      if (asked.lane.lead !== 'ultimate')
        return refused(
          'Only an Ultimate’s chats can be stopped here. Stop this one in its terminal.',
        )
      const sending = await sendingOf(ctx, asked)
      if (sending.state !== 'ready') return refused(sending.reason)
      const { session } = args as { session?: unknown }
      const found = await openChatOf(
        ctx,
        named.place,
        asked,
        String(session),
        'Another session took over this chat. Look at it, then stop it again.',
      )
      if (found.state === 'refused') return found
      return found.running ? await stopInUltimate(found.lead) : { state: 'idle' as const }
    }),
    lookToClose: implementAction(LookToCloseAction, async (args, ctx): Promise<Closing> => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const found = await closableLane(ctx, argsOf(args, true))
      return found.state === 'refused'
        ? found
        : await closer.look(...(await toClose(ctx, found.lane)))
    }),
    closeLane: implementAction(CloseLaneAction, async (args, ctx): Promise<Closed> => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const named = argsOf(args, true)
      const { lane } = named
      const { session, check } = args as { session?: unknown; check?: unknown }
      if (typeof session !== 'string' || !/^[0-9a-f]{64}$/.test(session))
        throw new Error('Give the session that lookToClose named.')
      if (check === true) {
        const known = { id: lane!, host: nameArg(args as object, 'host', true)! }
        return await closer.check(...(await toClose(ctx, known)), session)
      }
      const found = await closableLane(ctx, named)
      if (found.state === 'refused') return found
      return await closer.close(...(await toClose(ctx, found.lane)), session)
    }),
    closedOffered: implementAction(ClosedOfferedAction, async (_, ctx) => {
      const cockpit = ctx.host.need(CockpitApi)
      await cockpit.admit(ctx, 'read')
      const message = await cockpit.setting('laneMessage')
      return { offered: typeof message === 'string' && (await isInstalled(message, 'lane-close')) }
    }),
    closedLanes: implementAction(ClosedLanesAction, async (args, ctx) => {
      const cockpit = ctx.host.need(CockpitApi)
      await cockpit.admit(ctx, 'write')
      const { place } = argsOf(args, false)
      const places = await cockpit.places()
      const { lanes, unread } = await closer.closed(...(await closerOf(ctx)))
      const belongsHere = (project: string) =>
        (ownerOf(places, project)?.id ?? otherPlace) === place
      return {
        lanes: lanes
          .filter(({ project, name }) => belongsHere(project ?? name))
          .toSorted((a, b) => b.at - a.at)
          .slice(0, mostClosed)
          .map(({ project: _project, ...lane }) => lane),
        unread,
      }
    }),
    reopenLane: implementAction(ReopenLaneAction, async (args, ctx): Promise<Reopened> => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const { place } = argsOf(args, true)
      const { at, check, ...more } = args as Record<string, unknown>
      const record = recordIn(more)
      if (typeof at !== 'number') throw new Error('Give at as the time the lane was closed.')
      const [message, actor] = await closerOf(ctx)
      const reopened = await closer[check === true ? 'checkReopened' : 'reopen'](message, {
        actor,
        ...record,
      })
      if (reopened.state !== 'opened') return reopened
      const listed = await isListed(ctx, { place, lane: reopened.lane, on: record.host, at }).catch(
        meansNone,
      )
      if (listed === undefined) return { state: 'unknown' }
      return listed ? reopened : { state: 'starting', reason: null }
    }),
    newLaneOffered: implementAction(NewLaneOfferedAction, async (_, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const message = await ctx.host.need(CockpitApi).setting('laneMessage')
      const isOffered = message !== undefined && (await starter.offered(...(await closerOf(ctx))))
      return { offered: isOffered, creates: starter.creates() }
    }),
    newLaneChoices: implementAction(NewLaneChoicesAction, async (_, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      return await newLaneChoices(ctx)
    }),
    githubProjects: implementAction(GithubProjectsAction, async (_, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      return await starter.github(...(await closerOf(ctx)))
    }),
    newLaneRequest: implementAction(NewLaneRequestAction, async (_, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      return { request: newRequest() }
    }),
    startLane: implementAction(StartLaneAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      return await startLane(ctx, args as Record<string, unknown>)
    }),
    uploadFile: implementAction(UploadFileAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      return await attached.upload(ctx.host.home, args, watchedBy(ctx.host.userHome))
    }),
    dropFile: implementAction(DropFileAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      await attached.drop(ctx.host.home, args)
      return null
    }),
    attachedPicture: implementAction(AttachedPictureAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      return await attached.picture(ctx.host.home, (args as { id?: unknown } | null)?.id)
    }),
    receipts: implementAction(ReceiptsAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'read')
      const { keys } = args as { keys?: unknown }
      if (!Array.isArray(keys) || keys.length > mostKeys || !keys.every(isKey))
        throw new Error(`Give keys as at most ${mostKeys} UUIDs.`)
      const found = await Promise.all(
        keys.map(async (key) => [key, await receiptNow(ctx.host, key)] as const),
      )
      return { receipts: Object.fromEntries(found) }
    }),
    checkMessage: implementAction(CheckMessageAction, async (args, ctx) => {
      await ctx.host.need(CockpitApi).admit(ctx, 'write')
      const { key, age } = args as { key?: unknown; age?: unknown }
      if (!isKey(key)) throw new Error('Name the message to check by its key.')
      return await checkedNow(ctx, key, typeof age === 'number' ? age : undefined)
    }),
  }
  return {
    actions,
    agents,
    ask,
    askedInChats,
    board,
    commentsOn,
    models,
    stopped,
    todos,
    waiting,
    sweepFiles: (home: string) => attached.sweep(home),
  }
}

const works = ultimateWorks()
const maker = pictureMaker({ now: () => Date.now() })

const {
  actions,
  agents,
  ask,
  askedInChats,
  board,
  commentsOn,
  models,
  stopped,
  todos,
  waiting,
  sweepFiles,
} = laneActions({
  hostname,
  processes: () => (process.platform === 'darwin' ? macProcesses() : linuxProcesses('/proc')),
  remote: remoteSessions(),
  works,
  maker,
  now: () => Date.now(),
})
export { actions }

export default function laneChats(host: ExtensionHost) {
  host.need(CockpitApi)
  host.implement(CockpitLaneApi, {
    pickers: async () => {
      const terminal = await terminalsOf(host).catch(overshadowed)
      if (!terminal) return []
      const needsScan = await host.need(ConfirmApi).needed({ recent: true })
      const open = await terminal.pickers()
      return needsScan ? open.filter((picker) => picker.onlyThere) : open
    },
    permissionsHere: async () => (await (await terminalsOf(host))?.permissionsHere()) ?? [],
    commentsOn: (...given) => commentsOn(host, ...given),
    answerPicker: async (actor, answer) =>
      (await (
        await terminalsOf(host)
      )?.answerPicker(actor, answer, async () => {
        if (answer.files && (await host.need(ConfirmApi).needed()))
          throw new Error(
            'An answer that needs a scan takes no pictures. Remove them, then send it.',
          )
        return await commentsOn(host, answer.host, { ...answer, mayApprove: true })
      })) ?? {
        state: 'refused',
        reason: 'Answering from here isn’t switched on yet.',
      },
    pickerOutcome: async (...asked) =>
      (await (await terminalsOf(host))?.pickerOutcome(...asked)) ?? 'unknown',
    waiting: (place) => waiting(host, place),
    strays: async (lanes) => {
      const terminal = await terminalsOf(host).catch(overshadowed)
      return (await terminal?.strays(lanes)) ?? []
    },
    stopped: (place) => stopped(host, place),
    ask: (...request) => ask(host, ...request),
    agents: (...request) => agents(host, ...request),
    models: (...request) => models(host, ...request),
    todos: (place) => todos(host, place),
    asked: (place) => askedInChats(host, place),
    answered: async (place) => {
      const [read, name] = await Promise.all([
        board.answered(host, place),
        host.need(CockpitApi).leadName(place),
      ])
      const answered = read.answered.map(({ ask: item, ...given }) => ({
        ...given,
        ask: item.laneId === `ultimate:${place}` ? { ...item, lane: name } : item,
      }))
      return { ...read, answered }
    },
    questions: async (place) => {
      const [read, name] = await Promise.all([
        board.questions(host, place),
        host.need(CockpitApi).leadName(place),
      ])
      const asks = read.asks.map((item) =>
        item.laneId === `ultimate:${place}` ? { ...item, lane: name } : item,
      )
      return { ...read, asks }
    },
    picture: (qid, hash) => board.picture(host, qid, hash),
    answer: (...answer) => board.answer(host, ...answer),
    finishTodo: (...todo) => board.finish(host, ...todo),
    outcome: (...sent) => board.outcome(host, ...sent),
  })
  let failed = false
  const takeBackStale = async () => {
    try {
      await (await terminalsOf(host))?.sweep()
      failed = false
    } catch (error) {
      if (!failed) console.warn('Cockpit: stale messages were not taken back:', messageOf(error))
      failed = true
    }
  }
  const deleteOldFiles = () =>
    sweepFiles(host.home).catch((error: unknown) =>
      console.warn('Cockpit: old attached files were not deleted:', messageOf(error)),
    )
  host.onOpen(async (opened) => {
    inProcess('the next hour deletes them', deleteOldFiles())
    opened.defer(
      every(sweepFilesEveryMs, () => inProcess('the next hour deletes them', deleteOldFiles()), {
        unref: true,
      }),
    )
    opened.defer(() => works.close())
    if (canMakePictures) maker.stopLeftOver(host.home)
    opened.defer(() => maker.stopAll())
    opened.defer(
      every(sweepEveryMs, () => inProcess('the next minute asks again', takeBackStale()), {
        unref: true,
      }),
    )
  })
  return defineExtension({ name: 'cockpit-lane' })
}
