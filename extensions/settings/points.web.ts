import type { Component } from 'solid-js'
import { showSurface, writerNow } from '@/sdk/solid'
import type { UiWho } from '../../web/src/sdk/writer.ts'
import { cell } from '../../lib/cell.web.ts'
import { definePoint, provide } from '../../web/src/sdk/types.ts'

export type Section = {
  id: string
  title: string
  order: number
  indicator?: Component
  summary: Component
  body: Component
}

export const SURFACE = 'settings'
export const SettingsSection = definePoint<null, Section>('settings.section')
export const settingsSection = (section: Section) => provide(SettingsSection, () => () => section)
export const SettingsFillPhone = definePoint<null, true>('settings.fill-phone')
export const SettingsLeftOut = definePoint<null, { surface: string; sections: string[] }>(
  'settings.left-out',
)
export const requested = cell<{ id?: string; source: UiWho } | undefined>(undefined)

export function openSettings(id?: string) {
  requested.set({ id, source: writerNow() })
  showSurface(SURFACE)
}
