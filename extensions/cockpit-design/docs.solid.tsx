import { createMemo, createSignal, Show } from 'solid-js'
import { useProvided } from '@/sdk/solid'
import { CockpitNavigation } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { Article } from './docs-article.solid.tsx'
import { PlanSections } from './docs-plan.solid.tsx'
import { Library } from './docs-library.solid.tsx'
import { Bar } from './parts.solid.tsx'
import './docs.css'

export function DocsPage(props: { place: string; page: Page }) {
  const navigation = useProvided(CockpitNavigation, () => null)
  const [chosen, setChosen] = createSignal<Page>(() => props.page)
  const open = (page: Page) => {
    const to = navigation()
    if (to) to.open(page)
    else setChosen(page)
  }
  const reading = createMemo(() => {
    const page = chosen()
    return page.page === 'docs' && page.path ? { path: page.path, at: page.at } : undefined
  })
  return (
    <div class="docs-page">
      <Bar back={reading() ? () => open({ page: 'docs' }) : undefined} title="Plans" />
      <div class="docs-body">
        <div class="docs-scroll" inert={!!reading()}>
          <div class="docs-column">
            <Library open={open} place={props.place}>
              <PlanSections open={open} place={props.place} />
            </Library>
          </div>
        </div>
        <Show keyed when={reading()}>
          {(at) => <Article at={at.at} open={open} path={at.path} place={props.place} />}
        </Show>
      </div>
    </div>
  )
}
