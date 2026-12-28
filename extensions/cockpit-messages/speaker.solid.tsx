import { Forward, User } from '@lucide/solid'
import { Match, Switch } from 'solid-js'
import type { Speaker } from './refs.ts'

export const OwnerMark = (props: { sender: Speaker }) => (
  <Switch>
    <Match when={props.sender === 'owner' || props.sender === 'owner_answer'}>
      <User aria-hidden="true" class="size-3.5 shrink-0 text-brand" stroke-width={1.5} />
    </Match>
    <Match when={props.sender === 'forwarded'}>
      <Forward aria-hidden="true" class="size-3.5 shrink-0 text-brand" stroke-width={1.5} />
    </Match>
  </Switch>
)
