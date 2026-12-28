import { Check, ChevronRight, CircleAlert, Clock, LoaderCircle, Pause } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn } from '@/sdk/solid'
import { sendAgain } from './ask-again.web.ts'
import { Command } from './command.solid.tsx'
import { askedWords, askTroubles, countWords, listed, whyWords } from './fleet-words.shared.ts'
import type { Group, Listed, ReadFleet } from './fleet-words.shared.ts'
import type { AskedLane, Fleet, LastSwitch } from './refs.ts'

type Answer = { lanes: AskedLane[]; troubles: string[]; until: number }

const waiting = { icon: Clock, look: 'text-muted-foreground' }
const icons: Partial<Record<Group, typeof waiting>> = {
  needs: { icon: CircleAlert, look: 'text-warning' },
  finishing: {
    icon: LoaderCircle,
    look: 'text-(--cockpit-working) animate-spin [animation-duration:3s] motion-reduce:animate-none',
  },
  stays: { icon: Pause, look: 'text-muted-foreground' },
}

function LaneIcon(props: { group: Group }) {
  const at = () => icons[props.group] ?? waiting
  return (
    <Dynamic
      aria-hidden="true"
      class={cn('mt-0.5 size-3.5 shrink-0', at().look)}
      component={at().icon}
    />
  )
}

export function Lanes(props: {
  fleet: ReadFleet
  last: LastSwitch | null
  disabled: boolean
  refresh: () => Promise<Fleet | undefined>
}) {
  const everyone = 'all'
  const [asking, setAsking] = createSignal<string>()
  const [answer, setAnswer] = createSignal<Answer>()
  let isAsking = false
  const lanes = () => listed(props.fleet, props.last)
  const isThere = ({ group }: Listed) => group === 'moved' || group === 'there'
  const open = () => lanes().filter((lane) => !isThere(lane))
  const there = () => lanes().filter(isThere)
  const isSpread = () => new Set(open().map(({ host }) => host)).size > 1
  const unread = () => props.fleet.hosts.filter((host) => host.answered && !host.lanes)
  const current = () => {
    const at = answer()
    return at && props.fleet.at <= at.until ? at : undefined
  }
  const resultOf = ({ host, name }: Listed) =>
    current()?.lanes.find((lane) => lane.host === host && lane.name === name)?.result
  const ask = async (lane?: Listed) => {
    const { fleet, refresh } = props
    if (isAsking || fleet.revision === null) return
    isAsking = true
    setAsking(lane?.key ?? everyone)
    const earlier = current()?.lanes ?? []
    const said = await sendAgain(fleet.revision, lane)
    const given = {
      lanes: said.state === 'answered' ? [...said.lanes, ...earlier] : earlier,
      troubles: askTroubles(said),
      until: Infinity,
    }
    setAnswer(given)
    setAsking(undefined)
    isAsking = false
    const now = await refresh()
    if (now && now.state !== 'read') return
    const until = now?.state === 'read' ? now.at : props.fleet.at
    setAnswer((latest) => (latest === given ? { ...given, until } : latest))
  }
  const AskButton = (button: { lane?: Listed }) => (
    <Button
      aria-label={button.lane && `Ask again: ${button.lane.name}`}
      class="-my-1.5 -mr-3 text-[13px] font-normal text-muted-foreground max-md:-my-3 max-md:h-11"
      disabled={props.disabled || asking() !== undefined}
      onClick={() => void ask(button.lane)}
      size="sm"
      variant="ghost"
    >
      {asking() === (button.lane?.key ?? everyone)
        ? 'Asking…'
        : button.lane
          ? 'Ask again'
          : 'Ask all again'}
    </Button>
  )
  return (
    <>
      <Show when={lanes().length}>
        <section aria-label="Running lanes">
          <Show when={open().length}>
            <div class="px-3 py-2.5">
              <div class="flex justify-between gap-3">
                <p class="font-[550]">Running lanes</p>
                <Show
                  when={
                    props.fleet.asksAgain &&
                    open().filter((lane) => lane.isAskedWithAll && !resultOf(lane)).length > 1
                  }
                >
                  <AskButton />
                </Show>
              </div>
              <p>{countWords(lanes())}</p>
            </div>
          </Show>
          <output class="block">
            <For each={current()?.troubles}>
              {(sentence) => <p class="px-3 pb-2">{sentence}</p>}
            </For>
          </output>
          <Show when={open().length}>
            <ul class="pb-1.5">
              <For each={open()} keyed={({ key }) => key}>
                {(lane) => (
                  <li class="flex items-start gap-2.5 px-3 py-1.5">
                    <LaneIcon group={lane().group} />
                    <div class="min-w-0 flex-1">
                      <p class="wrap-anywhere">
                        <span class={cn(lane().group === 'needs' && 'font-[550]')}>
                          {lane().name}
                        </span>
                        <Show when={isSpread()}>
                          <span class="ml-2 text-xs text-muted-foreground">{lane().host}</span>
                        </Show>
                      </p>
                      <p class={cn(lane().group !== 'needs' && 'text-muted-foreground')}>
                        {whyWords(lane())}
                      </p>
                      <Show when={lane().run}>{(run) => <Command run={run()} />}</Show>
                    </div>
                    <output class="shrink-0 text-muted-foreground empty:-ml-2.5">
                      <Show when={resultOf(lane())}>{(result) => askedWords[result()]}</Show>
                    </output>
                    <Show when={props.fleet.asksAgain && lane().canAsk && !resultOf(lane())}>
                      <AskButton lane={lane()} />
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <Show when={there().length}>
            <Collapsible>
              <CollapsibleTrigger class="group flex min-h-11 w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                <span class="flex items-center gap-2.5">
                  <Check aria-hidden="true" class="size-3.5 text-success" />
                  {open().length
                    ? 'On the chosen account'
                    : props.fleet.hosts.every((host) => host.lanes)
                      ? 'Running lanes, all on the chosen account'
                      : 'Running lanes on the chosen account'}
                </span>
                <span class="flex items-center gap-2 tabular-nums">
                  {there().length}
                  <ChevronRight
                    aria-hidden="true"
                    class="size-3.5 transition-transform group-aria-expanded:rotate-90"
                  />
                </span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul class="px-3 pb-2 text-muted-foreground">
                  <For each={there()} keyed={({ key }) => key}>
                    {(lane) => (
                      <li class="flex justify-between gap-3 py-1 pl-6">
                        <span class="min-w-0 wrap-anywhere">{lane().name}</span>
                        <span class="shrink-0">{lane().words}</span>
                      </li>
                    )}
                  </For>
                </ul>
              </CollapsibleContent>
            </Collapsible>
          </Show>
        </section>
      </Show>
      <For each={unread()} keyed={({ host }) => host}>
        {(host) => (
          <p class="px-3 py-2.5 text-muted-foreground">
            The lanes on {host().host} couldn’t be read.
          </p>
        )}
      </For>
    </>
  )
}
