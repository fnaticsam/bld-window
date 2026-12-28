import { ChevronRight } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { For, Show, createMemo } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { ZoomImage } from '@/components/image-viewer.solid.tsx'
import { cn, plural } from '@/sdk/solid'
import type { DiffRow } from '../coding-tools/diff.web.ts'
import { Diff, EditorLink, parsePatch } from '../coding-tools/ui.solid.tsx'
import { IMAGE_TYPES } from './image-types.shared.ts'
import type { BranchDiff, DiffFile } from './refs.ts'
import { CommentBox, DraftCard, sameLine } from './review.solid.tsx'
import type { Draft, Line } from './review.solid.tsx'
import { sectionsOf, totalsOf } from './sections.shared.ts'

export type PictureAt = { file: DiffFile; side: 'before' | 'after' }

export type Commenting = {
  drafts: () => readonly Draft[]
  editing: () => (Line & { id?: string }) | undefined
  setEditing: (line: (Line & { id?: string }) | undefined) => void
  save: (line: Line, quote: string, text: string, id?: string) => boolean
  remove: (id: string) => void
}

const lineOf = (path: string, row: DiffRow): Line =>
  row.type === 'del' ? { path, side: 'old', line: row.old! } : { path, side: 'new', line: row.new! }

const short = (sha: string) => sha.slice(0, 7)
const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

export function Counts(props: { additions: number; deletions: number; class?: string }) {
  return (
    <span class={cn('shrink-0 font-mono tabular-nums', props.class)}>
      <span class="text-diff-add">+{props.additions}</span>{' '}
      <span class="text-diff-del">−{props.deletions}</span>
    </span>
  )
}

const notShown = (file: DiffFile) =>
  file.binary
    ? 'binary'
    : file.tooLarge
      ? 'too large to show'
      : file.typeChanged
        ? 'became or stopped being a symlink'
        : file.symlink
          ? 'symlink'
          : undefined

const isImage = (file: DiffFile) =>
  file.binary && file.path.slice(file.path.lastIndexOf('.')).toLowerCase() in IMAGE_TYPES

export function Picture(props: {
  path: string
  side: 'before' | 'after'
  src: string | null | undefined
  problem: string | undefined
  loading: boolean
}) {
  const name = () => `${fileName(props.path)} (${props.side})`
  return (
    <figure class="flex min-w-0 flex-1 flex-col gap-1">
      <figcaption class="font-mono text-[0.625rem] max-md:text-[0.75rem] text-muted-foreground/70 max-md:text-muted-foreground">
        {props.side}
      </figcaption>
      <Show
        when={props.src}
        fallback={
          <p class="font-mono text-[0.6563rem] max-md:text-[0.75rem] text-muted-foreground/70 max-md:text-muted-foreground">
            {props.problem ?? (props.loading ? 'loading…' : 'missing')}
          </p>
        }
      >
        {(src) => (
          <ZoomImage
            class="block w-fit max-w-full"
            image={{ src: src(), name: name() }}
            label={`Zoom ${name()}`}
          >
            <img
              alt=""
              class="max-h-40 max-w-full rounded-sm border border-border/60 bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:12px_12px] object-contain"
              src={src()}
            />
          </ZoomImage>
        )}
      </Show>
    </figure>
  )
}

function FileRow(props: {
  file: DiffFile
  open: boolean
  onOpen: (open: boolean) => void
  ref: (element: HTMLElement) => void
  commenting?: Commenting
  href?: (path: string, line?: number) => string | undefined
  picture: (at: PictureAt) => JSX.Element
}) {
  const rows = createMemo(() =>
    props.open && props.file.patch ? parsePatch(props.file.patch) : [],
  )
  const link = (line?: number) =>
    props.file.status === 'deleted' ? undefined : props.href?.(props.file.path, line)
  const comment = () => {
    const commenting = props.commenting
    if (!commenting) return undefined
    const path = props.file.path
    return {
      label: (row: DiffRow) => {
        const line = lineOf(path, row)
        return `Comment on ${path}:${line.line}${line.side === 'old' ? ' (removed)' : ''}`
      },
      onComment: (row: DiffRow) => commenting.setEditing(lineOf(path, row)),
    }
  }
  const under = (row: DiffRow) => {
    const commenting = props.commenting
    if (!commenting || (row.old === undefined && row.new === undefined)) return undefined
    const line = lineOf(props.file.path, row)
    const here = commenting.drafts().filter((draft) => sameLine(draft, line))
    const editing = commenting.editing()
    const open = editing && sameLine(editing, line) ? editing : undefined
    if (!here.length && !open) return undefined
    return (
      <>
        <For each={here} keyed={(draft) => draft.id}>
          {(draft) => (
            <Show
              when={open?.id !== draft().id}
              fallback={
                <CommentBox
                  initial={draft().text}
                  line={line}
                  onCancel={() => commenting.setEditing(undefined)}
                  onSave={(text) => commenting.save(line, row.text, text, draft().id)}
                />
              }
            >
              <DraftCard
                draft={draft()}
                onDelete={() => commenting.remove(draft().id)}
                onEdit={() => commenting.setEditing({ ...line, id: draft().id })}
              />
            </Show>
          )}
        </For>
        <Show when={open && open.id === undefined}>
          <CommentBox
            line={line}
            onCancel={() => commenting.setEditing(undefined)}
            onSave={(text) => commenting.save(line, row.text, text)}
          />
        </Show>
      </>
    )
  }
  return (
    <li data-diff-file={props.file.path} ref={props.ref}>
      <Collapsible bind={[() => props.open, props.onOpen]}>
        <div class="flex items-center pr-1.5">
          <CollapsibleTrigger
            aria-label={`Diff of ${props.file.path}`}
            class="group/file flex w-full min-w-0 items-center gap-1.5 px-3 py-1 text-left font-mono text-[0.7188rem] max-md:text-[0.75rem] outline-none hover:bg-sidebar-accent/60 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <ChevronRight class="size-3 shrink-0 text-muted-foreground transition-transform group-data-open/file:rotate-90" />
            <span class="flex min-w-0 flex-1" title={props.file.path}>
              <span class="min-w-0 shrink-[999] truncate text-muted-foreground/70 max-md:text-muted-foreground">
                {folder(props.file.path)}
              </span>
              <span
                class={cn(
                  'min-w-0 truncate',
                  props.file.status === 'deleted' && 'text-muted-foreground line-through',
                )}
              >
                {fileName(props.file.path)}
              </span>
            </span>
            <Show when={props.file.status === 'added'}>
              <span class="shrink-0 text-[0.625rem] max-md:text-[0.75rem] text-diff-add">new</span>
            </Show>
            <Counts additions={props.file.additions} deletions={props.file.deletions} />
          </CollapsibleTrigger>
          <EditorLink class="size-5" href={link()} path={props.file.path} />
        </div>
        <CollapsibleContent>
          <Show when={props.file.oldPath}>
            {(from) => (
              <p class="truncate px-3 pb-1 pl-[30px] font-mono text-[0.6563rem] max-md:text-[0.75rem] text-muted-foreground">
                {props.file.status} from {from()}
              </p>
            )}
          </Show>
          <Show
            when={rows().length}
            fallback={
              <Show
                when={props.open && isImage(props.file)}
                fallback={
                  <p class="px-3 pb-1.5 pl-[30px] font-mono text-[0.6563rem] max-md:text-[0.75rem] text-muted-foreground/70 max-md:text-muted-foreground">
                    {notShown(props.file) ?? 'no line changes'}
                  </p>
                }
              >
                <div class="flex gap-3 px-3 pb-2 pl-[30px]" data-image-group="">
                  <Show when={props.file.status !== 'added'}>
                    {props.picture({ file: props.file, side: 'before' })}
                  </Show>
                  <Show when={props.file.status !== 'deleted'}>
                    {props.picture({ file: props.file, side: 'after' })}
                  </Show>
                </div>
              </Show>
            }
          >
            <Diff
              class="mb-1 border-y border-border/60 text-[0.6875rem] max-md:text-[0.75rem]"
              comment={comment()}
              link={link}
              rows={rows()}
              under={under}
            />
          </Show>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

export function DiffHeading(props: { diff: BranchDiff; class?: string }) {
  return (
    <div class={cn('flex min-w-0 items-center gap-2 section-label', props.class)}>
      <span class="shrink-0">{props.diff.state === 'landed' ? 'Landed' : 'Changes'}</span>
      <span
        class="min-w-0 truncate text-muted-foreground/70 max-md:text-muted-foreground"
        title={`${props.diff.target} ${props.diff.base}${props.diff.head ? `…${props.diff.head}` : ''}`}
      >
        {props.diff.state === 'landed'
          ? `${short(props.diff.base)}…${short(props.diff.head ?? '')}`
          : `vs ${props.diff.target}`}
      </span>
      <span class="ml-auto shrink-0 text-muted-foreground/70 max-md:text-muted-foreground">
        {plural(props.diff.files.length, 'file')}
      </span>
      <Counts {...totalsOf(props.diff.files)} />
    </div>
  )
}

export function ChangedFiles(props: {
  diff: BranchDiff
  opened: readonly string[]
  onOpen: (path: string, open: boolean) => void
  picture: (at: PictureAt) => JSX.Element
  rowRef?: (path: string, element: HTMLElement) => void
  commenting?: Commenting
  href?: (path: string, line?: number) => string | undefined
}) {
  const sections = createMemo(() => sectionsOf(props.diff.files))
  return (
    <Show
      when={props.diff.files.length}
      fallback={
        <p class="px-3 py-1 font-mono text-[0.7188rem] max-md:text-[0.75rem] text-muted-foreground/70 max-md:text-muted-foreground">
          no changes yet
        </p>
      }
    >
      <For each={sections()} keyed={(section) => section.label}>
        {(section) => (
          <section aria-label={section().label}>
            <Show when={sections().length > 1}>
              <h3 class="flex items-center gap-2 px-3 pt-2 pb-0.5 section-label text-foreground/80">
                <span class="shrink-0">{section().label}</span>
                <span class="ml-auto shrink-0 text-muted-foreground/70 max-md:text-muted-foreground">
                  {plural(section().files.length, 'file')}
                </span>
                <Counts additions={section().additions} deletions={section().deletions} />
              </h3>
            </Show>
            <ul class="flex flex-col">
              <For each={section().files} keyed={(file) => file.path}>
                {(file) => (
                  <FileRow
                    file={file()}
                    open={props.opened.includes(file().path)}
                    onOpen={(open) => props.onOpen(file().path, open)}
                    ref={(element) => props.rowRef?.(file().path, element)}
                    commenting={props.commenting}
                    href={props.href}
                    picture={props.picture}
                  />
                )}
              </For>
            </ul>
          </section>
        )}
      </For>
      <Show when={props.diff.truncated}>
        <p class="px-3 pt-1 font-mono text-[0.6563rem] max-md:text-[0.75rem] text-muted-foreground/70 max-md:text-muted-foreground">
          The diff is too large: later files are listed without their lines.
        </p>
      </Show>
    </Show>
  )
}
