import { ChevronDown } from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import { createMemo, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, formatAgo, useNow } from '@/sdk/solid'
import type { Lane } from '../cockpit/refs.ts'
import { WaitsDot, WorkingDots } from '../cockpit/ui.solid.tsx'
import { listTitle, TitleText } from '../cockpit-inbox/ui.solid.tsx'
import { hrefOf } from './address.web.ts'
import type { Wait } from './lanes.web.ts'
import { useOpened } from './opened.web.ts'
import type { Row } from './row.solid.tsx'
import { toldBy } from './told.web.ts'

export type OnPhone = {
  lane: Lane
  place: string
  wait?: Wait
  off?: boolean
  told: ReturnType<typeof toldBy>
  latest?: { word: string; at: number; title: string }
  fold?: { id: string; text: string }
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function PhoneRow(props: Row) {
  const now = useNow(60_000)
  const since = (at: number) => formatAgo(at, now(), { ago: true })
  const wait = () => props.phone?.wait
  const works = () => props.isWorking && !props.phone?.off && !wait()
  const line = createMemo(() => {
    if (!props.phone) return undefined
    const { lane, told, latest } = props.phone
    if (told && !works()) return told.line
    if (latest) return `${latest.word} ${since(latest.at)}: ${latest.title}`
    const said = works() && !lane.line?.out ? toldBy(lane, now()) : undefined
    if (said) return `Last said ${since(said.at)}: ${said.line}`
    if (lane.task) return `Task: ${lane.task}`
    return works() || props.tag ? undefined : props.line
  })
  const lead = () => (works() && props.phone ? `Working${line() ? '.' : ''}` : wait()?.lead)
  const said = () => {
    if (works() && props.phone) return undefined
    const at = wait() ? wait()!.at : props.phone?.told?.at
    return props.phone?.off || !at ? upper(props.said) : formatAgo(at, now(), { ago: !wait() })
  }
  const [isOpen, setIsOpen] = useOpened(() => props.phone?.fold?.id ?? '')
  const answer = () => {
    const ask = wait()?.ask
    return ask && hrefOf(ask.place ?? props.phone!.place, { page: 'inbox', question: ask.qid })
  }
  return (
    <div
      class={cn(
        'relative grid grid-cols-[22px_minmax(0,1fr)] gap-x-3 px-3 *:not-first:pointer-events-none *:not-first:relative',
        wait() ? 'pt-[11px] pb-3' : 'py-[9px]',
        !props.phone && 'mx-0.5',
      )}
      data-standing={props.standing}
    >
      <a
        aria-label={props.label}
        class="absolute inset-0 rounded-[18px] transition-colors active:bg-foreground/8 active:duration-0"
        href={props.href}
      />
      <Dynamic class="m-px size-5" component={props.Mark} />
      <div class="min-w-0 wrap-anywhere">
        <div class="flex items-start gap-3 text-[14px] leading-[21px] text-muted-foreground">
          <span class="min-w-0 flex-1">
            <b class="text-[16px] font-semibold tracking-[-0.1px] text-foreground">{props.name}</b>{' '}
            {props.tag}
          </span>
          <Show when={props.phone?.fold}>
            {(fold) => (
              <Button
                aria-expanded={isOpen() ? 'true' : 'false'}
                aria-label={`${fold().text} in ${props.name}`}
                class="pointer-events-auto relative flex shrink-0 gap-0.5 text-[14px] leading-[21px] font-normal tabular-nums after:absolute after:-inset-x-1.5 after:-inset-y-3"
                onClick={() => setIsOpen(!isOpen())}
                size={null}
                variant={null}
              >
                {fold().text}
                <ChevronDown class={cn('size-[15px]', isOpen() && 'rotate-180')} />
              </Button>
            )}
          </Show>
          <span class="flex min-h-[21px] shrink-0 items-center gap-[7px] tabular-nums">
            {said()}
            {works() && <WorkingDots />}
            {wait() && <WaitsDot />}
          </span>
        </div>
        <Show when={lead() || line() || wait()}>
          <div class="mt-px flex items-start gap-3 text-[15px] leading-5">
            <p class={cn('line-clamp-2 flex-1', !wait() && 'text-muted-foreground')}>
              <b class={wait() ? 'font-semibold text-warning' : 'font-medium text-foreground'}>
                {lead()}
              </b>{' '}
              <Show when={wait()?.ask} fallback={wait() ? wait()!.text : line()}>
                {(ask) => <TitleText ask={ask()} text={listTitle(ask())} />}
              </Show>
            </p>
            <Show when={wait()}>
              <a
                aria-label={
                  answer() ? `Answer ${props.name} in the Inbox` : `Open the chat of ${props.name}`
                }
                class="pointer-events-auto relative mt-1 flex h-9 shrink-0 items-center rounded-[12px] bg-[color-mix(in_srgb,var(--cockpit-build)_30%,var(--card))] px-3.5 font-semibold text-(--cockpit-ultimate) after:absolute after:-inset-1 active:bg-(--cockpit-build)/50"
                href={answer() ?? props.href}
              >
                {answer() ? 'Answer' : 'Open'}
              </a>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  )
}
