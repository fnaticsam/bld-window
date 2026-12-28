import { ChevronDown } from '@lucide/solid'
import { For, onSettled, Show } from 'solid-js'
import { buttonVariants } from '@/components/ui/button-variants.ts'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { cn } from '@/sdk/solid'

export function Choice(props: {
  label: string
  value: string
  shown: string
  options: { value: string; name: string; note?: string }[]
  onChoose: (value: string) => void
  disabled?: boolean
  class?: string
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${props.label}: ${props.shown}`}
        class={cn(
          buttonVariants({ variant: 'outline', size: 'sm' }),
          'min-w-0 justify-between text-[13px] font-normal max-md:h-11',
          props.class,
        )}
        disabled={props.disabled}
      >
        <span class="min-w-0 truncate">{props.shown}</span>
        <ChevronDown aria-hidden="true" class="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="max-w-[calc(100vw-2rem)]">
        <DropdownMenuRadioGroup onValueChange={props.onChoose} value={props.value}>
          <For each={props.options} keyed={({ value }) => value}>
            {(option) => {
              let row: HTMLElement | undefined
              onSettled(() => {
                if (option().value === props.value) row?.scrollIntoView({ block: 'center' })
              })
              return (
                <DropdownMenuRadioItem
                  ref={(element: HTMLElement) => (row = element)}
                  class="text-[13px] max-md:min-h-11 max-md:text-base"
                  closeOnSelect
                  value={option().value}
                >
                  <span class="min-w-0">
                    <span class="block">{option().name}</span>
                    <Show when={option().note}>
                      <span class="block text-xs text-muted-foreground">{option().note}</span>
                    </Show>
                  </span>
                </DropdownMenuRadioItem>
              )
            }}
          </For>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
