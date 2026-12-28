import type { JSX } from '@solidjs/web'
import { For, Show } from 'solid-js'
import { cn, keepLast, ROOT, useAction } from '@/sdk/solid'
import type { HealthPart } from '../cockpit/refs.ts'
import { HealthAction } from './refs.ts'
import { cautionOf } from './words.web.ts'

const useHealth = () =>
  useAction(HealthAction, null, { conversation: ROOT, onError: keepLast, every: 15_000 })

export function Answering() {
  const read = useHealth()
  const words = () =>
    read.error() || read.data()?.unread
      ? 'It cannot be read now whether your phone may answer.'
      : read.kept() === undefined
        ? read.data()?.answering
        : undefined
  return (
    <Show when={words()}>
      {(text) => <p class="px-3 pt-6 text-[12px] text-muted-foreground">{text()}</p>}
    </Show>
  )
}

export const Caution = (props: { note: string | null | undefined; class?: string }) => (
  <Show when={cautionOf(props.note)}>
    {(text) => (
      <p class={cn('text-[12px] text-pretty wrap-anywhere text-muted-foreground', props.class)}>
        {text()}
      </p>
    )}
  </Show>
)

export function Troubles(props: { alreadyNamed: string[]; unreadLanes: string | undefined }) {
  const read = useHealth()
  const shown = () => {
    const data = read.data()
    if (data?.unread) return [{ text: data.unread, fix: null }]
    const broken = (data?.parts ?? []).filter(
      ({ part, isOff, lane }) =>
        part === 'messages' && !isOff && !(lane && props.alreadyNamed.includes(lane)),
    )
    return props.unreadLanes === undefined
      ? broken
      : [{ text: 'The list of lanes cannot be read.', fix: props.unreadLanes }, ...broken]
  }
  return (
    <For each={shown()} keyed={({ text }) => text}>
      {(trouble) => (
        <p class="px-3 py-1 text-[12px] wrap-anywhere text-muted-foreground">
          <span class="text-warning">{trouble().text}</span> {trouble().fix}
        </p>
      )}
    </For>
  )
}

export function Health(props: { part: HealthPart; children?: JSX.Element }) {
  const read = useHealth()
  const troubles = () => {
    const data = read.data()
    return data?.unread
      ? [{ text: data.unread, fix: null }]
      : (data?.parts ?? []).filter(({ part }) => part === props.part)
  }
  return (
    <Show fallback={props.children} when={troubles().length}>
      <div class="grid gap-2" data-health={props.part}>
        <For each={troubles()} keyed={({ text }) => text}>
          {(trouble) => (
            <p class="wrap-anywhere">
              {trouble().text}
              <Show when={trouble().fix}>
                {(fix) => <b class="block font-[550] text-foreground">{fix()}</b>}
              </Show>
            </p>
          )}
        </For>
      </div>
    </Show>
  )
}
