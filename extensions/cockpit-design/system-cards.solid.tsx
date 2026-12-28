import { ExternalLink } from '@lucide/solid'
import { For, Match, Show, Switch } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Button } from '@/components/ui/button.solid.tsx'
import { Skeleton } from '@/components/ui/skeleton.solid.tsx'
import { errorMessage, ROOT, useAction } from '@/sdk/solid'
import { keepLast } from '../../lib/errors.shared.ts'
import { Quiet, TextButton } from './parts.solid.tsx'
import { PhotoAction, PictureAction, SystemAction } from './refs.ts'
import type { PhotoCredit, Prototype, SystemRead } from './refs.ts'
import { leadColours, photoAddress, subjectsOf, tokenStyle, tokenVar } from './system-style.web.ts'
import './system.css'

const quiet = { conversation: ROOT, onError: keepLast }

export const useSystem = (place: () => string) =>
  useAction(SystemAction, () => ({ place: place() }), quiet)

export const usePhoto = (place: () => string) => {
  const read = useAction(PhotoAction, () => ({ place: place() }), quiet)
  return {
    photo: () => ((found) => (found?.state === 'read' ? found : undefined))(read.data()),
    problem: () => {
      const found = read.data()
      if (found?.state === 'missing') return found.reason
      return found || !read.error() ? undefined : errorMessage(read.error())
    },
  }
}

export function Credit(props: { credit: PhotoCredit }) {
  const text = () => `Photo: ${props.credit.author}, ${props.credit.licence}`
  return (
    <Show when={props.credit.link} fallback={<p class="ds-credit">{text()}</p>}>
      {(link) => (
        <a
          class="ds-credit"
          href={link()}
          rel="noopener noreferrer"
          target="_blank"
          title={props.credit.title}
        >
          {text()} <ExternalLink aria-hidden="true" size={12} />
        </a>
      )}
    </Show>
  )
}

function Card(props: { title: string; detail: string; open: () => void; children: JSX.Element }) {
  return (
    <Button
      aria-label={props.title}
      class="ds-card"
      onClick={() => props.open()}
      size={null}
      variant={null}
    >
      <span aria-hidden="true" class="ds-preview">
        {props.children}
      </span>
      <span class="ds-text">
        <b>{props.title}</b>
        <span>{props.detail}</span>
      </span>
    </Button>
  )
}

function Still(props: { name: string }) {
  const picture = useAction(PictureAction, () => ({ name: props.name }), quiet)
  return (
    <Show when={picture.data()} fallback={<Screens />}>
      {(read) => <img alt="" class="pv-still is-page" src={photoAddress(read().data)} />}
    </Show>
  )
}

const Screens = () => (
  <span class="pv-screens">
    <i />
    <i />
    <i />
  </span>
)

export function SystemCards(props: {
  place: string
  prototype: Prototype | undefined
  open: (section: 'tokens' | 'inventory') => void
  openPrototype: (id: string) => void
}) {
  const system = useSystem(() => props.place)
  const { photo, problem } = usePhoto(() => props.place)
  const problems = () => [...(system.data()?.problems ?? []), ...[problem() ?? []].flat()]
  return (
    <section aria-label="Design system" class="not-empty:mb-10">
      <Show
        when={system.data()}
        fallback={
          <Show
            when={system.error()}
            fallback={
              <output aria-label="Loading the design system" class="ds-cards">
                <For each={[1, 2, 3, 4]}>{() => <Skeleton class="h-60 rounded-xl" />}</For>
              </output>
            }
          >
            {(error) => (
              <Quiet alert>
                {errorMessage(error())}{' '}
                <TextButton onClick={() => void system.refetch()}>Try again</TextButton>
              </Quiet>
            )}
          </Show>
        }
      >
        {(read) => (
          <Cards
            open={props.open}
            openPrototype={props.openPrototype}
            photo={photo()?.data}
            prototype={props.prototype}
            system={read()}
          />
        )}
      </Show>
      <Show when={photo()}>{(found) => <Credit credit={found().credit} />}</Show>
      <For each={problems()}>{(line) => <Quiet alert>{line}</Quiet>}</For>
    </section>
  )
}

function Cards(props: {
  system: SystemRead
  photo: string | undefined
  prototype: Prototype | undefined
  open: (section: 'tokens' | 'inventory') => void
  openPrototype: (id: string) => void
}) {
  const inventory = () => props.system.inventory
  const lines = () => {
    const found = inventory()
    if (!found) return []
    if (found.headings.length) return found.headings
    return [found.main, ...found.docs].flatMap((doc) => (doc ? [doc.title] : [])).slice(0, 4)
  }
  const documents = () => {
    const found = inventory()
    const count = (found?.docs.length ?? 0) + (found?.main ? 1 : 0)
    if (count === 1) return found?.main?.title ?? found?.docs[0].title ?? ''
    return `${count} design documents.`
  }
  const count = () => [props.system.tokens, inventory(), props.prototype].filter(Boolean).length
  return (
    <Show when={count()}>
      <div class={['ds ds-cards', { 'is-three': count() === 3 }]} style={tokenStyle(props.system)}>
        <Show when={props.system.tokens}>
          {(tokens) => (
            <Card
              detail={subjectsOf(tokens().groups)}
              open={() => props.open('tokens')}
              title="Tokens"
            >
              <span class="pv-tokens">
                <span class="pv-aa">Aa</span>
                <span class="pv-dots">
                  <For each={leadColours(tokens().groups)}>
                    {(name) => <i style={{ background: tokenVar(name) }} />}
                  </For>
                </span>
              </span>
            </Card>
          )}
        </Show>
        <Show when={inventory()}>
          <Card detail={documents()} open={() => props.open('inventory')} title="Documents">
            <span class="pv-list">
              <For each={lines()}>{(line) => <span>{line}</span>}</For>
            </span>
          </Card>
        </Show>
        <Show when={props.prototype}>
          {(prototype) => (
            <Card
              detail={
                props.system.prototype === prototype().id
                  ? 'Click through the screens of the app.'
                  : `Click through ${prototype().title}.`
              }
              open={() => props.openPrototype(prototype().id)}
              title="Design"
            >
              <Switch fallback={<Screens />}>
                <Match when={props.photo}>
                  {(data) => <img alt="" class="pv-still" src={photoAddress(data())} />}
                </Match>
                <Match when={prototype().picture}>{(name) => <Still name={name()} />}</Match>
              </Switch>
            </Card>
          )}
        </Show>
      </div>
    </Show>
  )
}
