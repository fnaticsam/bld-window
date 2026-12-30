import type { EntryRecord } from '@earendil-works/pi-durable'
import { ArrowDown } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { cn } from 'cn'
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js'
import type { ComponentProps } from 'solid-js'
import { parse } from '@/components/markdown/parse.ts'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  ConversationScope,
  createTranscriptFrame,
  ForeignParts,
  Transcript as TranscriptScope,
} from '../sdk/hooks.ts'
import { keepAcrossReload, takeFromLastPage } from '../sdk/resume.ts'
import { foreignConversation } from '../../../lib/ids.shared.ts'
import { nextTurn } from '../../../lib/timers.shared.ts'
import type { Cancel } from '../../../lib/timers.shared.ts'
import { isOpenIn, openIn } from './compact.ts'
import type { WorkRun } from './compact.ts'
import { EntryView } from './entry.solid.tsx'
import { follow } from './follow.ts'
import type { Follow } from './follow.ts'
import { keepInPlace } from './keep-in-place.ts'
import type { InPlace, Reading } from './keep-in-place.ts'
import { column } from './layout.ts'
import { itemKey, TypingRow, useWorkRows, WorkRow } from './transcript-folds.solid.tsx'
import type { Row } from './transcript-folds.solid.tsx'

const nothingLive = {}
const cardsThatOnlyShow = new Set(['bash', 'read', 'edit', 'write'])
const mostPagesToLastPlace = 8
const rowsPerPaint = 6
const sameNameWithoutRenderer = (name: string) => `${name}\u200b`

type Tree = { type: string; tagName?: string; children?: unknown[]; position?: unknown }

function imageOffsets(nodes: readonly unknown[]): (number | undefined)[] {
  return (nodes as Tree[]).flatMap((node) =>
    node.tagName === 'img'
      ? [(node.position as { start?: { offset?: number } } | undefined)?.start?.offset]
      : imageOffsets(node.children ?? []),
  )
}

export function picturesAsLinks(markdown: string): string {
  if (!/!\[|<img/i.test(markdown)) return markdown
  const offsets = imageOffsets(parse(markdown).nodes)
  if (!offsets.length) return markdown
  const marks = new Set(offsets.filter((at) => at !== undefined && markdown[at] === '!'))
  const linked = marks.size
    ? [...markdown.matchAll(/!(?=\[)/g)].reduceRight(
        (text, { index }) =>
          marks.has(index) ? text.slice(0, index) + text.slice(index + 1) : text,
        markdown,
      )
    : markdown.replace(/<(?=img)/gi, '&lt;')
  return linked === markdown ? markdown.replaceAll('![', '!\\[') : picturesAsLinks(linked)
}

function afterPaint(fn: () => void): Cancel {
  let cancelTurn: Cancel | undefined
  const frame = requestAnimationFrame(() => (cancelTurn = nextTurn(fn)))
  return () => {
    cancelAnimationFrame(frame)
    cancelTurn?.()
  }
}

function deep(value: unknown): unknown {
  if (typeof value === 'string') return picturesAsLinks(value)
  if (Array.isArray(value)) return value.map(deep)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deep(item)]))
}

function inertBlock(block: Record<string, unknown>) {
  if (block.type !== 'toolCall') return deep(block)
  return cardsThatOnlyShow.has(String(block.name))
    ? block
    : { ...(deep(block) as object), name: sameNameWithoutRenderer(String(block.name)) }
}

function inertMessage(message: NonNullable<EntryRecord['model']>[number]) {
  if (message.role === 'toolResult')
    return cardsThatOnlyShow.has(message.toolName)
      ? message
      : { ...message, toolName: sameNameWithoutRenderer(message.toolName) }
  const { content } = message
  return {
    ...message,
    content:
      typeof content === 'string'
        ? picturesAsLinks(content)
        : content.map((block) => inertBlock(block as unknown as Record<string, unknown>)),
  }
}

const lastEntryOf = (row: Row) =>
  'work' in row ? row.work.at(-1)?.entry.id : 'entry' in row ? row.entry.id : undefined

const inertEntries = new WeakMap<EntryRecord, EntryRecord>()
function inert(entry: EntryRecord) {
  const known = inertEntries.get(entry)
  if (known) return known
  const made = {
    ...entry,
    ...(entry.model ? { model: entry.model.map(inertMessage) } : {}),
  } as EntryRecord
  inertEntries.set(entry, made)
  return made
}

export function EntriesTranscript(props: {
  entries: readonly EntryRecord[]
  busy: boolean
  isHeld?: boolean
  place?: string
  earlier?: { from: number; load?: () => void }
  before?: JSX.Element
  after?: JSX.Element
  workers?: JSX.Element
  parts?: ComponentProps<typeof ForeignParts>['value']
}) {
  const parts = untrack(() => props.parts ?? null)
  const actions = parts ? undefined : false
  const entries = createMemo(() => props.entries.map(inert))
  const transcript = createTranscriptFrame(entries)
  const { results, slots, running, rows } = useWorkRows({
    id: () => foreignConversation,
    entries,
    busy: () => props.busy && !props.isHeld,
    live: () => nothingLive,
    saysBetweenSteps: true,
  })
  const [opened, setOpened] = createSignal<ReadonlySet<string>>(new Set())
  const [atEnd, setAtEnd] = createSignal(true)
  let scroll!: HTMLDivElement
  let content!: HTMLDivElement
  let following: Follow | undefined
  let holding: InPlace | undefined
  let shownHeight = 0
  const place = untrack(() => props.place && `chat:${props.place}`)
  let reading = place ? (takeFromLastPage(place) as Reading | undefined) : undefined
  let pagesToLastPlace = mostPagesToLastPlace
  const [drawn, setDrawn] = createSignal(reading ? Infinity : rowsPerPaint)
  const drawnRows = createMemo(() => rows().slice(-drawn()))
  createEffect(
    () => ({ drawn: drawn(), count: rows().length }),
    ({ drawn: now, count }) => {
      if (count === 0 || now === Infinity) return undefined
      const next = now + rowsPerPaint
      return afterPaint(() => setDrawn(next < count ? next : Infinity))
    },
  )
  onSettled(() => {
    const controller = follow(scroll, content, () => {
      setAtEnd(controller.atBottom())
      transcript.setAtBottom(controller.atBottom())
    })
    following = controller
    const holder = keepInPlace(scroll, content, controller)
    holding = holder
    const release =
      place &&
      keepAcrossReload(place, () =>
        reading && controller.following() ? reading : holder.reading(),
      )
    const resized = new ResizeObserver(() => (shownHeight = scroll.scrollHeight))
    resized.observe(content)
    transcript.mount({ scroll, content })
    return () => {
      if (release) release()
      resized.disconnect()
      holder.dispose()
      controller.dispose()
    }
  })
  createEffect(
    () => entries()[0]?.id,
    (first, previous) => {
      const earlierLoaded = first !== undefined && previous !== undefined && first < previous
      if (earlierLoaded && following && !following.following())
        following.place(scroll.scrollTop + scroll.scrollHeight - shownHeight)
      shownHeight = scroll.scrollHeight
    },
  )
  const [settled, setSettled] = createSignal(false)
  onSettled(() => {
    setSettled(true)
  })
  createEffect(
    () => ({ isReady: settled() && rows().length > 0, earlier: props.earlier }),
    ({ isReady, earlier }) => {
      if (!reading || !isReady || !following || !holding) return
      if (following.following() && earlier && earlier.from > reading.through) {
        if (earlier.load && pagesToLastPlace-- > 0) earlier.load()
        return
      }
      const last = reading
      reading = undefined
      if (following.following()) holding.goTo(last)
    },
  )
  const open = (run: WorkRun, value: boolean) => setOpened((keys) => openIn(keys, run, value))
  const latestRun = createMemo(() => {
    const row = rows().at(-1)
    return row && 'work' in row ? row : undefined
  })
  const RowView = (row: { row: Row; last: boolean }) => (
    <Show
      when={'work' in row.row ? row.row : undefined}
      fallback={
        <Show when={'entry' in row.row ? row.row : undefined}>
          {(part) => (
            <EntryView
              actions={actions}
              blocks={part().blocks}
              busy={props.busy}
              entry={part().entry}
              results={results()}
              slots={slots()}
            />
          )}
        </Show>
      }
    >
      {(run) => (
        <WorkRow
          actions={actions}
          busy={props.busy}
          conversationId={undefined}
          isLiveBelow
          onOpenChange={(value) => open(run(), value)}
          open={isOpenIn(opened(), run())}
          prompt={run().prompt}
          results={results()}
          run={run()}
          runKey={run().key}
          slots={slots()}
          working={row.last && running()}
        />
      )}
    </Show>
  )
  return (
    <ConversationScope value={foreignConversation}>
      <ForeignParts value={parts}>
        <TranscriptScope value={transcript.frame}>
          <div class="relative min-h-0 flex-1 overflow-y-hidden" role="log">
            <div class="h-full w-full overflow-y-auto [overflow-anchor:none]" ref={scroll}>
              <div
                class={cn(column(), 'flex flex-col gap-3 pt-6 pb-10')}
                data-ui="transcript"
                ref={content}
              >
                {props.before}
                <For each={drawnRows()} keyed={itemKey}>
                  {(item, index) => (
                    <div class="empty-row" data-through={lastEntryOf(item())}>
                      <RowView last={index() === drawnRows().length - 1} row={item()} />
                    </div>
                  )}
                </For>
                <Show when={running()}>
                  <TypingRow
                    entries={entries()}
                    loadedFrom={props.earlier?.from ?? Infinity}
                    onOpenChange={latestRun() && ((value) => open(latestRun()!, value))}
                    open={!!latestRun() && isOpenIn(opened(), latestRun()!)}
                    results={results()}
                    workers={props.workers}
                  />
                </Show>
                {props.after}
              </div>
            </div>
            <Show when={!atEnd()}>
              <Button
                aria-label="Scroll to bottom"
                class="absolute bottom-3 left-1/2 size-7 -translate-x-1/2 rounded-full bg-popover shadow-md pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
                onClick={() => following?.toBottom()}
                size="icon"
                variant="outline"
              >
                <ArrowDown aria-hidden="true" class="size-3.5" />
              </Button>
            </Show>
          </div>
        </TranscriptScope>
      </ForeignParts>
    </ConversationScope>
  )
}
