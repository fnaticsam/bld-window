import { Match, Show, Switch } from 'solid-js'
import { Markdown } from '@/components/markdown/markdown.solid.tsx'
import { keepLast, ROOT, useAction } from '@/sdk/solid'
import { MessagesAction } from './refs.ts'

export const Words = (props: { text: string }) => (
  <Markdown htmlAsText text={props.text} without={['img']} />
)

export const Note = (props: { note: string | undefined }) => (
  <Show when={props.note}>
    {(note) => (
      <p class="mt-1 text-[0.75rem] wrap-anywhere text-muted-foreground">You added: {note()}</p>
    )}
  </Show>
)

export const OnlyStart = (props: { isLoading: boolean; why: string | undefined }) => (
  <output class="mt-1 block text-[0.75rem] text-muted-foreground">
    {props.isLoading ? 'Reading the rest…' : `This is only its start. ${props.why ?? ''}`}
  </output>
)

export function WholeWords(props: { id: string; start: string; note: string | undefined }) {
  const read = useAction(MessagesAction, () => ({ message: props.id }), {
    conversation: ROOT,
    onError: keepLast,
  })
  const found = () => {
    const data = read.data()
    return data?.state === 'read' ? data.messages.find(({ id }) => id === props.id) : undefined
  }
  const why = () => {
    const data = read.data()
    return data?.state === 'unread' ? data.reason : read.error()?.message
  }
  return (
    <Switch>
      <Match when={found()}>
        {(message) => (
          <>
            <Words text={message().text} />
            <Note note={message().note} />
          </>
        )}
      </Match>
      <Match when={!found()}>
        <Words text={props.start} />
        <Note note={props.note} />
        <OnlyStart isLoading={read.loading()} why={why()} />
      </Match>
    </Switch>
  )
}
