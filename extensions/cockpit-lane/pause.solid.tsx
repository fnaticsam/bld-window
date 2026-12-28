import { createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, formatDuration, formatTime, ROOT, useNow } from '@/sdk/solid'
import { whyFailed } from '../cockpit/ui.solid.tsx'
import { oldOf, openWork } from './doing.web.ts'
import type { WorkRead } from './doing.web.ts'
import { SetPausedAction } from './refs.ts'
import type { Paused } from './refs.ts'

const doubleTapMs = 500

export function whyPaused({ limited, since, playsAt }: Paused) {
  const from = since ? ` since ${formatTime(since)}` : ''
  const why = limited ? `Paused${from}: ${limited} reached its limit.` : `Paused by hand${from}.`
  return playsAt ? `${why} It goes on by itself at ${formatTime(playsAt)}.` : why
}

export function finishingWords({ finishing }: Paused) {
  if (finishing === null) return 'What still runs is not known.'
  if (finishing === 'reading' || !finishing.length) return ''
  return finishing.length === 1
    ? '1 step is finishing.'
    : `${finishing.length} steps are finishing.`
}

export function PausePress(props: {
  place: string
  name: string
  paused: Paused | null
  refetch: () => Promise<unknown>
}) {
  const [wanted, setWanted] = createSignal<boolean>()
  const [told, setTold] = createSignal<{ wanted: boolean; words: string }>()
  const isSet = (paused: boolean) =>
    paused ? props.paused !== null && props.paused.playsAt === null : props.paused === null
  const problem = () => {
    const last = told()
    return last && !isSet(last.wanted) ? last.words : undefined
  }
  let clickedAt = -Infinity
  const click = (event: MouseEvent) => {
    const isRepeat = event.timeStamp - clickedAt < doubleTapMs
    clickedAt = event.timeStamp
    if (!isRepeat) void press()
  }
  const press = async () => {
    const { place, refetch } = props
    const paused = props.paused === null
    const notConfirmed = `Not confirmed. It may still ${paused ? 'pause' : 'go on'}.`
    setTold(undefined)
    setWanted(paused)
    try {
      const answer = await api.action(SetPausedAction, { place, paused }, { conversationId: ROOT })
      if (answer.state === 'refused') setTold({ wanted: paused, words: answer.reason })
      if (answer.state === 'unknown') setTold({ wanted: paused, words: notConfirmed })
    } catch (error) {
      setTold({ wanted: paused, words: `${notConfirmed} ${whyFailed(error)}` })
    }
    await refetch()
    setWanted(undefined)
  }
  const label = () => {
    const paused = wanted()
    if (paused === undefined) return props.paused ? 'Play' : 'Pause'
    return paused ? 'Pausing…' : 'Starting…'
  }
  return (
    <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <Button
        aria-label={`${label()} ${props.name}`}
        class="text-foreground max-md:min-h-11"
        data-agent-confirm={
          props.paused ? `Continues all paused work of ${props.name}` : `Pauses ${props.name}`
        }
        disabled={wanted() !== undefined}
        onClick={click}
        size="sm"
        variant="outline"
      >
        {label()}
      </Button>
      <Show when={problem()}>
        {(words) => (
          <p class="min-w-0 wrap-anywhere text-foreground" role="alert">
            {words()}
          </p>
        )}
      </Show>
    </div>
  )
}

function Finishing(props: { paused: Paused; leadName: string; lead: number }) {
  const steps = () => {
    const { finishing } = props.paused
    return Array.isArray(finishing) ? finishing : []
  }
  const now = useNow(1000, () => steps().length > 0)
  return (
    <Show
      when={steps().length}
      fallback={
        <p class="text-muted-foreground">
          {props.paused.finishing === 'reading'
            ? 'Reading what still runs'
            : finishingWords(props.paused) || 'Nothing runs. Messages wait until Play.'}
        </p>
      }
    >
      <p class="text-muted-foreground">Nothing new starts. Still finishing:</p>
      <ul class="mt-1">
        <For each={steps()} keyed={({ task }) => task}>
          {(step) => (
            <li class="flex min-h-7 items-center gap-2.5">
              <span class="min-w-0 flex-1 truncate">
                {step().chat === props.lead ? props.leadName : (step().title ?? `#${step().chat}`)}
              </span>
              <span class="max-w-1/2 truncate text-[0.75rem] text-muted-foreground">
                {step().what}
              </span>
              <Show when={step().since}>
                {(at) => (
                  <span class="shrink-0 text-[0.75rem] text-muted-foreground tabular-nums">
                    {formatDuration(Math.max(0, now() - at()))}
                  </span>
                )}
              </Show>
            </li>
          )}
        </For>
      </ul>
    </Show>
  )
}

export function PauseSection(props: {
  place: string
  name: string
  work: WorkRead
  refetch: () => Promise<unknown>
}) {
  const known = () => {
    const work = openWork(props.work)
    return work && !oldOf(work.freshness) ? work : undefined
  }
  const why = () => {
    const { work } = props
    return work?.state === 'unavailable' ? work.reason : oldOf(openWork(work)?.freshness)?.reason
  }
  return (
    <section class="mt-1">
      <Show
        when={known()}
        fallback={<p class="text-muted-foreground">Whether it is paused is not known. {why()}</p>}
      >
        {(work) => (
          <>
            <Show
              when={work().paused}
              fallback={
                <p class="text-muted-foreground">
                  Pause lets running steps finish and starts nothing new.
                </p>
              }
            >
              {(paused) => (
                <>
                  <p>{whyPaused(paused())}</p>
                  <Finishing lead={work().ultimate.id} leadName={props.name} paused={paused()} />
                </>
              )}
            </Show>
            <div class="mt-2">
              <PausePress
                name={props.name}
                paused={work().paused}
                place={props.place}
                refetch={props.refetch}
              />
            </div>
          </>
        )}
      </Show>
    </section>
  )
}
