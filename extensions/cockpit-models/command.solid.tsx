import { Check, Copy } from '@lucide/solid'
import { Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { useCopy } from '@/sdk/solid'

export function Command(props: { run: string }) {
  const { copied, copy } = useCopy()
  return (
    <Button
      aria-label={`Copy the command: ${props.run}`}
      class="mt-1.5 flex w-full items-center justify-between gap-3 bg-muted px-2.5 py-1.5 text-left font-normal whitespace-normal text-foreground hover:bg-accent max-md:min-h-11"
      onClick={() => copy(props.run)}
      size={null}
      variant={null}
    >
      <code class="min-w-0 font-mono text-xs wrap-anywhere">{props.run}</code>
      <Show
        when={copied()}
        fallback={<Copy aria-hidden="true" class="size-3.5 text-muted-foreground" />}
      >
        <Check aria-hidden="true" class="size-3.5 text-success" />
      </Show>
    </Button>
  )
}
