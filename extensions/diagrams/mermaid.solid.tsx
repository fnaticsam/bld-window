import type { render } from 'lovely-mermaid'
import { createMemo, onSettled, Show } from 'solid-js'
import { useExternal } from '@/sdk/solid'
import type { CodeBlockRenderer } from '@/sdk/solid'
import { cell } from '../../lib/cell.web.ts'

const drawer = cell<{ render: typeof render } | undefined>(undefined)

async function loadDrawer() {
  try {
    if (!drawer.get()) drawer.set(await import('lovely-mermaid'))
  } catch (error) {
    console.warn('Diagrams stay code: the drawer did not load', error)
  }
}

export const Mermaid: CodeBlockRenderer = (props) => {
  const loaded = useExternal(drawer.get, drawer.subscribe)
  const art = createMemo(() => loaded()?.render(props.code))
  onSettled(() => void loadDrawer())
  return (
    <Show when={!props.incomplete && art()} fallback={props.core}>
      {(diagram) => (
        <pre class="w-full overflow-x-auto rounded-md border bg-terminal p-3 font-mono text-xs leading-tight">
          {diagram().plain.join('\n')}
        </pre>
      )}
    </Show>
  )
}
