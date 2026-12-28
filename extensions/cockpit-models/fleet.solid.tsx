import type { JSX } from '@solidjs/web'
import { createEffect, createSignal, For, Match, onCleanup, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, keepLast, ROOT, useAction } from '@/sdk/solid'
import { Choice } from './choice.solid.tsx'
import { Command } from './command.solid.tsx'
import { Lanes } from './fleet-lanes.solid.tsx'
import {
  accountWords,
  automatic,
  changeWords,
  codexNote,
  endingRule,
  modeWords,
  needsAttention,
  outcomeOf,
  setupWords,
  signInsDue,
} from './fleet-words.shared.ts'
import type { ReadFleet } from './fleet-words.shared.ts'
import { FleetAction, LastSwitchAction } from './refs.ts'
import type { Change, Fleet, FleetAccount, LastSwitch, Mode } from './refs.ts'
import { SwitchSheet } from './switch-sheet.solid.tsx'
import { setWanted, wanted } from './wanted.web.ts'
import { timeWords } from './words.shared.ts'

const whileRunningMs = 3000

function Row(props: { label: string; note?: string; children: JSX.Element }) {
  return (
    <div class="flex min-h-11 items-center justify-between gap-3 px-3 py-1.5">
      <span class="min-w-0">
        <span class="block font-[550]">{props.label}</span>
        <Show when={props.note}>
          <span class="block text-xs text-muted-foreground">{props.note}</span>
        </Show>
      </span>
      <div class="flex max-w-[78%] shrink-0">{props.children}</div>
    </div>
  )
}

const optionOf = (account: FleetAccount) => ({
  value: account.name,
  name: accountWords(account),
  note: setupWords(account),
})

function Choices(props: {
  fleet: ReadFleet
  last: LastSwitch | null
  disabled: boolean
  onChoose: (change: Change) => void
  refresh: () => Promise<Fleet | undefined>
}) {
  const first = () => props.fleet.hosts[0]
  const claude = () => props.fleet.accounts.claude.find(({ name }) => name === first().claude)
  const codex = () => props.fleet.accounts.codex.find(({ name }) => name === first().codex)
  const isDated = () => props.fleet.until !== null
  return (
    <div class="divide-y divide-border overflow-hidden rounded-lg border bg-card">
      <Row label="New work uses" note={props.fleet.mode === 'claude-first' ? codexNote : undefined}>
        <Choice
          disabled={props.disabled}
          label="New work uses"
          onChoose={(to) => props.onChoose({ kind: 'mode', to: to as Mode })}
          options={[
            { value: 'claude-only', name: 'Claude only' },
            { value: 'claude-first', name: 'Claude first', note: codexNote },
          ]}
          shown={modeWords(props.fleet, Date.now())}
          value={isDated() ? '' : props.fleet.mode}
        />
      </Row>
      <Row label="Claude account" note={claude() && setupWords(claude()!)}>
        <Choice
          disabled={props.disabled}
          label="Claude account"
          onChoose={(to) => props.onChoose({ kind: 'claude', to })}
          options={props.fleet.accounts.claude.map(optionOf)}
          shown={claude() ? accountWords(claude()!) : 'Not chosen'}
          value={first().claude ?? ''}
        />
      </Row>
      <Row label="Codex account">
        <Show
          when={props.fleet.mode === 'claude-first'}
          fallback={<span class="text-muted-foreground">Not used now</span>}
        >
          <Choice
            disabled={props.disabled}
            label="Codex account"
            onChoose={(to) => props.onChoose({ kind: 'codex', to })}
            options={[
              { value: automatic.name, name: automatic.label },
              ...props.fleet.accounts.codex.map(optionOf),
            ]}
            shown={codex() ? accountWords(codex()!) : automatic.label}
            value={first().codex ?? automatic.name}
          />
        </Show>
      </Row>
      <Lanes
        disabled={props.disabled}
        fleet={props.fleet}
        last={props.last}
        refresh={props.refresh}
      />
    </div>
  )
}

function Said(props: {
  fleet: ReadFleet
  last: LastSwitch | null
  watched: boolean
  onAgain: (change: Change) => void
}) {
  const outcome = () => {
    const { last } = props
    if (!last || last.state === 'running') return undefined
    const result = outcomeOf(last, props.fleet)
    return result.onlyNow && !props.watched ? undefined : { ...result, last }
  }
  return (
    <div class="mt-3 flex flex-col gap-1 text-muted-foreground">
      <Show when={props.fleet.revision === null}>
        <p>The saved choice can’t be read, so nothing can be changed here.</p>
      </Show>
      <Show when={outcome()}>
        {(at) => (
          <p class="text-foreground">
            <Show when={!props.watched}>Last switch, {timeWords(at().last.at)}: </Show>
            {at().headline}
          </p>
        )}
      </Show>
      <For each={[...needsAttention(props.fleet), ...(outcome()?.more ?? [])]}>
        {(sentence) => <p>{sentence}</p>}
      </For>
      <Show when={props.fleet.revision !== null && outcome()?.again && outcome()}>
        {(at) => (
          <Button
            class="mt-2 self-start text-[13px] text-foreground max-md:h-11 max-md:text-base"
            onClick={() => props.onAgain(at().last.change)}
            size="sm"
            variant="outline"
          >
            Try again
          </Button>
        )}
      </Show>
    </div>
  )
}

export function FleetChoices() {
  const latest = useAction(LastSwitchAction, null, {
    conversation: ROOT,
    onError: keepLast,
    focus: true,
    every: (data) => (data?.last?.state === 'running' ? whileRunningMs : undefined),
  })
  const last = () => latest.data()?.last ?? null
  const isRunning = () => last()?.state === 'running'
  const fleet = useAction(FleetAction, null, {
    conversation: ROOT,
    onError: keepLast,
    focus: true,
    on: isRunning,
  })
  const [asked, setAsked] = createSignal<Change>()
  const [watched, setWatched] = createSignal<number>()
  createEffect(
    () => (isRunning() ? last()?.at : undefined),
    (at) => {
      if (at !== undefined) setWatched(at)
    },
  )
  const read = () => {
    const data = fleet.data()
    return data?.state === 'read' ? data : undefined
  }
  const problem = () => {
    const data = fleet.data()
    return data?.state === 'unavailable' ? data.reason : data ? undefined : fleet.error()?.message
  }
  const isFromBefore = (now: ReadFleet) => {
    const at = last()
    return !!at && 'endedAt' in at && now.at < at.endedAt && !fleet.error()
  }
  const isBusy = (now: ReadFleet) => isRunning() || isFromBefore(now)
  const isReady = (now: ReadFleet) => !!latest.data() && !isBusy(now) && now.revision !== null
  createEffect(
    () => {
      const now = read()
      const to = wanted()
      return to && now && isReady(now) ? { now, to } : undefined
    },
    (at) => {
      if (!at) return
      setWanted(undefined)
      const { accounts, hosts } = at.now
      if (hosts[0].claude !== at.to && accounts.claude.some(({ name }) => name === at.to))
        setAsked({ kind: 'claude', to: at.to })
    },
  )
  onCleanup(() => setWanted(undefined))
  return (
    <Show when={fleet.data()?.state !== 'off'}>
      <section aria-label="Fleet">
        <h3 class="mb-3 text-sm font-semibold">Fleet</h3>
        <Switch fallback={<p class="text-muted-foreground">Asking the fleet…</p>}>
          <Match when={problem()}>
            {(reason) => <p class="text-muted-foreground">{reason()}</p>}
          </Match>
          <Match when={read()}>
            {(now) => (
              <>
                <Choices
                  disabled={!isReady(now())}
                  fleet={now()}
                  last={last()}
                  onChoose={setAsked}
                  refresh={fleet.refetch}
                />
                <For each={signInsDue(now(), Date.now())}>
                  {({ ended, run, words }) => (
                    <div class="mt-3">
                      <p class={cn(ended && 'font-[550] text-warning')}>{words}</p>
                      <Show when={run}>{(line) => <Command run={line()} />}</Show>
                    </div>
                  )}
                </For>
                <output class="block">
                  <Show
                    when={isBusy(now()) && last()}
                    fallback={
                      <Said
                        fleet={now()}
                        last={last()}
                        onAgain={setAsked}
                        watched={last()?.at === watched()}
                      />
                    }
                  >
                    {(at) => (
                      <p class="mt-3 text-muted-foreground">
                        Switching to {changeWords(at().change, now())}… This can take a few minutes.
                      </p>
                    )}
                  </Show>
                </output>
                <Show when={asked()}>
                  {(change) => (
                    <SwitchSheet
                      change={endingRule(change(), now())}
                      close={() => setAsked(undefined)}
                      fleet={now()}
                      refresh={() => Promise.all([latest.refetch(), fleet.refetch()])}
                    />
                  )}
                </Show>
              </>
            )}
          </Match>
        </Switch>
      </section>
    </Show>
  )
}
