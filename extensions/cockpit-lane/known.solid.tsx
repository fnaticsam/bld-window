import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js'
import type { Accessor } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import {
  ConversationScope,
  errorMessage,
  formatAgo,
  keepLast,
  ROOT,
  useAction,
  useNow,
} from '@/sdk/solid'
import { foreignConversation } from '../../lib/ids.shared.ts'
import type { ActionRef } from '../../shared/extension-api.ts'
import { openWork } from './doing.web.ts'
import type { WorkRead } from './doing.web.ts'
import { JobsAction, MemoryAction } from './refs.ts'
import type { Job, Memory } from './refs.ts'
import { Section } from './section.solid.tsx'

const groups = [
  ['decision', 'Decisions'],
  ['fact', 'Facts'],
  ['lesson', 'Lessons'],
  ['archive', 'Archived'],
] as const

const small = 'text-[0.75rem] text-muted-foreground'

function Reading<T extends { state: 'known'; unread: number }>(props: {
  action: ActionRef<{ place: string }, T | { state: 'unavailable'; reason: string }>
  place: string
  children: (known: Accessor<T>) => JSX.Element
}) {
  const read = useAction(
    untrack(() => props.action),
    () => ({ place: props.place }),
    {
      conversation: ROOT,
      onError: keepLast,
    },
  )
  onSettled(() => void read.refetch())
  const known = createMemo((last?: T): T | undefined => {
    const data = read.data()
    return data?.state === 'known' ? data : last
  })
  const problem = () => {
    if (read.error()) return errorMessage(read.error())
    const data = read.data()
    return data?.state === 'unavailable' ? data.reason : undefined
  }
  return (
    <div data-not-kept>
      <Show when={problem()}>
        {(reason) => (
          <div class="mb-3" role="alert">
            <p class="wrap-anywhere">
              {known() ? 'Last known. ' : ''}
              {reason()}
            </p>
            <Button
              class="mt-2 max-md:min-h-11"
              disabled={read.loading()}
              onClick={() => void read.refetch()}
              size="sm"
              variant="outline"
            >
              Try again
            </Button>
          </div>
        )}
      </Show>
      <Show
        when={known()}
        fallback={
          <Show when={!problem()}>
            <p class="text-muted-foreground">Reading</p>
          </Show>
        }
      >
        {(shown) => (
          <>
            {props.children(shown)}
            <Show when={shown().unread}>
              {(count) => <p class={`mt-3 ${small}`}>{count()} more could not be read here.</p>}
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}

function MemoryRow(props: { item: Memory; now: number }) {
  const [open, setOpen] = createSignal(false)
  return (
    <li class="border-t">
      <Button
        aria-expanded={open() ? 'true' : 'false'}
        class="flex min-h-11 w-full items-start gap-2.5 px-1.5 py-2.5 text-left text-[length:inherit] leading-[inherit] font-normal whitespace-normal hover:bg-foreground/5"
        onClick={() => setOpen((shown) => !shown)}
        size={null}
        variant={null}
      >
        <span class="min-w-0 flex-1 wrap-anywhere">{props.item.line}</span>
        <span class={`shrink-0 tabular-nums ${small}`}>
          {formatAgo(props.item.updated, props.now)}
        </span>
      </Button>
      <Show when={open()}>
        <div class="px-1.5 pb-3 wrap-anywhere text-muted-foreground">
          <Markdown text={props.item.body} without={['img']} />
        </div>
      </Show>
    </li>
  )
}

function MemoryList(props: { memories: Memory[] }) {
  const [filter, setFilter] = createSignal('')
  const now = useNow(60_000)
  const matches = createMemo(() => {
    const needle = filter().trim().toLowerCase()
    return props.memories.filter(({ slug, line, body }) =>
      [slug, line, body].some((text) => text.toLowerCase().includes(needle)),
    )
  })
  return (
    <Show when={props.memories.length} fallback={<p>It has not saved anything yet.</p>}>
      <Input
        aria-label="Filter memory"
        class="h-9 font-sans text-[0.8125rem] max-md:h-11 max-md:text-base"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !filter() || event.isComposing) return
          event.preventDefault()
          event.stopPropagation()
          setFilter('')
        }}
        onValueChange={setFilter}
        placeholder="Filter"
        value={filter()}
      />
      <Show
        when={matches().length}
        fallback={<p class="mt-4 text-muted-foreground">Nothing matches</p>}
      >
        <For each={groups}>
          {([kind, title]) => {
            const items = () => matches().filter((item) => item.kind === kind)
            return (
              <Show when={items().length}>
                <Section title={title}>
                  <ul>
                    <For each={items()} keyed={({ slug }) => slug}>
                      {(item) => <MemoryRow item={item()} now={now()} />}
                    </For>
                  </ul>
                </Section>
              </Show>
            )
          }}
        </For>
      </Show>
    </Show>
  )
}

export const Memories = (props: { place: string }) => (
  <ConversationScope value={foreignConversation}>
    <Reading action={MemoryAction} place={props.place}>
      {(known) => <MemoryList memories={known().memories} />}
    </Reading>
  </ConversationScope>
)

const day = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

function JobRow(props: { job: Job; held: boolean }) {
  const next = () => {
    const { state, nextAt } = props.job
    if (state === 'paused') return 'Paused'
    if (state === 'over') return props.job.lastAt === null ? 'Over, never ran' : 'Over'
    if (nextAt === null) return undefined
    return `${props.held ? 'Due' : 'Next'} ${day.format(nextAt)}`
  }
  const last = () =>
    props.job.lastAt === null ? undefined : `Last ${day.format(props.job.lastAt)}`
  return (
    <li class="border-t py-2.5 first:border-t-0">
      <p class="font-[550] wrap-anywhere">{props.job.name}</p>
      <p class="wrap-anywhere text-muted-foreground">{props.job.trigger}</p>
      <p class={small}>{[next(), last()].filter(Boolean).join(' · ') || 'Has not run yet'}</p>
    </li>
  )
}

export function Jobs(props: { place: string; work: WorkRead }) {
  const isHeld = () => !!openWork(props.work)?.paused
  return (
    <Reading action={JobsAction} place={props.place}>
      {(known) => (
        <Show when={known().jobs.length} fallback={<p>Nothing is scheduled.</p>}>
          <Show when={isHeld()}>
            <p class="text-muted-foreground">No job starts until you press Play.</p>
          </Show>
          <ul>
            <For each={known().jobs} keyed={({ id }) => id}>
              {(job) => <JobRow held={isHeld()} job={job()} />}
            </For>
          </ul>
        </Show>
      )}
    </Reading>
  )
}
