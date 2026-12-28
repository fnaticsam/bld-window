import { ArrowUpRight, ChevronRight, GitPullRequest } from '@lucide/solid'
import { Match, Show, Switch } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { cn, renderEntry } from '@/sdk/solid'
import { FeatureTag } from '../conversations/ui.solid.tsx'
import { NoteEntry } from './refs.ts'

const line =
  'flex min-h-7 max-w-full min-w-0 items-center gap-2 text-left text-[0.75rem] text-muted-foreground max-md:min-h-11'
const pullRequest = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/

export const Note = renderEntry(NoteEntry, (props) => {
  const data = () => props.entry.data
  const link = () => {
    const { href } = data()
    return href && pullRequest.test(href) ? href : undefined
  }
  return (
    <Switch fallback={<p class={line}>{data().label}</p>}>
      <Match when={link()}>
        {(href) => (
          <a
            class={cn(line, 'w-fit hover:text-foreground')}
            href={href()}
            rel="noopener noreferrer"
            target="_blank"
          >
            <GitPullRequest aria-hidden="true" class="size-3.5 shrink-0" />
            <span class="truncate">{data().label}</span>
            <ArrowUpRight aria-hidden="true" class="size-3 shrink-0" />
          </a>
        )}
      </Match>
      <Match when={data().text}>
        {(text) => (
          <Collapsible class="group/note" defaultOpen={data().open}>
            <CollapsibleTrigger
              aria-label={`${[data().label, data().from?.feature ?? data().from?.title].filter(Boolean).join(' ')} (entry ${props.entry.id})`}
              class={cn(line, 'hover:text-foreground')}
            >
              <ChevronRight
                aria-hidden="true"
                class="size-3.5 shrink-0 transition-transform group-data-open/note:rotate-90"
              />
              <span class="truncate">{data().label}</span>
              <Show when={data().from}>
                {(from) => (
                  <>
                    <Show
                      when={from().feature}
                      fallback={<span class="min-w-0 truncate">{from().title}</span>}
                    >
                      {(feature) => <FeatureTag class="min-w-0" feature={feature()} />}
                    </Show>
                    <span class="shrink-0 font-mono">#{from().id}</span>
                  </>
                )}
              </Show>
            </CollapsibleTrigger>
            <CollapsibleContent class="mt-1 ml-1.5 border-l border-border pl-3.5 text-[0.8125rem]">
              <Markdown text={text()} without={['img']} />
            </CollapsibleContent>
          </Collapsible>
        )}
      </Match>
    </Switch>
  )
})
