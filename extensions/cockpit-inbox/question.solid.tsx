import { For, Match, Show, Switch } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { formatTime, keepLast, ROOT, useAction, useCopy } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import { inProcess } from '../../lib/errors.shared.ts'
import { wordsOf } from '../../lib/question-words.shared.ts'
import type { Approval as ApprovalDialog } from '../cockpit-confirm/ui.solid.tsx'
import { PicturesIn } from './answer-box.solid.tsx'
import { sentWordsIn, wordsIn } from './attached.web.ts'
import { ChatCard } from './chat-question.solid.tsx'
import { Labels, TitleText } from './exact.solid.tsx'
import { discard, hasText, isAnswered } from './drafts.web.ts'
import type { Draft } from './drafts.web.ts'
import { MoveCard } from './move.solid.tsx'
import { Answers, Closed, OpenQuestion } from './open-question.solid.tsx'
import { askDay, chosenLabels } from './question-parts.solid.tsx'
import { OutcomeAction } from './refs.ts'
import type { Ask, Outcome } from './refs.ts'
import type { OpenPicker } from './route.web.ts'

export { Header } from './open-question.solid.tsx'
export { askerOf, AskMark, askTime } from './question-parts.solid.tsx'

export const Card = (props: {
  ask: Ask
  picker?: OpenPicker
  showApproval?: (approval: ApprovalDialog) => void
  place: string
  inChat?: boolean
  refresh: () => Promise<unknown>
  onLeft?: () => void
}) => (
  <Switch fallback={<OpenQuestion {...props} />}>
    <Match when={props.ask.move}>
      {(move) => (
        <MoveCard
          ask={props.ask}
          inChat={props.inChat}
          move={move()}
          place={props.place}
          onLeft={() => {
            props.onLeft?.()
            inProcess('the list reads it again by itself', props.refresh())
          }}
        />
      )}
    </Match>
    <Match when={props.inChat}>
      <ChatCard {...props} />
    </Match>
  </Switch>
)

const record = 'my-[18px] block border-l-2 border-brand/35 py-0.5 pl-3.5 text-[13px] leading-[1.5]'

const Quote = (props: { text: string }) => (
  <blockquote class="mt-1 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
    “{props.text}”
  </blockquote>
)

export const wasApproved = ({ approved, lost, sentUnscanned }: Draft) =>
  approved ?? (lost && !sentUnscanned)

function sentWhen(at: number | undefined) {
  if (at === undefined) return ''
  const isToday = new Date(at).toDateString() === new Date().toDateString()
  return isToday ? ` at ${formatTime(at)}` : ` ${askDay(at)} at ${formatTime(at)}`
}

const sentLine = (draft: Draft) =>
  `${draft.done ? 'Done' : 'Sent'}${sentWhen(draft.sentAt)}${wasApproved(draft) ? ' · Approved' : ''}`

const ClosedAs = (props: { draft: Draft }) => (
  <Show when={props.draft.closedAs}>
    {(words) => (
      <>
        It had changed, and was closed with these words: <Quote text={words()} />
      </>
    )}
  </Show>
)

export function Sent(props: { draft: Draft; place?: string }) {
  return (
    <Show
      when={props.place}
      fallback={
        <output class={record}>
          <ClosedAs draft={props.draft} />
          <For each={props.draft.done ? [] : props.draft.ask.questions} keyed={false}>
            {(question, at) => (
              <>
                <Show when={props.draft.ask.questions.length > 1}>
                  <div class="text-[12px] text-muted-foreground">
                    <TitleText
                      ask={props.draft.ask}
                      text={wordsOf(props.draft.ask, question()).title}
                    />
                  </div>
                </Show>
                <div>
                  <Show
                    when={chosenLabels(props.draft, at).length}
                    fallback={isAnswered(props.draft, at) ? 'You answered' : 'Not answered'}
                  >
                    You chose{' '}
                    <b class="font-semibold">
                      <Labels ask={props.draft.ask} labels={chosenLabels(props.draft, at)} />
                    </b>
                  </Show>
                </div>
                <Show when={sentWordsIn(props.draft.comments[at] ?? '')}>
                  {(text) => <Quote text={text()} />}
                </Show>
                <PicturesIn comment={props.draft.comments[at]} isSent />
              </>
            )}
          </For>
          <div class="mt-1.5 text-[12px] text-muted-foreground tabular-nums">
            {sentLine(props.draft)}
          </div>
        </output>
      }
    >
      {(place) => (
        <Closed ask={props.draft.ask} flag={props.draft.done ? 'Done' : 'Answered'} place={place()}>
          <ClosedAs draft={props.draft} />
          <Show when={!props.draft.done}>
            <Answers draft={props.draft} />
          </Show>
          <div class="text-[14px] text-muted-foreground tabular-nums">{sentLine(props.draft)}</div>
        </Closed>
      )}
    </Show>
  )
}

const endings: Record<Outcome, string> = {
  open: 'This question is no longer shown here.',
  answered: 'This question was already answered.',
  withdrawn: 'The lane withdrew this question.',
  expired: 'This question expired.',
  closed: 'This question was closed.',
  unknown: 'This question is no longer open. How it ended is unknown.',
}

const wentOut = (draft: Draft | undefined) =>
  !!(draft?.pressedAt || draft?.lost || draft?.sentUnscanned)

const isEnding = (outcome: Outcome | undefined) =>
  outcome !== undefined && outcome !== 'open' && outcome !== 'unknown'

export function Ended(props: {
  qid: string
  draft: Draft | undefined
  place?: string
  ask?: Ask
  cannotRead?: boolean
  unopened?: JSX.Element
}) {
  const { data, error } = useAction(
    OutcomeAction,
    () => ({ qid: props.qid, key: wentOut(props.draft) ? props.draft?.key : undefined }),
    { conversation: ROOT, onError: keepLast },
  )
  const { copied, copy } = useCopy()
  const ending = () => {
    const outcome = error() ? 'unknown' : data()?.outcome
    return outcome ? endings[outcome] : 'This question is no longer open.'
  }
  const unsent = () => props.draft?.comments.map(wordsIn).filter(Boolean) ?? []
  const chosen = () => props.draft?.picks.some((picks) => picks.length)
  const attached = () => !!props.draft && hasText(props.draft)
  const answer = () => (error() ? 'unknown' : data()?.answer)
  const fate = () => {
    if (!answer() || !(chosen() || attached())) return ''
    if (answer() === 'sent') return ' Your answer was sent.'
    if (answer() === 'unknown') return ' It is not known whether your answer was sent.'
    if (unsent().length) return ' Your comment was not sent.'
    return chosen() ? ' Your choice was not sent.' : ' Your picture was not sent.'
  }
  const isShown = () =>
    !props.cannotRead || (!error() && (isEnding(data()?.outcome) || answer() === 'sent'))
  const story = () => (
    <>
      <b class="font-semibold">{ending()}</b>
      {fate()}
      <For each={unsent()}>{(text) => <Quote text={text} />}</For>
      <For each={props.draft?.comments}>{(text) => <PicturesIn comment={text} />}</For>
      <Show when={attached()}>
        <div class="mt-1 -ml-2 flex gap-1">
          <Show when={unsent().length}>
            <Button
              aria-label="Copy the text you typed"
              class="px-2 text-[12px] text-brand max-md:h-11"
              onClick={() => copy(unsent().join('\n\n'))}
              size="sm"
              variant="ghost"
            >
              {copied() ? 'Copied' : 'Copy'}
            </Button>
          </Show>
          <Button
            aria-label={unsent().length ? 'Discard the text you typed' : 'Discard the picture'}
            class="px-2 text-[12px] font-normal text-muted-foreground max-md:h-11"
            onClick={() => discard(props.qid)}
            size="sm"
            variant="ghost"
          >
            Discard
          </Button>
        </div>
      </Show>
    </>
  )
  return (
    <Show when={isShown()} fallback={props.unopened}>
      <Show
        when={answer() === 'sent' && props.draft?.ask.questions.length ? props.draft : undefined}
        fallback={
          <Show when={props.place} fallback={<output class={record}>{story()}</output>}>
            {(place) => (
              <Closed ask={props.draft?.ask ?? props.ask} place={place()}>
                {story()}
              </Closed>
            )}
          </Show>
        }
      >
        {(draft) => <Sent draft={draft()} place={props.place} />}
      </Show>
    </Show>
  )
}
