import { Check } from '@lucide/solid'
import { createSignal, For, Show, untrack } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { api, errorMessage, keepLast, ROOT, useAction } from '@/sdk/solid'
import { Command } from './command.solid.tsx'
import {
  changeWords,
  needsNothing,
  pointWords,
  staying,
  unsureWords,
  whatHappens,
} from './fleet-words.shared.ts'
import type { ReadFleet } from './fleet-words.shared.ts'
import { CheckAction, SwitchAction } from './refs.ts'
import type { Change, CheckedHost } from './refs.ts'
import { Sheet } from './sheet.solid.tsx'

function Row(props: { title: string; host: string; words?: string; run?: string | null }) {
  return (
    <li class="mt-2">
      <p class="font-[550] wrap-anywhere">
        {props.title}
        <span class="ml-2 text-xs font-normal text-muted-foreground">{props.host}</span>
      </p>
      <p class="text-muted-foreground">{props.words}</p>
      <Show when={props.run}>{(run) => <Command run={run()} />}</Show>
    </li>
  )
}

function Needs(props: {
  hosts: CheckedHost[]
  label: string
  loginOn: string[]
  nothing: boolean
}) {
  const points = () => props.hosts.flatMap(({ open }) => open ?? [])
  const stays = () => staying(props.hosts, props.label, props.loginOn)
  return (
    <>
      <Show when={points().length}>
        <h3 class="mt-4 font-[610]">{props.label} still needs this from you, in a terminal</h3>
        <ul>
          <For each={points()}>
            {(point) => (
              <Row
                host={point.host}
                run={point.run}
                title={pointWords(point)}
                words={
                  point.lanes.length
                    ? `Until then on the old account: ${point.lanes.join(', ')}.`
                    : undefined
                }
              />
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.nothing}>
        <p class="mt-3 flex items-center gap-2">
          <Check aria-hidden="true" class="size-3.5 text-success" />
          {props.label} needs nothing from you first.
        </p>
      </Show>
      <For each={unsureWords(props.hosts, props.label)}>
        {(sentence) => <p class="mt-3 text-muted-foreground">{sentence}</p>}
      </For>
      <Show when={stays().length}>
        <h3 class="mt-4 font-[610]">Will stay</h3>
        <ul>
          <For each={stays()}>
            {({ host, title, words }) => <Row host={host} title={title} words={words} />}
          </For>
        </ul>
      </Show>
    </>
  )
}

export function SwitchSheet(props: {
  change: Change
  fleet: ReadFleet
  refresh: () => Promise<unknown>
  close: () => void
}) {
  const [starting, setStarting] = createSignal(false)
  const [problem, setProblem] = createSignal<string>()
  const checking = untrack(() =>
    props.change.kind === 'claude' && props.fleet.asksAgain
      ? useAction(
          CheckAction,
          { account: props.change.to },
          { conversation: ROOT, onError: keepLast, focus: true },
        )
      : undefined,
  )
  const checked = () => checking?.data()?.hosts ?? undefined
  const endsRule = () => props.change.kind === 'mode' && !!props.change.liftRule
  const title = () => {
    if (endsRule()) return 'Allow Codex now?'
    const vendor = { mode: '', claude: 'Claude account: ', codex: 'Codex account: ' }
    return `${vendor[props.change.kind]}${changeWords(props.change, props.fleet)}`
  }
  const leave = () => {
    if (!starting()) props.close()
  }
  const start = async () => {
    const { change, close, fleet, refresh } = props
    if (fleet.revision === null) return
    setStarting(true)
    setProblem(undefined)
    try {
      const result = await api.action(
        SwitchAction,
        { change, revision: fleet.revision },
        { conversationId: ROOT },
      )
      await refresh()
      if (result.state === 'started') close()
      else setProblem(result.reason)
    } catch (error) {
      setProblem(`${errorMessage(error)} Check what is set before you switch again.`)
      await refresh()
    } finally {
      setStarting(false)
    }
  }
  return (
    <Sheet
      leave={leave}
      title={title()}
      description={
        <For each={whatHappens(props.change, props.fleet, checked())}>
          {(sentence) => <span class="mt-1 block">{sentence}</span>}
        </For>
      }
    >
      <div class="-mx-1 min-h-0 overflow-y-auto px-1">
        <Show
          when={checked()}
          fallback={
            <Show when={checking}>
              {(asked) => (
                <p class="mt-3 text-muted-foreground">
                  {asked().data() || asked().error()
                    ? 'What it still needs couldn’t be checked.'
                    : 'Checking what it still needs…'}
                </p>
              )}
            </Show>
          }
        >
          {(hosts) => (
            <Needs
              hosts={hosts()}
              label={changeWords(props.change, props.fleet)}
              loginOn={
                props.fleet.accounts.claude.find(({ name }) => name === props.change.to)?.hosts ??
                []
              }
              nothing={needsNothing(hosts(), props.fleet, props.change.to)}
            />
          )}
        </Show>
      </div>
      <Form>
        <Show when={problem()}>
          {(text) => (
            <p class="mt-3 text-error" role="alert">
              {text()}
            </p>
          )}
        </Show>
        <div class="mt-5 flex justify-end gap-2">
          <Button
            class="text-[13px] max-md:h-11 max-md:flex-1"
            disabled={starting()}
            onClick={leave}
            variant="outline"
          >
            Cancel
          </Button>
          <Button
            class="text-[13px] max-md:h-11 max-md:flex-1"
            disabled={starting()}
            onClick={() => void start()}
            type="submit"
          >
            {endsRule() ? 'Allow Codex' : 'Switch'}
          </Button>
        </div>
      </Form>
    </Sheet>
  )
}
