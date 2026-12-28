/** What another page shows of a lane that did not follow: a command to copy, asking it once more, and leaving it. */
import { createSignal, For, Show } from 'solid-js'
import { api, errorMessage, ROOT } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import { sendAgain } from './ask-again.web.ts'
import { askedWords, askTroubles } from './fleet-words.shared.ts'
import { LeaveAction } from './refs.ts'
import type { Asked, LaneRef, StuckLane } from './refs.ts'
import { openSwitch } from './wanted.web.ts'

export { Command } from './command.solid.tsx'
/** Why a lane did not move, with the time of the last mail on this device's clock. */
export { whyWords } from './fleet-words.shared.ts'

/** Asks `lane` once more to move, for the choice of accounts with `revision`, and says what became of it. */
export function AskAgain(props: { lane: LaneRef; revision: number }) {
  const [isAsking, setIsAsking] = createSignal(false)
  const [asked, setAsked] = createSignal<Asked>()
  let isSending = false
  const result = () => {
    const at = asked()
    return at?.state === 'answered'
      ? at.lanes.find(({ host, name }) => host === props.lane.host && name === props.lane.name)
          ?.result
      : undefined
  }
  const troubles = () => {
    const at = asked()
    return at ? askTroubles(at) : []
  }
  const ask = async () => {
    if (isSending) return
    isSending = true
    setIsAsking(true)
    setAsked(await sendAgain(props.revision, props.lane))
    setIsAsking(false)
    isSending = false
  }
  return (
    <>
      <Show when={!result() || result() === 'failed'}>
        <Button class="h-11 w-full md:w-auto md:min-w-34" disabled={isAsking()} onClick={ask}>
          {isAsking() ? 'Asking…' : 'Ask it to switch'}
        </Button>
      </Show>
      <output class="grid content-center text-[14px] text-muted-foreground empty:hidden min-h-11 md:min-w-34">
        <Show when={result()}>{(word) => <p>{askedWords[word()]}</p>}</Show>
        <For each={troubles()}>{(sentence) => <p>{sentence}</p>}</For>
      </output>
    </>
  )
}

/** Opens the list for switching to the Claude account `to` in Settings. It switches nothing itself. */
export const SwitchTo = (props: { to: string }) => (
  <Button class="h-11 w-full md:w-auto" onClick={() => openSwitch(props.to)}>
    Switch
  </Button>
)

/** Puts `lane` away until its cause or the chosen account changes; `onLeft` runs once that is saved. */
export function LeaveIt(props: { lane: StuckLane; onLeft: () => void }) {
  const [isLeaving, setIsLeaving] = createSignal(false)
  const [trouble, setTrouble] = createSignal<string>()
  const leave = async () => {
    const { lane, onLeft } = props
    setIsLeaving(true)
    setTrouble(undefined)
    try {
      await api.action(LeaveAction, { id: lane.id, cause: lane.cause }, { conversationId: ROOT })
      onLeft()
    } catch (error) {
      setTrouble(errorMessage(error))
    }
    setIsLeaving(false)
  }
  return (
    <>
      <Button
        class="h-11 w-full font-normal text-muted-foreground md:w-auto md:first:-ml-4"
        disabled={isLeaving()}
        onClick={leave}
        variant="ghost"
      >
        Hide this card
      </Button>
      <p class="basis-full text-[13px] text-pretty text-muted-foreground max-md:text-center">
        {props.lane.weekEnds
          ? 'It comes back only when another week runs low.'
          : 'It comes back if the reason or the chosen account changes. The lane stays as it is.'}
      </p>
      <Show when={trouble()}>
        {(why) => (
          <p class="text-[14px] text-error" role="alert">
            {why()}
          </p>
        )}
      </Show>
    </>
  )
}
