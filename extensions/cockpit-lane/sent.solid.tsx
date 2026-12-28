import { File } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { ToolImage } from '@/components/ai/tool.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { renderEntry } from '@/sdk/solid'
import { SentEntry } from './refs.ts'

export const Sent = renderEntry(SentEntry, (props) => {
  const pictures = () => props.entry.data.files.filter(({ from }) => from)
  const others = () => props.entry.data.files.filter(({ from }) => !from)
  return (
    <div class="flex flex-col gap-2">
      <Show when={props.entry.data.caption}>
        {(caption) => <Markdown text={caption()} without={['img']} />}
      </Show>
      <div class="flex flex-wrap gap-2 empty:hidden">
        <For each={pictures()} keyed={false}>
          {(file) => (
            <ToolImage
              image={{ data: '', mimeType: '', from: { ...file().from, name: file().name } }}
            />
          )}
        </For>
      </div>
      <For each={others()} keyed={false}>
        {(file) => (
          <p class="flex items-center gap-2 text-[0.75rem] text-muted-foreground">
            <File aria-hidden="true" class="size-3.5 shrink-0" />
            <span class="truncate">{file().name}</span>
          </p>
        )}
      </For>
    </div>
  )
})
