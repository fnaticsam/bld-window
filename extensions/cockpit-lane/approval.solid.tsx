import { X } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.solid.tsx'
import { api, ROOT } from '@/sdk/solid'
import type { Lane } from '../cockpit/refs.ts'
import type { Confirmation, Delivered } from '../cockpit-confirm/refs.ts'
import { whyFailed } from '../cockpit/ui.solid.tsx'
import { ApprovalBox } from '../cockpit-confirm/ui.solid.tsx'
import { press } from './drafts.web.ts'
import type { Outgoing, useDraft } from './drafts.web.ts'
import { leadNames } from './names.web.ts'
import { PrepareAction, SendAction } from './refs.ts'
import type { Category, Message, Session } from './refs.ts'

const names: Record<Category, string> = {
  spending: 'Money',
  deletion: 'Permanent deletion',
  'external-message': 'Sending out or giving access',
  credentials: 'Passwords or keys',
}
const markClass =
  'shrink-0 px-1.5 text-[0.75rem] font-normal text-muted-foreground max-md:min-h-11 hover:text-foreground'

export function AsApproval(props: {
  value: Category | undefined
  onChange: (category: Category | undefined) => void
}) {
  return (
    <Show
      when={props.value}
      fallback={
        <DropdownMenu onAction={(value) => props.onChange(value as Category)}>
          <DropdownMenuTrigger class={markClass}>As approval</DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top">
            <For each={Object.keys(names) as Category[]}>
              {(category) => (
                <DropdownMenuItem class="pointer-coarse:min-h-11" value={category}>
                  {names[category]}
                </DropdownMenuItem>
              )}
            </For>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {(category) => (
        <span class="flex min-w-0 shrink-0 items-center pl-1.5 text-[0.75rem] font-[550]">
          Approval: {names[category()]}
          <Button
            aria-label="Send as an ordinary message"
            class="size-7 text-muted-foreground max-md:size-11"
            onClick={() => props.onChange(undefined)}
            size={null}
            variant="ghost"
          >
            <X class="size-3" />
          </Button>
        </span>
      )}
    </Show>
  )
}

export function ApproveMessage(props: {
  draft: ReturnType<typeof useDraft>
  place: string
  lane: Lane
  lead: Session['lead']
  item: Outgoing
  approves: Category
  onSent: () => void
  onClose: () => void
}) {
  const item = (): Outgoing => ({ ...props.item, at: Date.now(), approved: true })
  const message = (): Message => ({
    place: props.place,
    lane: props.lane.id,
    session: props.item.session,
    key: props.item.key,
    text: props.item.text,
    needs: { approves: props.approves },
  })
  const prepare = async () => {
    const reply = await api.action(PrepareAction, message(), { conversationId: ROOT })
    if (reply.state === 'sent') {
      props.draft.start({ ...item(), state: 'sent' })
      props.onSent()
    }
    return reply
  }
  const deliver = async (confirmation: Confirmation): Promise<Delivered> => {
    const sending = item()
    const { draft, onSent } = props
    press(sending.key, true)
    draft.start(sending)
    try {
      const receipt = await api.action(
        SendAction,
        { ...message(), confirmation },
        { conversationId: ROOT },
      )
      if (receipt.state === 'refused') {
        draft.putBack(sending)
        return {
          state: 'refused',
          message: receipt.reason,
          ...(receipt.scan ? { again: true as const } : {}),
        }
      }
      draft.settle(sending.key, receipt)
      onSent()
      return { state: receipt.state === 'unknown' ? 'unknown' : 'sent' }
    } catch (error) {
      draft.settle(sending.key, { state: 'unknown', reason: whyFailed(error) })
      onSent()
      return { state: 'unknown' }
    } finally {
      press(sending.key, false)
    }
  }
  return (
    <ApprovalBox
      deliver={deliver}
      expect={{
        kind: 'message',
        host: props.lane.host,
        lane: props.lane.id,
        category: props.approves,
        text: props.item.text.replace(/\n+$/, ''),
      }}
      onClose={() => props.onClose()}
      prepare={prepare}
      where={`${props.lane.name} · ${leadNames[props.lead]} on ${props.lane.host}`}
    />
  )
}
