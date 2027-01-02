import {
  Blocks,
  Check,
  CloudUpload,
  Copy,
  FolderPlus,
  GitFork,
  Globe,
  Lock,
  Monitor,
  Plus,
  Search,
  SquareTerminal,
  X,
} from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { createEffect, createMemo, createSignal, For, Match, Show, Switch, untrack } from 'solid-js'
import type { Component } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import {
  api,
  cn,
  formatAgo,
  keepLast,
  ROOT,
  useAction,
  useBackCloses,
  useExternal,
  useKeyboardHeight,
  useNow,
  usePageVisible,
  useProvided,
  useSurface,
  useViewport,
} from '@/sdk/solid'
import { every } from '../../lib/timers.shared.ts'
import { LanesAction, PlacesAction } from '../cockpit/refs.ts'
import { CockpitNavigation, LeadMark, leadNames, whyFailed } from '../cockpit/ui.solid.tsx'
import { RepoLabel } from '../sidebar/ui.solid.tsx'
import { canSendFirst } from './messages.shared.ts'
import {
  agentKey,
  askIfOffered,
  begin,
  busy,
  creates,
  finish,
  forgetRefused,
  forgetSent,
  form,
  goesByItselfMs,
  goesOn,
  goOnWith,
  hasNews,
  isDelivered,
  isHanded,
  isShown,
  leave,
  look,
  madeNothing,
  messageFor,
  messageOf,
  newLane,
  offered,
  problem,
  start,
  tryAgain,
  writeForm,
} from './new-lane.web.ts'
import type { Form, Picked, Start, Unfinished } from './new-lane.web.ts'
import { GithubProjectsAction, NewLaneChoicesAction } from './refs.ts'
import type { GithubProject, NewLaneChoices, StartKind, StartStep } from './refs.ts'
import { ReopenButton, ReopenNote } from './reopen.solid.tsx'
import './new-lane.css'

type Project = NewLaneChoices['projects'][number]
type Read<T> = { data?: T; failed?: string }
type Github = { projects: GithubProject[]; more: boolean }
type Going = { place: string; lane: string }

const doIn = { conversationId: ROOT }
const quiet = { conversation: ROOT, onError: keepLast }
const heading =
  'mt-4 mb-1.5 font-mono text-[11px] tracking-wider text-muted-foreground uppercase max-md:text-[12px]'
const small = 'text-[12px] text-muted-foreground'
const newColor = 'var(--cockpit-ultimate)'

const nameFrom = (words: string) =>
  words
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '')
const fits = (name: string) => /^[a-z][a-z0-9-]{1,19}$/.test(name)

const day = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

const onIt = (computer: string) => (computer ? ` on ${computer}` : '')

const makes = ({ kind, project, repo }: Picked, computer: string, hasMessage: boolean) => {
  const made = {
    project: `Starts a new lane in ${project}${onIt(computer)}`,
    empty: `Creates the folder ${project}${onIt(computer)} and a private GitHub project, and starts a lane there`,
    github: `Copies ${repo} from GitHub to ${project}${onIt(computer)}, and starts a lane there`,
  }[kind]
  return hasMessage ? `${made}, and sends it the first message` : made
}

const notStarted = ({ code, reason }: { code?: string; reason: string }) =>
  code === 'ended' ? reason : `Not started. ${reason}`

function Tile(props: { name: string; color: string; class?: string; children?: JSX.Element }) {
  return (
    <span
      aria-hidden="true"
      class={cn(
        'grid size-7 shrink-0 place-items-center rounded-[8px] text-[13px] font-bold text-white uppercase [&_svg]:size-4',
        props.class,
      )}
      style={{ background: props.color }}
    >
      {props.children ?? props.name[0]}
    </span>
  )
}

const Fact = (props: {
  icon: Component<{ class?: string }>
  color: string
  children: JSX.Element
}) => (
  <p class="flex items-start gap-2.5 wrap-anywhere">
    <Dynamic class={cn('mt-px size-4 shrink-0', props.color)} component={props.icon} />
    <span class="min-w-0">{props.children}</span>
  </p>
)

const Failed = (props: { reason: string; onAgain: () => void }) => (
  <div class="flex items-center justify-between gap-3 px-2 py-1">
    <p class="min-w-0 wrap-anywhere text-error" role="alert">
      {props.reason.replace(/ Try again\.$/, '')}
    </p>
    <Button class="shrink-0 max-md:h-11" onClick={props.onAgain} size="sm" variant="outline">
      Try again
    </Button>
  </div>
)

function Row(props: {
  name: string
  color: string
  icon?: JSX.Element
  detail?: JSX.Element
  tag?: string
  isOff?: boolean
  onPick: () => void
}) {
  return (
    <li>
      <Button
        class="flex min-h-11 w-full items-center justify-start gap-2.5 rounded-[10px] px-2 py-1.5 text-left text-[13px] font-normal whitespace-normal hover:bg-foreground/5 active:bg-foreground/10"
        data-new-lane-row={props.name}
        disabled={props.isOff}
        onClick={props.onPick}
        size={null}
        variant={null}
      >
        <Tile color={props.color} name={props.name}>
          {props.icon}
        </Tile>
        <span class="min-w-0 flex-1">
          <b class="block truncate font-[550]">{props.name}</b>
          <Show when={props.detail}>
            <span class={cn('block truncate', small)}>{props.detail}</span>
          </Show>
        </span>
        <Show when={props.tag}>
          <span class={cn('shrink-0', small)}>{props.tag}</span>
        </Show>
      </Button>
    </li>
  )
}

function Picker(props: {
  choices: Read<NewLaneChoices>
  github: Read<Github>
  creates: boolean
  place: string | undefined
  onPick: (picked: Picked) => void
  onAgain: () => void
  onGithubAgain: () => void
  computerOf: (id: string) => string
}) {
  const [words, setWords] = createSignal('')
  const typedName = () => nameFrom(words())
  const has = (...texts: (string | null)[]) => {
    const wanted = words().trim().toLowerCase()
    return texts.some(
      (text) =>
        text?.toLowerCase().includes(wanted) || (typedName() && text?.includes(typedName())),
    )
  }
  const all = createMemo(() => {
    const { place } = props
    const isHere = (on: Project[]) => Number(on.some((row) => row.place === place))
    return [...Map.groupBy(props.choices.data?.projects ?? [], ({ name }) => name)].toSorted(
      ([, a], [, b]) => isHere(b) - isHere(a),
    )
  })
  const projects = () => all().filter(([name, on]) => has(name, ...on.map(({ repo }) => repo)))
  const fresh = createMemo(() => {
    const known = new Set(props.choices.data?.projects.map(({ repo }) => repo?.toLowerCase()))
    return (props.github.data?.projects ?? []).filter(({ repo }) => !known.has(repo.toLowerCase()))
  })
  const copies = () => fresh().filter(({ repo, name }) => has(repo, name))
  const isUnknown = () =>
    !!words().trim() &&
    !!props.choices.data &&
    !all().some(([name]) => name === typedName()) &&
    !fresh().some(({ name }) => name === typedName())
  const reasonOf = (on: Project[]) =>
    on.every(({ reason }) => reason) ? (on[0].reason ?? undefined) : undefined
  const openOn = (on: Project[]) => {
    const open = on.find((row) => row.open)
    return open && `Open${onIt(props.computerOf(open.host))}`
  }
  const finds = () => (props.creates ? 'Find or name a project' : 'Find a project')
  return (
    <>
      <label class="mt-4 flex h-10 shrink-0 items-center gap-2 rounded-[10px] border border-input bg-popover px-3 focus-within:ring-2 focus-within:ring-ring max-md:h-11">
        <Search aria-hidden="true" class="size-4 shrink-0 text-(--cockpit-blue)" />
        <input
          aria-label={finds()}
          autocapitalize="none"
          autocomplete="off"
          class="min-w-0 flex-1 bg-transparent text-[13px] outline-none max-md:text-base"
          onInput={(event) => setWords(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            event.currentTarget
              .closest('[data-new-lane]')
              ?.querySelector<HTMLElement>('[data-new-lane-row]:not(:disabled)')
              ?.click()
          }}
          placeholder={finds()}
          spellcheck="false"
        />
      </label>
      <div class="mt-2 h-[264px] min-h-32 shrink overflow-y-auto overscroll-contain rounded-[12px] bg-background p-1.5 [scrollbar-width:thin]">
        <Show when={props.choices.failed}>
          {(reason) => <Failed onAgain={props.onAgain} reason={reason()} />}
        </Show>
        <Show when={!props.choices.data && !props.choices.failed}>
          <p class={cn('px-2 py-2.5', small)}>Reading projects</p>
        </Show>
        <ul>
          <For each={projects()} keyed={([name]) => name}>
            {(item) => (
              <Row
                color={item()[1][0].color}
                detail={reasonOf(item()[1]) ?? openOn(item()[1])}
                isOff={!!reasonOf(item()[1])}
                name={item()[0]}
                onPick={() => props.onPick({ project: item()[0], kind: 'project' })}
              />
            )}
          </For>
        </ul>
        <Show when={props.creates}>
          <Show when={copies().length || !props.github.data}>
            <h3 class={cn(heading, 'mt-2 px-2')}>From GitHub</h3>
          </Show>
          <Show when={props.github.failed}>
            {(reason) => <Failed onAgain={props.onGithubAgain} reason={reason()} />}
          </Show>
          <Show when={!props.github.data && !props.github.failed}>
            <p class={cn('px-2 py-2.5', small)}>Reading GitHub</p>
          </Show>
          <ul>
            <For each={copies()} keyed={({ repo }) => repo}>
              {(item) => (
                <Row
                  color="var(--cockpit-slate)"
                  detail={
                    item().name ? (
                      <RepoLabel
                        repo={{
                          name: item().repo,
                          visibility: item().private ? 'private' : 'public',
                        }}
                      />
                    ) : (
                      'Its name cannot be used here.'
                    )
                  }
                  icon={item().fork ? <GitFork /> : <Copy />}
                  isOff={!item().name}
                  name={item().name ?? item().repo}
                  onPick={() =>
                    props.onPick({ project: item().name!, kind: 'github', repo: item().repo })
                  }
                />
              )}
            </For>
          </ul>
          <Show when={props.github.data?.more && !words()}>
            <p class={cn('px-2 py-2', small)}>Only the newest 200 are here.</p>
          </Show>
          <Show when={isUnknown()}>
            <Show
              fallback={
                <p class={cn('px-2 py-2.5', small)}>
                  Use 2 to 20 letters, numbers or dashes, starting with a letter.
                </p>
              }
              when={fits(typedName())}
            >
              <ul>
                <Row
                  color={newColor}
                  icon={<Plus />}
                  name={`Create “${typedName()}”`}
                  onPick={() => props.onPick({ project: typedName(), kind: 'empty' })}
                />
              </ul>
            </Show>
          </Show>
        </Show>
        <Show when={!props.creates && isUnknown() && !projects().length}>
          <p class={cn('px-2 py-2.5', small)}>No project has that name.</p>
        </Show>
      </div>
    </>
  )
}

const computerColors = [
  'text-(--cockpit-violet)',
  'text-(--cockpit-teal)',
  'text-(--cockpit-amber)',
  'text-(--cockpit-blue)',
  'text-(--cockpit-green)',
]

function Computers(props: {
  computers: { id: string; name: string; reason: string | null }[]
  host: string | undefined
  onHost: (host: string) => void
}) {
  return (
    <>
      <h3 class={heading} id="new-lane-computer">
        Computer
      </h3>
      <SegmentedControl
        aria-labelledby="new-lane-computer"
        class="grid grid-cols-2 gap-1.5 rounded-none border-0 p-0"
        onValueChange={(host) => {
          if (host) props.onHost(host)
        }}
        value={props.host ?? null}
      >
        <For each={props.computers} keyed={({ id }) => id}>
          {(item, index) => (
            <SegmentedControlItem
              class="h-12 min-w-0 justify-start gap-2.5 rounded-[12px] border bg-popover px-3 font-sans text-[13px] font-[550] text-foreground transition-[background-color,border-color,scale] active:scale-[0.97] data-checked:border-(--cockpit-ultimate) data-checked:bg-(--cockpit-build)/25 motion-reduce:transition-none"
              disabled={!!item().reason}
              value={item().id}
            >
              <Monitor
                class={cn('size-4.5 shrink-0', computerColors[index() % computerColors.length])}
              />
              <span class="truncate">{item().name}</span>
              <Show when={item().id === props.host}>
                <Check class="ml-auto size-4 shrink-0 text-(--cockpit-ultimate)" />
              </Show>
            </SegmentedControlItem>
          )}
        </For>
      </SegmentedControl>
      <For each={props.computers.filter(({ reason }) => reason)} keyed={({ id }) => id}>
        {(item) => <p class={cn('mt-1.5 wrap-anywhere', small)}>{item().reason}</p>}
      </For>
    </>
  )
}

function GoOn(props: { row: Unfinished; computer: string; isMain?: true }) {
  const wanted = useExternal(form.get, form.subscribe)
  const isStarting = () => props.row.state === 'starting'
  const confirms = () => {
    const { name: project, kind, repo } = props.row
    const hasMessage = !props.row.agent && !!messageFor(wanted(), project)
    if (!isStarting())
      return `Goes on: ${makes({ project, kind, repo: repo ?? undefined }, props.computer, hasMessage)}`
    return hasMessage ? `Sends ${project} the first message once it is open` : undefined
  }
  return (
    <Show when={isStarting() || props.row.again}>
      <Button
        aria-label={`${isStarting() ? 'Check' : 'Try'} ${props.row.name}${onIt(props.computer)} again`}
        class={props.isMain ? undefined : 'h-8 shrink-0 px-2.5 text-[12px] max-md:h-11'}
        data-agent-confirm={confirms()}
        onClick={() => void goOnWith(props.row, props.computer)}
        size={props.isMain ? undefined : null}
        variant={props.isMain ? 'default' : 'outline'}
      >
        {isStarting() ? 'Check again' : 'Try again'}
      </Button>
    </Show>
  )
}

function UnfinishedRow(props: { row: Unfinished; computer: string; children?: JSX.Element }) {
  const now = useNow(60_000)
  return (
    <li class="flex items-start gap-2.5 py-1.5">
      <Tile color="var(--cockpit-amber)" name={props.row.name} />
      <span class="min-w-0 flex-1 wrap-anywhere">
        <b class="block font-[550]">{props.row.name}</b>
        <span class={cn('block', small)}>
          {props.row.agent && `${leadNames[props.row.agent]}, `}
          {props.computer && `${props.computer}, `}
          {formatAgo(props.row.at, now(), { ago: true })}
        </span>
        <Show when={props.row.reason}>
          <span class={cn('block', small)}>{props.row.reason}</span>
        </Show>
        <Show when={props.row.left}>
          <span class={cn('block', small)}>{props.row.left}</span>
        </Show>
      </span>
      {props.children}
    </li>
  )
}

const fewRows = 3

function NotFinished(props: { rows: Unfinished[]; computerOf: (id: string) => string }) {
  const [isWhole, setIsWhole] = createSignal(false)
  const shown = () => (isWhole() ? props.rows : props.rows.slice(0, fewRows))
  return (
    <Show when={props.rows.length}>
      <section class="mt-4 rounded-[12px] border border-(--cockpit-amber)/30 bg-(--cockpit-amber)/8 px-3 py-1.5">
        <h3 class={cn(heading, 'mt-1 mb-0.5')}>Not finished</h3>
        <ul>
          <For each={shown()} keyed={({ request }) => request}>
            {(row) => (
              <UnfinishedRow computer={props.computerOf(row().host)} row={row()}>
                <GoOn computer={props.computerOf(row().host)} row={row()} />
              </UnfinishedRow>
            )}
          </For>
        </ul>
        <Show when={props.rows.length > shown().length}>
          <Button
            class="h-9 w-full text-[12px] max-md:h-11"
            onClick={() => setIsWhole(true)}
            size={null}
            variant="ghost"
          >
            {props.rows.length - shown().length} more
          </Button>
        </Show>
      </section>
    </Show>
  )
}

const Foot = (props: { children: JSX.Element }) => (
  <div class="mt-5 flex shrink-0 justify-end gap-2 max-md:*:h-11 max-md:*:flex-1">
    {props.children}
  </div>
)

const Title = (props: { children: JSX.Element }) => (
  <DialogTitle class="text-[16px] leading-[1.3] font-[610] tracking-[-0.3px] wrap-anywhere">
    {props.children}
  </DialogTitle>
)

const box =
  'h-22 w-full resize-none rounded-[12px] border border-input bg-popover px-3 py-2 text-[13px] leading-[1.5] outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:text-base'

function Wish(props: {
  place: string | undefined
  refused: Start | undefined
  onClose: () => void
  onGo: (to: Going) => void
}) {
  const [choices, setChoices] = createSignal<Read<NewLaneChoices>>({})
  const [github, setGithub] = createSignal<Read<Github>>({})
  const wanted = useExternal(form.get, form.subscribe)
  const isCreating = useExternal(creates.get, creates.subscribe)
  const failed = useExternal(problem.get, problem.subscribe)
  const now = useExternal(busy.get, busy.subscribe)
  const change = (more: Partial<Form>) => writeForm({ ...form.get(), ...more })
  const readChoices = async () => {
    setChoices(({ data }) => ({ data }))
    try {
      const data = await api.action(NewLaneChoicesAction, {}, doIn)
      setChoices({ data })
      creates.set(data.creates)
      if (data.agents) {
        const last = form.get().agent ?? localStorage.getItem(agentKey)
        change({ agent: data.agents.find((id) => id === last) ?? data.agents[0] })
        if (form.get().picked?.kind !== 'project') change({ picked: undefined })
      }
      const here = [
        ...new Set(
          data.projects.flatMap(({ name, place }) => (place === props.place ? [name] : [])),
        ),
      ]
      const rows = data.projects.filter(({ name }) => name === here[0])
      const mayStart =
        rows.some(({ reason }) => !reason) &&
        !rows.some(({ open }) => open) &&
        !data.unfinished.some(({ name }) => name === here[0])
      const { picked: before, text } = form.get()
      if (here.length === 1 && mayStart && !before && !text && !start.get())
        change({ picked: { project: here[0], kind: 'project' } })
    } catch (error) {
      setChoices(({ data }) => ({ data, failed: whyFailed(error) }))
    }
  }
  const readGithub = async () => {
    setGithub({})
    try {
      setGithub({ data: await api.action(GithubProjectsAction, {}, doIn) })
    } catch (error) {
      setGithub({ failed: whyFailed(error) })
    }
  }
  createEffect(isCreating, (isNeeded) => {
    if (isNeeded) void readGithub()
  })
  createEffect(
    () => props.refused?.request,
    () => void readChoices(),
  )
  const computers = () => choices().data?.computers ?? []
  const isAlone = () => computers().length === 1
  const computerOf = (id: string) =>
    isAlone() ? '' : (computers().find((item) => item.id === id)?.name ?? id)
  const agents = () => choices().data?.agents ?? []
  const agent = () => agents().find((id) => id === wanted().agent)
  const startLabel = () => {
    const picked = agent()
    return picked ? `Start ${leadNames[picked]}` : 'Start'
  }
  const canWrite = () => canSendFirst(agent(), choices().data?.writes ?? !agents().length)
  const message = () => (canWrite() ? wanted().text.trim() : '')
  const picked = () => wanted().picked
  const rows = createMemo(() =>
    (choices().data?.projects ?? []).filter(
      ({ name }) => picked()?.kind === 'project' && name === picked()?.project,
    ),
  )
  const copy = () => github().data?.projects.find(({ repo }) => repo === picked()?.repo)
  const offeredOn = createMemo(() =>
    computers().map((computer) => {
      if (computer.reason || picked()?.kind !== 'project') return computer
      const row = rows().find(({ host }) => host === computer.id)
      const reason = row
        ? row.reason && (isAlone() ? row.reason : `${computer.name}: ${row.reason}`)
        : `${picked()?.project} is not set up${onIt(computerOf(computer.id))}.`
      return { ...computer, reason }
    }),
  )
  const host = () => {
    const usable = offeredOn().filter(({ reason }) => !reason)
    return usable.find(({ id }) => isAlone() || id === wanted().host)?.id
  }
  const open = () => {
    const row = rows().find((each) => each.open)
    if (row) return { host: row.host, lane: row.open!, place: row.place }
    return props.refused?.project === picked()?.project ? refused()?.open : undefined
  }
  const closed = () =>
    open() || wanted().isNew || picked()?.kind !== 'project'
      ? undefined
      : choices().data?.closed.find(({ project }) => project === picked()?.project)
  const isTaken = () => !!open() || !!closed()
  const asksTrust = () =>
    picked()?.kind !== 'project' || rows().some((row) => row.host === host() && row.asks)
  const refused = () => {
    const no = props.refused?.now
    return no?.state === 'refused' ? no : undefined
  }
  const holder = () =>
    picked() && choices().data?.unfinished.find(({ request }) => request === refused()?.request)
  const refusal = () => {
    const [problemNow, no] = [failed(), refused()]
    if (problemNow !== undefined) return notStarted({ reason: problemNow })
    if (no?.reason === choices().failed) return undefined
    return no && (holder() ? no.reason : notStarted(no))
  }
  const colorOf = () => rows()[0]?.color ?? (copy() ? 'var(--cockpit-slate)' : newColor)
  const go = () => {
    const [lane, on] = [picked(), host()]
    if (!lane || !on) return
    void begin({ ...lane, agent: agent(), host: on, computer: computerOf(on), text: message() })
  }
  const letGo = () => {
    forgetRefused()
    problem.set(undefined)
    change({ picked: undefined, host: undefined, isNew: undefined })
  }
  return (
    <>
      <Title>New lane</Title>
      <DialogDescription class="sr-only">
        {isAlone() ? 'Choose a project.' : 'Choose a project and a computer.'}
      </DialogDescription>
      <Show when={!picked()}>
        <NotFinished computerOf={computerOf} rows={choices().data?.unfinished ?? []} />
      </Show>
      <Show
        fallback={
          <Picker
            choices={choices()}
            computerOf={computerOf}
            creates={isCreating()}
            github={github()}
            onAgain={() => void readChoices()}
            onGithubAgain={() => void readGithub()}
            onPick={(project) => {
              problem.set(undefined)
              change({ picked: project, isNew: undefined })
            }}
            place={props.place}
          />
        }
        when={picked()}
      >
        {(project) => (
          <>
            <div class="mt-4 flex items-center gap-3 rounded-[12px] bg-background py-1.5 pr-1.5 pl-2.5">
              <Tile
                class="size-9 rounded-[10px] text-[16px] [&_svg]:size-5"
                color={colorOf()}
                name={project().project}
              >
                {project().kind === 'empty' ? <Plus /> : undefined}
              </Tile>
              <span class="min-w-0 flex-1">
                <b class="block truncate text-[14px] font-[600]">{project().project}</b>
                <Show when={project().kind === 'empty'}>
                  <span class={cn('block', small)}>New project</span>
                </Show>
                <Show when={project().repo}>
                  {(repo) => <span class={cn('block truncate', small)}>{repo()}</span>}
                </Show>
              </span>
              <Button
                aria-label="Choose another project"
                class="size-8 shrink-0 text-muted-foreground max-md:size-11"
                onClick={letGo}
                size={null}
                variant="ghost"
              >
                <X class="size-4" />
              </Button>
            </div>
            <Show when={choices().failed}>
              {(reason) => (
                <div class="mt-3">
                  <Failed onAgain={() => void readChoices()} reason={reason()} />
                </div>
              )}
            </Show>
            <Show when={!choices().data && !choices().failed}>
              <p class={cn('mt-4', small)}>Reading computers</p>
            </Show>
            <Show when={open()}>
              {(it) => (
                <p class="mt-4 wrap-anywhere">
                  {project().project} is open{onIt(computerOf(it().host))}.
                  <Show when={!it().place}> No project here shows it yet.</Show>
                </p>
              )}
            </Show>
            <Show when={closed()}>
              {(it) => (
                <>
                  <p class="mt-4 wrap-anywhere">
                    {project().project} was closed{onIt(computerOf(it().host))}, {day(it().at)}.
                    <Show when={it().mail}> Reopened, it may act on its unread mail.</Show>
                  </p>
                  <ReopenNote class="mt-2" record={it().record} />
                </>
              )}
            </Show>
            <Show when={!isTaken() && !holder() && choices().data}>
              <Show
                fallback={
                  <Show when={offeredOn()[0]?.reason}>
                    {(reason) => (
                      <p class="mt-4 wrap-anywhere text-error" role="alert">
                        {reason()}
                      </p>
                    )}
                  </Show>
                }
                when={!isAlone()}
              >
                <Computers
                  computers={offeredOn()}
                  host={host()}
                  onHost={(id) => {
                    problem.set(undefined)
                    change({ host: id })
                  }}
                />
              </Show>
            </Show>
            <Show when={!isTaken() && !holder() && agents().length > 1}>
              <h3 class={heading} id="new-lane-agent">
                Agent
              </h3>
              <SegmentedControl
                aria-labelledby="new-lane-agent"
                class="flex w-full"
                onValueChange={(value) => {
                  const next = agents().find((id) => id === value)
                  if (!next) return
                  localStorage.setItem(agentKey, next)
                  change({ agent: next })
                }}
                value={agent() ?? null}
              >
                <For each={agents()} keyed={(id) => id}>
                  {(id) => (
                    <SegmentedControlItem
                      class="h-11 min-w-0 flex-1 justify-center gap-1.5 px-1 font-sans text-[0.8125rem]"
                      value={id()}
                    >
                      <LeadMark class="size-4 shrink-0" lead={id()} />
                      {id() === 'claude' ? 'Claude' : leadNames[id()]}
                    </SegmentedControlItem>
                  )}
                </For>
              </SegmentedControl>
            </Show>
            <Show when={!isTaken() && choices().data && canWrite()}>
              <textarea
                aria-label="First message"
                class={cn(box, 'mt-4 shrink-0')}
                onInput={(event) => change({ text: event.currentTarget.value })}
                placeholder="First message"
                value={wanted().text}
              />
            </Show>
            <Show when={!isTaken() && !holder() && choices().data}>
              <div class="mt-3 grid gap-2">
                <Show when={project().kind === 'empty' || copy()?.private}>
                  <Fact color="text-(--cockpit-green)" icon={Lock}>
                    Private on GitHub
                  </Fact>
                </Show>
                <Show when={copy() && !copy()!.private}>
                  <Fact color="text-(--cockpit-blue)" icon={Globe}>
                    Public on GitHub
                  </Fact>
                </Show>
                <Show when={copy()?.fork}>
                  {(fork) => (
                    <Fact color="text-(--cockpit-amber)" icon={GitFork}>
                      Fork of {fork()}
                    </Fact>
                  )}
                </Show>
                <Show when={asksTrust() && host()}>
                  {(on) => (
                    <Fact color="text-(--cockpit-violet)" icon={SquareTerminal}>
                      If {leadNames[agent() ?? 'claude']} asks you to sign in or trust this folder,
                      answer in its terminal{onIt(computerOf(on()))}.
                    </Fact>
                  )}
                </Show>
              </div>
            </Show>
          </>
        )}
      </Show>
      <Show when={!open() && refusal()}>
        {(reason) => (
          <p class={cn('mt-4 wrap-anywhere', !holder() && 'text-error')} role="alert">
            {reason()}
          </p>
        )}
      </Show>
      <Show when={holder()}>
        {(row) => (
          <ul class="mt-3 rounded-[12px] border border-(--cockpit-amber)/30 bg-(--cockpit-amber)/8 px-3 py-1.5">
            <UnfinishedRow computer={computerOf(row().host)} row={row()} />
          </ul>
        )}
      </Show>
      <Show when={(!picked() || isTaken()) && wanted().text.trim()}>
        {(text) => (
          <p class={cn('mt-3 shrink-0 truncate', small)}>Your message is kept: {text()}</p>
        )}
      </Show>
      <Foot>
        <Show when={!closed()}>
          <Button onClick={props.onClose} variant="ghost">
            Cancel
          </Button>
        </Show>
        <Switch
          fallback={
            <Button
              data-agent-confirm={
                picked() && host() ? makes(picked()!, computerOf(host()!), !!message()) : undefined
              }
              disabled={!picked() || !host() || !!now() || (!!choices().data?.agents && !agent())}
              onClick={go}
            >
              {startLabel()}
            </Button>
          }
        >
          <Match when={holder()}>
            {(row) => <GoOn computer={computerOf(row().host)} isMain row={row()} />}
          </Match>
          <Match when={open()}>
            {(it) => (
              <Button
                disabled={!it().place}
                onClick={() => props.onGo({ lane: it().lane, place: it().place! })}
              >
                Open
              </Button>
            )}
          </Match>
          <Match when={closed()}>
            {(it) => (
              <>
                <Button
                  data-agent-confirm={`Goes on to a new lane in ${it().project} beside the closed one${
                    isAlone() ? '' : ', on a computer chosen next'
                  }. Nothing is made yet`}
                  onClick={() => change({ isNew: true })}
                  variant="ghost"
                >
                  Start new
                </Button>
                <Show when={it().place}>
                  {(place) => (
                    <ReopenButton
                      isMain
                      lane={{ ...it(), place: place() }}
                      onOpened={(lane) => props.onGo({ lane, place: place() })}
                    />
                  )}
                </Show>
              </>
            )}
          </Match>
        </Switch>
      </Foot>
    </>
  )
}

type Stone = { icon: Component<{ class?: string }>; name: string; color: string; on: StartStep[] }

const claude: Stone = {
  icon: (props) => <LeadMark class={cn(props.class, 'text-white')} lead="claude" />,
  name: 'Claude',
  color: 'var(--cockpit-claude)',
  on: ['open'],
}
const folder = { icon: FolderPlus, name: 'Folder', color: 'var(--cockpit-amber)' }
const stones: Record<StartKind, Stone[]> = {
  project: [claude],
  empty: [
    { ...folder, on: ['folder'] },
    { icon: Lock, name: 'GitHub', color: 'var(--cockpit-green)', on: ['github'] },
    { icon: CloudUpload, name: 'First save', color: 'var(--cockpit-blue)', on: ['save', 'list'] },
    claude,
  ],
  github: [
    { ...folder, on: ['folder'] },
    { icon: Copy, name: 'Copy', color: 'var(--cockpit-blue)', on: ['copy', 'list'] },
    claude,
  ],
}

const doing: Record<StartStep, string> = {
  folder: 'Making its folder.',
  copy: 'Copying it from GitHub.',
  github: 'Making its private GitHub project.',
  save: 'Saving the first version to GitHub.',
  list: 'Adding it to your projects.',
  open: 'Opening the lane.',
}

function Stones(props: { start: Start; isStill?: boolean }) {
  const all = (): Stone[] => {
    const id = props.start.agent
    if (!id) return stones[props.start.kind]
    if (id === 'claude') return stones.project
    return [
      {
        ...claude,
        name: leadNames[id],
        color: `var(--cockpit-${id})`,
        icon: (icon) => <LeadMark class={cn(icon.class, 'text-white')} lead={id} />,
      },
    ]
  }
  const at = () => {
    const { now } = props.start
    if (now.state === 'opened') return all().length
    const step = now.state === 'starting' ? now.step : null
    return Math.max(
      0,
      all().findIndex(({ on }) => step && on.includes(step)),
    )
  }
  const state = (index: number) => {
    if (index < at()) return 'done'
    return index === at() && !props.isStill ? 'now' : 'next'
  }
  return (
    <ol class="mt-5 flex justify-center gap-3" data-new-lane-stones>
      <For each={all()} keyed={({ name }) => name}>
        {(stone, index) => (
          <li
            class="flex w-16 flex-col items-center gap-2"
            data-state={state(index())}
            style={{ '--stone': stone().color, '--turn': index() }}
          >
            <i>
              <Dynamic class="size-6" component={stone().icon} />
            </i>
            <span class={cn(small, 'whitespace-nowrap')}>{stone().name}</span>
          </li>
        )}
      </For>
    </ol>
  )
}

const Words = (props: { text: string }) => (
  <p class="mt-3 line-clamp-4 rounded-[12px] bg-background px-3 py-2 whitespace-pre-wrap wrap-anywhere">
    {props.text}
  </p>
)

function Underway(props: { start: Start; onClose: () => void }) {
  const doingNow = useExternal(busy.get, busy.subscribe)
  const isCalling = () => doingNow() === 'opening' || doingNow() === 'checking'
  const mayLeave = () => {
    const { state } = props.start.now
    return (state === 'starting' || state === 'unknown') && !isCalling()
  }
  const said = () => {
    const at = props.start.now
    if (at.state === 'unknown') return `It may have started. ${at.reason ?? ''}`
    if (at.state === 'starting')
      return `It is still starting. ${at.reason ?? doing[at.step ?? 'open']}`
    return undefined
  }
  const label = () => {
    if (doingNow() === 'checking') return 'Checking…'
    const isOpening = doingNow() === 'opening' || props.start.now.state === 'opened'
    return isOpening ? 'Opening…' : 'Check again'
  }
  return (
    <>
      <Title>Starting {props.start.project}</Title>
      <Show when={props.start.computer}>
        {(computer) => (
          <DialogDescription class="mt-0.5 text-[13px]">On {computer()}.</DialogDescription>
        )}
      </Show>
      <Stones start={props.start} />
      <output class="mt-4 block min-h-5 text-center wrap-anywhere text-balance">{said()}</output>
      <Show when={props.start.text}>
        {(text) => (
          <>
            <Words text={text()} />
            <p class={cn('mt-1.5', small)}>
              Your message is sent when this page sees the lane open.
              <Show when={mayLeave()}> If you leave it, the message is not sent.</Show>
            </p>
          </>
        )}
      </Show>
      <Foot>
        <Show when={mayLeave()}>
          <Button onClick={leave} variant="ghost">
            Leave it
          </Button>
        </Show>
        <Button onClick={props.onClose} variant="ghost">
          Close
        </Button>
        <Button
          disabled={label() !== 'Check again'}
          onClick={() => void look(true)}
          variant="outline"
        >
          {label()}
        </Button>
      </Foot>
    </>
  )
}

function Stopped(props: { start: Start }) {
  const now = useExternal(busy.get, busy.subscribe)
  const no = () => (props.start.now.state === 'refused' ? props.start.now : undefined)
  return (
    <>
      <Title>{props.start.project} is not finished</Title>
      <DialogDescription class="mt-2 wrap-anywhere text-error" role="alert">
        {no() && notStarted(no()!)}
      </DialogDescription>
      <p class="mt-3 rounded-[12px] border border-(--cockpit-amber)/30 bg-(--cockpit-amber)/8 px-3 py-2 wrap-anywhere">
        {no()?.left}
      </p>
      <Show when={props.start.text}>
        {(text) => (
          <>
            <Words text={text()} />
            <p class={cn('mt-1.5', small)}>Your message was not sent.</p>
          </>
        )}
      </Show>
      <Foot>
        <Button onClick={leave} variant="ghost">
          Leave it
        </Button>
        <Show when={no()?.again}>
          <Button
            data-agent-confirm={`Goes on: ${makes(props.start, props.start.computer, !!props.start.text)}`}
            disabled={!!now()}
            onClick={() => void tryAgain()}
          >
            Try again
          </Button>
        </Show>
      </Foot>
    </>
  )
}

const isRefused = (message: ReturnType<typeof messageOf>) =>
  message?.state === 'refused' || message?.state === 'withdrawn'

function Opened(props: { start: Start; onGo: (to: Going) => void }) {
  const now = useExternal(busy.get, busy.subscribe)
  const at = () => (props.start.now.state === 'opened' ? props.start.now : undefined)
  const open = () => {
    const to = at()
    if (to) props.onGo({ place: to.place, lane: to.lane })
  }
  const send = async () => {
    const to = at()
    const { onGo, start: opened } = props
    await finish(true)
    if (to && messageOf(opened) && !start.get()?.text) onGo({ place: to.place, lane: to.lane })
  }
  const said = () => {
    if (!isHanded(props.start))
      return `Your first message was not sent yet. ${props.start.unsent ?? ''}`
    if (now()) return 'Your first message is being sent.'
    const message = messageOf(props.start)
    const ending = isRefused(message) ? 'was not sent' : 'may not have been sent'
    return `Your first message ${ending}. ${message?.reason ?? ''}`
  }
  return (
    <>
      <Title>{props.start.project} is open</Title>
      <Show when={props.start.computer}>
        {(computer) => (
          <DialogDescription class="mt-0.5 text-[13px]">On {computer()}.</DialogDescription>
        )}
      </Show>
      <Show when={at()?.notes}>{(notes) => <p class="mt-3 wrap-anywhere">{notes()}</p>}</Show>
      <Show when={props.start.text}>
        {(text) => (
          <>
            <Words text={text()} />
            <p class="mt-2 wrap-anywhere text-error" role="alert">
              {said()}
            </p>
          </>
        )}
      </Show>
      <Foot>
        <Show
          fallback={
            <Button
              onClick={() => {
                open()
                leave()
              }}
            >
              Open
            </Button>
          }
          when={props.start.text}
        >
          <Button disabled={isHanded(props.start) && !!now()} onClick={leave} variant="ghost">
            {isHanded(props.start) ? 'Leave it' : 'Don’t send'}
          </Button>
          <Button onClick={open} variant={isHanded(props.start) ? 'default' : 'outline'}>
            Open
          </Button>
          <Show when={!isHanded(props.start)}>
            <Button disabled={!!now()} onClick={() => void send()}>
              {now() ? 'Sending…' : 'Send'}
            </Button>
          </Show>
        </Show>
      </Foot>
    </>
  )
}

const isArriving = ({ now, text, unsent, isShown: isSeen }: Start) =>
  now.state === 'opened' && unsent === undefined && (!isSeen || !!text)

function Box(props: { start: Start | undefined; onGo: (to: Going) => void }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const viewport = useViewport()
  const keyboard = useKeyboardHeight()
  const close = () => {
    forgetRefused()
    problem.set(undefined)
    newLane.set(false)
  }
  const refused = () => (props.start && madeNothing(props.start) ? props.start : undefined)
  const step = () => {
    const now = props.start
    if (!now || madeNothing(now)) return 'wish'
    if (goesOn(now) || isArriving(now)) return 'underway'
    return now.now.state === 'refused' ? 'stopped' : 'opened'
  }
  const place = () => (nav()?.listsAll?.() ? undefined : nav()?.place())
  createEffect(
    () => undefined,
    () => {
      if (untrack(place) === undefined && !start.get()) writeForm({ text: form.get().text })
    },
  )
  useBackCloses(() => true, close)
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) close()
      }}
      open
    >
      <DialogContent
        backdropClass="bg-foreground/25"
        class="flex max-h-[88dvh] flex-col gap-0 overflow-y-auto overscroll-contain rounded-[16px] bg-card p-6 text-[13px] leading-[1.45] max-md:top-auto max-md:bottom-(--keyboard) max-md:max-h-[calc(92dvh-var(--keyboard))] max-md:max-w-full max-md:translate-y-0 max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:p-[18px] max-md:pb-[calc(1.125rem+env(safe-area-inset-bottom))] sm:max-w-[460px]"
        data-new-lane={step()}
        initialFocus={viewport() === 'phone' ? 'content' : undefined}
        showCloseButton={false}
        style={{ '--keyboard': `${keyboard()}px` }}
      >
        <Switch>
          <Match when={step() === 'wish'}>
            <Wish onClose={close} onGo={props.onGo} place={place()} refused={refused()} />
          </Match>
          <Match when={step() === 'underway'}>
            <Underway onClose={close} start={props.start!} />
          </Match>
          <Match when={step() === 'stopped'}>
            <Stopped start={props.start!} />
          </Match>
          <Match when={step() === 'opened'}>
            <Opened onGo={props.onGo} start={props.start!} />
          </Match>
        </Switch>
      </DialogContent>
    </Dialog>
  )
}

function Go(props: { to: Going; from?: string; onDone: (wasOpen: boolean) => void }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const { place, lane } = untrack(() => props.to)
  const places = useAction(PlacesAction, null, quiet)
  const lanes = useAction(LanesAction, { place }, quiet)
  createEffect(
    () => undefined,
    () => {
      const from = untrack(() => props.from) ?? location.hash
      const go = async () => {
        await places.refetch()
        await lanes.refetch()
        const wasOpen = newLane.get()
        if (location.hash === from) {
          newLane.set(false)
          nav()?.open({ page: 'agent', lane }, place)
        }
        props.onDone(wasOpen)
      }
      void go()
    },
  )
  return null
}

const lookEveryMs = 10_000

function Follow(props: { start: Start }) {
  createEffect(
    () => props.start.request,
    () => {
      void look(false)
      return every(lookEveryMs, () => {
        const now = start.get()
        if (now && Date.now() - now.at < goesByItselfMs) void look(false)
      })
    },
  )
  return null
}

export function NewLane() {
  const surface = useSurface()
  const isVisible = usePageVisible()
  const isOpen = useExternal(newLane.get, newLane.subscribe)
  const now = useExternal(start.get, start.subscribe)
  const [going, setGoing] = createSignal<Going>()
  const isHere = () => surface() === 'cockpit' && isVisible()
  createEffect(isHere, (visible) => {
    if (visible) void askIfOffered()
  })
  createEffect(
    () => {
      const at = now()
      return at && isDelivered(at) ? at : undefined
    },
    (sent) => {
      if (sent) forgetSent(sent)
    },
  )
  const followed = () => {
    const at = now()
    return isHere() && at && goesOn(at) ? [at] : []
  }
  const arriving = () => {
    const at = now()
    return isHere() && at?.now.state === 'opened' && isArriving(at)
      ? [
          {
            request: at.request,
            from: at.from,
            isShown: at.isShown,
            to: at.now,
          },
        ]
      : []
  }
  return (
    <>
      <For each={followed()} keyed={({ request }) => request}>
        {(at) => <Follow start={at()} />}
      </For>
      <For each={arriving()} keyed={({ request }) => request}>
        {(at) => (
          <Go
            from={at().isShown ? 'elsewhere' : at().from}
            onDone={(wasOpen) => {
              isShown(at().request)
              void finish(false).then(() => {
                const opened = start.get()
                if (wasOpen && opened && hasNews(opened)) newLane.set(true)
              })
            }}
            to={at().to}
          />
        )}
      </For>
      <For each={going() ? [going()!] : []} keyed={({ lane }) => lane}>
        {(to) => <Go onDone={() => setGoing(undefined)} to={to()} />}
      </For>
      <Show when={isOpen()}>
        <Box onGo={setGoing} start={now()} />
      </Show>
    </>
  )
}

export function NewLaneButton(props: { class?: string }) {
  const isOffered = useExternal(offered.get, offered.subscribe)
  return (
    <Show when={isOffered()}>
      <Button
        aria-haspopup="dialog"
        aria-label="New lane"
        class={cn(
          'relative size-7 rounded-[9px] bg-(--cockpit-build)/30 text-(--cockpit-ultimate) transition-[background-color,scale] after:absolute hover:bg-(--cockpit-build)/50 active:scale-90 max-md:size-9 max-md:rounded-[12px] max-md:after:-inset-1 motion-reduce:transition-none',
          props.class,
        )}
        onClick={() => newLane.set(true)}
        size={null}
        title="New lane"
        variant={null}
      >
        <Plus class="size-4 max-md:size-5" />
      </Button>
    </Show>
  )
}

export function NewLaneLine() {
  const now = useExternal(start.get, start.subscribe)
  const said = () => {
    const at = now()
    if (!at) return undefined
    if (at.now.state === 'unknown') return `${at.project} may have started`
    if (goesOn(at) || isArriving(at)) return `${at.project} is starting`
    if (at.now.state === 'refused' && at.now.code === 'ended') return `${at.project} has ended`
    if (madeNothing(at)) return `${at.project} was not started`
    if (at.now.state === 'refused') return `${at.project} is not finished`
    if (!at.text) return `${at.project} is open`
    const isUnsure = isHanded(at) && !isRefused(messageOf(at))
    return `Message to ${at.project} not ${isUnsure ? 'confirmed' : 'sent'}`
  }
  const isMoving = () => {
    const at = now()
    return !!at && (goesOn(at) || isArriving(at))
  }
  return (
    <Show when={said()}>
      {(text) => (
        <Button
          aria-haspopup="dialog"
          class="mb-1 flex min-h-9 w-full items-center justify-start gap-2.5 rounded-[10px] bg-(--cockpit-build)/20 px-2 text-left text-[13px] font-[550] hover:bg-(--cockpit-build)/35 active:bg-(--cockpit-build)/45 max-md:min-h-11"
          data-new-lane-line={isMoving() ? 'moving' : 'still'}
          onClick={() => newLane.set(true)}
          size={null}
          variant={null}
        >
          <Blocks class="size-4.5 shrink-0 text-(--cockpit-ultimate)" />
          <span class="min-w-0 truncate">{text()}</span>
        </Button>
      )}
    </Show>
  )
}
