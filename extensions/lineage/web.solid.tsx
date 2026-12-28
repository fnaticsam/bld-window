import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Search, Trash2 } from '@lucide/solid'
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.solid.tsx'
import {
  api,
  cn,
  defineWebExtension,
  errorMessage,
  events,
  formatAgo,
  notify,
  provide,
  ROOT,
  showSurface,
  switchConversation,
  TranscriptMark,
  TranscriptMarks,
  useDocOf,
  useNow,
  useUiState,
  writingAs,
} from '@/sdk/solid'
import { parseConversationId, parseEntryId } from '../../lib/ids.shared.ts'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { ForkedHere, ForkMarker, forkPoints } from './fork.solid.tsx'
import { MemoryCall, RememberCall } from './calls.solid.tsx'
import { ForgetAction, MemoryDoc } from './refs.ts'
import type { MemoryItem } from './refs.ts'
import { Branched, HandoffReset, Note } from './rows.solid.tsx'
import { MEMORY_FOCUS, MEMORY_SECTION } from './ui.solid.tsx'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'

function MemorySource(props: { source: string; slug: string }) {
  const parsed = createMemo(() => {
    const [conversation, entry] = props.source.slice(1).split('/')
    return {
      conversation: parseConversationId(Number(conversation)),
      entry: entry === undefined ? undefined : parseEntryId(Number(entry)),
    }
  })
  return (
    <p class="mt-1 flex min-w-0 items-center gap-1 font-mono text-[0.6563rem] text-muted-foreground/70">
      <span class="shrink-0">learned in</span>
      <Button
        aria-label={`Open source ${props.source} for memory ${props.slug}`}
        class="flex min-w-0 shrink items-center rounded-sm px-0.5 text-[0.6875rem] font-normal text-foreground hover:bg-accent"
        data-memory-source={props.source}
        onClick={() => {
          const { conversation, entry } = parsed()
          if (entry !== undefined) events.emit('messages:open', { conversation, entry })
          showSurface('agent')
          switchConversation(conversation)
        }}
        size={null}
        title={`Open ${props.source}`}
        variant={null}
      >
        <ConversationRef class="gap-1" id={parsed().conversation} />
        <Show when={parsed().entry !== undefined}>
          <span class="shrink-0 text-muted-foreground/70">/{parsed().entry}</span>
        </Show>
      </Button>
    </p>
  )
}

function MemoryRow(props: { slug: string; item: MemoryItem; now: number }) {
  const [open, setOpen] = createSignal(false)
  const [requestedMemorySlug, consumeMemoryFocusRequest] = useUiState<string | null>(
    MEMORY_FOCUS,
    null,
  )
  let row: HTMLLIElement | undefined
  createEffect(
    () => requestedMemorySlug() === props.slug,
    (requested) => {
      if (!requested) return
      setOpen(true)
      row?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      writingAs('app', () => consumeMemoryFocusRequest(null))
    },
  )
  return (
    <li class="group/memory relative min-w-0 hover:bg-muted/40" data-memory={props.slug} ref={row}>
      <div class="flex min-w-0 items-start">
        <Button
          aria-expanded={open() ? 'true' : 'false'}
          aria-label={`Show memory ${props.slug}`}
          class="flex min-w-0 flex-1 shrink flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left font-normal whitespace-normal outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => setOpen((current) => !current)}
          size={null}
          title={open() ? 'Show less' : 'Show the memory'}
          variant={null}
        >
          <span class="flex w-full min-w-0 items-baseline gap-2">
            <span
              class={cn(
                'size-1.5 shrink-0 self-start mt-1.5 rounded-full',
                kindDots[props.item.kind],
              )}
            >
              <span class="sr-only">{props.item.kind}</span>
            </span>
            <span
              class={cn(
                'min-w-0 flex-1 text-[0.8125rem] leading-snug break-words',
                !open() && 'line-clamp-2',
              )}
            >
              {props.item.line}
            </span>
            <span
              class="shrink-0 text-[0.7188rem] text-muted-foreground tabular-nums group-focus-within/memory:invisible group-hover/memory:invisible pointer-coarse:mr-6 pointer-coarse:group-focus-within/memory:visible pointer-coarse:group-hover/memory:visible"
              title={new Date(props.item.updated).toLocaleString()}
            >
              {formatAgo(props.item.updated, props.now)}
            </span>
          </span>
        </Button>
        <Tooltip delay={400}>
          <TooltipTrigger
            aria-label={`Forget ${props.slug}`}
            class="invisible absolute top-1 right-1 flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground/70 outline-none group-focus-within/memory:visible group-hover/memory:visible pointer-coarse:visible hover:bg-muted hover:text-error focus-visible:ring-1 focus-visible:ring-ring data-pending:opacity-50"
            onClick={() =>
              api.action(ForgetAction, { slug: props.slug }).catch((error: unknown) => {
                notify({ level: 'error', message: errorMessage(error) })
              })
            }
            render={(trigger) => (
              <Button {...trigger} size={null} variant={null}>
                <Trash2 class="size-3.5" />
              </Button>
            )}
          />
          <TooltipContent class="font-mono text-[0.6875rem]" side="left">
            Forget this memory
          </TooltipContent>
        </Tooltip>
      </div>
      <Show when={open()}>
        <div class="min-w-0 pr-3 pb-3 pl-6 [overflow-wrap:anywhere]">
          <div class="min-w-0 max-w-prose text-[0.8125rem] leading-relaxed text-muted-foreground">
            <Markdown text={props.item.body} />
          </div>
          <p class="mt-2 font-mono text-[0.6875rem] text-muted-foreground">{props.slug}</p>
          <Show when={props.item.source}>
            {(source) => <MemorySource slug={props.slug} source={source()} />}
          </Show>
        </div>
      </Show>
    </li>
  )
}

const kindSections = [
  ['decision', 'Decisions'],
  ['fact', 'Facts'],
  ['lesson', 'Lessons'],
  ['archive', 'Archived'],
] as const

const kindDots: Record<MemoryItem['kind'], string> = {
  decision: 'bg-brand',
  fact: 'bg-muted-foreground/60',
  lesson: 'bg-amber-500',
  archive: 'bg-muted-foreground/30',
}

export function MemorySummary() {
  const memory = useDocOf(() => ROOT, MemoryDoc)
  const count = () => Object.keys(memory()?.memories ?? {}).length
  return <>{count() === 1 ? '1 memory' : `${count()} memories`}</>
}

const chip = 'h-8 shrink-0 rounded-md px-2 font-sans text-xs font-medium max-[380px]:px-1'

export function MemorySection() {
  const [filter, setFilter] = createSignal('')
  const [kind, setKind] = createSignal<MemoryItem['kind'] | 'all'>('all')
  const [focus] = useUiState<string | null>(MEMORY_FOCUS, null)
  createEffect(focus, (slug) => {
    if (slug) {
      setFilter('')
      setKind('all')
    }
  })
  const needle = createMemo(() => filter().trim().toLowerCase())
  const memory = useDocOf(() => ROOT, MemoryDoc)
  const memories = () => memory()?.memories
  const item = (slug: string) => memories()![slug]
  const now = useNow(60_000)
  const slugs = createMemo(() =>
    Object.keys(memories() ?? {}).toSorted(
      (a, b) => item(b).updated - item(a).updated || a.localeCompare(b),
    ),
  )
  const matches = createMemo(() =>
    slugs().filter(
      (slug) =>
        !needle() ||
        [slug, item(slug).line, item(slug).body].some((text) =>
          text.toLowerCase().includes(needle()),
        ),
    ),
  )
  const shown = createMemo(() =>
    matches().filter((slug) => kind() === 'all' || item(slug).kind === kind()),
  )
  return (
    <div class="px-3" data-lineage-memory>
      <Show
        when={slugs().length}
        fallback={
          <p class="text-sm text-muted-foreground">No memories yet. Only @ultimate writes here.</p>
        }
      >
        <div class="flex flex-wrap items-center gap-2 pb-3">
          <label class="flex h-8 min-w-32 flex-1 items-center gap-1.5 rounded-md border border-border bg-background px-2 focus-within:border-ring">
            <Search class="size-3.5 shrink-0 text-muted-foreground" />
            <Input
              aria-label="Filter memories"
              class="h-auto w-auto min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-[0.8125rem] outline-none focus-visible:ring-0"
              onKeyDown={(event) => {
                if (event.key === 'Escape' && filter() && !event.isComposing) {
                  event.preventDefault()
                  event.stopPropagation()
                  setFilter('')
                }
              }}
              onValueChange={setFilter}
              placeholder="Search memories"
              value={filter()}
            />
          </label>
          <SegmentedControl
            aria-label="Memory categories"
            bind={[kind, setKind]}
            class="max-w-full overflow-x-auto border-none p-0.5"
          >
            <SegmentedControlItem class={chip} value="all">
              All
            </SegmentedControlItem>
            <For each={kindSections}>
              {([key, title]) => (
                <SegmentedControlItem class={chip} value={key}>
                  <span class={cn('size-1.5 rounded-full', kindDots[key])} />
                  {title}
                  <span class="tabular-nums max-[720px]:sr-only">
                    {matches().filter((slug) => item(slug).kind === key).length}
                  </span>
                </SegmentedControlItem>
              )}
            </For>
          </SegmentedControl>
        </div>
        <Show
          when={shown().length}
          fallback={
            <p class="py-6 text-center text-sm text-muted-foreground">No matching memories</p>
          }
        >
          <ul class="-mx-2 flex flex-col divide-y divide-border/50">
            <For each={shown()}>
              {(slug) => <MemoryRow item={item(slug)} now={now()} slug={slug} />}
            </For>
          </ul>
        </Show>
      </Show>
    </div>
  )
}

export default defineWebExtension({
  tools: { memory: MemoryCall, remember: RememberCall },
  entries: {
    'lineage.branched': Branched,
    'lineage.note': Note,
    'pi.reset': HandoffReset,
    'lineage.woken': () => null,
  },
  slots: { 'transcript.start': [ForkMarker] },
  provides: [
    provide(TranscriptMarks, forkPoints),
    provide(TranscriptMark, ForkedHere),
    settingsSection({
      id: MEMORY_SECTION,
      title: 'Memory',
      order: 5,
      summary: MemorySummary,
      body: MemorySection,
    }),
  ],
  commands: [
    {
      id: 'lineage.memory',
      title: 'Memory…',
      opens: true,
      run: () => openSettings(MEMORY_SECTION),
    },
  ],
})
