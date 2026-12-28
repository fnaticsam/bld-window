import { ChevronRight } from '@lucide/solid'
import { For, Match, Show, Switch } from 'solid-js'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import { CopyValue } from '@/components/ui/copy-value.solid.tsx'
import { errorMessage, keepLast, ROOT, useAction } from '@/sdk/solid'
import { StatusAction } from './refs.ts'

const useStatus = () =>
  useAction(StatusAction, null, { conversation: ROOT, onError: keepLast, every: 60_000 })

export function useScans() {
  const { data } = useStatus()
  return () => data()?.state
}

const quoted = (value: string) =>
  /^[\w@.:/+-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`

const program = '/usr/bin/sudo /usr/local/libexec/fleet-confirm'

export function KeysSummary() {
  const { data } = useStatus()
  const words = { off: 'One tap', on: 'On', broken: 'Needs repair' }
  return <Show when={data()}>{(status) => words[status().state]}</Show>
}

const Command = (props: { label: string; field: string; value: string }) => (
  <div class="not-first:mt-3">
    <p class="mb-1 text-[12px] text-muted-foreground">{props.label}</p>
    <div class="font-mono text-[12px] leading-[1.5] [&_span]:whitespace-normal [&_span]:wrap-anywhere max-md:[&_button]:min-h-11">
      <CopyValue field={props.field} value={props.value} />
    </div>
  </div>
)

export function Keys() {
  const { data, error } = useStatus()
  const on = () => {
    const status = data()
    return status?.state === 'on' ? status : undefined
  }
  const keys = () => on()?.keys ?? []
  const enrol = (rp: string, origins: string[], actor: string) =>
    [
      `${program} enrol --rp ${quoted(rp)}`,
      ...origins.map((origin) => `--origin ${quoted(origin)}`),
      `--actor ${quoted(actor)}`,
    ].join(' ')
  return (
    <div class="px-3 text-[13px] leading-[1.45]">
      <Show when={error() && !data()}>
        <p class="text-error" role="alert">
          {errorMessage(error())}
        </p>
      </Show>
      <Switch>
        <Match when={data()?.state === 'broken' && data()}>
          {(status) => (
            <p class="wrap-anywhere text-error" role="alert">
              Nothing can be approved until this is repaired.{' '}
              {'reason' in status() ? (status() as { reason: string }).reason : ''}
            </p>
          )}
        </Match>
        <Match when={data()?.state === 'off'}>
          <p class="text-muted-foreground">You approve with one tap. There is nothing to set up.</p>
        </Match>
        <Match when={data()?.state === 'on'}>
          <ul>
            <For each={keys()} fallback={<li class="text-muted-foreground">No keys.</li>}>
              {(key) => <li class="border-b py-2.5 font-[550] first:pt-0">{key.name}</li>}
            </For>
          </ul>
        </Match>
      </Switch>
      <Show when={on() && (data()?.actor || keys().length)}>
        <Collapsible class="-mx-3">
          <CollapsibleTrigger class="group flex min-h-11 w-full items-center justify-between gap-3 px-3 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
            <span class="font-[550]">Add or remove a key</span>
            <ChevronRight
              aria-hidden="true"
              class="size-3.5 text-muted-foreground transition-transform group-aria-expanded:rotate-90"
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div class="px-3 pt-1 pb-2">
              <Show when={data()?.actor ? on() : undefined}>
                {(status) => (
                  <Command
                    field="the command that adds a key"
                    label="Add a key, in your own terminal on the cockpit’s machine"
                    value={enrol(status().rp, status().origins, data()!.actor!)}
                  />
                )}
              </Show>
              <For each={keys()}>
                {(key) => (
                  <Command
                    field={`the command that removes ${key.name}`}
                    label={`Remove ${key.name}`}
                    value={`${program} remove ${quoted(key.name)}`}
                  />
                )}
              </For>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </Show>
    </div>
  )
}
