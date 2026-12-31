import { ChevronRight } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { api, cn, formatAgo, ROOT, useNow } from '@/sdk/solid'
import { LeadMark, whyFailed } from '../cockpit/ui.solid.tsx'
import { ClosedLanesAction } from '../cockpit-lane/refs.ts'
import type { ClosedLane } from '../cockpit-lane/refs.ts'
import {
  closedAgain,
  ReopenButton,
  ReopenNote,
  reopenings,
  useCloses,
  useReopenings,
} from '../cockpit-lane/ui.solid.tsx'
import { joined, through, twist } from './fold.solid.tsx'
import { useOpened } from './opened.web.ts'

type Closed = (typeof ClosedLanesAction)['result']

const small = 'text-[11px] text-muted-foreground max-md:text-[12px]'
const under = '-mt-0.5 pb-1.5 pl-7 text-[11px] max-md:text-[12px]'

type Shown = {
  place: string
  open: string
  onReopened: (lane: string, place: string) => void
}

function ClosedRow(
  props: Pick<Shown, 'place' | 'onReopened'> & { lane: ClosedLane; twin: boolean },
) {
  const now = useNow(60_000)
  const reopening = useReopenings()
  return (
    <li
      class={cn(
        joined,
        'pr-2 pl-4 before:h-[25px] max-md:before:h-7',
        through,
        'last:after:hidden',
      )}
    >
      <div class="flex min-h-[46px] items-center gap-2.5 max-md:min-h-[52px]">
        <LeadMark class="size-4.5 shrink-0" lead={props.lane.lead} />
        <span class="min-w-0 flex-1">
          <b class="block truncate font-[550]" title={props.lane.name}>
            {props.lane.name}
          </b>
          <span class={cn('block truncate', small)}>
            {props.twin && `${props.lane.host} · `}
            {formatAgo(props.lane.at, now(), { ago: true })}
          </span>
        </span>
        <Show when={props.lane.reason === null}>
          <ReopenButton
            class="shrink-0 px-2 text-[12px] md:h-7"
            lane={{ ...props.lane, place: props.place }}
            onOpened={props.onReopened}
          />
        </Show>
      </div>
      <Show
        when={props.lane.reason === null}
        fallback={
          <p class={cn(under, 'wrap-anywhere text-muted-foreground')}>{props.lane.reason}</p>
        }
      >
        <Show when={props.lane.mail && !reopening(props.lane.record)}>
          <p class={cn(under, 'text-muted-foreground')}>It may act on its unread mail.</p>
        </Show>
        <ReopenNote class={under} record={props.lane.record} />
      </Show>
    </li>
  )
}

function ClosedList(props: Shown) {
  const [read, setRead] = createSignal<{ data?: Closed; failed?: string }>({})
  const open = createMemo(() => props.open)
  createEffect(
    () => ({ place: props.place, open: open() }),
    ({ place }) => {
      let isOver = false
      const look = async () => {
        const before = reopenings.get()
        try {
          const data = await api.action(ClosedLanesAction, { place }, { conversationId: ROOT })
          if (isOver) return
          setRead({ data })
          closedAgain(before, data.lanes)
        } catch (error) {
          if (!isOver) setRead(({ data }) => ({ data, failed: whyFailed(error) }))
        }
      }
      void look()
      return () => {
        isOver = true
      }
    },
  )
  const reopening = useReopenings()
  const lanes = createMemo(() =>
    read().data?.lanes.filter(({ record }) => reopening(record)?.state !== 'opened'),
  )
  const twin = (lane: ClosedLane) =>
    !!lanes()?.some((other) => other.name === lane.name && other.host !== lane.host)
  const Note = (note: { children: string }) => <p class={cn('py-1 pl-4', small)}>{note.children}</p>
  return (
    <div class="ml-[18px]">
      <ul>
        <For each={lanes()} keyed={(lane) => lane.record}>
          {(lane) => (
            <ClosedRow
              lane={lane()}
              onReopened={props.onReopened}
              place={props.place}
              twin={twin(lane())}
            />
          )}
        </For>
      </ul>
      <Show when={read().failed}>{(reason) => <Note>{reason()}</Note>}</Show>
      <Show when={!read().data && !read().failed}>
        <Note>Reading the closed lanes</Note>
      </Show>
      <Show when={read().data?.unread.length}>
        <Note>{`${read().data!.unread.join(' and ')} did not answer.`}</Note>
      </Show>
      <Show when={read().data && !read().data!.unread.length && !lanes()?.length}>
        <Note>No closed lanes</Note>
      </Show>
    </div>
  )
}

export function ClosedLanes(props: Shown) {
  const [opened, setOpened] = useOpened(() => `${props.place}/closed`)
  const shown = () => opened() ?? false
  const closes = useCloses()
  return (
    <Show when={closes()}>
      <Collapsible bind={[shown, setOpened]}>
        <CollapsibleTrigger class={cn(twist, 'h-8 gap-[7px] pr-2 pl-3')}>
          <ChevronRight class="size-3 group-data-open/fold:rotate-90" />
          Closed
        </CollapsibleTrigger>
        <CollapsibleContent>
          <Show keyed when={shown() && props.place}>
            <ClosedList onReopened={props.onReopened} open={props.open} place={props.place} />
          </Show>
        </CollapsibleContent>
      </Collapsible>
    </Show>
  )
}
