import { Check, ChevronDown } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { Dynamic } from '@solidjs/web'
import type { JSX } from '@solidjs/web'
import { cn, useProvided } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { shownLane } from '../../lib/lane-name.shared.ts'
import { idleFor } from '../cockpit-lane/ui.solid.tsx'
import { CockpitWithAlerts, LeadMark, PlaceIcon } from '../cockpit/ui.solid.tsx'
import type { Draft } from './drafts.web.ts'
import { spokenTitle, TitleText } from './exact.solid.tsx'
import { HueIcon } from './hue-icon.solid.tsx'
import { listTitle } from './looks.shared.ts'
import type { Look } from './looks.shared.ts'
import { askTime } from './question.solid.tsx'
import type { Ask, Silent } from './refs.ts'
import './list.css'

export interface Project {
  color: string | undefined
  icon: string | undefined
}

const indent = 'pl-[60px] md:pl-[50px]'
const columns =
  'grid grid-cols-[36px_minmax(0,1fr)] gap-x-3.5 px-2.5 md:grid-cols-[26px_minmax(0,1fr)] md:gap-x-3.5'

const ProjectMark = (props: Project & { class?: string }) => (
  <span class={cn('grid size-4 shrink-0 place-items-center', props.class)}>
    <Show
      fallback={
        <i
          class={cn('size-2.5 rounded-[3px]', !props.color && 'border border-dashed border-input')}
          style={{ background: props.color ?? 'transparent' }}
        />
      }
      when={props.icon}
    >
      <PlaceIcon class="size-4" color={props.color ?? 'currentColor'} icon={props.icon} />
    </Show>
  </span>
)

export const Section = (props: { mark?: Project; name: JSX.Element; children: JSX.Element }) => (
  <section
    class="relative border-b py-2.5 last-of-type:border-0 md:py-1.5"
    style={{ '--place': props.mark?.color ?? 'var(--muted-foreground)' }}
  >
    <Show when={props.mark}>
      {(mark) => (
        <span class="absolute top-3 left-2.5 grid size-9 place-items-center rounded-[11px] md:top-1.5 md:size-[26px] md:rounded-[8px] bg-[color-mix(in_srgb,var(--place)_15%,var(--card))]">
          <PlaceIcon
            class={cn(
              'm-0 size-4 max-md:size-6',
              mark().icon?.startsWith('data:') !== false &&
                'size-full rounded-[11px] max-md:size-full md:rounded-[8px]',
            )}
            color={mark().color ?? 'var(--muted-foreground)'}
            icon={mark().icon}
          />
        </span>
      )}
    </Show>
    <h2
      class={cn(
        'truncate pr-3 pb-0.5 text-[14px] leading-5 font-[650] text-[color-mix(in_srgb,var(--place)_25%,var(--foreground))] max-md:text-[16px]',
        indent,
      )}
    >
      {props.name}
    </h2>
    {props.children}
  </section>
)

export function Row(props: {
  look: Look & { when?: string }
  text: string
  ask?: Ask
  command?: string
  label: string
  isQuiet?: boolean
  on: boolean
  onOpen: () => void
}) {
  return (
    <Button
      aria-current={props.on ? 'true' : undefined}
      aria-label={props.label}
      class={cn(
        'relative isolate flex w-full items-start gap-2.5 py-1 pr-2 text-left md:py-2 md:pr-3 text-[13px] leading-[1.36] font-normal whitespace-normal transition-colors duration-150 before:absolute before:inset-y-0 before:right-0 before:left-[52px] md:before:left-[38px] before:-z-10 before:rounded-xl before:border before:border-transparent md:before:rounded-[10px] max-md:py-[11px] max-md:text-[15px] max-md:active:before:bg-foreground/8',
        indent,
        props.on
          ? 'before:border-(--cockpit-build) before:bg-(--cockpit-build)/32'
          : 'hover:before:bg-foreground/4',
        props.isQuiet && 'text-muted-foreground',
      )}
      data-hue={props.look.hue}
      onClick={() => props.onOpen()}
      size={null}
      variant={null}
    >
      <span
        class={cn(
          'order-last grid size-[18px] shrink-0 place-items-center text-[color-mix(in_srgb,var(--hue)_82%,var(--foreground))] max-md:size-[22px]',
          props.isQuiet && 'opacity-60',
        )}
      >
        <HueIcon class="size-4 max-md:size-5" icon={props.look.icon} />
      </span>
      <span class="min-w-0 flex-1">
        <span class="line-clamp-2 text-pretty wrap-anywhere">
          <Show when={props.look.when}>
            {(when) => (
              <>
                <b class="mr-0.5 font-[650] text-[color-mix(in_srgb,var(--hue)_68%,var(--foreground))]">
                  {when()}
                </b>{' '}
              </>
            )}
          </Show>
          <Show when={props.ask} fallback={props.text}>
            {(ask) => <TitleText ask={ask()} text={props.text} />}
          </Show>
        </span>
        <span class="mt-0.5 block truncate font-mono text-[12px] md:text-[11px] text-[color-mix(in_srgb,var(--muted-foreground)_70%,var(--foreground))] empty:hidden">
          {props.command}
        </span>
      </span>
    </Button>
  )
}

const firstAnswered = 5

export function Answered(props: {
  drafts: Draft[]
  current: string | undefined
  isShown: (qid: string) => boolean
  isJustSent: boolean
  markOf: (place: string | null) => Project
  askerOf: (ask: Draft['ask']) => string
  missing: string | undefined
  onOpen: (qid: string) => void
}) {
  const [isOpen, setIsOpen] = createSignal(false)
  const [isAll, setIsAll] = createSignal(false)
  const shown = () =>
    props.drafts.filter(
      ({ ask }, index) => isAll() || index < firstAnswered || ask.qid === props.current,
    )
  return (
    <Collapsible bind={[isOpen, setIsOpen]}>
      <h2>
        <CollapsibleTrigger
          class={cn(
            columns,
            'group/fold mt-2.5 min-h-8 w-full items-center rounded-[10px] text-left text-[14px] md:text-[13px] font-[550] text-muted-foreground hover:bg-foreground/4 max-md:min-h-12',
          )}
        >
          <Check
            aria-hidden="true"
            class="size-[15px] justify-self-center text-(--cockpit-green)"
            data-inbox-ticks={props.isJustSent ? '' : undefined}
            stroke-width={2}
          />
          <span class="flex items-center justify-between">
            Answered
            <ChevronDown
              aria-hidden="true"
              class="size-4 transition-transform duration-250 group-data-open/fold:rotate-180 motion-reduce:transition-none"
              stroke-width={1.5}
            />
          </span>
        </CollapsibleTrigger>
      </h2>
      <CollapsibleContent>
        <For each={shown()} keyed={(draft) => draft.ask.qid}>
          {(draft) => (
            <Button
              aria-current={props.isShown(draft().ask.qid) ? 'true' : undefined}
              aria-label={`Answered, ${askTime(draft().sentAt ?? 0)}, ${props.askerOf(draft().ask)}: ${spokenTitle(draft().ask)}`}
              class={cn(
                columns,
                'w-full items-center rounded-[10px] py-[5px] text-left text-[14px] md:text-[13px] leading-[1.36] font-normal transition-colors duration-150 max-md:min-h-11 max-md:py-0 max-md:active:bg-foreground/8',
                props.isShown(draft().ask.qid)
                  ? 'bg-(--cockpit-build)/22 text-foreground'
                  : 'text-[color-mix(in_srgb,var(--muted-foreground)_88%,var(--foreground))] hover:bg-foreground/4',
              )}
              onClick={() => props.onOpen(draft().ask.qid)}
              size={null}
              variant={null}
            >
              <ProjectMark
                class="justify-self-center opacity-60"
                {...props.markOf(draft().ask.place)}
              />
              <span class="truncate">
                <TitleText ask={draft().ask} text={listTitle(draft().ask)} />
              </span>
            </Button>
          )}
        </For>
        <Show when={props.drafts.length > (isAll() ? firstAnswered : shown().length)}>
          <Button
            aria-expanded={isAll() ? 'true' : 'false'}
            aria-label={`Show ${isAll() ? 'fewer' : 'more'} answered questions`}
            class="ml-12 min-h-8 rounded-lg px-3 text-[14px] md:ml-[38px] md:text-[13px] font-[550] text-brand hover:bg-foreground/4 max-md:min-h-11"
            onClick={() => setIsAll(!isAll())}
            size={null}
            variant={null}
          >
            {isAll() ? 'Show fewer' : 'Show more'}
          </Button>
        </Show>
        <Show when={props.missing}>
          {(why) => (
            <output class={cn('block py-1.5 pr-3 text-[12px] text-muted-foreground', indent)}>
              {why()}
            </output>
          )}
        </Show>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function SilentLane(props: { silent: Silent; onOpen: () => void }) {
  const name = () => shownLane(props.silent)
  const late = () => {
    const unread = idleFor(props.silent.since, Date.now())
    return unread && `${name()} on ${props.silent.host} has not taken its mail for ${unread}. `
  }
  return (
    <p
      class={cn('py-1.5 pr-3 text-[12px] text-pretty wrap-anywhere text-muted-foreground', indent)}
    >
      {late()}
      <Show
        when={props.silent.unreachable}
        fallback={
          <>
            <Button
              class="relative inline h-auto p-0 text-[12px] font-normal text-inherit underline underline-offset-2 after:absolute after:-inset-3.5 md:after:hidden"
              onClick={() => props.onOpen()}
              size={null}
              variant={null}
            >
              Open its chat
            </Button>{' '}
            and tell it to read its mail.
          </>
        }
      >
        {late() ? 'It' : `${name()} on ${props.silent.host}`} takes no messages from here until its
        next turn. Type in its terminal.
      </Show>
    </p>
  )
}

export function Nothing(props: { lead: string; class?: string }) {
  const WithAlerts = useProvided(CockpitWithAlerts, () => null)
  return (
    <div class={cn('grid content-center justify-items-center gap-2 text-center', props.class)}>
      <span class="p-4" data-inbox-blocks>
        <LeadMark class="size-[84px] overflow-visible" lead="ultimate" />
      </span>
      <h2 class="text-[26px] leading-[1.2] font-[690] tracking-[-0.8px]">Nothing needs you</h2>
      <Show when={WithAlerts()}>
        {(Only) => (
          <Dynamic component={Only()}>
            <p class="text-[15px] text-muted-foreground">{props.lead} calls when something does.</p>
          </Dynamic>
        )}
      </Show>
    </div>
  )
}

export const Toast = (props: {
  sent: { to: string; done?: true } | undefined
  onOver: () => void
}) => (
  <output class="pointer-events-none absolute inset-x-0 bottom-6 z-30 flex justify-center px-4 @min-[704px]/inbox:left-72 max-md:bottom-[calc(var(--menu-bottom)+66px)]">
    <For each={props.sent ? [props.sent] : []}>
      {(sent) => (
        <span
          class="flex h-11 min-w-0 items-center gap-2.5 rounded-[22px] bg-foreground pr-[18px] pl-3.5 text-[14px] font-[550] text-primary-foreground"
          data-inbox-toast
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) props.onOver()
          }}
        >
          <span class="shrink-0" data-inbox-blocks>
            <LeadMark class="size-5 overflow-visible" lead="ultimate" />
          </span>
          <span class="truncate">
            {sent.done ? 'To-do done for' : 'Sent to'} {sent.to}
          </span>
        </span>
      )}
    </For>
  </output>
)
