import { ArrowDownLeft, ChevronRight } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, renderEntry } from '@/sdk/solid'
import { wholeTime } from '../cockpit/ui.solid.tsx'
import { sessionEnded } from '../../lib/session-ended.shared.ts'
import { LaneMessageEntry } from './refs.ts'
import type { LaneMessage } from './refs.ts'
import { OwnerMark } from './speaker.solid.tsx'
import { laneCalled, markOf, previewOf } from './words.web.ts'
import { Note, WholeWords, Words } from './whole.solid.tsx'

const incoming: Record<LaneMessage['sender'], (from: string) => string> = {
  lane: (from) => `${from} wrote, another lane`,
  owner: () => 'You wrote',
  owner_answer: () => 'You answered',
  forwarded: (from) => `You passed on words from ${from}`,
}

export const LaneMessageRow = renderEntry(LaneMessageEntry, (props) => {
  const [isOpen, setIsOpen] = createSignal(false)
  const data = () => props.entry.data
  const label = () => {
    const { sender, from } = data()
    return incoming[sender](laneCalled(from, 'a lane'))
  }
  const about = () => {
    const { at } = data()
    return [markOf(data()), at === undefined ? undefined : wholeTime(at)].filter(Boolean).join(', ')
  }
  return (
    <div data-lane-message={data().sender}>
      <Button
        aria-expanded={isOpen() ? 'true' : 'false'}
        class="block w-full min-w-0 text-left text-[0.8125rem] font-normal whitespace-normal max-md:min-h-11"
        onClick={() => setIsOpen((open) => !open)}
        size={null}
        variant={null}
      >
        <span class="flex min-w-0 items-center gap-1.5 text-[0.75rem] text-muted-foreground">
          <Show fallback={<OwnerMark sender={data().sender} />} when={data().sender === 'lane'}>
            <ArrowDownLeft class="size-3.5 shrink-0" />
          </Show>
          <span class="truncate">{label()}</span>
          <span class="ml-auto shrink-0 tabular-nums">{about()}</span>
          <ChevronRight
            aria-hidden="true"
            class={cn('size-3.5 shrink-0 transition-transform', isOpen() && 'rotate-90')}
          />
        </span>
        <Show when={!isOpen()}>
          <span class="line-clamp-2 wrap-anywhere">{previewOf(data().text)}</span>
        </Show>
      </Button>
      <Show when={isOpen()}>
        <div class="text-[0.8125rem] wrap-anywhere">
          <Show fallback={<Words text={data().text} />} when={data().isCut}>
            <WholeWords id={data().message} note={data().note} start={data().text} />
          </Show>
        </div>
      </Show>
      <Show when={data().state === 'ended'}>
        <p class="mt-1 text-[0.75rem] text-warning">{sessionEnded}</p>
      </Show>
      <Show when={!(isOpen() && data().isCut)}>
        <Note note={data().note} />
      </Show>
    </div>
  )
})
