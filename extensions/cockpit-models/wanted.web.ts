import { createSignal } from 'solid-js'
import { openSettings } from '../settings/ui.solid.tsx'

export const [wanted, setWanted] = createSignal<string>()

export function openSwitch(account: string) {
  setWanted(account)
  openSettings('cockpit-models')
}
