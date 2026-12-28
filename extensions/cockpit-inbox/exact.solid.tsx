import { For, Match, Show, Switch } from 'solid-js'
import { cn } from '@/sdk/solid'
import { Stars } from '../cockpit-confirm/ui.solid.tsx'
import { partsOf, withoutStars } from '../../lib/question-words.shared.ts'
import type { Part } from '../../lib/question-words.shared.ts'
import { FactMark } from './hue-icon.solid.tsx'
import { listTitle } from './looks.shared.ts'
import type { Ask } from './refs.ts'
import { isPicker } from './route.web.ts'

const bullet = /^(\s*)[-*] (?=(?:\*\*)?["'“‘(]?\p{L})/u

const linesOf = (paragraph: string) =>
  paragraph.split('\n').map((line, at, all) => {
    const item = bullet.exec(line)
    const follows = at > 0 && !item && !bullet.test(all[at - 1])
    return {
      indent: item?.[1] ?? '',
      isItem: !!item,
      text: item ? line.slice(item[0].length) : `${follows ? '\n' : ''}${line}`,
    }
  })
type Line = ReturnType<typeof linesOf>[number]

const Parts = (props: { of: Part[] }) => (
  <For each={props.of} keyed={false}>
    {(part) => (
      <Switch fallback={part().text}>
        <Match when={part().as === 'bold'}>
          <strong class="font-semibold text-foreground">{part().text}</strong>
        </Match>
        <Match when={part().as === 'code'}>
          <code class="rounded bg-foreground/5 px-1 font-mono text-[0.92em]">{part().text}</code>
        </Match>
      </Switch>
    )}
  </For>
)

function MarkedItem(props: { line: Line }) {
  const parts = () => partsOf(`• ${props.line.text}`)
  const label = () => (parts()[1]?.as === 'bold' ? parts()[1].text.replace(/:$/, '') : '')
  return (
    <span
      class="mt-[11px] grid grid-cols-[20px_minmax(0,1fr)] gap-3 first:mt-0"
      style={{ 'margin-left': `${props.line.indent.length}ch` }}
    >
      <FactMark label={label()} />
      <span>
        <Parts of={[{ text: parts()[0].text.slice(2), as: 'text' }, ...parts().slice(1)]} />
      </span>
    </span>
  )
}

const isAsWritten = (ask: Ask) =>
  !!ask.approval || !!ask.permission || isPicker(ask) || (!!ask.mayApprove && !ask.app)

export const TitleText = (props: { ask: Ask; text: string }) => (
  <Switch fallback={<Parts of={partsOf(props.text, true)} />}>
    <Match when={props.ask.approval}>
      <Stars text={props.text} />
    </Match>
    <Match when={isAsWritten(props.ask)}>{props.text}</Match>
  </Switch>
)

export const AsAsked = (props: { ask: Ask; text: string }) => (
  <Show when={props.ask.approval} fallback={props.text}>
    <Stars text={props.text} />
  </Show>
)

export const Labels = (props: { ask: Ask; labels: string[] }) => (
  <For each={props.labels} keyed={false}>
    {(label, at) => (
      <>
        {at === 0 ? '' : at === props.labels.length - 1 ? ' and ' : ', '}
        <AsAsked ask={props.ask} text={label()} />
      </>
    )}
  </For>
)

export const spokenTitle = (ask: Ask) =>
  isAsWritten(ask) ? listTitle(ask) : withoutStars(listTitle(ask))

export const spokenQuestion = (ask: Ask, title: string) =>
  isAsWritten(ask) || ask.delivery === 'terminal' ? title : withoutStars(title)

export function ExactText(props: { text: string; class?: string; marked?: boolean }) {
  return (
    <div class={cn('space-y-2.5 wrap-anywhere whitespace-pre-wrap', props.class)}>
      <For each={props.text.trim().split(/\n[^\S\n]*(?:\n[^\S\n]*)+/)} keyed={false}>
        {(paragraph) => (
          <p>
            <For each={linesOf(paragraph())} keyed={false}>
              {(line) => (
                <Show
                  when={props.marked && line().isItem}
                  fallback={
                    <span class={cn(line().isItem && 'block pl-[1em] -indent-[1em]')}>
                      <Parts
                        of={partsOf(
                          line().isItem ? `${line().indent}• ${line().text}` : line().text,
                        )}
                      />
                    </span>
                  }
                >
                  <MarkedItem line={line()} />
                </Show>
              )}
            </For>
          </p>
        )}
      </For>
    </div>
  )
}
