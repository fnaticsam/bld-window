import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js'
import type { JSX } from '@solidjs/web'
import {
  cn,
  column,
  formatAgo,
  keepLast,
  plural,
  ROOT,
  useAction,
  useNow,
  useProvided,
} from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import { BarStart, CockpitNavigation } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { FeatureTag } from '../conversations/ui.solid.tsx'
import { groupLandings } from '../sidebar/ui.solid.tsx'
import { CommitCount } from '../workspaces/ui.solid.tsx'
import { chatLane } from '../../lib/chat-lane.shared.ts'
import { Changes } from './changes.solid.tsx'
import { WorkAction } from './refs.ts'
import type { Landing } from './refs.ts'

const mostPaths = 8

const Message = (props: { children: JSX.Element }) => (
  <p class="m-auto max-w-110 px-4 py-10 text-center text-[0.875rem] text-muted-foreground">
    {props.children}
  </p>
)

export function LandedPage(props: { place: string; page: Page }) {
  const work = useAction(WorkAction, () => ({ place: props.place }), {
    conversation: ROOT,
    onError: keepLast,
    every: 3000,
  })
  const landings = () => {
    const data = work.data()
    return data?.state === 'open' ? data.landings : undefined
  }
  const group = createMemo(() => {
    const { page } = props
    return page.page === 'landed'
      ? groupLandings(landings() ?? []).find((each) =>
          each.landings.some(({ sha }) => sha === page.landing),
        )
      : undefined
  })
  const isLast = ({ sha, from }: Landing) =>
    landings()?.find((each) => each.from === from)?.sha === sha
  const [opened, setOpened] = createSignal<string>()
  const shownChanges = () => group()?.landings.filter(({ sha }) => sha === opened()) ?? []
  const reason = () => {
    const data = work.data()
    if (data?.state === 'unavailable') return data.reason
    if (landings()) return 'This landing is no longer among the last 50.'
    return work.error()?.message
  }
  return (
    <div class="flex min-h-0 flex-1 text-foreground">
      <div class="flex min-w-0 flex-1 flex-col">
        <header class="flex h-12 shrink-0 items-center gap-2.5 border-b px-4.5 max-md:h-13 max-md:px-2">
          <BarStart />
          <h1 class="shrink-0 text-[0.8125rem] font-semibold">Landed</h1>
          <Show when={group()?.feature} fallback={<span class="truncate">{group()?.label}</span>}>
            {(feature) => <FeatureTag feature={feature()} />}
          </Show>
        </header>
        <Switch fallback={<Message>Reading what landed</Message>}>
          <Match when={group()}>
            {(shown) => (
              <div class="min-h-0 flex-1 overflow-y-auto pb-(--cockpit-menu,0px)">
                <ul class={cn(column(), 'py-6')}>
                  <For each={shown().landings} keyed={(landing) => landing.sha}>
                    {(landing) => (
                      <Item
                        landing={landing()}
                        onChanges={isLast(landing()) ? () => setOpened(landing().sha) : undefined}
                        place={props.place}
                      />
                    )}
                  </For>
                </ul>
              </div>
            )}
          </Match>
          <Match when={reason()}>{(text) => <Message>{text()}</Message>}</Match>
        </Switch>
      </div>
      <For each={shownChanges()} keyed={(landing) => landing.sha}>
        {(landing) => (
          <Changes
            branch={{ place: props.place, conversation: landing().from, landing: landing().sha }}
            compare={landing().compare ?? undefined}
            name={landing().title ?? landing().sha.slice(0, 7)}
            onClose={() => setOpened(undefined)}
          />
        )}
      </For>
    </div>
  )
}

function Item(props: { landing: Landing; place: string; onChanges: (() => void) | undefined }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const now = useNow(60_000)
  const more = () => props.landing.commits - props.landing.subjects.length
  return (
    <li class="border-b py-5 first:pt-0 last:border-b-0" data-landing={props.landing.sha}>
      <h2 class="text-[0.9375rem] font-semibold">
        {props.landing.title ?? props.landing.sha.slice(0, 7)}
      </h2>
      <p class="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[0.6875rem] max-md:text-[0.75rem] text-muted-foreground">
        <CommitCount
          count={props.landing.commits}
          href={props.landing.compare ?? undefined}
          name={`landing ${props.landing.sha.slice(0, 7)}`}
        />
        <span>{props.landing.sha.slice(0, 7)}</span>
        <span title={new Date(props.landing.at).toLocaleString()}>
          {formatAgo(props.landing.at, now(), { ago: true })}
        </span>
        <span>
          {props.landing.pushed
            ? `pushed to ${props.landing.pushed}`
            : `on ${props.landing.target}, not pushed`}
        </span>
      </p>
      <Show when={props.landing.summary}>
        {(summary) => (
          <p class="mt-3 text-[0.8125rem] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {summary()}
          </p>
        )}
      </Show>
      <ul class="mt-3 text-[0.8125rem]">
        <For each={props.landing.subjects}>
          {(subject) => <li class="py-0.5 [overflow-wrap:anywhere]">{subject}</li>}
        </For>
      </ul>
      <Show when={more() > 0}>
        <p class="text-[0.75rem] text-muted-foreground">and {plural(more(), 'more commit')}</p>
      </Show>
      <ul class="mt-3 font-mono text-[0.6875rem] max-md:text-[0.75rem] text-muted-foreground">
        <For each={props.landing.paths}>
          {(path) => <li class="py-px [overflow-wrap:anywhere]">{path}</li>}
        </For>
      </ul>
      <Show when={props.landing.paths.length === mostPaths}>
        <p class="text-[0.75rem] text-muted-foreground">
          Only the first {mostPaths} files are listed
        </p>
      </Show>
      <div class="mt-3 flex gap-2">
        <Show when={props.onChanges}>
          {(show) => (
            <Button class="max-md:min-h-11" onClick={() => show()()} size="sm" variant="outline">
              Changes
            </Button>
          )}
        </Show>
        <Button
          class="max-md:min-h-11"
          onClick={() =>
            nav()?.open({
              page: 'agent',
              lane: chatLane(`ultimate:${props.place}`, props.landing.from),
            })
          }
          size="sm"
          variant="outline"
        >
          Open its chat
        </Button>
      </div>
    </li>
  )
}
