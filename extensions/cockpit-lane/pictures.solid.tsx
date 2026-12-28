import { cn } from 'cn'
import { createSignal, For, Match, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { ZoomImage } from '@/components/image-viewer.solid.tsx'
import { api, errorMessage, keepLast, plural, ROOT, useAction } from '@/sdk/solid'
import {
  BranchPictureAction,
  MakePicturesAction,
  PicturesAction,
  StopPicturesAction,
} from './refs.ts'
import type { BranchPictures, BranchShot, PicturedEntry, PicturesJob } from './refs.ts'

type Branch = { place: string; conversation: number }
type Size = 'phone' | 'desktop'
type Side = 'before' | 'after'

const spaceAboveChange = 40
const mostNamed = 6
const doing: Record<PicturesJob['step'], string> = {
  waiting: 'Waiting for another branch’s pictures',
  preparing: 'Getting its commit ready',
  building: 'Building the gallery',
  drawing: 'Drawing',
}
const small = 'max-md:min-h-11'

function Shot(props: {
  branch: Branch
  commit: string
  entry: number
  name: string
  side: Side
  size: Size
  shot: BranchShot
  changedAt: number | null
}) {
  const picture = useAction(
    BranchPictureAction,
    () => ({
      place: props.branch.place,
      conversation: props.branch.conversation,
      commit: props.commit,
      entry: props.entry,
      side: props.side,
      size: props.size,
    }),
    { conversation: ROOT, onError: keepLast },
  )
  const src = () => {
    const data = picture.data()?.data
    return data ? `data:image/png;base64,${data}` : undefined
  }
  const title = () => `${props.name}, ${props.side}`
  let frame!: HTMLDivElement
  return (
    <figure class="flex min-w-0 flex-1 flex-col gap-1">
      <figcaption class="text-[0.75rem] text-muted-foreground">
        {props.side === 'before' ? 'Before' : 'After'}
        {props.shot.cut ? ', top part only' : ''}
      </figcaption>
      <div
        class="max-h-96 min-h-16 overflow-y-auto overscroll-contain rounded-lg border border-border/70 bg-muted"
        ref={frame}
      >
        <Show
          fallback={
            <p class="p-3 text-[0.75rem] text-muted-foreground">
              {picture.error()
                ? errorMessage(picture.error())
                : picture.data()
                  ? 'This picture is no longer kept.'
                  : 'Loading'}
            </p>
          }
          when={src()}
        >
          {(address) => (
            <ZoomImage
              class="block w-full"
              image={{ src: address(), name: `${title()}.png` }}
              label={`Zoom ${title()}`}
            >
              <img
                alt={title()}
                class="block w-full"
                onLoad={(event) => {
                  const { clientHeight } = event.currentTarget
                  const at = ((props.changedAt ?? 0) / props.shot.high) * clientHeight
                  frame.scrollTop = at - spaceAboveChange
                }}
                src={address()}
              />
            </ZoomImage>
          )}
        </Show>
      </div>
    </figure>
  )
}

function Entry(props: {
  branch: Branch
  commit: string
  entry: PicturedEntry
  at: number
  size: Size
}) {
  const view = () => props.entry[props.size]
  const shown = () =>
    (['before', 'after'] as const).flatMap((side) => {
      const shot = view()[side]
      return shot && !(side === 'before' && view().same) ? [{ side, shot }] : []
    })
  return (
    <li class="flex flex-col gap-1.5">
      <h3 class="text-[0.8125rem] font-semibold">{props.entry.id}</h3>
      <Show when={!view().after}>
        <p class="text-[0.75rem] text-muted-foreground">This one could not be drawn.</p>
      </Show>
      <div class={cn('flex gap-3', props.size === 'desktop' && 'flex-col')}>
        <For each={shown()} keyed={({ side }) => `${props.size} ${side}`}>
          {(each) => (
            <Shot
              branch={props.branch}
              changedAt={view().changedAt}
              commit={props.commit}
              entry={props.at}
              name={props.entry.id}
              shot={each().shot}
              side={each().side}
              size={props.size}
            />
          )}
        </For>
      </div>
    </li>
  )
}

function Made(props: { branch: Branch; made: BranchPictures }) {
  const [size, setSize] = createSignal<Size>('phone')
  const [all, setAll] = createSignal(false)
  const listed = () => props.made.entries.map((entry, at) => ({ entry, at }))
  const same = () => listed().filter(({ entry }) => entry[size()].same)
  const shown = () => (all() ? listed() : listed().filter(({ entry }) => !entry[size()].same))
  const sameText = () => {
    const names = same().map(({ entry }) => entry.id)
    const inPart = same().filter(({ entry }) => entry[size()].after?.cut).length
    return [
      names.length > mostNamed
        ? `${names.length} parts look the same`
        : `Looks the same: ${names.join(', ')}`,
      inPart > 0 && `${inPart} drawn only in part`,
    ]
      .filter(Boolean)
      .join(', ')
  }
  const notes = () => {
    const { uncommitted, noBefore, more } = props.made
    return [
      uncommitted === null && 'Files that are not committed are not drawn.',
      uncommitted && `${plural(uncommitted, 'file')} not committed, so not drawn.`,
      props.made.entries.length > 0 && noBefore,
      more > 0 && `${plural(more, 'more part')} not drawn.`,
    ].filter((note) => typeof note === 'string')
  }
  return (
    <>
      <For each={notes()}>
        {(note) => <p class="text-[0.75rem] text-muted-foreground">{note}</p>}
      </For>
      <Show
        fallback={
          <p class="text-[0.8125rem]">No picture: the gallery does not cover these changes.</p>
        }
        when={props.made.entries.length}
      >
        <SegmentedControl<Size>
          aria-label="Picture size"
          bind={[size, setSize]}
          class="w-fit rounded-[11px] bg-muted p-[3px]"
        >
          <For each={['phone', 'desktop'] as const}>
            {(each) => (
              <SegmentedControlItem
                class="h-7 justify-center rounded-lg px-3 font-sans text-[0.75rem] data-checked:bg-popover data-checked:font-semibold max-md:h-10"
                value={each}
              >
                {each === 'phone' ? 'Phone' : 'Desktop'}
              </SegmentedControlItem>
            )}
          </For>
        </SegmentedControl>
        <Show when={!all() && !shown().length}>
          <p class="text-[0.8125rem]">
            Nothing looks different on a {size() === 'phone' ? 'phone' : 'desktop'}.
          </p>
        </Show>
        <ul class="flex flex-col gap-5 empty:hidden">
          <For each={shown()} keyed={({ entry }) => entry.id}>
            {(item) => (
              <Entry
                at={item().at}
                branch={props.branch}
                commit={props.made.commit}
                entry={item().entry}
                size={size()}
              />
            )}
          </For>
        </ul>
        <Show when={same().length}>
          <p class="flex flex-wrap items-center gap-x-3 text-[0.75rem] text-muted-foreground">
            <span class="min-w-0">{sameText()}</span>
            <Button class={small} onClick={() => setAll((open) => !open)} size="sm" variant="ghost">
              {all() ? 'Hide' : 'Show'}
            </Button>
          </p>
        </Show>
      </Show>
    </>
  )
}

export function Pictures(props: { branch: Branch; moved?: string }) {
  const branch = () => ({ place: props.branch.place, conversation: props.branch.conversation })
  const [refused, setRefused] = createSignal<string>()
  const [asking, setAsking] = createSignal(false)
  const read = useAction(PicturesAction, branch, {
    conversation: ROOT,
    onError: keepLast,
    on: () => props.moved,
    every: (data) => (data?.state === 'on' && data.job ? 1500 : undefined),
  })
  const on = () => {
    const data = read.data()
    return data?.state === 'on' ? data : undefined
  }
  const press = async (what: 'make' | 'stop', which: Branch) => {
    setAsking(true)
    try {
      const to = { conversationId: ROOT }
      const answer =
        what === 'make'
          ? await api.action(MakePicturesAction, which, to)
          : await api.action(StopPicturesAction, which, to)
      setRefused(answer.state === 'unavailable' ? answer.reason : undefined)
    } catch (error) {
      setRefused(errorMessage(error))
    } finally {
      await read.refetch()
      setAsking(false)
    }
  }
  const problem = () =>
    refused() ?? on()?.failure ?? (read.error() && errorMessage(read.error())) ?? undefined
  const Make = (own: { label: string }) => (
    <Button
      class={small}
      disabled={asking()}
      onClick={() => void press('make', branch())}
      size="sm"
      variant="outline"
    >
      {own.label}
    </Button>
  )
  return (
    <Show when={on()}>
      {(state) => (
        <section aria-label="Pictures" class="flex flex-col gap-2.5 px-3 pt-1 pb-4">
          <Show when={state().made && state().made?.moved !== false}>
            <p class="text-[0.8125rem]">
              {state().made?.moved
                ? 'Old pictures: the branch has moved on.'
                : 'These may be old: its commit is not known now.'}
            </p>
          </Show>
          <Switch>
            <Match when={state().job}>
              {(job) => (
                <div class="flex items-center gap-3 text-[0.8125rem]">
                  <output>{doing[job().step]}</output>
                  <Button
                    class={small}
                    disabled={asking()}
                    onClick={() => void press('stop', branch())}
                    size="sm"
                    variant="ghost"
                  >
                    Stop
                  </Button>
                </div>
              )}
            </Match>
            <Match when={problem()}>
              {(reason) => (
                <div class="flex flex-col items-start gap-2 text-[0.8125rem]" role="alert">
                  <p class="wrap-anywhere">No new pictures. {reason()}</p>
                  <Make label="Try again" />
                </div>
              )}
            </Match>
            <Match when={!state().made}>
              <div>
                <Make label="Make pictures" />
              </div>
            </Match>
            <Match when={state().made?.moved !== false}>
              <div>
                <Make label="Make pictures" />
              </div>
            </Match>
          </Switch>
          <Show when={state().made}>{(made) => <Made branch={props.branch} made={made()} />}</Show>
        </section>
      )}
    </Show>
  )
}
