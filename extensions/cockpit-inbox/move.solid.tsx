import { Show } from 'solid-js'
import { cn } from '@/sdk/solid'
import { shownLane } from '../../lib/lane-name.shared.ts'
import { AskAgain, Command, LeaveIt, SwitchTo, whyWords } from '../cockpit-models/ui.solid.tsx'
import type { StuckLane } from '../cockpit-models/refs.ts'
import { Header, Heading } from './open-question.solid.tsx'
import { askTime, questionBox } from './question-parts.solid.tsx'
import type { Ask } from './refs.ts'

export const MoveCard = (props: {
  ask: Ask
  move: StuckLane
  place: string
  inChat?: boolean
  onLeft: () => void
}) => (
  <section
    aria-label={`Account switch, ${shownLane(props.ask)} on ${props.ask.host}`}
    class={cn('grid grid-cols-[minmax(0,1fr)] gap-4', props.inChat ? 'my-3 gap-2' : questionBox)}
  >
    <Show
      when={props.inChat}
      fallback={
        <>
          <Show
            when={props.move.weekEnds === undefined}
            fallback={
              <p class="flex min-h-[30px] items-center gap-2 text-[14px]">
                <b class="font-semibold">{shownLane(props.ask)}</b>
                <time class="text-muted-foreground tabular-nums">{askTime(props.ask.at)}</time>
              </p>
            }
          >
            <Header ask={props.ask} place={props.place} />
          </Show>
          <Heading text={props.ask.questions[0].question} />
        </>
      }
    >
      <h3 class="text-[15px] leading-[1.35] font-semibold wrap-anywhere">
        {props.ask.questions[0].question}
      </h3>
    </Show>
    <p class="text-[15px] leading-[1.5] text-pretty wrap-anywhere text-foreground/82">
      {whyWords(props.move)}
    </p>
    <Show when={props.move.help}>
      {(help) => (
        <div class="text-[15px] leading-[1.5] text-foreground/82">
          <p>{help()}</p>
          <Show when={props.move.run}>{(run) => <Command run={run()} />}</Show>
        </div>
      )}
    </Show>
    <div class="grid gap-2 md:flex md:flex-wrap md:items-center">
      <Show when={props.move.to}>{(to) => <SwitchTo to={to()} />}</Show>
      <Show when={props.move.askAgain !== null ? props.move : undefined}>
        {(move) => <AskAgain lane={move()} revision={move().askAgain!} />}
      </Show>
      <LeaveIt lane={props.move} onLeft={() => props.onLeft()} />
    </div>
  </section>
)

export const MoveOver = (props: { ask: Ask | undefined }) => (
  <div class={questionBox}>
    <output class="block text-[15px] leading-[1.5]">
      <b class="font-semibold">This is no longer open.</b>
      <Show when={props.ask?.move?.weekEnds === undefined && props.ask}>
        {(ask) => (
          <p class="mt-1 text-[14px] wrap-anywhere text-muted-foreground">
            It was about {shownLane(ask())} on {ask().host}.
          </p>
        )}
      </Show>
    </output>
  </div>
)
