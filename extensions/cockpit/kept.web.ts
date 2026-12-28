import { createMemo } from 'solid-js'
import type { Accessor } from 'solid-js'
import { useNow } from '@/sdk/solid'

const oldAfterMs = 30_000

export function useOldSince(kept: Accessor<number | undefined>): Accessor<number | undefined> {
  const now = useNow(5000, () => kept() !== undefined)
  return createMemo(() => {
    const at = kept()
    return at !== undefined && now() - at > oldAfterMs ? at : undefined
  })
}
