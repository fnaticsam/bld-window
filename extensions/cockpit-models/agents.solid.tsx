import { ChevronRight } from '@lucide/solid'
import { createEffect, createSignal, For, Match, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { keepLast, ROOT, useAction } from '@/sdk/solid'
import { AgentSheet } from './agent-sheet.solid.tsx'
import { Choice } from './choice.solid.tsx'
import { AgentsAction, ProjectsAction } from './refs.ts'
import type { Agents, Project, Setting } from './refs.ts'
import { codexOffWords, effortWords } from './words.shared.ts'

type Read = Extract<Agents, { state: 'read' }>
type Opened = { setting: string; agent: string }

const problems = {
  codex: 'Still on Codex',
  other: 'Not a Claude model',
  unusable: 'Can’t be used now',
}

function Row(props: { setting: Setting; agent: Setting['agents'][number]; onOpen: () => void }) {
  return (
    <Button
      class="grid h-auto min-h-11 w-full grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_4.5rem_1rem] items-center gap-3 rounded-none px-3 py-2 text-left text-[13px] font-normal whitespace-normal"
      onClick={props.onOpen}
      size={null}
      variant="ghost"
    >
      <span class="min-w-0">
        <span class="block font-[550] wrap-anywhere">{props.agent.name}</span>
        <Show when={props.setting.alone}>
          <span class="block text-xs text-muted-foreground">Set on its own</span>
        </Show>
      </span>
      <span class="min-w-0">
        <span class="block wrap-anywhere">{props.setting.modelName}</span>
        <Show when={props.setting.problem}>
          {(problem) => <span class="block text-xs text-warning">{problems[problem()]}</span>}
        </Show>
      </span>
      <span class="text-muted-foreground">{effortWords(props.agent.effort)}</span>
      <ChevronRight aria-hidden="true" class="size-3.5 text-muted-foreground" />
    </Button>
  )
}

function List(props: { read: Read; onOpen: (opened: Opened) => void }) {
  return (
    <div class="flex flex-col gap-3">
      <For each={props.read.settings} keyed={({ id }) => id}>
        {(setting) => (
          <div class="divide-y divide-border overflow-hidden rounded-lg border bg-card">
            <For each={setting().agents} keyed={({ name }) => name}>
              {(agent) => (
                <Row
                  agent={agent()}
                  onOpen={() => props.onOpen({ setting: setting().id, agent: agent().name })}
                  setting={setting()}
                />
              )}
            </For>
          </div>
        )}
      </For>
    </div>
  )
}

function ProjectAgents(props: { project: Project }) {
  const agents = useAction(AgentsAction, () => ({ place: props.project.id }), {
    conversation: ROOT,
    onError: keepLast,
    focus: true,
  })
  const [opened, setOpened] = createSignal<Opened>()
  const [result, setResult] = createSignal<string>()
  createEffect(
    () => props.project.id,
    () => {
      setOpened(undefined)
      setResult(undefined)
    },
  )
  const known = () => {
    const data = agents.data()
    return data?.place === props.project.id ? data : undefined
  }
  const read = () => {
    const data = known()
    return data?.state === 'read' ? data : undefined
  }
  const problem = () => {
    const data = known()
    return data?.state === 'unavailable' ? data.reason : data ? undefined : agents.error()?.message
  }
  const chosen = () => {
    const at = opened()
    const setting = read()?.settings.find(({ id }) => id === at?.setting)
    return at && setting ? { setting, agent: at.agent } : undefined
  }
  const open = (at: Opened | undefined) => {
    setResult(undefined)
    setOpened(at)
  }
  const refresh = async () => {
    await agents.refetch()
    if (!read()) setOpened(undefined)
  }
  return (
    <>
      <Switch fallback={<p class="text-muted-foreground">Asking {props.project.title}…</p>}>
        <Match when={problem()}>
          {(reason) => <p class="text-muted-foreground">{reason()}</p>}
        </Match>
        <Match when={read()}>
          {(now) => (
            <>
              <Show when={now().codexOff}>
                {(rule) => (
                  <p class="mb-3 text-muted-foreground">{codexOffWords(rule(), Date.now())}</p>
                )}
              </Show>
              <List onOpen={open} read={now()} />
              <Show when={chosen()}>
                {(at) => (
                  <AgentSheet
                    agent={at().agent}
                    close={() => open(undefined)}
                    models={now().models}
                    onResult={setResult}
                    place={props.project.id}
                    refresh={refresh}
                    setting={at().setting}
                  />
                )}
              </Show>
            </>
          )}
        </Match>
      </Switch>
      <output class="mt-3 block min-h-5 text-muted-foreground">{result()}</output>
    </>
  )
}

export function AgentModels() {
  const projects = useAction(ProjectsAction, null, { conversation: ROOT, onError: keepLast })
  const [picked, setPicked] = createSignal<string>()
  const all = () => projects.data()?.projects ?? []
  const project = () => all().find(({ id }) => id === picked()) ?? all().at(0)
  return (
    <section aria-label="Agents">
      <div class="mb-3 flex min-h-8 items-center justify-between gap-3">
        <h3 class="text-sm font-semibold">Agents</h3>
        <Show when={project()}>
          {(now) => (
            <Choice
              label="Project"
              onChoose={setPicked}
              options={all().map(({ id, title }) => ({ value: id, name: title }))}
              shown={now().title}
              value={now().id}
            />
          )}
        </Show>
      </div>
      <Switch>
        <Match when={project()}>{(now) => <ProjectAgents project={now()} />}</Match>
        <Match when={projects.data()}>
          <p class="text-muted-foreground">No project has an Ultimate of its own.</p>
        </Match>
        <Match when={projects.error()}>
          {(error) => <p class="text-muted-foreground">{error().message}</p>}
        </Match>
      </Switch>
    </section>
  )
}
