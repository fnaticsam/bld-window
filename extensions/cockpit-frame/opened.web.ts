import { createRoot, createSignal } from 'solid-js'
import type { Accessor } from 'solid-js'

const [opened, setOpened] = createRoot(() => createSignal<Readonly<Record<string, boolean>>>({}))

export const useOpened = (id: Accessor<string>) =>
  [
    () => opened()[id()] as boolean | undefined,
    (open: boolean) => {
      const at = id()
      setOpened((all) => ({ ...all, [at]: open }))
    },
  ] as const
