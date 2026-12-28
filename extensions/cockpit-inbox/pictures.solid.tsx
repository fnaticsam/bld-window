import { ChevronLeft, ChevronRight, X } from '@lucide/solid'
import { createEffect, createSignal, Match, onCleanup, Show, Switch } from 'solid-js'
import { api, useBackCloses } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog.solid.tsx'
import { whyFailed } from '../cockpit/ui.solid.tsx'
import { mayBeApproval } from './approval.shared.ts'
import { AsAsked } from './exact.solid.tsx'
import { usePressGuard } from './press-guard.web.ts'
import { PictureAction } from './refs.ts'
import { readInTurn } from '../cockpit-lane/ui.solid.tsx'
import type { SentPicture } from '../cockpit/refs.ts'
import type { Ask, Picture as LedgerPicture } from './refs.ts'

type Picture = LedgerPicture | SentPicture
type Loaded = { url: string; ratio?: number } | { error: string; isLasting?: boolean }
export type Pictures = { get: (hash: string) => Loaded | undefined; retry: (hash: string) => void }

const ratioOf = (url: string) =>
  new Promise<number | undefined>((resolve) => {
    const image = new Image()
    image.addEventListener('load', () => resolve(image.naturalWidth / image.naturalHeight))
    image.addEventListener('error', () => resolve(undefined))
    image.src = url
  })

export const picturesOf = (ask: Ask) =>
  ask.questions.flatMap((question) => [
    ...question.pictures,
    ...question.options.flatMap((option) => option.picture ?? []),
  ])

export function usePictures(ask: () => Ask): Pictures {
  const [loaded, setLoaded] = createSignal<Readonly<Record<string, Loaded>>>({})
  const asked = new Set<string>()
  let isGone = false
  onCleanup(() => {
    isGone = true
  })
  const read = async (qid: string, picture: Picture): Promise<Loaded | undefined> => {
    if (!('from' in picture)) {
      const { mimeType, data } = await api.action(PictureAction, { qid, hash: picture.hash })
      return { url: `data:${mimeType};base64,${data}` }
    }
    const got = await readInTurn(picture.from, () => !isGone)
    if (got?.state !== 'shown')
      return got && { error: got.reason, isLasting: got.state === 'refused' }
    const url = `data:${got.mimeType};base64,${got.data}`
    const ratio = await ratioOf(url)
    return ratio
      ? { url, ratio }
      : { error: 'It is damaged, so it cannot be drawn.', isLasting: true }
  }
  const load = async (qid: string, picture: Picture) => {
    const { hash } = picture
    asked.add(hash)
    const put = (value: Loaded) => {
      setLoaded((all) => ({ ...all, [hash]: value }))
    }
    try {
      const got = await read(qid, picture)
      if (got) put(got)
    } catch (error) {
      put({ error: whyFailed(error) })
    }
  }
  createEffect(
    () => ({ qid: ask().qid, pictures: picturesOf(ask()) }),
    ({ qid, pictures }) => {
      for (const picture of pictures) if (!asked.has(picture.hash)) void load(qid, picture)
    },
  )
  return {
    get: (hash) => loaded()[hash],
    retry: (hash) => {
      setLoaded(({ [hash]: _failed, ...rest }) => rest)
      const picture = picturesOf(ask()).find((each) => each.hash === hash)
      if (picture) void load(ask().qid, picture)
    },
  }
}

export const failureOf = (pictures: Pictures, { hash }: Picture) => {
  const now = pictures.get(hash)
  return now && 'error' in now ? now : undefined
}

export const shapeOf = (pictures: Pictures, { hash, width, height }: Picture) => {
  const now = pictures.get(hash)
  return (now && 'url' in now && now.ratio) || width / height
}

export function PictureView(props: { picture: Picture; pictures: Pictures; retry?: string }) {
  const loaded = () => props.pictures.get(props.picture.hash)
  const url = () => {
    const now = loaded()
    return now && 'url' in now ? now.url : undefined
  }
  const failure = () => failureOf(props.pictures, props.picture)?.error
  return (
    <Switch
      fallback={
        <span class="grid size-full place-items-center p-4 text-center text-[12px] text-muted-foreground">
          Loading picture…
        </span>
      }
    >
      <Match when={url()}>
        {(src) => (
          <img
            alt={props.picture.alt}
            class="size-full object-contain"
            draggable="false"
            src={src()}
          />
        )}
      </Match>
      <Match when={failure()}>
        {(reason) => (
          <span class="grid size-full place-content-center justify-items-center gap-1 p-3 text-center text-[12px] text-error">
            <b class="font-[550]">Couldn’t load</b>
            <span class="text-muted-foreground">{reason()}</span>
            <Show when={props.retry}>
              {(name) => (
                <Button
                  aria-label={name()}
                  class="mt-1.5 border-input bg-card text-foreground max-md:h-11 pointer-coarse:h-11"
                  onClick={() => props.pictures.retry(props.picture.hash)}
                  variant="outline"
                >
                  Try again
                </Button>
              )}
            </Show>
          </span>
        )}
      </Match>
    </Switch>
  )
}

export type Slide = { picture: Picture; title: string; option?: number; recommended: boolean }

const zooms = ['100%', '170%', '260%']
const swipeDistance = 45

export function Viewer(props: {
  name: string
  slides: Slide[]
  at: number | undefined
  pictures: Pictures
  chosen: number[]
  canChoose: boolean
  ask: Ask
  onMove: (at: number | undefined) => void
  onChoose: (option: number) => void
}) {
  const [zoom, setZoom] = createSignal(0)
  const slide = () => (props.at === undefined ? undefined : props.slides[props.at])
  const mayPress = usePressGuard(
    () => [props.at, slide()?.option, slide()?.picture.hash].join(' '),
    false,
    () => !mayBeApproval(props.ask),
  )
  const move = (by: number) => {
    const next = (props.at ?? 0) + by
    if (!props.slides[next]) return
    setZoom(0)
    props.onMove(next)
  }
  const close = () => {
    setZoom(0)
    props.onMove(undefined)
  }
  useBackCloses(() => slide() !== undefined, close)
  let touchedAt: number | undefined
  return (
    <Dialog onOpenChange={(open) => !open && close()} open={slide() !== undefined}>
      <DialogContent
        class="inset-0 top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-muted p-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-[13px] sm:max-w-none"
        initialFocus="content"
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === 'ArrowLeft') move(-1)
          if (event.key === 'ArrowRight') move(1)
        }}
        showCloseButton={false}
      >
        <Show when={slide()}>
          {(shown) => (
            <>
              <div class="flex min-h-14 items-center gap-2 border-b bg-sidebar py-1 pr-2.5 pl-5 max-md:pl-4">
                <div class="min-w-0 flex-1">
                  <DialogTitle class="truncate text-[13px] leading-[1.45] font-semibold">
                    <AsAsked ask={props.ask} text={shown().title} />
                  </DialogTitle>
                  <span class="text-[12px] text-muted-foreground">
                    {(props.at ?? 0) + 1} of {props.slides.length}
                    {shown().recommended ? ', recommended' : ''}
                  </span>
                </div>
                <Button
                  aria-label="Zoom out"
                  class="size-11 text-[19px]"
                  disabled={zoom() === 0}
                  onClick={() => setZoom((level) => level - 1)}
                  size={null}
                  variant="ghost"
                >
                  −
                </Button>
                <Button
                  aria-label="Zoom in"
                  class="size-11 text-[19px]"
                  disabled={zoom() === zooms.length - 1}
                  onClick={() => setZoom((level) => level + 1)}
                  size={null}
                  variant="ghost"
                >
                  +
                </Button>
                <Button
                  aria-label="Close full screen"
                  class="size-11"
                  onClick={close}
                  size={null}
                  variant="ghost"
                >
                  <X />
                </Button>
              </div>
              <div
                class="min-h-0 flex-1 overflow-auto p-3.5 max-md:p-2.5"
                onTouchEnd={(event) => {
                  const from = touchedAt
                  touchedAt = undefined
                  if (from === undefined || zoom() > 0) return
                  const moved = event.changedTouches[0].clientX - from
                  if (Math.abs(moved) > swipeDistance) move(moved < 0 ? 1 : -1)
                }}
                onTouchStart={(event) => {
                  touchedAt = event.touches.length === 1 ? event.touches[0].clientX : undefined
                }}
              >
                <div class="mx-auto" style={{ width: zooms[zoom()], height: zooms[zoom()] }}>
                  <PictureView picture={shown().picture} pictures={props.pictures} />
                </div>
              </div>
              <div class="flex justify-center gap-2.5 px-4 pt-2.5 pb-3.5">
                <Button
                  aria-label="Previous picture"
                  class="h-11 border-input bg-card"
                  disabled={!props.at}
                  onClick={() => move(-1)}
                  variant="outline"
                >
                  <ChevronLeft />
                  <span class="max-md:hidden">Previous</span>
                </Button>
                <Show
                  when={failureOf(props.pictures, shown().picture)}
                  fallback={
                    <Show when={props.canChoose && shown().option !== undefined}>
                      <Button
                        class="h-11 max-md:flex-1"
                        onClick={(event) => {
                          if (!mayPress(event)) return
                          const { option } = shown()
                          close()
                          if (option !== undefined && !props.chosen.includes(option))
                            props.onChoose(option)
                        }}
                      >
                        {props.chosen.includes(shown().option ?? -1)
                          ? 'Chosen, go back'
                          : 'Choose this one'}
                      </Button>
                    </Show>
                  }
                >
                  <Button
                    class="h-11 max-md:flex-1"
                    onClick={() => props.pictures.retry(shown().picture.hash)}
                  >
                    Try again
                  </Button>
                </Show>
                <Button
                  aria-label="Next picture"
                  class="h-11 border-input bg-card"
                  disabled={(props.at ?? 0) >= props.slides.length - 1}
                  onClick={() => move(1)}
                  variant="outline"
                >
                  <span class="max-md:hidden">Next</span>
                  <ChevronRight />
                </Button>
              </div>
            </>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
