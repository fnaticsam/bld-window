import { createEffect, For, Show, untrack } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, PromptBox, UserText } from '@/sdk/solid'
import { linesIn, sentLinesIn, tooLongBy } from './attached.web.ts'
import { addWords, comment, draftOf, isLocked, putStored } from './drafts.web.ts'
import type { Ask } from './refs.ts'
import { dropPictures, notStored, picturesFor } from './uploads.web.ts'

export const PicturesIn = (props: { comment: string | undefined; isSent?: boolean }) => (
  <Show when={(props.isSent ? sentLinesIn : linesIn)(props.comment ?? '')}>
    {(lines) => <UserText class="mt-2 [&_[data-ui=file-chip]]:w-28" text={lines()} />}
  </Show>
)

export const Waiting = (props: { comment: string; inBox?: boolean }) => (
  <For each={notStored(props.comment)} keyed={(picture) => picture.id}>
    {(picture) => (
      <Show
        when={picture().failed !== undefined}
        fallback={
          <span class="mt-1 block text-[12px] wrap-anywhere text-muted-foreground tabular-nums">
            Uploading {picture().name}, {picture().percent}%
          </span>
        }
      >
        <span
          class="mt-1 block text-[12px] wrap-anywhere text-error"
          role={props.inBox ? 'alert' : undefined}
        >
          Not attached: {picture().name}. {picture().failed}
          <Show when={props.inBox}>
            {' '}
            Remove it, then attach it again.
            <Show when={picture().again}>
              {(again) => (
                <Button
                  aria-label={`Try again: ${picture().name}`}
                  class="ml-2 max-md:min-h-11"
                  onClick={() => again()()}
                  size="xs"
                  variant="outline"
                >
                  Try again
                </Button>
              )}
            </Show>
          </Show>
        </span>
      </Show>
    )}
  </For>
)

export const TooLong = (props: { comment: string }) => (
  <Show when={tooLongBy(props.comment)}>
    {(over) => (
      <output class="mt-1 block text-[12px] text-warning">
        Too long by {over().toLocaleString()} characters. Shorten it
        {linesIn(props.comment) ? ' or remove a picture' : ''}.
      </output>
    )}
  </Show>
)

export const AnswerNotes = (props: { comment: string }) => (
  <>
    <Waiting comment={props.comment} inBox />
    <TooLong comment={props.comment} />
  </>
)

const boxClass = cn(
  '[&_[data-ui=prompt-box]]:rounded-[12px] [&_[data-ui=prompt-box]]:border-input [&_[data-ui=prompt-box]]:bg-card [&_[data-ui=prompt-box]+div:empty]:hidden',
  '[&_[data-ui=prompt-box]>.flex-wrap>.shrink-0]:pb-[7px] max-md:[&_[data-ui=prompt-box]>.flex-wrap>.shrink-0]:pb-1',
  '[&_textarea]:py-[11px] [&_textarea]:pr-0 [&_textarea]:text-[14px] [&_textarea]:leading-[1.45] max-md:[&_textarea]:text-[16px] max-md:[&_textarea]:leading-[1.4] max-md:[&_textarea]:placeholder:text-[15px]',
  '[&_[data-ui=file-chip]]:w-28',
)

const newest = new Map<string, Ask>()

export function AnswerBox(props: {
  ask: Ask
  at: number
  name: string
  label: string
  placeholder: string
}) {
  const draft = () => draftOf(props.ask)
  const written = () => draft().comments[props.at] ?? ''
  const { qid, at } = untrack(() => ({ qid: props.ask.qid, at: props.at }))
  createEffect(
    () => props.ask,
    (ask) => {
      newest.set(ask.qid, ask)
    },
  )
  const files = picturesFor((waiting, id) => putStored(qid, waiting, id))
  return (
    <div class={boxClass} data-voice="alone">
      <PromptBox
        accepts={{ images: false, files }}
        disabled={isLocked(props.ask)}
        draft={undefined}
        label={props.label}
        lateWords={{
          place: `cockpit-inbox:${props.ask.qid}:${props.at}`,
          add: (words) => addWords(newest.get(qid)!, at, words),
        }}
        minimal
        name={props.name}
        onKeyDown={() => true}
        onSubmit={() => Promise.resolve()}
        onValue={(text) => {
          const before = written()
          comment(props.ask, props.at, text)
          dropPictures(before, text)
        }}
        placeholder={props.placeholder}
        sendButton={false}
        value={written()}
      />
    </div>
  )
}
