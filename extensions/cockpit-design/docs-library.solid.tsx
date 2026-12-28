import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, mapArray, onCleanup, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { errorMessage, ROOT, useAction, useShortcut } from '@/sdk/solid'
import { keepLast } from '../../lib/errors.shared.ts'
import { debounce } from '../../lib/timers.shared.ts'
import { asOf, useOldSince } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import {
  AfterPaint,
  Age,
  Folded,
  LinkButton,
  Loading,
  useEveryMinute,
} from './docs-parts.solid.tsx'
import { atOf, inScope, scopes } from './docs-place.shared.ts'
import type { Scope } from './docs-place.shared.ts'
import { FindAction, LibraryAction, PlanAction } from './docs-refs.shared.ts'
import type { Hit, LibraryDoc } from './docs-refs.shared.ts'

const keyOf = (hit: Hit) => `${hit.path}#${hit.line}`
const longestQuery = 120

function marked(text: string, query: string) {
  const terms = query.split(/\s+/).map((term) => term.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return text
    .split(new RegExp(`(${terms.join('|')})`, 'iu'))
    .map((part, index) => (index % 2 ? <mark>{part}</mark> : part))
}

export function Library(props: {
  place: string
  open: (page: Page) => void
  children: JSX.Element
}) {
  const read = useAction(LibraryAction, () => ({ place: props.place }), useEveryMinute())
  const plan = useAction(PlanAction, () => ({ place: props.place }), useEveryMinute())
  const isRead = () => !!(read.data() ?? read.error()) && !!(plan.data() ?? plan.error())
  const [scope, setScope] = createSignal<Scope>('All')
  const [draft, setDraft] = createSignal('')
  const [settled, setSettled] = createSignal('')
  const [highlight, setHighlight] = createSignal<string | null>(null)
  const query = createMemo(() => draft().trim())
  let typed = ''
  const submit = debounce(150, () => setSettled(typed))
  onCleanup(submit.cancel)
  let input: HTMLInputElement | undefined
  useShortcut('/', () => input?.focus(), { description: 'Search documents' })

  const edit = (value: string) => {
    setDraft(value)
    typed = value.trim()
    setHighlight(null)
    submit()
  }
  const cancel = () => {
    edit('')
    setScope('All')
  }

  const wanted = createMemo(() =>
    query() && query() === settled()
      ? [{ place: props.place, query: query(), scope: scope() }]
      : [],
  )
  const searches = mapArray(wanted, (args) =>
    useAction(FindAction, args, { conversation: ROOT, onError: keepLast }),
  )
  const search = () => searches()[0]
  const found = () => ((data) => (data?.state === 'read' ? data : undefined))(search()?.data())
  const problem = () => {
    const data = search()?.data()
    if (data?.state === 'unavailable') return data.reason
    const error = search()?.error()
    return error && !data ? errorMessage(error) : undefined
  }
  const hits = () => found()?.hits ?? []
  const selected = () => {
    const hit = hits().find((item) => keyOf(item) === highlight()) ?? hits()[0]
    return hit ? keyOf(hit) : null
  }

  const library = () => ((data) => (data?.state === 'read' ? data : undefined))(read.data())
  const oldSince = useOldSince(read.kept)
  const freshness = () => {
    const data = read.data()
    if (data?.state === 'unavailable') return data
    if (data) return asOf(data.freshness, oldSince())
    const error = read.error()
    return error ? { state: 'unavailable' as const, reason: errorMessage(error) } : undefined
  }
  const groups = createMemo(() => {
    const docs = library()?.value.docs.filter(({ path }) => inScope(path, scope())) ?? []
    return [...Map.groupBy(docs, ({ group }) => group)].map(([name, items], index) => ({
      name,
      items,
      open: index === 0 || scope() !== 'All',
    }))
  })

  const cards = (docs: LibraryDoc[]) => (
    <div class="docs-card">
      <For each={docs} keyed={(doc) => doc.path}>
        {(doc) => (
          <Button
            aria-label={`${doc().title} (${doc().path})`}
            class="docs-doc"
            onClick={() => props.open({ page: 'docs', path: doc().path })}
            size={null}
            variant={null}
          >
            <span class="docs-doc-name">
              {doc().title}
              {doc().archived && ' · Archived'}
            </span>
            <Show when={doc().about}>
              <span class="docs-doc-about">{doc().about}</span>
            </Show>
          </Button>
        )}
      </For>
    </div>
  )

  return (
    <>
      <Command
        autoHighlight={false}
        class="docs-find"
        filter={false}
        loop={false}
        onAction={(value) => {
          const hit = hits().find((item) => keyOf(item) === value)
          if (hit)
            props.open({
              page: 'docs',
              path: hit.path,
              at: atOf({ line: hit.line, sha: found()?.sha }),
            })
        }}
        onQueryChange={(value, details) =>
          details.reason === 'escape-key' ? cancel() : edit(value)
        }
        onValueChange={setHighlight}
        query={draft()}
        value={selected()}
      >
        <search class="docs-search">
          <span class="docs-field">
            <CommandInput
              aria-keyshortcuts="/"
              aria-label="Search documents"
              autocomplete="off"
              maxlength={longestQuery}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.isComposing) return
                event.preventDefault()
                event.stopPropagation()
                cancel()
              }}
              placeholder="Search docs"
              ref={(element) => {
                input = element
              }}
            />
            <kbd aria-hidden="true">/</kbd>
          </span>
          <Button
            class="docs-cancel"
            onClick={() => {
              cancel()
              input?.blur()
            }}
            onPointerDown={(event) => event.preventDefault()}
            size={null}
            variant={null}
          >
            Cancel
          </Button>
        </search>
        <Show when={isRead() && library()?.value.scoped}>
          <SegmentedControl<Scope>
            aria-label="Which documents"
            bind={[
              scope,
              (item) => {
                setScope(item)
                setHighlight(null)
              },
            ]}
            class="docs-chips"
          >
            <For each={scopes}>
              {(item) => (
                <SegmentedControlItem class="docs-chip" value={item}>
                  {item}
                </SegmentedControlItem>
              )}
            </For>
          </SegmentedControl>
        </Show>
        <span aria-live="polite" class="sr-only">
          {found() ? `${hits().length} ${hits().length === 1 ? 'result' : 'results'}` : ''}
        </span>
        <Show when={query()}>
          <Show when={problem()}>
            {(reason) => (
              <div class="docs-none">
                <Age
                  of={{ state: 'unavailable', reason: reason() }}
                  retry={() => search()?.refetch()}
                  what="Search"
                />
              </div>
            )}
          </Show>
          <Show when={!found() && !problem()}>
            <div class="mt-4">
              <Loading label="Searching" />
            </div>
          </Show>
          <Show when={found() && !hits().length}>
            <p class="docs-none">
              No matches.{' '}
              <LinkButton
                onClick={() => {
                  cancel()
                  input?.focus()
                }}
              >
                Clear search
              </LinkButton>
            </p>
          </Show>
        </Show>
        <CommandList
          aria-label="Search results"
          class="docs-card docs-hits"
          hidden={!hits().length}
        >
          <For each={hits()} keyed={keyOf}>
            {(hit) => (
              <CommandItem
                class="docs-hit"
                label={`${hit().title} · ${hit().heading}`}
                value={keyOf(hit())}
              >
                <span>
                  <b>{hit().title}</b>
                  {hit().heading !== hit().title && ` · ${hit().heading}`}
                  {hit().archived && ' · Archived'}
                </span>
                <span>{marked(hit().excerpt, query())}</span>
              </CommandItem>
            )}
          </For>
        </CommandList>
      </Command>
      <Show
        when={isRead()}
        fallback={
          <div class={{ hidden: !!query() }}>
            <Loading label="Loading documents" />
          </div>
        }
      >
        <div class={{ hidden: !!query() }}>
          <div class={{ hidden: scope() !== 'All' }}>{props.children}</div>
          <AfterPaint>
            <section class="docs-library">
              <h2>Documents</h2>
              <Age of={freshness()} retry={() => read.refetch()} what="Documents" />
              <Show when={library() && !groups().length}>
                <p class="docs-none">
                  {scope() === 'All'
                    ? 'No documents in this repository yet.'
                    : 'No documents in this group.'}
                </p>
              </Show>
              <Show when={library()?.value.note}>
                {(note) => <p class="docs-problem">{note()}</p>}
              </Show>
              <For each={groups()} keyed={(group) => group.name}>
                {(group) => (
                  <Show when={group().name} fallback={cards(group().items)}>
                    <Folded
                      open={group().open}
                      summary={
                        <>
                          <span class="docs-library-name">{group().name}</span>
                          <span class="docs-foot">{group().items.length}</span>
                          <ChevronRight aria-hidden="true" size={18} />
                        </>
                      }
                    >
                      {cards(group().items)}
                    </Folded>
                  </Show>
                )}
              </For>
            </section>
          </AfterPaint>
        </div>
      </Show>
    </>
  )
}
