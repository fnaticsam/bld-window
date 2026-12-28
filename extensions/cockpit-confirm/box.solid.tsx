import { For, onSettled, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Skeleton } from '@/components/ui/skeleton.solid.tsx'
import { cn } from '@/sdk/solid'
import { approvalFlow } from './flow.web.ts'
import type { Asked } from './flow.web.ts'
import type { Statement } from './refs.ts'
import { Stars } from './stars.solid.tsx'

export type Approval = Asked & { where: string }

const names: Record<string, string> = {
  spending: 'money',
  deletion: 'permanent deletion',
  'external-message': 'sending out or giving access',
  credentials: 'passwords or keys',
}

const titleOf = (category = '') =>
  Object.hasOwn(names, category) ? `Approve ${names[category]}` : 'Send this answer'

const mostHangingSpaces = 12

function SignedText(props: { statement: Statement }) {
  const lines = () =>
    props.statement.text.split('\n').map((line) => {
      const [spaces] = /^ */.exec(line)!
      const indent = spaces.slice(0, mostHangingSpaces)
      const heading = props.statement.kind !== 'message' && line !== '' && !indent
      return { indent, rest: line.slice(indent.length), heading }
    })
  return (
    <div class="text-[14px] leading-[1.5]" data-signed-text dir="ltr">
      <For each={lines()} keyed={false}>
        {(line) => (
          <div
            class={cn(
              'flex min-h-[1.5em]',
              line().heading && 'text-[12px] text-muted-foreground not-first:mt-2.5',
            )}
          >
            <span class="shrink-0 whitespace-pre">{line().indent}</span>
            <span class="min-w-0 flex-1 wrap-anywhere whitespace-break-spaces">
              <Show when={props.statement.kind === 'inbox'} fallback={line().rest}>
                <Stars text={line().rest} whole={props.statement.text} />
              </Show>
            </span>
          </div>
        )}
      </For>
    </div>
  )
}

export function ApprovalBox(props: Approval) {
  const { shown, approve, start } = approvalFlow({
    get expect() {
      return props.expect
    },
    prepare: () => props.prepare(),
    deliver: (proof) => props.deliver(proof),
    onClose: () => props.onClose(),
    get unsure() {
      return props.unsure
    },
  })
  onSettled(() => {
    void start()
  })
  const phase = () => shown().phase
  const sending = () => phase() === 'sending'
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && !sending()) props.onClose()
      }}
      open
    >
      <DialogContent
        backdropClass="bg-foreground/25"
        class="flex max-h-[85dvh] flex-col gap-0 overflow-y-auto overscroll-contain rounded-[16px] bg-card p-6 text-[13px] leading-[1.45] max-md:top-auto max-md:bottom-0 max-md:max-h-[92dvh] max-md:max-w-full max-md:translate-y-0 max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:p-[18px] max-md:pb-[calc(1.125rem+env(safe-area-inset-bottom))] sm:max-w-[480px]"
        showCloseButton={false}
      >
        <DialogTitle class="text-[16px] leading-[1.3] font-[610] tracking-[-0.3px]">
          {titleOf(props.expect.category)}
        </DialogTitle>
        <DialogDescription class="mt-1 text-[12px]">{props.where}</DialogDescription>
        <Show when={shown().prepared}>
          {(prepared) => (
            <div class="mt-4">
              <SignedText statement={prepared().statement} />
            </div>
          )}
        </Show>
        <Show when={phase() === 'preparing'}>
          <output aria-label="Loading" class="mt-4 grid gap-2.5">
            <Skeleton class="h-4 w-1/4" />
            <Skeleton class="h-4 w-4/5" />
            <Skeleton class="h-4 w-3/5" />
          </output>
        </Show>
        <Show when={shown().message}>
          {(message) => (
            <p class={cn('mt-4 wrap-anywhere', phase() === 'stopped' && 'text-error')} role="alert">
              {message()}
            </p>
          )}
        </Show>
        <div class="mt-6 flex justify-end gap-2 max-md:*:h-11 max-md:*:flex-1">
          <Button disabled={sending()} onClick={() => props.onClose()} variant="ghost">
            {phase() === 'stopped' ? 'Close' : 'Cancel'}
          </Button>
          <Show when={phase() !== 'stopped'}>
            <Button
              data-agent-confirm="Approve this with Face ID or Touch ID"
              disabled={phase() !== 'ready'}
              onClick={() => approve()}
            >
              {sending() ? 'Sending…' : 'Approve'}
            </Button>
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  )
}
