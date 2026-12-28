import type { JSX } from '@solidjs/web'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { useBackCloses } from '@/sdk/solid'

export function Sheet(props: {
  title: string
  description: JSX.Element
  leave: () => void
  children: JSX.Element
}) {
  useBackCloses(
    () => true,
    () => props.leave(),
  )
  return (
    <Dialog onOpenChange={(open) => !open && props.leave()} open>
      <DialogContent
        backdropClass="bg-foreground/25"
        class="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 rounded-[16px] bg-card p-6 text-[13px] leading-[1.45] max-md:top-auto max-md:bottom-0 max-md:max-w-full max-md:translate-y-0 max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:p-[18px] max-md:pb-[calc(1.125rem+env(safe-area-inset-bottom))] sm:max-w-[400px]"
        showCloseButton={false}
      >
        <DialogTitle class="text-[16px] leading-[1.3] font-[610] tracking-[-0.3px] wrap-anywhere">
          {props.title}
        </DialogTitle>
        <DialogDescription class="mt-1 text-[13px]">{props.description}</DialogDescription>
        {props.children}
      </DialogContent>
    </Dialog>
  )
}
