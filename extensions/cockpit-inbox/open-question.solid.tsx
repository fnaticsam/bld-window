import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
  untrack,
} from 'solid-js'
import type { JSX } from '@solidjs/web'
import { cn, useProvided } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { otherThan, shownLane } from '../../lib/lane-name.shared.ts'
import { wordsOf } from '../../lib/question-words.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import { CockpitNavigation } from '../cockpit/ui.solid.tsx'
import { PicturesIn, TooLong, Waiting } from './answer-box.solid.tsx'
import { Stars } from '../cockpit-confirm/ui.solid.tsx'
import { mayBeApproval } from './approval.shared.ts'
import { sentWordsIn, wordsIn } from './attached.web.ts'
import {
  answeredIn,
  draftOf,
  hasText,
  hasWordsToChoose,
  isAnswered,
  isLocked,
  pick,
  takesPart,
  takesWords,
} from './drafts.web.ts'
import type { Draft } from './drafts.web.ts'
import { AsAsked, ExactText, Labels, spokenQuestion, TitleText } from './exact.solid.tsx'
import { FactMark, HueIcon } from './hue-icon.solid.tsx'
import {
  choiceLook,
  comesApart,
  contextOf,
  factLook,
  isTangled,
  laterOf,
  partsOf,
} from './looks.shared.ts'
import type { Fact, Hue, IconName } from './looks.shared.ts'
import { usePictures, Viewer } from './pictures.solid.tsx'
import type { Pictures } from './pictures.solid.tsx'
import { usePressGuard } from './press-guard.web.ts'
import { storedIn } from './uploads.web.ts'
import {
  actionNotAsked,
  AskMark,
  askerOf,
  askTime,
  categoryNames,
  chosenLabels,
  countsAs,
  Finish,
  isOnlyShown,
  Links,
  OptionPicture,
  OwnPictures,
  OwnWords,
  TooLongTogether,
  Preview,
  questionBox,
  readAgain,
  SlideButton,
  TickInstead,
  Told,
  useSending,
  useSlides,
  WhileOff,
  WhyNotHere,
  titleSize,
} from './question-parts.solid.tsx'
import type { Ask, Option } from './refs.ts'

const seenTickMs = 420
const text = 'text-[15px] leading-[1.5] text-foreground/82'
const paper = 'rounded-2xl bg-card md:bg-muted px-5 py-[18px] shadow-[0_0_0_1px_var(--border)]'
const goButton = 'h-11 rounded-[12px] px-[18px] text-[15px] font-[550] max-md:h-[46px]'
const hint = 'text-[14px] wrap-anywhere whitespace-pre-wrap text-muted-foreground'

export function Header(props: { ask: Ask; place: string; children?: JSX.Element }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const isHere = () => props.ask.place === props.place
  const where = () =>
    [
      props.ask.place === null
        ? 'in no project'
        : isHere()
          ? ''
          : otherThan(shownLane(props.ask), props.ask.project),
      props.ask.permission || props.ask.move ? `on ${props.ask.host}` : '',
    ]
      .filter(Boolean)
      .join(' ')
  return (
    <div class="flex min-h-[30px] flex-wrap items-center gap-2 text-[14px]">
      <AskMark ask={props.ask} class="size-[19px]" />
      <Show
        when={isHere() ? props.ask.laneId : undefined}
        fallback={<b class="min-w-0 truncate font-semibold">{shownLane(props.ask)}</b>}
      >
        {(lane) => (
          <Button
            aria-label={`Open ${shownLane(props.ask)}`}
            class="min-w-0 shrink rounded-md text-[14px] font-semibold hover:underline max-md:-my-2 max-md:min-h-11"
            onClick={() => nav()?.open({ page: 'agent', lane: lane() })}
            size={null}
            variant={null}
          >
            <span class="truncate">{shownLane(props.ask)}</span>
          </Button>
        )}
      </Show>
      <Show when={where()}>
        <span class="min-w-0 truncate text-muted-foreground">{where()}</span>
      </Show>
      <time class="shrink-0 text-muted-foreground tabular-nums">{askTime(props.ask.at)}</time>
      {props.children}
    </div>
  )
}

const Page = (props: { children: JSX.Element }) => (
  <div
    class={cn(
      'grid grid-cols-[minmax(0,1fr)] gap-4 [--card-edge:16px] @min-[820px]/pane:gap-5',
      questionBox,
    )}
  >
    {props.children}
  </div>
)

const Flag = (props: { icon: IconName; hue: Hue; children: JSX.Element }) => (
  <p
    class="flex items-center gap-[7px] text-[14px] font-semibold text-[color-mix(in_srgb,var(--hue)_68%,var(--foreground))]"
    data-hue={props.hue}
  >
    <HueIcon class="size-4 shrink-0 text-(--hue)" icon={props.icon} />
    <span class="min-w-0 wrap-anywhere">{props.children}</span>
  </p>
)

export const Heading = (props: {
  text: string
  ask?: Ask
  ref?: (element: HTMLElement) => void
}) => (
  <h3
    class={cn(
      'font-[690] text-pretty wrap-anywhere whitespace-pre-wrap outline-none [&_strong]:font-[850]',
      props.text.length > 125
        ? 'text-[18px] leading-[1.32] tracking-[-0.3px] max-md:text-[20px] max-md:leading-[1.28] max-md:tracking-[-0.4px] @min-[820px]/pane:text-[19px]'
        : titleSize,
    )}
    ref={(element) => props.ref?.(element)}
    tabindex="-1"
  >
    <Show when={props.ask} fallback={props.text}>
      {(ask) => <TitleText ask={ask()} text={props.text} />}
    </Show>
  </h3>
)

const Formatted = (props: { text: string; class?: string }) => (
  <Markdown
    class={cn(
      'min-w-0 text-pretty wrap-anywhere [&_p]:whitespace-pre-line [&_strong]:text-foreground',
      props.class ?? text,
    )}
    htmlAsText
    text={props.text}
    without={['img']}
  />
)

const Facts = (props: { facts: Fact[] }) => (
  <Show when={props.facts.length}>
    <ul class="grid gap-[11px]">
      <For each={props.facts} keyed={false}>
        {(fact) => (
          <li class="grid grid-cols-[20px_minmax(0,1fr)] gap-3">
            <FactMark label={fact().label} />
            <Formatted text={fact().label ? `**${fact().label}:** ${fact().text}` : fact().text} />
          </li>
        )}
      </For>
    </ul>
  </Show>
)

const Lines = (props: { ask: Ask; text: string }) => (
  <span class="grid gap-[5px] text-[14px] leading-[1.48] text-pretty wrap-anywhere whitespace-pre-wrap text-foreground/90 group-has-checked/pick:text-foreground">
    <For each={props.text.split('\n')} keyed={false}>
      {(line) => {
        const label = () => /^[A-Z][a-z ]{2,14}(?=:\s)/.exec(line())?.[0] ?? ''
        const rest = () => line().slice(label() ? label().length + 1 : 0)
        return (
          <span>
            <Show when={factLook(label())}>
              {(look) => (
                <HueIcon
                  class="mr-[5px] inline-block size-[15px] align-[-2.5px] text-(--ink)"
                  icon={look().icon}
                  strokeWidth={1.7}
                />
              )}
            </Show>
            <Show when={label()}>
              <b class="font-semibold text-foreground">{label()}:</b>
            </Show>
            <Show when={props.ask.approval} fallback={rest()}>
              <Stars text={rest()} whole={props.text} />
            </Show>
          </span>
        )
      }}
    </For>
  </span>
)

const blockClass =
  'group/pick relative flex min-w-0 bg-[color-mix(in_srgb,var(--block)_36%,var(--card))]'

function BlockText(props: { ask: Ask; option: Option; index: number; many: boolean }) {
  const look = () => choiceLook(props.ask, props.option, props.index)
  return (
    <>
      <Show when={!isOnlyShown(props.ask)}>
        <span class="relative size-6 shrink-0 text-(--ink)">
          <Show
            when={!props.many && look().icon}
            fallback={
              <i
                class={cn(
                  'm-px block size-[22px] border-2 border-[color-mix(in_srgb,var(--ink)_60%,transparent)] group-has-checked/pick:opacity-0',
                  props.many ? 'rounded-[6px]' : 'rounded-full',
                )}
              />
            }
          >
            {(icon) => (
              <HueIcon
                class="size-6 transition-opacity duration-150 group-has-checked/pick:opacity-0"
                icon={icon()}
              />
            )}
          </Show>
          <span
            class={cn(
              'absolute -inset-0.5 grid scale-0 place-items-center bg-foreground text-background opacity-0 group-has-checked/pick:scale-100 group-has-checked/pick:animate-[cockpit-tick_.36s_cubic-bezier(.3,1.7,.5,1)] group-has-checked/pick:opacity-100 motion-reduce:animate-none!',
              props.many ? 'rounded-[8px]' : 'rounded-full',
            )}
          >
            <HueIcon class="size-[15px]" icon="check" strokeWidth={3.2} />
          </span>
        </span>
      </Show>
      <span class="grid min-w-0 flex-1 content-start gap-[5px]">
        <span class="flex flex-wrap items-baseline gap-x-2.5">
          <b class="min-w-0 text-[16px] leading-[1.45] font-[650] tracking-[-0.15px] wrap-anywhere">
            <AsAsked ask={props.ask} text={props.option.label} />
          </b>
          <Show when={props.option.recommended}>
            <span
              class={cn(
                "text-[14px] font-[550] whitespace-nowrap before:mr-1.5 before:inline-block before:size-[7px] before:rounded-[2px] before:align-[1px] before:content-['']",
                isOnlyShown(props.ask)
                  ? 'text-muted-foreground before:bg-current'
                  : 'text-(--ink) before:bg-brand',
              )}
            >
              Recommended
            </span>
          </Show>
        </span>
        <Show when={props.option.description}>
          <Lines ask={props.ask} text={props.option.description} />
        </Show>
        <Show when={props.option.preview}>{(preview) => <Preview text={preview()} />}</Show>
      </span>
    </>
  )
}

function Block(props: {
  ask: Ask
  at: number
  option: Option
  index: number
  name: string
  class: string
  isMoving: boolean
  mayPress: (event: MouseEvent) => boolean
  onMove: () => void
}) {
  const many = () => props.ask.questions[props.at].multiSelect
  const picks = () => draftOf(props.ask).picks[props.at]
  const hue = () => choiceLook(props.ask, props.option, props.index).hue
  let byPointer = false
  return (
    <Show
      when={!isOnlyShown(props.ask)}
      fallback={
        <div class="flex min-w-0 border-t py-3" data-hue="slate">
          <BlockText ask={props.ask} index={props.index} many={many()} option={props.option} />
        </div>
      }
    >
      <label
        class={cn(
          blockClass,
          'cursor-pointer transition-[background-color,transform] duration-200 [-webkit-tap-highlight-color:transparent] hover:bg-[color-mix(in_srgb,var(--block)_48%,var(--card))] active:scale-[0.985] has-checked:bg-(--block) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-disabled:cursor-default has-disabled:active:scale-100 motion-reduce:transition-none',
          props.class,
        )}
        data-hue={hue()}
      >
        <input
          checked={picks().includes(props.index)}
          class="absolute inset-0 m-0 size-full cursor-[inherit] opacity-0"
          name={props.name}
          onChange={({ currentTarget: { checked } }) => {
            const others = many() ? picks().filter((item) => item !== props.index) : []
            pick(props.ask, props.at, checked ? [...others, props.index] : others)
            if (byPointer && !many()) props.onMove()
          }}
          onClick={(event) => {
            if (!props.mayPress(event)) return event.preventDefault()
            byPointer = event.detail > 0
            if (many() || !picks().includes(props.index) || props.isMoving) return
            if (takesWords(props.ask)) pick(props.ask, props.at, [])
          }}
          type={many() ? 'checkbox' : 'radio'}
        />
        <BlockText ask={props.ask} index={props.index} many={many()} option={props.option} />
      </label>
    </Show>
  )
}

const Exact = (props: { ask: Ask; text: string }) => (
  <Show when={props.ask.approval} fallback={<ExactText class={text} marked text={props.text} />}>
    <p class={cn(paper, 'text-[15px] leading-[1.5] text-pretty wrap-anywhere whitespace-pre-wrap')}>
      <Stars text={props.text} />
    </p>
  </Show>
)

const bodyOf = (ask: Ask, at: number) => wordsOf(ask, ask.questions[at]).body

function piecesOf(ask: Ask, at: number) {
  const [shared, own] = [bodyOf(ask, 0), bodyOf(ask, at)]
  const { top, parts } = isTangled(shared) ? { top: shared, parts: [] } : partsOf(ask, shared)
  const texts = parts.length ? [parts[at], at ? own : top] : [own || shared]
  return texts
    .filter((each) => each.trim())
    .map((each, index) => {
      if (!comesApart(each)) return { lead: '', words: each, facts: [], after: '' }
      const { lead, paragraphs, facts, after } = contextOf(each)
      const isLead = index === 0
      const kept = lead && !isLead ? [lead] : []
      return {
        lead: isLead ? lead : '',
        words: [...kept, ...paragraphs].join('\n\n'),
        facts,
        after: after.join('\n\n'),
      }
    })
}

function titleOf(ask: Ask, at: number) {
  const { title } = wordsOf(ask, ask.questions[at])
  const later = mayBeApproval(ask) ? undefined : laterOf(title)
  return { later: later?.full, title: later?.rest ?? title }
}

const Flags = (props: { ask: Ask }) => (
  <>
    <WhileOff ask={props.ask} />
    <Show when={props.ask.approval}>
      {(approval) => (
        <Flag hue="alert" icon="shield-alert">
          Approval: {categoryNames(approval().categories)}
        </Flag>
      )}
    </Show>
    <Show when={actionNotAsked(props.ask)}>
      {(action) => (
        <p class="text-[15px] leading-[1.5] wrap-anywhere whitespace-pre-wrap">
          <AsAsked ask={props.ask} text={action()} />
        </p>
      )}
    </Show>
    <Show when={props.ask.asksApproval && props.ask.delivery === 'ready'}>
      <Flag hue="alert" icon="shield-alert">
        Possible approval
      </Flag>
    </Show>
    <Show when={draftOf(props.ask).changed && !isOnlyShown(props.ask)}>
      <output class="block text-[14px] font-[550] text-warning">
        This question changed. Answer it again.
      </output>
    </Show>
  </>
)

const partsClass = 'grid grid-cols-[minmax(0,1fr)] gap-5 max-md:gap-[18px]'

function Step(props: {
  ask: Ask
  at: number
  place: string
  way: string
  pictures: Pictures
  heading: (element: HTMLElement) => void
  isMoving: boolean
  mayPress: (event: MouseEvent) => boolean
  onMove: () => void
  beside: JSX.Element
  children: JSX.Element
}) {
  const name = createUniqueId()
  const shown = useSlides(props)
  const { question } = shown
  const isExact = () => mayBeApproval(props.ask)
  const exact = () => (isExact() ? bodyOf(props.ask, props.at) : '')
  const pieces = createMemo(() => (isExact() ? [] : piecesOf(props.ask, props.at)))
  const hasOwnPictures = () => shown.own().length > 0 && !shown.inOneRow()
  const hasWhy = () =>
    !!exact().trim() ||
    hasOwnPictures() ||
    pieces().some(({ words, facts, after }) => words || facts.length || after)
  const isBeside = () => hasOwnPictures() && !shown.illustrated()
  const typed = () => draftOf(props.ask).comments[props.at] ?? ''
  const shape = () =>
    shown.ratioOf(shown.slides().filter(({ option }) => option !== undefined || shown.inOneRow()))
  const columns = () => {
    const cards = question().options.length + (shown.inOneRow() ? shown.own().length : 0)
    if (cards > 4) return 3
    return cards === 4 && shape() >= 0.8 ? 2 : cards
  }
  const isPair = () => {
    const { options } = question()
    return (
      options.length === 2 &&
      options.every(
        ({ label, description, preview }) => !description && !preview && label.length < 14,
      )
    )
  }
  const OneChoice = (choice: { option: Option; index: number; class: string }) => (
    <Block
      ask={props.ask}
      at={props.at}
      class={choice.class}
      index={choice.index}
      name={name}
      isMoving={props.isMoving}
      mayPress={props.mayPress}
      onMove={props.onMove}
      option={choice.option}
    />
  )
  const besidePicture = 'flex-1 gap-2.5 rounded-[14px] px-[13px] py-3'
  const choices = () => (
    <Show
      when={shown.illustrated()}
      fallback={
        <div
          class={cn(
            'grid empty:hidden',
            !isOnlyShown(props.ask) && 'gap-2',
            isPair() && !isOnlyShown(props.ask) ? 'grid-cols-2' : 'grid-cols-[minmax(0,1fr)]',
          )}
        >
          <For each={question().options} keyed={false}>
            {(option, index) => (
              <OneChoice
                class={cn(
                  'gap-[13px] rounded-2xl pt-[15px] pr-[18px] pb-4 pl-[15px]',
                  isPair() && 'min-h-16 items-start',
                )}
                index={index}
                option={option()}
              />
            )}
          </For>
        </div>
      }
    >
      <div
        class={cn(
          'grid grid-cols-[repeat(var(--columns),minmax(0,1fr))] gap-3.5 *:flex *:min-w-0 *:flex-col *:gap-2 @max-[690px]/pane:grid-cols-2 @max-[690px]/pane:gap-x-2.5 @max-[690px]/pane:gap-y-4 max-md:[&>:last-child:nth-child(odd)]:col-span-2 max-md:[&>:last-child:nth-child(odd)]:grid max-md:[&>:last-child:nth-child(odd)]:grid-cols-subgrid',
          'md:[&>*>:first-child]:aspect-(--shape)! md:[&>*>:first-child]:max-h-[44dvh] md:[&>*>:first-child]:w-full md:[&>*>div:first-child]:aspect-auto! md:[&>*>div:first-child]:max-h-none',
        )}
        data-wide={columns() > 2 || shape() >= 0.8 ? '' : undefined}
        style={{ '--columns': columns(), '--shape': shape() }}
      >
        <Show when={shown.inOneRow()}>
          <For each={question().pictures} keyed={false}>
            {(picture, index) => (
              <div>
                <SlideButton index={index} pictures={props.pictures} shown={shown} />
                <span class="line-clamp-3 px-[13px] py-3 text-[14px] wrap-anywhere text-muted-foreground">
                  {picture().alt}
                </span>
              </div>
            )}
          </For>
        </Show>
        <For each={question().options} keyed={false}>
          {(option, index) => (
            <div>
              <OptionPicture option={index} pictures={props.pictures} shown={shown} />
              <OneChoice class={besidePicture} index={index} option={option()} />
            </div>
          )}
        </For>
      </div>
    </Show>
  )
  return (
    <>
      <div class={cn('grid gap-2.5', props.way)}>
        <Flags ask={props.ask} />
        <Show when={titleOf(props.ask, props.at).later}>
          {(when) => (
            <Flag hue="slate" icon="clock">
              Reminder for {when()}
            </Flag>
          )}
        </Show>
        <Heading ask={props.ask} ref={props.heading} text={titleOf(props.ask, props.at).title} />
        <Show when={pieces()[0]?.lead}>
          {(lead) => (
            <Formatted
              class="text-[16px] leading-[1.45] text-pretty @min-[820px]/pane:text-[17px] [&_strong]:font-normal!"
              text={`**${lead()}**`}
            />
          )}
        </Show>
        <Show when={isOnlyShown(props.ask)}>
          <WhyNotHere ask={props.ask} />
        </Show>
        <Show when={question().hint}>{(example) => <p class={hint}>Example: {example()}</p>}</Show>
        <Links ask={props.ask} class="mb-0 -ml-4 justify-start" place={props.place} />
      </div>
      <div
        class={cn(
          partsClass,
          isBeside() &&
            '@min-[820px]/pane:grid-cols-[minmax(0,1fr)_min(50%-16px,58dvh*var(--side))] @min-[820px]/pane:grid-rows-[auto_1fr] @min-[820px]/pane:gap-x-8',
          props.way,
        )}
        data-wide={isBeside() ? '' : undefined}
        style={{
          '--side':
            shown.drawn().length === 1 ? shown.ratioOf([shown.slides()[shown.drawn()[0]]]) : 2,
        }}
      >
        <Show when={hasWhy()}>
          <div
            class={cn(
              'grid grid-cols-[minmax(0,1fr)] gap-3',
              isBeside() && '@min-[820px]/pane:contents',
            )}
          >
            <div class="grid grid-cols-[minmax(0,1fr)] content-start gap-3 empty:hidden">
              <Show when={exact().trim()}>
                <Exact ask={props.ask} text={exact()} />
              </Show>
              <For each={pieces()} keyed={false}>
                {(piece) => (
                  <>
                    <Show when={piece().words}>{(words) => <Formatted text={words()} />}</Show>
                    <Facts facts={piece().facts} />
                    <Show when={piece().after}>{(words) => <Formatted text={words()} />}</Show>
                  </>
                )}
              </For>
            </div>
            <div
              class={cn(
                'min-w-0 empty:hidden',
                isBeside() &&
                  '@min-[820px]/pane:col-start-2 @min-[820px]/pane:row-span-2 @min-[820px]/pane:row-start-1',
              )}
            >
              <OwnPictures beside pictures={props.pictures} shown={shown} />
            </div>
          </div>
        </Show>
        <fieldset
          class="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3"
          disabled={isLocked(props.ask) && !isOnlyShown(props.ask)}
        >
          <legend class="sr-only">
            {spokenQuestion(props.ask, wordsOf(props.ask, question()).title)}
          </legend>
          <Show when={question().multiSelect && !isOnlyShown(props.ask)}>
            <p class={hint}>Choose one or more.</p>
          </Show>
          {choices()}
          <Show
            when={!isOnlyShown(props.ask)}
            fallback={
              <Show when={wordsIn(typed())}>
                <p class={hint}>You typed “{wordsIn(typed())}”</p>
              </Show>
            }
          >
            {props.children}
            <div class="pointer-fine:[&_[data-voice]>div]:bottom-2.5">
              <OwnWords
                ask={props.ask}
                at={props.at}
                beside={props.beside}
                mayPress={props.mayPress}
                class="min-h-11 rounded-[12px] py-[11px] pr-[46px] pl-3.5 text-[14px] leading-[1.45] max-md:min-h-[46px] max-md:leading-[1.35]"
              />
            </div>
          </Show>
        </fieldset>
      </div>
      <Viewer
        at={shown.open()}
        canChoose={!isLocked(props.ask)}
        chosen={draftOf(props.ask).picks[props.at]}
        ask={props.ask}
        name={wordsOf(props.ask, question()).title}
        onChoose={(option) =>
          pick(
            props.ask,
            props.at,
            question().multiSelect ? [...draftOf(props.ask).picks[props.at], option] : [option],
          )
        }
        onMove={shown.setOpen}
        pictures={props.pictures}
        slides={shown.slides()}
      />
    </>
  )
}

const mine = 'text-[16px] font-[650] wrap-anywhere whitespace-pre-wrap'

const Chosen = (props: { draft: Draft; at: number }) => (
  <For each={props.draft.picks[props.at]}>
    {(index) => {
      const option = () => props.draft.ask.questions[props.at].options[index]
      return (
        <span class="block not-first:mt-2">
          <b class={mine}>
            <AsAsked ask={props.draft.ask} text={option().label} />
          </b>
          <Show when={option().description}>
            {(about) => <Lines ask={props.draft.ask} text={about()} />}
          </Show>
          <Show when={option().preview}>{(preview) => <Preview text={preview()} />}</Show>
        </span>
      )
    }}
  </For>
)

function AnswerRow(props: { draft: Draft; at: number; isSent: boolean }) {
  const labels = () => chosenLabels(props.draft, props.at)
  const look = (): { icon?: IconName; hue: Hue } => {
    const { ask, picks } = props.draft
    const [first] = picks[props.at]
    if (first !== undefined) return choiceLook(ask, ask.questions[props.at].options[first], first)
    return { icon: isAnswered(props.draft, props.at) ? 'pencil' : 'circle-dot', hue: 'slate' }
  }
  const typed = () => props.draft.comments[props.at] ?? ''
  const words = () => (props.isSent ? sentWordsIn : wordsIn)(typed())
  return (
    <>
      <span
        class="grid size-9 place-items-center rounded-[10px] bg-(--block) text-(--ink)"
        data-hue={look().hue}
      >
        <HueIcon class="size-[18px]" icon={look().icon ?? 'check'} />
      </span>
      <span class="min-w-0">
        <Show when={props.draft.ask.questions.length > 1}>
          <span class="mb-0.5 block text-[14px] leading-[1.4] wrap-anywhere text-muted-foreground">
            <TitleText ask={props.draft.ask} text={titleOf(props.draft.ask, props.at).title} />
          </span>
        </Show>
        <Show
          when={labels().length}
          fallback={
            <Show
              when={isAnswered(props.draft, props.at)}
              fallback={<span class="text-muted-foreground">Not answered</span>}
            >
              <Show when={props.isSent} fallback={<b class={mine}>{words()}</b>}>
                <span class="text-muted-foreground">You answered</span>
              </Show>
            </Show>
          }
        >
          <Show when={props.isSent}>
            <span class="text-muted-foreground">You chose </span>
          </Show>
          <Show when={props.isSent} fallback={<Chosen at={props.at} draft={props.draft} />}>
            <b class={mine}>
              <Labels ask={props.draft.ask} labels={labels()} />
            </b>
          </Show>
        </Show>
        <Show
          when={words() && (props.isSent || !isAnswered(props.draft, props.at) || labels().length)}
        >
          <span class="block text-[14px] wrap-anywhere whitespace-pre-wrap">“{words()}”</span>
        </Show>
        <PicturesIn comment={typed()} isSent={props.isSent} />
        <Show when={!props.isSent}>
          <Waiting comment={typed()} />
          <TooLong comment={typed()} />
        </Show>
      </span>
    </>
  )
}

const rowClass =
  'grid w-full grid-cols-[36px_minmax(0,1fr)_18px] items-center gap-x-[13px] rounded-[14px] px-3 py-[11px] text-left text-[14px] leading-[1.45] font-normal whitespace-normal'

export const Answers = (props: { draft: Draft; onChange?: (at: number) => void }) => (
  <div class="-mx-3 grid grid-cols-[minmax(0,1fr)] gap-1">
    <For each={props.draft.ask.questions} keyed={false}>
      {(_, at) => (
        <Show
          when={props.onChange}
          fallback={
            <div class={rowClass}>
              <AnswerRow at={at} draft={props.draft} isSent />
            </div>
          }
        >
          {(change) => (
            <Button
              aria-label={`Change your answer to: ${spokenQuestion(props.draft.ask, titleOf(props.draft.ask, at).title)}`}
              class={cn(rowClass, 'hover:bg-foreground/4')}
              onClick={() => change()(at)}
              size={null}
              variant={null}
            >
              <AnswerRow at={at} draft={props.draft} isSent={false} />
              <HueIcon class="size-4 text-muted-foreground" icon="pencil" />
            </Button>
          )}
        </Show>
      )}
    </For>
  </div>
)

export function Closed(props: {
  ask: Ask | undefined
  place: string
  flag?: 'Answered' | 'Done'
  children: JSX.Element
}) {
  const title = () => {
    const { ask } = props
    if (!ask?.questions.length) return 'Question'
    const shared = bodyOf(ask, 0)
    const lead =
      ask.questions.length > 1 && !mayBeApproval(ask) && !isTangled(shared)
        ? contextOf(partsOf(ask, shared).top).lead
        : ''
    return lead || titleOf(ask, 0).title
  }
  return (
    <Page>
      <Show when={props.ask} fallback={<div class="md:hidden" />}>
        {(ask) => <Header ask={ask()} place={props.place} />}
      </Show>
      <div class="grid gap-2.5">
        <Show when={props.flag}>
          {(flag) => (
            <Flag hue="green" icon="check">
              {flag()}
            </Flag>
          )}
        </Show>
        <Heading ask={props.ask} text={title()} />
      </div>
      <output class="grid grid-cols-[minmax(0,1fr)] gap-3 text-[15px] leading-[1.5]">
        {props.children}
      </output>
    </Page>
  )
}

const Steps = (props: { ask: Ask; at: number; onGo: (at: number) => void }) => (
  <div class="ml-auto flex gap-[5px] max-md:gap-1.5" data-hue="lilac">
    <For each={props.ask.questions} keyed={false}>
      {(_, at) => {
        const isNow = () => at === props.at
        const isDone = () => isAnswered(draftOf(props.ask), at)
        return (
          <Button
            aria-current={isNow() ? 'step' : undefined}
            aria-label={`Question ${at + 1} of ${props.ask.questions.length}${isDone() ? ', answered' : ''}`}
            class={cn(
              'relative h-[30px] w-[34px] rounded-[8px] text-[14px] font-[650] transition-[background-color,color,transform] duration-[250ms] max-md:h-[34px] max-md:w-[38px] max-md:after:absolute max-md:after:-inset-x-[3px] max-md:after:-inset-y-[7px] motion-reduce:transition-none',
              isNow()
                ? '-translate-y-[3px] bg-brand text-brand-foreground'
                : isDone()
                  ? 'bg-(--cockpit-build) text-(--ink)'
                  : 'bg-foreground/7 text-foreground/75',
            )}
            onClick={() => props.onGo(at)}
            size={null}
            variant={null}
          >
            <Show when={isDone() && !isNow()} fallback={at + 1}>
              <HueIcon
                class="animate-[cockpit-tick_.3s_cubic-bezier(.3,1.7,.5,1)] motion-reduce:animate-none"
                icon="check"
                strokeWidth={3}
              />
            </Show>
          </Button>
        )
      }}
    </For>
  </div>
)

export function OpenQuestion(props: { ask: Ask; place: string; refresh: () => Promise<unknown> }) {
  const pictures = usePictures(() => props.ask)
  const { draft, ready, busy, left, part, sentence, press, recheck, Box } = useSending(props)
  const count = () => props.ask.questions.length
  const several = () => count() > 1
  const firstLeft = () => props.ask.questions.findIndex((_, at) => !isAnswered(draft(), at))
  const [step, setStep] = createSignal(
    untrack(() => (isOnlyShown(props.ask) ? 0 : firstLeft() < 0 ? count() : firstLeft())),
  )
  const [way, setWay] = createSignal('')
  const [moving, setMoving] = createSignal(false)
  const at = createMemo(() =>
    several() ? Math.min(step(), isOnlyShown(props.ask) ? count() - 1 : count()) : 0,
  )
  const isLast = () => several() && at() === count()
  const mayPress = usePressGuard(
    () =>
      [
        props.ask.qid,
        props.ask.revision,
        props.ask.delivery,
        props.ask.offSince !== undefined,
        at(),
      ].join(' '),
    false,
    () => !mayBeApproval(props.ask),
  )
  const maySend = usePressGuard(
    () => storedIn(draft().comments),
    true,
    () => !mayBeApproval(props.ask),
  )
  let heading: HTMLElement | undefined
  let page: HTMLElement | undefined
  let stop: Cancel | undefined
  onCleanup(() => stop?.())
  createEffect(at, (_, before) => {
    if (before === undefined) return
    heading?.focus({ preventScroll: true })
    page?.scrollIntoView({ block: 'start' })
  })
  const goTo = (to: number) => {
    stop?.()
    setMoving(false)
    setWay(
      `motion-reduce:animate-none ${to >= at() ? 'animate-[cockpit-from-right_.3s_cubic-bezier(.32,.72,0,1)]' : 'animate-[cockpit-from-left_.3s_cubic-bezier(.32,.72,0,1)]'}`,
    )
    setStep(to)
  }
  const next = () => {
    const open = props.ask.questions.flatMap((_, each) =>
      each === at() || isAnswered(draft(), each) ? [] : [each],
    )
    const later = open.find((each) => each > at())
    return later ?? (takesPart(props.ask) ? count() : (open[0] ?? count()))
  }
  const arrive = () => {
    if (isAnswered(draft(), at())) goTo(next())
    else setMoving(false)
  }
  const moveOn = () => {
    if (!several()) return
    stop?.()
    setMoving(true)
    const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches
    stop = deadline(isCalm ? 0 : seenTickMs, arrive)
  }
  const send = (words: () => string) => (
    <Button
      aria-label={ready() ? sentence() : `Send your answer to ${askerOf(props.ask)}`}
      class={cn(goButton, isLast() && 'max-md:w-full')}
      data-agent-confirm={`Send this answer to ${shownLane(props.ask)}`}
      disabled={busy() || !ready()}
      onClick={(event) => {
        if (mayPress(event) && maySend(event)) void press()
      }}
    >
      {busy() ? 'Sending…' : words()}
    </Button>
  )
  const isToTick = () => !!props.ask.todo && !hasText(draft())
  const finish = () => (
    <Finish ask={props.ask} class={goButton} mayPress={mayPress} refresh={props.refresh} />
  )
  const goOn = (event: MouseEvent) => {
    if (mayPress(event)) goTo(next())
  }
  const go = () => (
    <Show
      when={several()}
      fallback={
        <Show when={isToTick()} fallback={send(part)}>
          {finish()}
        </Show>
      }
    >
      <Show when={isToTick()}>{finish()}</Show>
      <Show when={!moving()}>
        <Show
          when={isAnswered(draft(), at())}
          fallback={
            <Show when={takesPart(props.ask)}>
              <Button class={goButton} onClick={goOn} variant="outline">
                Skip
              </Button>
            </Show>
          }
        >
          <Button
            class={cn(goButton, 'animate-[cockpit-come_.2s_ease-out] motion-reduce:animate-none')}
            onClick={goOn}
          >
            Next
          </Button>
        </Show>
      </Show>
    </Show>
  )
  const beforeSending = () => (
    <>
      <Show when={hasWordsToChoose(draft())}>
        <p class={hint}>{readAgain(draft())}</p>
      </Show>
      <Show when={props.ask.delivery === 'ready' && (props.ask.approval || props.ask.asksApproval)}>
        <p class="min-h-[1lh] text-[14px] font-[550] text-warning">
          {ready() ? countsAs(draft()) : ''}
        </p>
      </Show>
    </>
  )
  const last = () => {
    const bodies = () =>
      mayBeApproval(props.ask)
        ? props.ask.questions
            .map((_, each) => bodyOf(props.ask, each))
            .filter((body) => body.trim())
        : []
    return (
      <div class={cn('grid gap-5', way())}>
        <Flags ask={props.ask} />
        <Heading ref={(element) => (heading = element)} text="Your answers" />
        <div class={partsClass}>
          <Show when={bodies().length}>
            <div class="grid grid-cols-[minmax(0,1fr)] content-start gap-3">
              <For each={bodies()} keyed={false}>
                {(body) => <Exact ask={props.ask} text={body()} />}
              </For>
            </div>
          </Show>
          <div class="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
            <Answers draft={draft()} onChange={goTo} />
            <TooLongTogether draft={draft()} />
            <Show when={!ready() && left() && !hasWordsToChoose(draft())}>
              <Show
                when={!takesPart(props.ask)}
                fallback={
                  <Show when={!answeredIn(draft())}>
                    <p class={hint}>Answer at least one question</p>
                  </Show>
                }
              >
                <Button
                  class="-ml-1.5 min-h-7 justify-self-start px-1.5 text-[14px] text-brand max-md:min-h-11"
                  onClick={() => goTo(firstLeft())}
                  size={null}
                  variant="ghost"
                >
                  {left()} {answeredIn(draft()) ? 'more ' : ''}to answer
                </Button>
              </Show>
            </Show>
            <Show when={ready() && left()}>
              <p class={hint}>
                {left() === 1
                  ? 'The other one stays unanswered.'
                  : `The other ${left()} stay unanswered.`}
              </p>
            </Show>
            {beforeSending()}
            <div>{send(() => `${part()} to ${shownLane(props.ask)}`)}</div>
          </div>
        </div>
      </div>
    )
  }
  return (
    <section
      aria-label={`Question from ${shownLane(props.ask)}`}
      class="scroll-mt-6 text-[14px] leading-[1.45] max-md:scroll-mt-4"
      ref={(element) => (page = element)}
    >
      <Box />
      <Page>
        <Header ask={props.ask} place={props.place}>
          <Show when={several()}>
            <Steps ask={props.ask} at={at()} onGo={goTo} />
          </Show>
        </Header>
        <For each={[at()]}>
          {(now) => (
            <Show when={!several() || now < count()} fallback={last()}>
              <Step
                ask={props.ask}
                at={now}
                beside={go()}
                heading={(element) => (heading = element)}
                isMoving={moving()}
                mayPress={mayPress}
                onMove={moveOn}
                pictures={pictures}
                place={props.place}
                way={way()}
              >
                <Show when={!several()}>{beforeSending()}</Show>
              </Step>
            </Show>
          )}
        </For>
        <div class="empty:hidden">
          <Show
            when={props.ask.delivery === 'ready'}
            fallback={
              <Show when={isOnlyShown(props.ask)} fallback={<WhyNotHere ask={props.ask} />}>
                <TickInstead ask={props.ask} mayPress={mayPress} refresh={props.refresh} />
              </Show>
            }
          >
            <Show when={props.ask.adds}>{(limits) => <p class={hint}>{limits()}</p>}</Show>
            <Show when={!props.ask.comments}>
              <p class={hint}>Comments are not available for this question.</p>
            </Show>
            <Told ask={props.ask} onCheck={recheck} />
          </Show>
        </div>
      </Page>
    </section>
  )
}
