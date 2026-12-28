import { Match, Show, Switch } from 'solid-js'
import { errorMessage } from '@/sdk/solid'
import type { DesignSection } from '../cockpit/ui.solid.tsx'
import { Bar, Quiet, TextButton, Waiting } from './parts.solid.tsx'
import { Credit, usePhoto, useSystem } from './system-cards.solid.tsx'
import { Inventory } from './system-inventory.solid.tsx'
import { photoAddress } from './system-style.web.ts'
import { Tokens } from './system-tokens.solid.tsx'
import type { SystemRead } from './refs.ts'

const titles = { tokens: 'Tokens', inventory: 'Documents' }

export function SystemPage(props: {
  place: string
  section: DesignSection
  back: () => void
  openDoc: (path: string) => void
}) {
  const system = useSystem(() => props.place)
  const { photo, problem } = usePhoto(() => props.place)
  const address = () => ((found) => found && photoAddress(found.data))(photo())
  const title = () => titles[props.section]
  const none = (read: SystemRead) =>
    read.problems.join(' ') || 'This project has nothing here any more.'
  return (
    <>
      <Bar back={() => props.back()} title={title()} />
      <div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div class="mx-auto w-[min(1000px,100%-2rem)] pt-7 pb-[calc(2.25rem+var(--cockpit-menu,0px))] max-md:pt-5">
          <h1 class="sr-only">{title()}</h1>
          <Show
            when={system.data()}
            fallback={
              <Show
                when={system.error()}
                fallback={<Waiting class="h-60 rounded-xl" label="Loading the design system" />}
              >
                {(error) => (
                  <Quiet alert>
                    {errorMessage(error())}{' '}
                    <TextButton onClick={() => void system.refetch()}>Try again</TextButton>
                  </Quiet>
                )}
              </Show>
            }
          >
            {(read) => (
              <Switch fallback={<Quiet alert>{none(read())}</Quiet>}>
                <Match when={props.section === 'tokens' && read().tokens}>
                  <Tokens photo={address()} system={read()} />
                </Match>
                <Match when={props.section === 'inventory' && read().inventory}>
                  {(inventory) => (
                    <Inventory
                      inventory={inventory()}
                      openDoc={props.openDoc}
                      place={props.place}
                    />
                  )}
                </Match>
              </Switch>
            )}
          </Show>
          <Show when={props.section !== 'inventory' && problem()}>
            {(line) => <Quiet alert>{line()}</Quiet>}
          </Show>
          <Show when={props.section !== 'inventory' && photo()}>
            {(found) => <Credit credit={found().credit} />}
          </Show>
        </div>
      </div>
    </>
  )
}
