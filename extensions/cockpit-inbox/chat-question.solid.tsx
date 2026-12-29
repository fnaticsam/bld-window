import { createUniqueId, For, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { cn } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { shownLane } from '../../lib/lane-name.shared.ts'
import { wordsOf } from '../../lib/question-words.shared.ts'
import type { Approval as ApprovalDialog } from '../cockpit-confirm/ui.solid.tsx'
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
import { AsAsked, ExactText, spokenQuestion, TitleText } from './exact.solid.tsx'
import { mayBeApproval } from './approval.shared.ts'
import { wordsIn } from './attached.web.ts'
import { usePictures, Viewer } from './pictures.solid.tsx'
import type { Pictures } from './pictures.solid.tsx'
import { usePressGuard } from './press-guard.web.ts'
import { storedIn } from './uploads.web.ts'
import {
  actionNotAsked,
  askerOf,
  categoryNames,
  countsAs,
  Finish,
  isOnlyShown,
  Links,
  OptionPicture,
  OwnPictures,
  OwnWords,
  Preview,
  readAgain,
  Shots,
  SlideButton,
  TickInstead,
  Told,
  useSending,
  useSlides,
  WhileOff,
  WhyNotHere,
} from './question-parts.solid.tsx'
import type { Ask, Option } from './refs.ts'
import type { OpenPicker } from './route.web.ts'

const OptionText = (props: { ask: Ask; option: Option; stacked: boolean }) => (
  <span class="min-w-0 flex-1 wrap-anywhere">
    <b class={cn('font-[550]', props.stacked && 'block')}>
      <AsAsked ask={props.ask} text={props.option.label} />
    </b>
    <Show when={props.option.recommended}>
      <span
        class={cn(
          'inline-block rounded-[5px] bg-brand/10 px-1.5 py-[3px] text-[11px] leading-none font-medium whitespace-nowrap text-brand max-md:text-[12px]',
          props.stacked ? 'mt-1' : 'ml-1.5',
        )}
      >
        Recommended
      </span>
    </Show>
    <Show when={props.option.description}>
      <small class="block text-[12px] whitespace-pre-wrap text-muted-foreground">
        <AsAsked ask={props.ask} text={props.option.description} />
      </small>
    </Show>
    <Show when={props.option.preview}>{(text) => <Preview text={text()} />}</Show>
  </span>
)

function Choice(props: {
  ask: Ask
  at: number
  option: Option
  index: number
  name: string
  stacked: boolean
  mayPress: (event: MouseEvent) => boolean
}) {
  const many = () => props.ask.questions[props.at].multiSelect
  const picks = () => draftOf(props.ask).picks[props.at]
  const isTall = () => props.stacked || !!props.option.description || !!props.option.preview
  return (
    <label
      class={cn(
        'flex min-h-11 min-w-0 cursor-pointer items-start gap-[11px] rounded-[10px] border border-input bg-card px-3 hover:border-foreground/30 has-checked:border-brand/60 has-checked:bg-brand/5 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring has-disabled:cursor-default',
        isTall() ? 'py-[9px]' : 'py-[11px]',
      )}
    >
      <input
        checked={picks().includes(props.index)}
        class={cn(
          'mt-[3px] size-[15px] shrink-0 appearance-none border-2 border-foreground/40 outline-none checked:border-[4.5px] checked:border-brand',
          many() ? 'rounded-[4px]' : 'rounded-full',
        )}
        name={props.name}
        onChange={({ currentTarget: { checked } }) => {
          const others = many() ? picks().filter((item) => item !== props.index) : []
          pick(props.ask, props.at, checked ? [...others, props.index] : others)
        }}
        onClick={(event) => {
          if (!props.mayPress(event)) return event.preventDefault()
          if (!many() && takesWords(props.ask) && picks().includes(props.index))
            pick(props.ask, props.at, [])
        }}
        type={many() ? 'checkbox' : 'radio'}
      />
      <OptionText ask={props.ask} option={props.option} stacked={props.stacked} />
    </label>
  )
}

const shotClass =
  'flex min-w-0 flex-col gap-2 max-md:w-[60%] max-md:shrink-0 max-md:snap-start max-md:only:w-full'

function QuestionPart(props: {
  ask: Ask
  at: number
  pictures: Pictures
  locked: boolean
  mayPress: (event: MouseEvent) => boolean
  children: JSX.Element
}) {
  const name = createUniqueId()
  const question = () => props.ask.questions[props.at]
  const words = () => wordsOf(props.ask, question())
  const draft = () => draftOf(props.ask)
  const typed = () => draft().comments[props.at] ?? ''
  const shown = useSlides(props)
  const choose = (option: number) =>
    pick(
      props.ask,
      props.at,
      question().multiSelect ? [...draft().picks[props.at], option] : [option],
    )
  const options = () => (
    <Show
      when={shown.illustrated()}
      fallback={
        <div class="my-3.5 grid grid-cols-1 gap-2">
          <For each={question().options} keyed={false}>
            {(option, index) => (
              <Choice
                ask={props.ask}
                at={props.at}
                index={index}
                mayPress={props.mayPress}
                name={name}
                option={option()}
                stacked={false}
              />
            )}
          </For>
        </div>
      }
    >
      <Shots
        count={shown.inOneRow() ? shown.shots() : question().options.length}
        narrow={shown.ratio() < 0.8}
      >
        <Show when={shown.inOneRow()}>
          <For each={question().pictures} keyed={false}>
            {(picture, index) => (
              <div class={shotClass}>
                <SlideButton index={index} pictures={props.pictures} shown={shown} />
                <span
                  class={cn(
                    'line-clamp-3 wrap-anywhere text-muted-foreground',
                    !isOnlyShown(props.ask) && 'px-3 py-[9px]',
                  )}
                >
                  {picture().alt}
                </span>
              </div>
            )}
          </For>
        </Show>
        <For each={question().options} keyed={false}>
          {(option, index) => (
            <div class={shotClass}>
              <OptionPicture option={index} pictures={props.pictures} shown={shown} />
              <Show
                when={!isOnlyShown(props.ask)}
                fallback={<OptionText ask={props.ask} option={option()} stacked />}
              >
                <Choice
                  ask={props.ask}
                  at={props.at}
                  index={index}
                  mayPress={props.mayPress}
                  name={name}
                  option={option()}
                  stacked
                />
              </Show>
            </div>
          )}
        </For>
      </Shots>
    </Show>
  )
  return (
    <fieldset
      class="min-w-0 not-first:mt-5 not-first:border-t not-first:pt-5"
      disabled={props.locked && !isOnlyShown(props.ask)}
    >
      <legend class="sr-only">{spokenQuestion(props.ask, words().title)}</legend>
      <h3 class="text-[15px] leading-[1.35] font-semibold tracking-[-0.25px] text-balance wrap-anywhere whitespace-pre-wrap">
        <TitleText ask={props.ask} text={words().title} />
      </h3>
      <Show when={isOnlyShown(props.ask)}>
        <div class="my-2.5">
          <WhyNotHere ask={props.ask} inChat isAgain={props.at > 0} />
        </div>
      </Show>
      <Show when={words().body}>
        {(body) => (
          <Show
            when={mayBeApproval(props.ask)}
            fallback={
              <Markdown
                class="mt-1 wrap-anywhere text-muted-foreground [&_p]:whitespace-pre-line"
                htmlAsText
                text={body()}
                without={['img']}
              />
            }
          >
            <Show
              when={props.ask.approval}
              fallback={<ExactText class="mt-1 text-muted-foreground" text={body()} />}
            >
              <p class="mt-1 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                <AsAsked ask={props.ask} text={body()} />
              </p>
            </Show>
          </Show>
        )}
      </Show>
      <Show when={question().hint}>
        {(hint) => (
          <p class="mt-1 text-[12px] wrap-anywhere whitespace-pre-wrap text-muted-foreground">
            Example: {hint()}
          </p>
        )}
      </Show>
      <Show
        when={!isOnlyShown(props.ask)}
        fallback={
          <>
            <OwnPictures pictures={props.pictures} shown={shown} />
            <Show when={!shown.illustrated()} fallback={options()}>
              <ul class="my-3.5 grid grid-cols-1 gap-2.5">
                <For each={question().options} keyed={false}>
                  {(option) => (
                    <li>
                      <OptionText ask={props.ask} option={option()} stacked={false} />
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <Show when={wordsIn(typed())}>
              <p class="wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                You typed “{wordsIn(typed())}”
              </p>
            </Show>
            {props.children}
          </>
        }
      >
        <Show when={question().multiSelect}>
          <p class="mt-1 text-[12px] text-muted-foreground">Choose one or more.</p>
        </Show>
        <div
          class={cn(
            shown.besideText() && 'md:grid md:items-start md:gap-x-4',
            shown.besideText() &&
              (shown.ratio() < 0.8 ? 'md:grid-cols-[226px_minmax(0,1fr)]' : 'md:grid-cols-2'),
          )}
        >
          <OwnPictures pictures={props.pictures} shown={shown} />
          {options()}
        </div>
        {props.children}
        <OwnWords
          ask={props.ask}
          at={props.at}
          mayPress={props.mayPress}
          class="min-h-10 rounded-[10px] py-[9px] pr-12 pl-3 text-[13px] leading-[1.45] max-md:min-h-11"
        />
      </Show>
      <Viewer
        at={shown.open()}
        canChoose={props.ask.delivery === 'ready' && !props.locked}
        chosen={draft().picks[props.at]}
        ask={props.ask}
        name={words().title}
        onChoose={choose}
        onMove={shown.setOpen}
        pictures={props.pictures}
        slides={shown.slides()}
      />
    </fieldset>
  )
}

function Approval(props: { ask: Ask }) {
  return (
    <Show when={props.ask.approval}>
      {(approval) => (
        <p class="mb-3 text-warning">
          <b class="font-[550]">Approval: {categoryNames(approval().categories)}</b>
          <Show when={actionNotAsked(props.ask)}>
            <span class="block wrap-anywhere whitespace-pre-wrap text-foreground">
              <AsAsked ask={props.ask} text={actionNotAsked(props.ask)} />
            </span>
          </Show>
        </p>
      )}
    </Show>
  )
}

function Confirm(props: {
  ask: Ask
  mayPress: (event: MouseEvent) => boolean
  picker?: OpenPicker
  showApproval?: (approval: ApprovalDialog) => void
  refresh: () => Promise<unknown>
}) {
  const { draft, ready, busy, left, part, sentence, press, recheck, Box } = useSending(props)
  const maySend = usePressGuard(
    () => storedIn(draft().comments),
    true,
    () => !mayBeApproval(props.ask),
  )
  const isUntouched = () =>
    !props.ask.todo && !ready() && !hasText(draft()) && !answeredIn(draft()) && !draft().lost
  const isSaidByButton = () => ready() && !left() && !props.ask.approval && !props.ask.asksApproval
  const toUnanswered = () => (
    <Button
      class="-ml-1.5 min-h-7 px-1.5 text-[12px] text-brand max-md:min-h-11"
      onClick={({ currentTarget }) => {
        const first = props.ask.questions.findIndex((_, at) => !isAnswered(draft(), at))
        const question = currentTarget.closest('section')!.querySelectorAll('fieldset')[first]
        question.tabIndex = -1
        question.focus({ preventScroll: true })
        question.scrollIntoView()
      }}
      size={null}
      variant="ghost"
    >
      {left()} {answeredIn(draft()) ? 'more ' : ''}to answer
    </Button>
  )
  return (
    <>
      <Box />
      <div
        class={cn(
          'mt-3.5 flex items-center gap-3 max-md:flex-col max-md:items-stretch max-md:gap-2.5',
          isUntouched() && 'max-md:hidden',
        )}
      >
        <p
          class={cn(
            'min-w-0 flex-1 wrap-anywhere max-md:has-[>span:empty]:hidden',
            isSaidByButton() && 'max-md:hidden',
          )}
        >
          <Show
            when={ready()}
            fallback={
              <span class="text-muted-foreground">
                {hasWordsToChoose(draft())
                  ? readAgain(draft())
                  : !left()
                    ? ''
                    : props.ask.questions.length > 1
                      ? takesPart(props.ask)
                        ? 'Answer at least one question'
                        : toUnanswered()
                      : props.ask.questions[0]?.options.length
                        ? 'Choose an answer'
                        : ''}
              </span>
            }
          >
            <span class="font-[550]">
              <AsAsked ask={props.ask} text={`${sentence()}?`} />
            </span>
            {left() > 1 ? ` The other ${left()} stay unanswered.` : ''}
            {left() === 1 ? ' The other one stays unanswered.' : ''}
            {countsAs(draft()) && ` ${countsAs(draft())}`}
          </Show>
        </p>
        <Show
          fallback={<Finish ask={props.ask} mayPress={props.mayPress} refresh={props.refresh} />}
          when={!props.ask.todo || hasText(draft())}
        >
          <Button
            aria-label={ready() ? sentence() : `Send your answer to ${askerOf(props.ask)}`}
            class="max-md:h-11"
            data-agent-confirm={`Send this answer to ${shownLane(props.ask)}`}
            disabled={busy() || !ready()}
            onClick={(event) => {
              if (props.mayPress(event) && maySend(event)) void press()
            }}
          >
            {busy() ? 'Sending…' : part()}
          </Button>
        </Show>
      </div>
      <Show when={props.ask.adds}>
        {(limits) => <p class="mt-2 text-[12px] text-muted-foreground">{limits()}</p>}
      </Show>
      <Show when={!props.ask.comments && !props.picker}>
        <p class="mt-2 text-[12px] text-muted-foreground">
          Comments are not available for this question.
        </p>
      </Show>
      <Told ask={props.ask} onCheck={recheck} />
    </>
  )
}

export function ChatCard(props: {
  ask: Ask
  picker?: OpenPicker
  showApproval?: (approval: ApprovalDialog) => void
  place: string
  refresh: () => Promise<unknown>
}) {
  const pictures = usePictures(() => props.ask)
  const mayPress = usePressGuard(
    () =>
      [
        props.ask.qid,
        props.ask.revision,
        props.ask.delivery,
        props.ask.offSince !== undefined,
      ].join(' '),
    false,
    () => !mayBeApproval(props.ask),
  )
  return (
    <section
      aria-label={`Question from ${shownLane(props.ask)}`}
      class="mt-1.5 mb-3 text-[13px] leading-[1.45] [--card-edge:12px]"
    >
      <WhileOff ask={props.ask} />
      <Approval ask={props.ask} />
      <Show when={props.ask.asksApproval && props.ask.delivery === 'ready'}>
        <p class="mb-3 font-[550] text-warning">Possible approval</p>
      </Show>
      <Show when={draftOf(props.ask).changed && !isOnlyShown(props.ask)}>
        <output class="mb-3 block font-[550] text-warning">
          This question changed. Answer it again.
        </output>
      </Show>
      <div>
        <For each={props.ask.questions} keyed={false}>
          {(_, index) => (
            <QuestionPart
              ask={props.ask}
              at={index}
              locked={isLocked(props.ask)}
              mayPress={mayPress}
              pictures={pictures}
            >
              <Show when={index === props.ask.questions.length - 1}>
                <Links ask={props.ask} place={props.place} />
              </Show>
            </QuestionPart>
          )}
        </For>
      </div>
      <Show
        when={props.ask.delivery === 'ready'}
        fallback={
          <Show
            when={isOnlyShown(props.ask)}
            fallback={
              <div class="mt-3.5">
                <WhyNotHere ask={props.ask} inChat />
              </div>
            }
          >
            <TickInstead ask={props.ask} mayPress={mayPress} refresh={props.refresh} />
          </Show>
        }
      >
        <Confirm
          ask={props.ask}
          mayPress={mayPress}
          picker={props.picker}
          showApproval={props.showApproval}
          refresh={props.refresh}
        />
      </Show>
    </section>
  )
}
