import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { ConversationScope, errorMessage, ROOT, useAction } from '@/sdk/solid'
import { keepLast } from '../../lib/errors.shared.ts'
import { foreignConversation } from '../../lib/ids.shared.ts'
import type { Page } from '../cockpit/ui.solid.tsx'
import { dressed } from './docs-dress.web.ts'
import type { Heading } from './docs-dress.web.ts'
import { Fold, LinkButton } from './docs-parts.solid.tsx'
import { spotAt } from './docs-place.shared.ts'
import { ReadAction } from './docs-refs.shared.ts'
import type { Spot } from './docs-refs.shared.ts'
import { Waiting } from './parts.solid.tsx'

const pictures = ['img', 'picture', 'source']

function Prose(props: { text: string; onHeadings: (found: Heading[]) => void }) {
  let root!: HTMLDivElement
  onSettled(() => {
    props.onHeadings(dressed(root))
  })
  return (
    <div ref={root}>
      <ConversationScope value={foreignConversation}>
        <Markdown text={props.text} without={pictures} />
      </ConversationScope>
    </div>
  )
}

function Continue(props: { load: () => void }) {
  let button!: HTMLButtonElement
  onSettled(() => {
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) props.load()
      },
      { rootMargin: '600px' },
    )
    seen.observe(button)
    return () => seen.disconnect()
  })
  return (
    <Button
      class="docs-more-button"
      onClick={() => props.load()}
      ref={button}
      size={null}
      variant={null}
    >
      Continue
    </Button>
  )
}

function useDocument(args: () => Spot & { place: string }) {
  const own = location.hostname
  const read = useAction(ReadAction, () => ({ ...args(), own }), {
    conversation: ROOT,
    onError: keepLast,
  })
  const page = createMemo(() => {
    const data = read.data()
    return data?.state === 'read' ? data : undefined
  })
  return { read, page }
}

function Part(props: {
  place: string
  spot: Spot
  index: number
  onHeadings: (index: number, found: Heading[]) => void
  restart: () => void
}) {
  const { read, page } = useDocument(() => ({ place: props.place, ...props.spot }))
  const problem = () => {
    const data = read.data()
    if (data?.state === 'unavailable') return data
    const error = read.error()
    return error ? { reason: errorMessage(error), moved: undefined } : undefined
  }
  const [more, setMore] = createSignal(false)
  const next = createMemo(() => {
    const found = page()
    return found?.next ? { path: found.path, sha: found.sha, ...found.next } : undefined
  })
  return (
    <>
      <Show keyed when={page()?.markdown}>
        {(text) => (
          <Show
            when={page()?.plain}
            fallback={
              <Prose onHeadings={(found) => props.onHeadings(props.index, found)} text={text} />
            }
          >
            {(reason) => (
              <>
                <p class="docs-problem">{reason()}</p>
                <pre class="docs-plain">{text}</pre>
              </>
            )}
          </Show>
        )}
      </Show>
      <Show when={problem()}>
        {(shown) => (
          <div class="docs-problem" role="alert">
            {shown().reason}
            <Show
              when={shown().moved}
              fallback={<LinkButton onClick={() => void read.refetch()}>Try again</LinkButton>}
            >
              <LinkButton onClick={() => props.restart()}>Reopen from the start</LinkButton>
            </Show>
          </div>
        )}
      </Show>
      <Show when={!page() && !problem()}>
        <Waiting class="h-40 rounded-xl" label="Opening the document" />
      </Show>
      <Show when={next()}>
        {(spot) => (
          <Show when={more()} fallback={<Continue load={() => setMore(true)} />}>
            <Part
              index={props.index + 1}
              onHeadings={props.onHeadings}
              place={props.place}
              restart={props.restart}
              spot={spot()}
            />
          </Show>
        )}
      </Show>
    </>
  )
}

export function Article(props: {
  place: string
  path: string
  at: string | undefined
  open: (page: Page) => void
}) {
  const spot = createMemo(() => ({ path: props.path, ...spotAt(props.at) }))
  const { read, page } = useDocument(() => ({ place: props.place, ...spot() }))
  const [parts, setParts] = createSignal<Heading[][]>([])
  const headings = createMemo(() => parts().flat())
  const inside = () => (page()?.line ?? 1) > 1
  let scroller!: HTMLDivElement
  onSettled(() => {
    scroller.focus({ preventScroll: true })
  })

  const restart = () => {
    if (props.at === undefined) void read.refetch()
    else props.open({ page: 'docs', path: props.path })
  }
  const contents = () => (
    <nav aria-label="On this page">
      <p>On this page</p>
      <ol>
        <For each={headings()}>
          {(heading) => (
            <li>
              <Button
                onClick={() => {
                  heading.element.focus({ preventScroll: true })
                  heading.element.scrollIntoView({ block: 'start' })
                }}
                size={null}
                variant={null}
              >
                {heading.title}
              </Button>
            </li>
          )}
        </For>
      </ol>
    </nav>
  )

  return (
    <div class="docs-scroll" data-not-kept ref={scroller} tabindex={-1}>
      <div class={['docs-reading', { 'has-outline': headings().length > 0 }]}>
        <article class="docs-prose">
          <Show when={page()}>
            {(shown) => (
              <>
                <div class="docs-meta">
                  <Show when={shown().group}>{(group) => <span>{group()}</span>}</Show>
                  <Show when={shown().archived}>
                    <span>Archived</span>
                  </Show>
                </div>
                <h1>{shown().title}</h1>
                <Show when={inside()}>
                  <LinkButton onClick={() => props.open({ page: 'docs', path: props.path })}>
                    Start of document
                  </LinkButton>
                </Show>
                <Show when={!inside() && headings().length > 1}>
                  <div class="docs-contents">{contents()}</div>
                  <div class="docs-card docs-contents-fold">
                    <Fold title="On this page">{contents()}</Fold>
                  </div>
                </Show>
              </>
            )}
          </Show>
          <Part
            index={0}
            onHeadings={(index, found) =>
              setParts((known) => Object.assign([...known], { [index]: found }))
            }
            place={props.place}
            restart={restart}
            spot={spot()}
          />
        </article>
        <Show when={headings().length}>
          <aside class="docs-outline">{contents()}</aside>
        </Show>
      </div>
    </div>
  )
}
