import { createEffect, createMemo, createSignal, Match, onSettled, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { ZoomImage } from '@/components/image-viewer.solid.tsx'
import { api, cn, ROOT } from '@/sdk/solid'
import { whyFailed } from '../cockpit/ui.solid.tsx'
import { settled } from '../../lib/errors.shared.ts'
import { ChatPictureAction } from './refs.ts'
import type { PictureFrom } from './refs.ts'

type Named = NonNullable<(typeof ChatPictureAction)['args']>
type Read = { of: string } & (typeof ChatPictureAction)['result']

const mostRemembered = 12
const mostRememberedSize = 24 * 1024 * 1024
const remembered = new Map<string, Read>()
const sizeOf = (read: Read) => (read.state === 'shown' ? read.data.length : 0)

function remember(read: Read) {
  remembered.delete(read.of)
  remembered.set(read.of, read)
  let size = [...remembered.values()].reduce((sum, each) => sum + sizeOf(each), 0)
  for (const [oldest, each] of remembered) {
    if (remembered.size <= mostRemembered && size <= mostRememberedSize) return
    remembered.delete(oldest)
    size -= sizeOf(each)
  }
}
const turns = new Map<string, Promise<unknown>>()

export function readInTurn(picture: Named, isWanted: () => boolean): Promise<Read | undefined> {
  const of = JSON.stringify(picture)
  const lane = JSON.stringify([picture.place, picture.lane])
  const read = (turns.get(lane) ?? Promise.resolve()).then(async () => {
    if (!isWanted()) return undefined
    const known = remembered.get(of)
    if (known) return known
    try {
      const answer = await api.action(ChatPictureAction, picture, { conversationId: ROOT })
      if (answer.state !== 'unavailable') remember({ of, ...answer })
      return { of, ...answer }
    } catch (error) {
      return { of, state: 'unavailable' as const, reason: whyFailed(error) }
    }
  })
  turns.set(lane, settled(read))
  return read
}

export function ChatPicture(props: {
  chat: { place: string; lane: string; worker?: string; session: string }
  from: PictureFrom & { name?: string }
}) {
  const picture = createMemo(
    (): Named => ({ ...props.chat, at: props.from.at, index: props.from.index }),
    { equals: (one, other) => JSON.stringify(one) === JSON.stringify(other) },
  )
  const of = createMemo(() => JSON.stringify(picture()))
  const [read, setRead] = createSignal<Read>()
  const [seen, setSeen] = createSignal(false)
  const [whole, setWhole] = createSignal(false)
  const [width, setWidth] = createSignal<number>()
  const [tries, setTries] = createSignal(0)
  const now = () => {
    const last = read()
    return last?.of === of() ? last : remembered.get(of())
  }
  let frame!: HTMLDivElement
  onSettled(() => {
    const watcher = new IntersectionObserver((changes) => {
      const { isIntersecting } = changes.at(-1)!
      if (!isIntersecting && frame.querySelector('img')) setWidth(frame.offsetWidth)
      setSeen(isIntersecting)
    })
    watcher.observe(frame)
    return () => watcher.disconnect()
  })
  createEffect(
    () => seen() || whole(),
    (isDrawn) => {
      if (!isDrawn) setRead((known) => (known?.state === 'shown' ? undefined : known))
    },
  )
  createEffect(
    () => (seen() && !now() ? { picture: picture(), tries: tries() } : undefined),
    (wanted) => {
      if (!wanted) return undefined
      let isWanted = true
      const load = async () => {
        const got = await readInTurn(wanted.picture, () => isWanted)
        if (got && (isWanted || got.state !== 'shown')) setRead(got)
      }
      void load()
      return () => {
        isWanted = false
      }
    },
  )
  const shown = () => {
    const got = seen() || whole() ? now() : undefined
    return got?.state === 'shown' ? `data:${got.mimeType};base64,${got.data}` : undefined
  }
  const reason = () => {
    const got = now()
    return got && got.state !== 'shown' ? got : undefined
  }
  const damaged = () =>
    setRead({ of: of(), state: 'refused', reason: 'It is damaged, so it cannot be drawn.' })
  const title = () => props.from.name ?? `Picture ${props.from.index + 1}`
  const inSentence = () => props.from.name ?? `picture ${props.from.index + 1}`
  return (
    <div
      class={cn(
        'flex max-w-full min-w-16 items-center justify-center overflow-hidden rounded-lg border border-border/70 bg-muted font-sans text-[0.75rem] text-muted-foreground',
        reason() ? 'self-start' : 'h-40 max-md:h-32',
      )}
      ref={frame}
      style={{ width: width() === undefined || reason() ? undefined : `${width()}px` }}
    >
      <Switch fallback={<span class="px-6">Loading…</span>}>
        <Match when={shown()}>
          {(src) => (
            <ZoomImage
              class="block h-full"
              image={{ src: src(), name: title() }}
              onOpenChange={setWhole}
              label={`Open ${inSentence()} of #${props.from.at}`}
            >
              <img
                alt={title()}
                class="h-full max-w-full object-contain"
                data-not-kept
                onError={damaged}
                onLoad={() => setWidth(undefined)}
                src={src()}
              />
            </ZoomImage>
          )}
        </Match>
        <Match when={reason()}>
          {(why) => (
            <div class="w-56 p-3 wrap-anywhere">
              <p>
                Can’t show {props.from.name ?? 'this picture'}. {why().reason}
              </p>
              <Switch>
                <Match when={why().state === 'unavailable'}>
                  <Button
                    aria-label={`Try ${inSentence()} of #${props.from.at} again`}
                    class="mt-1.5 max-md:min-h-11"
                    onClick={() => {
                      setRead(undefined)
                      setTries((count) => count + 1)
                    }}
                    size="sm"
                    variant="outline"
                  >
                    Try again
                  </Button>
                </Match>
              </Switch>
            </div>
          )}
        </Match>
      </Switch>
    </div>
  )
}
