import type { ConversationId } from '@earendil-works/pi-durable'
import { Show, createEffect, createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { ROOT, errorMessage, useAction, useConversationId, useExtensionUiState } from '@/sdk/solid'
import { useBranchDiffReadAgainOnWorktreeChanges, useFileToReveal } from './changes.solid.tsx'
import { ChangedFiles, Counts, DiffHeading, Picture } from './files.solid.tsx'
import type { Commenting, PictureAt } from './files.solid.tsx'
import { DiffImageAction } from './refs.ts'
import type { BranchDiff } from './refs.ts'
import { PreparedReview, useBranchHref, useReviewDrafts } from './review.solid.tsx'
import type { Line } from './review.solid.tsx'
import { commentCount, limits } from './review.shared.ts'
import { totalsOf } from './sections.shared.ts'

export function DiffBadge() {
  const shown = useConversationId()
  return (
    <Show when={shown()} keyed>
      {(id) => <ShownBadge id={id} />}
    </Show>
  )
}

function ShownBadge(props: { id: ConversationId }) {
  const diff = useBranchDiffReadAgainOnWorktreeChanges(() => props.id)
  const files = () => diff.data()?.files ?? []
  return (
    <Show when={files().length}>
      <Counts {...totalsOf(files())} class="text-[0.6563rem]" />
    </Show>
  )
}

function BranchPicture(props: PictureAt & { id: ConversationId; diff: BranchDiff }) {
  const at = () => {
    const before = props.side === 'before'
    const rev = before ? props.diff.base : props.diff.head
    const path = before ? (props.file.oldPath ?? props.file.path) : props.file.path
    return { conversation: props.id, path, ...(rev && { rev }) }
  }
  const image = useAction(DiffImageAction, at, { conversation: ROOT })
  return (
    <Picture
      loading={image.loading()}
      path={at().path}
      problem={image.error() && errorMessage(image.error())}
      side={props.side}
      src={image.data()}
    />
  )
}

function Files(props: { id: ConversationId; diff: BranchDiff }) {
  const [opened, setOpened] = useExtensionUiState<Record<string, string[]>>('open', {})
  const [focus, setFocus] = useFileToReveal()
  const rows = new Map<string, HTMLElement>()
  const own = () => opened()[props.id] ?? []
  const setOpen = (path: string, open: boolean) =>
    setOpened({
      ...opened(),
      [props.id]: open
        ? [...own().filter((each) => each !== path), path]
        : own().filter((each) => each !== path),
    })
  createEffect(
    () => {
      const wanted = focus()
      return wanted?.conversation === props.id &&
        props.diff.files.some((file) => file.path === wanted.path)
        ? wanted.path
        : undefined
    },
    (path) => {
      if (path === undefined) return
      if (!own().includes(path)) setOpen(path, true)
      setFocus(null)
      queueMicrotask(() => rows.get(path)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
    },
  )
  const href = useBranchHref(() => props.id)
  const [drafts, update] = useReviewDrafts(() => props.id)
  const [editing, setEditing] = createSignal<Line & { id?: string }>()
  const [preparing, setPreparing] = createSignal(false)
  const [sending, setSending] = createSignal(false)
  const count = () => drafts().comments.length
  const working = () => props.diff.state === 'working'
  const commenting: Commenting = {
    drafts: () => drafts().comments,
    editing,
    setEditing,
    save: (line, quote, text, id) => {
      const kept = update((all) => ({
        ...all,
        comments: id
          ? all.comments.map((each) => (each.id === id ? { ...each, text } : each))
          : [
              ...all.comments,
              {
                ...line,
                quote: quote.slice(0, limits.quote),
                text,
                id: crypto.randomUUID(),
              },
            ],
      }))
      if (kept) setEditing(undefined)
      return kept
    },
    remove: (id) =>
      update((all) => ({ ...all, comments: all.comments.filter((each) => each.id !== id) })),
  }
  return (
    <>
      <Show when={working() && count()}>
        <div class="flex items-center gap-2 px-3 pb-1.5 font-mono text-[0.6875rem]" data-review-bar>
          <span class="text-muted-foreground">{commentCount(count())}</span>
          <span class="text-muted-foreground/50">·</span>
          <Button
            aria-expanded={preparing() ? 'true' : 'false'}
            disabled={sending()}
            class="font-mono text-[0.6875rem] font-normal text-brand hover:underline"
            onClick={() => void setPreparing(!preparing())}
            size={null}
            variant={null}
          >
            Send review
          </Button>
        </div>
      </Show>
      <Show when={working() && preparing() && count()}>
        <PreparedReview
          drafts={drafts()}
          id={props.id}
          onClose={() => setPreparing(false)}
          sending={sending()}
          setSending={setSending}
          update={update}
        />
      </Show>
      <DiffHeading class="px-3 pb-1" diff={props.diff} />
      <ChangedFiles
        commenting={working() ? commenting : undefined}
        diff={props.diff}
        href={href}
        onOpen={setOpen}
        opened={own()}
        picture={(at) => <BranchPicture {...at} diff={props.diff} id={props.id} />}
        rowRef={(path, element) => rows.set(path, element)}
      />
    </>
  )
}

function BranchDiffView(props: { id: ConversationId }) {
  const diff = useBranchDiffReadAgainOnWorktreeChanges(() => props.id)
  return (
    <>
      <Show when={diff.error()}>
        {(error) => (
          <p class="px-3 pb-1 font-mono text-[0.7188rem] text-destructive" role="alert">
            {diff.data() ? 'Could not refresh: ' : ''}
            {errorMessage(error())}
          </p>
        )}
      </Show>
      <Show
        when={diff.data()}
        fallback={
          <Show when={!diff.error()}>
            <p class="px-3 py-1 font-mono text-[0.7188rem] text-muted-foreground/70">
              {diff.loading() ? 'reading the diff…' : 'Concluded without landing'}
            </p>
          </Show>
        }
      >
        {(shown) => <Files diff={shown()} id={props.id} />}
      </Show>
    </>
  )
}

export function DiffPanel() {
  const shown = useConversationId()
  return (
    <div class="py-2" data-diff-panel>
      <Show when={shown()} keyed>
        {(id) => <BranchDiffView id={id} />}
      </Show>
    </div>
  )
}
