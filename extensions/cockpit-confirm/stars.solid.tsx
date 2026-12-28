import { For, Match, Switch } from 'solid-js'
import { starsIn } from './stars.shared.ts'

export const Stars = (props: { text: string; whole?: string }) => (
  <For each={starsIn(props.text, props.whole)} keyed={false}>
    {(piece) => (
      <Switch fallback={piece().text}>
        <Match when={piece().as === 'bold'}>
          <strong>{piece().text}</strong>
        </Match>
        <Match when={piece().as === 'stars'}>
          <span class="font-normal text-[color-mix(in_srgb,currentColor_40%,var(--muted-foreground))] contrast-more:text-inherit">
            {piece().text}
          </span>
        </Match>
      </Switch>
    )}
  </For>
)
