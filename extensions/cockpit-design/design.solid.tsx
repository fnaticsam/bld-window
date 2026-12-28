import { createMemo, createSignal, Show } from 'solid-js'
import { errorMessage, ROOT, useAction, useProvided } from '@/sdk/solid'
import { keepLast } from '../../lib/errors.shared.ts'
import { PlacesAction } from '../cockpit/refs.ts'
import { asOf, CockpitNavigation, soonerWhileChecking, useOldSince } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { createFilters, Overview } from './overview.solid.tsx'
import { Bar, Quiet, TextButton, Waiting } from './parts.solid.tsx'
import { PrototypePage } from './prototype.solid.tsx'
import { PrototypesAction } from './refs.ts'
import type { Prototype } from './refs.ts'
import { SystemPage } from './system.solid.tsx'

const pollMs = 60_000

const newestSaved = ({ versions }: Prototype) =>
  versions.findLastIndex(({ page }) => page === 'saved') + 1 || versions.length

export function DesignPage(props: { place: string; page: Page }) {
  const quiet = { conversation: ROOT, onError: keepLast }
  const listing = useAction(PrototypesAction, null, {
    ...quiet,
    every: soonerWhileChecking(pollMs),
  })
  const oldSince = useOldSince(listing.kept)
  const shown = createMemo(() => {
    const read = listing.data()
    return read && { ...read, freshness: asOf(read.freshness, oldSince()) }
  })
  const filters = createFilters()
  const places = useAction(PlacesAction, null, quiet)
  const navigation = useProvided(CockpitNavigation, () => null)
  const [chosen, setChosen] = createSignal<Page>(() => props.page)
  const open = (page: Page) => {
    const to = navigation()
    if (to) to.open(page)
    else setChosen(page)
  }
  const at = () => ((page) => (page.page === 'design' ? page : undefined))(chosen())
  const prototype = () => listing.data()?.prototypes.find((item) => item.id === at()?.prototype)
  const title = () => places.data()?.places.find((item) => item.id === props.place)?.title
  const home = () => open({ page: 'design' })
  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <Show
        when={at()?.prototype}
        fallback={
          <Show
            when={at()?.section}
            fallback={
              <Overview
                filters={filters}
                error={listing.data() ? undefined : listing.error()}
                listing={shown()}
                open={(id) => open({ page: 'design', prototype: id })}
                openSection={(name) => open({ page: 'design', section: name })}
                place={props.place}
                retry={() => void listing.refetch()}
                title={title() ?? 'This project'}
              />
            }
          >
            {(name) => (
              <SystemPage
                back={home}
                openDoc={(path) => open({ page: 'docs', path })}
                place={props.place}
                section={name()}
              />
            )}
          </Show>
        }
      >
        <Show
          when={prototype()}
          fallback={
            <>
              <Bar back={home} title="Design" />
              <div class="flex min-h-0 flex-1 flex-col px-5 pb-(--cockpit-menu,0px)">
                <Show
                  when={listing.data() ?? listing.error()}
                  fallback={
                    <Waiting
                      class="m-auto h-[80%] w-full max-w-3xl rounded-xl max-md:w-4/5"
                      label="Loading the design"
                    />
                  }
                >
                  <Quiet alert>
                    {((data) =>
                      data
                        ? data.freshness.state === 'unavailable'
                          ? data.freshness.reason
                          : 'This design is not in the record.'
                        : errorMessage(listing.error()))(listing.data())}{' '}
                    <TextButton onClick={() => void listing.refetch()}>Try again</TextButton>
                  </Quiet>
                </Show>
              </div>
            </>
          }
        >
          {(item) => (
            <PrototypePage
              back={home}
              choose={(version) => open({ page: 'design', prototype: item().id, version })}
              prototype={item()}
              version={at()?.version ?? newestSaved(item())}
            />
          )}
        </Show>
      </Show>
    </div>
  )
}
