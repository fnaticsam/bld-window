import { ChevronRight, FileText } from '@lucide/solid'
import { createEffect, createSignal, For, Show } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import { errorMessage, ROOT, useAction } from '@/sdk/solid'
import { keepLast } from '../../lib/errors.shared.ts'
import { dayName, Quiet, Waiting } from './parts.solid.tsx'
import { DocAction } from './refs.ts'
import type { DocInfo, Inventory as Listed } from './refs.ts'

const pictures = ['img', 'picture', 'source']

function Main(props: { place: string; doc: DocInfo }) {
  const doc = useAction(DocAction, () => ({ place: props.place, path: props.doc.path }), {
    conversation: ROOT,
    onError: keepLast,
  })
  const read = () => ((found) => (found?.state === 'read' ? found : undefined))(doc.data())
  const reason = () => {
    const found = doc.data()
    if (found?.state === 'missing') return found.reason
    return found || !doc.error() ? undefined : errorMessage(doc.error())
  }
  const [article, setArticle] = createSignal<HTMLElement>()
  const [headings, setHeadings] = createSignal<HTMLElement[]>([])
  createEffect(
    () => [article(), read()?.markdown] as const,
    ([element]) => {
      setHeadings([...(element?.querySelectorAll('h2') ?? [])])
    },
  )
  return (
    <Show
      when={read()}
      fallback={
        <Show
          when={reason()}
          fallback={<Waiting class="mt-4 h-60 rounded-xl" label="Loading the document" />}
        >
          {(why) => <Quiet alert>{why()}</Quiet>}
        </Show>
      }
    >
      {(found) => (
        <>
          <p class="ds-credit">Updated {dayName(found().updated)}</p>
          <Show when={headings().length > 1}>
            <nav aria-label="On this page" class="ds-toc">
              <For each={headings()}>
                {(heading) => (
                  <Button
                    onClick={() => heading.scrollIntoView({ block: 'start' })}
                    size={null}
                    variant={null}
                  >
                    {heading.textContent}
                  </Button>
                )}
              </For>
            </nav>
          </Show>
          <article class="ds-doc" ref={setArticle}>
            <Markdown
              class="text-[0.9375rem] leading-relaxed"
              text={found().markdown}
              without={pictures}
            />
          </article>
        </>
      )}
    </Show>
  )
}

export function Inventory(props: {
  place: string
  inventory: Listed
  openDoc: (path: string) => void
}) {
  return (
    <>
      <Show when={props.inventory.docs.length}>
        <ul class="ds-docs">
          <For each={props.inventory.docs}>
            {(doc) => (
              <li>
                <Button
                  aria-label={`${doc.title} (${doc.path})`}
                  onClick={() => props.openDoc(doc.path)}
                  size={null}
                  variant={null}
                >
                  <FileText />
                  <span>{doc.title}</span>
                  <ChevronRight />
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.inventory.main}>{(doc) => <Main doc={doc()} place={props.place} />}</Show>
    </>
  )
}
