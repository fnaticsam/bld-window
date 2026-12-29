import { ArrowUpRight } from '@lucide/solid'
import { createMemo, createSignal, For, Match, onSettled, Show, Switch } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { cn, Dictation, formatTime, Provided, useProvided } from '@/sdk/solid'
import { Button, buttonVariants } from '@/components/ui/button.solid.tsx'
import { Textarea } from '@/components/ui/input.solid.tsx'
import { laneName, otherThan } from '../../lib/lane-name.shared.ts'
import { plainWords, wordsOf } from '../../lib/question-words.shared.ts'
import { CockpitNavigation, LeadMark } from '../cockpit/ui.solid.tsx'
import { ApprovalBox, useScans } from '../cockpit-confirm/ui.solid.tsx'
import type { Approval as ApprovalDialog } from '../cockpit-confirm/ui.solid.tsx'
import { AnswerBox, AnswerNotes } from './answer-box.solid.tsx'
import { hasPictures, picturesWord, togetherTooLongBy, tooLongBy, wordsIn } from './attached.web.ts'
import {
  answeredIn,
  answerToApprove,
  approve,
  check,
  chooseWords,
  comment,
  draftOf,
  finishTodo,
  isAnswered,
  isComplete,
  isCutOff,
  prepare,
  sendUnlessScanNeeded,
  takesWords,
  unsureOf,
} from './drafts.web.ts'
import type { Draft } from './drafts.web.ts'
import { spokenQuestion } from './exact.solid.tsx'
import { failureOf, PictureView, shapeOf } from './pictures.solid.tsx'
import type { Pictures, Slide } from './pictures.solid.tsx'
import type { Ask, Question } from './refs.ts'
import { throughLedger, throughTerminal } from './route.web.ts'
import type { OpenPicker } from './route.web.ts'

export const questionBox =
  'md:mx-auto md:max-w-[740px] md:rounded-(--cockpit-box-corner) md:bg-card md:p-5 md:shadow-(--cockpit-box-lift) @min-[820px]/pane:has-data-wide:max-w-[1100px] @min-[820px]/pane:px-7 @min-[820px]/pane:pt-6 @min-[820px]/pane:pb-7'

export const titleSize =
  'text-[21px] leading-[1.26] tracking-[-0.5px] max-md:text-[23px] max-md:leading-[1.22] max-md:tracking-[-0.65px] @min-[820px]/pane:text-[22px]'

export const askDay = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export const askTime = (at: number) =>
  Date.now() - at < 12 * 3_600_000 ? formatTime(at) : askDay(at)

export const AskMark = (props: { ask: Ask; class: string }) => (
  <LeadMark
    class={cn('shrink-0', !props.ask.lead && 'text-muted-foreground', props.class)}
    lead={props.ask.lead}
  />
)

export const chosenLabels = (draft: Draft, at: number) =>
  draft.picks[at].map((option) => draft.ask.questions[at].options[option].label)

export const listed = (labels: string[]) =>
  labels.length < 2 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`

export const allChosen = (draft: Draft) =>
  listed([
    ...draft.ask.questions.flatMap((_, at) => chosenLabels(draft, at).map((label) => `“${label}”`)),
    ...(draft.picks.some((picks, at) => !picks.length && isAnswered(draft, at))
      ? ['your answer']
      : []),
  ])

export const askerOf = ({ lane, project }: Pick<Ask, 'lane' | 'project'>) =>
  otherThan(lane, project) ? `${laneName(lane)} in ${project}` : laneName(lane)

export const isOnlyShown = (ask: Ask) =>
  ask.delivery === 'terminal' ||
  ask.delivery === 'chat' ||
  (ask.delivery === 'pending' && draftOf(ask).state !== 'sending')

export const CannotAnswer = (props: { title?: string; why?: string; children?: JSX.Element }) => (
  <div class="flex items-center gap-3 rounded-[12px] bg-warning/10 px-3.5 py-3 text-[14px] leading-[1.45] max-md:flex-col max-md:items-stretch">
    <output class="min-w-0 flex-1 wrap-anywhere">
      <b class="block font-semibold text-warning">{props.title ?? 'You can’t answer this here'}</b>
      <Show when={props.why}>
        <span class="block">{props.why}</span>
      </Show>
    </output>
    {props.children}
  </div>
)

export const HostOff = (props: { ask: Ask }) => (
  <CannotAnswer
    title={`${props.ask.host} does not answer`}
    why={`Last seen ${askTime(props.ask.offSince!)}. You can answer when it is back, if it is still open.`}
  />
)

function AnswerWaits(props: { ask: Ask; since: number }) {
  const scans = useScans()
  const pictures = () => draftOf(props.ask).comments.filter(hasPictures)
  const what = () => {
    if (props.ask.approval && scans() !== 'off')
      return 'Your approval may run out before it is back.'
    if (pictures().length)
      return `Your ${picturesWord(pictures().join('\n'))} can only go when it is back.`
    return 'It gets your answer when it is back.'
  }
  return (
    <output class="block text-[14px] wrap-anywhere text-warning">
      {props.ask.host} does not answer. Last seen {askTime(props.since)}. {what()}
    </output>
  )
}

export const WhileOff = (props: { ask: Ask }) => (
  <Show when={props.ask.delivery === 'ready' ? props.ask.offSince : undefined}>
    {(since) => <AnswerWaits ask={props.ask} since={since()} />}
  </Show>
)

function OwnChat(props: { ask: Ask; inChat?: boolean; isAgain?: boolean }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const href = () => {
    const { app } = props.ask
    if (!app) return undefined
    const { protocol, hostname } = location
    const isHere = /^(?:127\.0\.0\.1|localhost|\[::1\])$/.test(hostname)
    const base =
      app.origin ??
      (isHere
        ? `http://${hostname}:${app.port}`
        : app.tailnetPort && hostname.endsWith('.ts.net')
          ? `${protocol}//${hostname}:${app.tailnetPort}`
          : undefined)
    return (
      base &&
      `${base}/?conversation=${app.conversation}${app.message ? `&message=${app.message}` : ''}`
    )
  }
  return (
    <CannotAnswer why={props.ask.why}>
      <Show when={!props.isAgain}>
        <Show
          when={href()}
          fallback={
            <Show when={!props.inChat}>
              <Button
                class="max-md:h-11"
                onClick={() =>
                  nav()?.open(
                    { page: 'agent', lane: props.ask.laneId },
                    props.ask.place ?? undefined,
                  )
                }
              >
                Open its chat
              </Button>
            </Show>
          }
        >
          {(url) => (
            <a
              class={cn(buttonVariants(), 'max-md:h-11')}
              href={url()}
              rel="noopener noreferrer"
              target="_blank"
            >
              Open its chat
              <ArrowUpRight />
            </a>
          )}
        </Show>
      </Show>
    </CannotAnswer>
  )
}

export function Preview(props: { text: string }) {
  const [hasMore, setHasMore] = createSignal(false)
  let box: HTMLElement | undefined
  const measure = () => setHasMore(box!.scrollWidth - box!.scrollLeft - box!.clientWidth > 1)
  onSettled(() => {
    const observer = new ResizeObserver(measure)
    observer.observe(box!)
    return () => observer.disconnect()
  })
  return (
    <small
      class={cn(
        'mt-1 block overflow-x-auto font-mono text-[11px] whitespace-pre text-muted-foreground max-md:text-[12px]',
        hasMore() && 'max-md:mask-r-from-80%',
      )}
      onScroll={measure}
      ref={(element) => (box = element)}
    >
      {props.text}
    </small>
  )
}

const slidesOf = (question: Question): Slide[] => [
  ...question.pictures.map((picture) => ({ picture, title: picture.alt, recommended: false })),
  ...question.options.flatMap(({ picture, label, recommended }, option) =>
    picture ? { picture, title: label, option, recommended } : [],
  ),
]

const mostBeside = 4

export function Shots(props: {
  count: number
  narrow: boolean
  slides?: boolean
  beside?: boolean
  children: JSX.Element
}) {
  const [at, setAt] = createSignal(0)
  return (
    <>
      <div class={cn('@container my-3.5', props.beside && 'md:my-0')}>
        <div
          class={cn(
            'grid grid-cols-[minmax(0,var(--shot))] justify-start gap-3 max-md:-mx-(--card-edge) max-md:flex max-md:snap-x max-md:snap-mandatory max-md:scroll-px-(--card-edge) max-md:overflow-x-auto max-md:px-(--card-edge) max-md:pb-1 max-md:[scrollbar-width:none]',
            props.count > 1 && '@min-[360px]:grid-cols-[repeat(2,minmax(0,var(--shot)))]',
            (props.count === 3 || props.count > mostBeside) &&
              '@min-[540px]:grid-cols-[repeat(3,minmax(0,var(--shot)))]',
            props.slides && 'md:flex md:overflow-x-auto md:pb-1',
            props.beside && 'md:flex md:flex-wrap md:items-start',
          )}
          onScroll={({ currentTarget: row }) => {
            const { left } = row.getBoundingClientRect()
            const isAtEnd = row.scrollLeft + row.clientWidth >= row.scrollWidth - 1
            const first = [...row.children].findIndex((shot) => {
              const box = shot.getBoundingClientRect()
              return box.left + box.width / 2 > left
            })
            setAt(isAtEnd ? props.count - 1 : Math.max(0, first))
          }}
          style={{ '--shot': props.narrow ? '226px' : '1fr' }}
        >
          {props.children}
        </div>
      </div>
      <Show when={props.count > 1}>
        <p class="mb-2 text-center text-[12px] text-muted-foreground tabular-nums md:hidden">
          {at() + 1} of {props.count}
        </p>
      </Show>
    </>
  )
}

function PictureButton(props: {
  slide: Slide
  ratio: number
  pictures: Pictures
  onOpen: () => void
}) {
  const frame = 'block w-full overflow-hidden rounded-2xl border border-input bg-muted shadow-sm'
  return (
    <Show
      when={failureOf(props.pictures, props.slide.picture)}
      fallback={
        <Button
          aria-label={`${props.slide.title}, full screen`}
          class={cn(
            frame,
            'cursor-zoom-in font-normal whitespace-normal hover:border-foreground/40',
          )}
          onClick={() => props.onOpen()}
          size={null}
          style={{ 'aspect-ratio': String(props.ratio) }}
          variant={null}
        >
          <PictureView picture={props.slide.picture} pictures={props.pictures} />
        </Button>
      }
    >
      <div class={frame} style={{ 'aspect-ratio': String(props.ratio) }}>
        <PictureView
          picture={props.slide.picture}
          pictures={props.pictures}
          retry={`Try again: ${props.slide.title}`}
        />
      </div>
    </Show>
  )
}

function Spoken(props: { ask: Ask; at: number; name: string; notices?: HTMLElement }) {
  return (
    <div class="relative" data-voice="alone">
      <div class="absolute right-1 bottom-1 rounded-[8px] bg-card pointer-fine:bottom-2">
        <Provided
          input={{
            conversation: undefined,
            get insert() {
              const { ask, at } = props
              return (words: string) => {
                const before = draftOf(ask).comments[at]?.trimEnd()
                comment(ask, at, `${before ? `${before} ` : ''}${words}`)
              }
            },
            level: () => {},
            get name() {
              return props.name
            },
            get notices() {
              return props.notices
            },
            get place() {
              return `cockpit-inbox:${props.ask.qid}:${props.at}`
            },
            preview: () => {},
          }}
          last
          point={Dictation}
        />
      </div>
    </div>
  )
}

export const categoryNames = (categories: string[]) =>
  categories.map((category) => category.replaceAll(/[_-]/g, ' ')).join(', ')

const wholeLines = (text: string) =>
  `\n${text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => line.trim().replace(/[.?!]+$/, ''))
    .join('\n')}\n`

export function Links(props: { ask: Ask; place: string; class?: string }) {
  const nav = useProvided(CockpitNavigation, () => null)
  const prototype = () => (props.ask.place === props.place ? props.ask.prototype : null)
  return (
    <div class={cn('mb-2 flex flex-wrap justify-center gap-2 empty:hidden', props.class)}>
      <Show when={prototype()}>
        {(about) => (
          <Button
            class="text-brand max-md:h-11"
            onClick={() =>
              nav()?.open({
                page: 'design',
                prototype: about().id,
                version: about().version ?? undefined,
              })
            }
            variant="link"
          >
            Open prototype
          </Button>
        )}
      </Show>
    </div>
  )
}

export function Finish(props: {
  ask: Ask
  class?: string
  mayPress?: (event: MouseEvent) => boolean
  refresh: () => Promise<unknown>
}) {
  const draft = () => draftOf(props.ask)
  return (
    <Show when={props.ask.todo}>
      <Button
        class={cn('max-md:h-11', props.class)}
        data-agent-confirm={`Tick this to-do of ${askerOf(props.ask)}`}
        disabled={draft().state !== 'open'}
        onClick={(event) => {
          if (props.mayPress?.(event) ?? true) void finishTodo(props.ask, props.refresh)
        }}
      >
        {draft().state === 'sending' && draft().done ? 'Sending…' : 'Done'}
      </Button>
    </Show>
  )
}

const asksToSend = /[^.]*\b(?:send it|and send) again\b[^.]*\./i

export function Told(props: { ask: Ask; onCheck: () => unknown }) {
  const draft = () => draftOf(props.ask)
  const message = () =>
    props.ask.delivery === 'terminal'
      ? draft().message?.replace(asksToSend, '').trim()
      : draft().message
  return (
    <>
      <Show when={draft().lost}>
        <p class="mt-2 flex items-center gap-1 text-warning" role="alert">
          Not confirmed.
          <Button
            class="min-h-7 px-1.5 text-[12px] text-brand max-md:min-h-11"
            onClick={() => props.onCheck()}
            size={null}
            variant="ghost"
          >
            Check
          </Button>
        </p>
      </Show>
      <Show when={message()}>
        {(words) => (
          <p class="mt-2 wrap-anywhere text-error" role="alert">
            {words()}
          </p>
        )}
      </Show>
    </>
  )
}

export function useSlides(props: { ask: Ask; at: number; pictures: Pictures }) {
  const question = () => props.ask.questions[props.at]
  const slides = createMemo(() => slidesOf(question()))
  const [open, setOpen] = createSignal<number>()
  const ratioOf = (shown: Slide[]) =>
    Math.min(
      2,
      Math.max(0.5, Math.min(...shown.map(({ picture }) => shapeOf(props.pictures, picture)))),
    )
  const illustrated = () => question().options.some(({ picture }) => picture)
  const shots = () => question().pictures.length + question().options.length
  const isFailed = (at: number) => !!failureOf(props.pictures, slides()[at].picture)
  const own = createMemo(() => question().pictures.map((_, at) => at))
  const drawn = createMemo(() => own().filter((at) => !isFailed(at)))
  const failed = createMemo(() => own().filter(isFailed))
  return {
    question,
    slides,
    open,
    setOpen,
    ratioOf,
    ratio: () => ratioOf(slides()),
    slideOf: (option: number) => slides().findIndex((slide) => slide.option === option),
    illustrated,
    shots,
    inOneRow: () => illustrated() && shots() <= mostBeside,
    own,
    drawn,
    failed,
    besideText: () => !illustrated() && own().length === 1 && drawn().length === 1,
  }
}
type Shown = ReturnType<typeof useSlides>

export const SlideButton = (props: {
  shown: Shown
  index: number
  pictures: Pictures
  ratio?: number
}) => (
  <PictureButton
    onOpen={() => props.shown.setOpen(props.index)}
    pictures={props.pictures}
    ratio={props.ratio ?? props.shown.ratio()}
    slide={props.shown.slides()[props.index]}
  />
)

export const OptionPicture = (props: { shown: Shown; option: number; pictures: Pictures }) => (
  <Show
    when={props.shown.slideOf(props.option) >= 0}
    fallback={
      <span
        class="grid place-items-center rounded-2xl border border-dashed border-input text-[12px] text-muted-foreground"
        style={{ 'aspect-ratio': String(props.shown.ratio()) }}
      >
        No picture
      </span>
    }
  >
    <SlideButton
      index={props.shown.slideOf(props.option)}
      pictures={props.pictures}
      shown={props.shown}
    />
  </Show>
)

export function OwnPictures(props: { shown: Shown; pictures: Pictures; beside?: boolean }) {
  const captions = createMemo(() => [
    ...new Set(
      props.shown.question().pictures.flatMap((each) => ('from' in each && each.caption) || []),
    ),
  ])
  return (
    <Show when={props.shown.own().length && !props.shown.inOneRow()}>
      <div class={cn('min-w-0', props.beside && 'md:grid md:grid-cols-[minmax(0,1fr)] md:gap-2.5')}>
        <Show when={props.shown.drawn().length}>
          <Shots
            count={props.shown.drawn().length}
            narrow={
              props.shown.ratioOf(props.shown.drawn().map((at) => props.shown.slides()[at])) < 0.8
            }
            beside={props.beside}
            slides={!props.beside && props.shown.drawn().length > 2}
          >
            <For each={props.shown.drawn()}>
              {(at) => {
                const shape = () => props.shown.ratioOf([props.shown.slides()[at]])
                return (
                  <div
                    class={cn(
                      'min-w-0 max-md:w-[max(60%,min(85%,calc(38dvh*var(--ratio))))] max-md:shrink-0 max-md:snap-start max-md:only:w-[max(60%,min(100%,calc(38dvh*var(--ratio))))]',
                      props.beside
                        ? 'md:max-w-[calc(32dvh*var(--ratio))] md:grow-[calc(10*var(--ratio))] md:basis-[min(calc(29cqw*var(--ratio)),calc(50cqw-6px))] md:only:max-w-[calc(44dvh*var(--ratio))] @min-[820px]/pane:only:max-w-[calc(58dvh*var(--ratio))]'
                        : props.shown.drawn().length > 2 &&
                            'md:w-[calc(240px*var(--ratio))] md:shrink-0',
                    )}
                    style={{ '--ratio': String(shape()) }}
                  >
                    <SlideButton
                      index={at}
                      pictures={props.pictures}
                      ratio={shape()}
                      shown={props.shown}
                    />
                  </div>
                )
              }}
            </For>
          </Shots>
        </Show>
        <For each={captions()}>
          {(caption) => (
            <p class="mb-2 text-[12px] wrap-anywhere text-muted-foreground">
              {plainWords(caption)}
            </p>
          )}
        </For>
        <For each={props.shown.failed()}>
          {(at) => (
            <div class="mb-2 flex items-center gap-3 text-[12px] text-muted-foreground">
              <p class="min-w-0 flex-1 wrap-anywhere">
                Can’t show {props.shown.slides()[at].title}.{' '}
                {failureOf(props.pictures, props.shown.slides()[at].picture)?.error}
              </p>
              <Show when={!failureOf(props.pictures, props.shown.slides()[at].picture)?.isLasting}>
                <Button
                  aria-label={`Try again: ${props.shown.slides()[at].title}`}
                  class="max-md:h-11"
                  onClick={() => props.pictures.retry(props.shown.slides()[at].picture.hash)}
                  size="sm"
                  variant="outline"
                >
                  Try again
                </Button>
              </Show>
            </div>
          )}
        </For>
      </div>
    </Show>
  )
}

export const TooLongTogether = (props: { draft: Draft }) => (
  <Show when={togetherTooLongBy(props.draft)}>
    {(over) => (
      <output class="mt-1 block text-[12px] text-warning">
        Your answer is too long to send in one go, by about {over().toLocaleString()} characters.
        Shorten it. Your text stays here.
      </output>
    )}
  </Show>
)

export function OwnWords(props: {
  ask: Ask
  at: number
  class: string
  beside?: JSX.Element
  mayPress: (event: MouseEvent) => boolean
}) {
  const [notices, setNotices] = createSignal<HTMLElement>()
  const question = () => props.ask.questions[props.at]
  const title = () => spokenQuestion(props.ask, wordsOf(props.ask, question()).title)
  const draft = () => draftOf(props.ask)
  const typed = () => draft().comments[props.at] ?? ''
  const label = () =>
    isComment() ? `Comment on “${title()}”, optional` : `Your answer to “${title()}”`
  const placeholder = () =>
    isComment()
      ? takesWords(props.ask)
        ? 'Add a comment'
        : 'Add a comment (optional)'
      : question().options.length
        ? 'Or type your own answer'
        : 'Type your answer'
  const isComment = () => !takesWords(props.ask) || draft().picks[props.at].length > 0
  return (
    <Show when={props.ask.comments} fallback={props.beside}>
      <div class="flex items-end gap-2">
        <div class="min-w-0 flex-1">
          <Show
            when={!takesWords(props.ask)}
            fallback={
              <AnswerBox
                ask={props.ask}
                at={props.at}
                label={label()}
                name={title()}
                placeholder={placeholder()}
              />
            }
          >
            <Textarea
              aria-label={label()}
              autoResize
              class={cn('block max-h-60 resize-none bg-card max-md:text-[16px]', props.class)}
              onValueChange={(text) => comment(props.ask, props.at, text)}
              placeholder={placeholder()}
              rows={1}
              spellcheck
              value={typed()}
            />
            <Spoken ask={props.ask} at={props.at} name={title()} notices={notices()} />
          </Show>
        </div>
        {props.beside}
      </div>
      <div ref={setNotices} />
      <AnswerNotes comment={typed()} />
      <Show when={!tooLongBy(typed()) && typed().trim()}>
        <TooLongTogether draft={draft()} />
      </Show>
      <Show when={!isComment() && draft().keptWords?.[props.at]}>
        {(kept) => (
          <label class="mt-2 flex min-h-11 cursor-pointer items-center gap-[11px] rounded-[10px] border border-input bg-card px-3 has-checked:border-brand/60 has-checked:bg-brand/5">
            <input
              checked={kept() === 'chosen'}
              class="size-[15px] shrink-0 accent-brand"
              onChange={({ currentTarget: { checked } }) =>
                chooseWords(props.ask, props.at, checked)
              }
              onClick={(event) => {
                if (!props.mayPress(event)) event.preventDefault()
              }}
              type="checkbox"
            />
            {wordsIn(typed())
              ? 'Use the words I typed before'
              : `Use the ${picturesWord(typed())} I attached before`}
          </label>
        )}
      </Show>
    </Show>
  )
}

export function actionNotAsked({ approval, questions }: Ask) {
  const declared = approval?.action.trim() ?? ''
  const isAsked = questions.some(({ question }) =>
    wholeLines(question).includes(wholeLines(declared)),
  )
  return isAsked ? '' : declared
}

export function readAgain({ picks, comments, keptWords }: Draft) {
  const kept = comments.filter((_, at) => !picks[at].length && keptWords?.[at] === 'to choose')
  return kept.some(wordsIn)
    ? 'Your words were kept. Read the question again, then choose them or change them'
    : `Your ${picturesWord(kept.join('\n'))} stayed attached. Read the question again, then choose what to send`
}

export const countsAs = ({ ask: { approval, asksApproval }, picks, comments }: Draft) =>
  approval
    ? 'This counts as your approval.'
    : asksApproval && (picks.some((chosen) => chosen.length) || comments.some(wordsIn))
      ? 'This may count as your approval.'
      : ''

export const WhyNotHere = (props: { ask: Ask; inChat?: boolean; isAgain?: boolean }) => (
  <Switch
    fallback={
      <CannotAnswer
        why={
          props.ask.why ??
          `${props.ask.truncated ? 'This question is shortened here. ' : ''}Answer in its terminal on ${props.ask.host}.`
        }
      />
    }
  >
    <Match when={props.ask.delivery === 'terminal' && props.ask.offSince !== undefined}>
      <HostOff ask={props.ask} />
    </Match>
    <Match when={props.ask.delivery === 'chat'}>
      <OwnChat ask={props.ask} inChat={props.inChat} isAgain={props.isAgain} />
    </Match>
    <Match when={props.ask.delivery === 'pending'}>
      <CannotAnswer title="An answer is already being recorded" />
    </Match>
  </Switch>
)

export const TickInstead = (props: {
  ask: Ask
  mayPress?: (event: MouseEvent) => boolean
  refresh: () => Promise<unknown>
}) => (
  <>
    <Show when={props.ask.delivery === 'chat' && props.ask.todo}>
      <div class="mt-2.5 flex justify-end max-md:flex-col">
        <Finish ask={props.ask} mayPress={props.mayPress} refresh={props.refresh} />
      </div>
      <Told ask={props.ask} onCheck={() => finishTodo(props.ask, props.refresh, true)} />
    </Show>
    <Show when={isCutOff(props.ask)}>
      <Told
        ask={props.ask}
        onCheck={() => check(props.ask, throughLedger(props.ask), props.refresh)}
      />
    </Show>
  </>
)

export function useSending(props: {
  ask: Ask
  picker?: OpenPicker
  showApproval?: (approval: ApprovalDialog) => void
  refresh: () => Promise<unknown>
}) {
  const draft = () => draftOf(props.ask)
  const ready = () => isComplete(draft())
  const left = () => props.ask.questions.length - answeredIn(draft())
  const part = () => {
    const all = props.ask.questions.length
    return ready() && left() ? `Send ${all - left()} of ${all}` : 'Send'
  }
  const scans = useScans()
  const route = () => (props.picker ? throughTerminal(props.picker) : throughLedger(props.ask))
  const [approving, setApproving] = createSignal<ApprovalDialog>()
  const ask = () => {
    const answer = answerToApprove(props.ask)
    if (!answer) return
    const through = route()
    const { refresh, showApproval: show = setApproving } = props
    show({
      deliver: (proof) => approve(answer, proof, through),
      expect: { ...through.expect, revision: answer.revision },
      onClose: () => {
        setApproving(undefined)
        void refresh()
      },
      prepare: () => prepare(answer, through),
      get unsure() {
        return unsureOf(answer)
      },
      where: through.where,
    })
  }
  return {
    draft,
    ready,
    left,
    part,
    busy: () => draft().state === 'sending',
    sentence: () =>
      `${part()}${part() === 'Send' ? '' : ':'} ${allChosen(draft())} to ${askerOf(props.ask)}`,
    press: async () => {
      if (props.picker || (props.ask.approval && scans() === 'on')) ask()
      else if ((await sendUnlessScanNeeded(props.ask, props.refresh)) === 'scan needed') ask()
    },
    recheck: () =>
      props.ask.todo
        ? finishTodo(props.ask, props.refresh, true)
        : check(props.ask, route(), props.refresh),
    Box: () => <Show when={approving()}>{(approval) => <ApprovalBox {...approval()} />}</Show>,
  }
}
