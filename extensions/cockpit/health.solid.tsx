import { Dynamic } from '@solidjs/web'
import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { useProvided } from '@/sdk/solid'
import { CockpitHealth } from './points.web.ts'
import type { HealthPart } from './refs.ts'

export function OrHealth(props: { part: HealthPart; children?: JSX.Element }) {
  const Health = useProvided(CockpitHealth, () => null)
  return (
    <Show fallback={props.children} when={Health()}>
      {(component) => (
        <Dynamic component={component()} part={props.part}>
          {props.children}
        </Dynamic>
      )}
    </Show>
  )
}
