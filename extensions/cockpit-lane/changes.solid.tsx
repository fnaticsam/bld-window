import { X } from '@lucide/solid'
import { createMemo, createSignal, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { errorMessage, formatTime, keepLast, ROOT, useAction } from '@/sdk/solid'
import { useOldSince } from '../cockpit/ui.solid.tsx'
import { ChangedFiles, DiffHeading, Picture } from '../diff/ui.solid.tsx'
import type { PictureAt } from '../diff/ui.solid.tsx'
import type { BranchDiff } from '../diff/refs.ts'
import { holdPanel } from './panel.web.ts'
import { Pictures } from './pictures.solid.tsx'
import { ChangedImageAction, ChangesAction } from './refs.ts'

type Branch = { place: string; conversation: number; landing?: string }

function ChangedPicture(props: PictureAt & { branch: Branch }) {
  const image = useAction(
    ChangedImageAction,
    () => ({ ...props.branch, path: props.file.path, side: props.side }),
    { conversation: ROOT, onError: keepLast },
  )
  const src = () => {
    const data = image.data()
    return data?.state === 'open' ? data.src : undefined
  }
  const problem = () => {
    const data = image.data()
    if (data?.state === 'unavailable') return data.reason
    return image.error() && errorMessage(image.error())
  }
  return (
    <Picture
      loading={image.loading()}
      path={props.side === 'before' ? (props.file.oldPath ?? props.file.path) : props.file.path}
      problem={problem()}
      side={props.side}
      src={src()}
    />
  )
}

export function Changes(props: {
  branch: Branch
  name: string
  moved?: string
  compare?: string
  onClose: () => void
}) {
  let panel!: HTMLElement
  const read = useAction(ChangesAction, () => props.branch, {
    conversation: ROOT,
    onError: keepLast,
    on: () => props.moved,
  })
  onSettled(() => {
    void read.refetch()
    return holdPanel(panel, () => props.onClose())
  })
  const [opened, setOpened] = createSignal<string[]>([])
  const diff = createMemo((last?: BranchDiff): BranchDiff | undefined => {
    const data = read.data()
    return data?.state === 'open' ? data.diff : last
  })
  const problem = () => {
    if (read.error()) return errorMessage(read.error())
    const data = read.data()
    return data?.state === 'unavailable' ? data.reason : undefined
  }
  const oldSince = useOldSince(read.kept)
  return (
    <aside
      aria-label={`Changes of ${props.name}`}
      class="flex w-1/2 max-w-180 shrink-0 flex-col border-l bg-background outline-none max-md:fixed max-md:inset-0 max-md:z-50 max-md:w-auto max-md:max-w-none max-md:border-0 max-md:pt-[env(safe-area-inset-top)]"
      data-not-kept
      ref={panel}
      tabindex={-1}
    >
      <div class="flex h-12 shrink-0 items-center gap-1 border-b pr-2 pl-3 max-md:h-13">
        <Show fallback={<h2 class="section-label">Changes</h2>} when={diff()}>
          {(shown) => <DiffHeading class="flex-1" diff={shown()} />}
        </Show>
        <Button
          aria-label="Close changes"
          class="ml-auto size-8 shrink-0 text-muted-foreground max-md:size-11"
          onClick={() => props.onClose()}
          size={null}
          variant="ghost"
        >
          <X class="size-3.5" />
        </Button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2 max-md:pb-[calc(0.5rem+env(safe-area-inset-bottom))] max-md:[&_[data-diff-file]_button[aria-expanded]]:min-h-11">
        <Show when={problem()}>
          {(reason) => (
            <div class="px-3 pb-2 text-[0.8125rem]" role="alert">
              <p>
                {diff() ? 'Last known. ' : ''}
                {reason()}
              </p>
              <p class="mt-2 flex items-center gap-3">
                <Button
                  class="max-md:min-h-11"
                  disabled={read.loading()}
                  onClick={() => void read.refetch()}
                  size="sm"
                  variant="outline"
                >
                  Try again
                </Button>
                <Show when={props.compare}>
                  {(href) => (
                    <a
                      class="text-brand hover:underline"
                      href={href()}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      Open on GitHub
                    </a>
                  )}
                </Show>
              </p>
            </div>
          )}
        </Show>
        <Show when={diff()?.files.length}>
          <Pictures branch={props.branch} moved={props.moved} />
        </Show>
        <Show when={!problem() && diff() && oldSince()}>
          {(at) => (
            <output class="block px-3 pb-2 text-[0.75rem] text-muted-foreground">
              Last known, {formatTime(at())}
            </output>
          )}
        </Show>
        <Show
          fallback={
            <Show when={!problem()}>
              <p class="px-3 py-1 text-[0.8125rem] text-muted-foreground">Reading the changes</p>
            </Show>
          }
          when={diff()}
        >
          {(shown) => (
            <ChangedFiles
              diff={shown()}
              onOpen={(path, open) =>
                setOpened((paths) =>
                  open ? [...paths, path] : paths.filter((each) => each !== path),
                )
              }
              opened={opened()}
              picture={(at) => <ChangedPicture {...at} branch={props.branch} />}
            />
          )}
        </Show>
      </div>
    </aside>
  )
}
