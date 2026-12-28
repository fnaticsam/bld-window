import type { JSX } from '@solidjs/web'
import type { Component } from 'solid-js'
import { definePoint } from '../../web/src/sdk/types.ts'
import type { Asking, HealthPart, TerminalAsk } from './refs.ts'

export type DesignSection = 'tokens' | 'inventory'

export type Page =
  | { page: 'agent'; lane?: string; worker?: string }
  | { page: 'landed'; landing: string }
  | { page: 'inbox'; question?: string }
  | { page: 'docs'; path?: string; at?: string }
  | { page: 'design'; prototype?: string; version?: number; section?: DesignSection }
  | { page: 'messages'; thread?: string }
  | { page: 'main' }
  | { page: 'lanes' }
  | { page: 'system'; part?: 'usage' | 'storage' }

export type Navigation = {
  place: () => string | undefined
  page: () => Page
  open: (page: Page, place?: string) => void
  switchPlace: (place: string) => void
  sidebarHidden: () => boolean
  toggleSidebar: () => void
  listsAll?: () => boolean
}

export const CockpitPages = definePoint<
  null,
  {
    page: Page['page']
    component: Component<{ place: string; page: Page }>
    inboxTab?: string
  } | null
>('cockpit.pages')

export const CockpitLaneQuestions = definePoint<
  null,
  Component<{
    place: string
    lane: string
    asking?: TerminalAsk
    picker?: Asking & { session: string }
    folded?: boolean
  }>
>('cockpit.lane-questions')

export const CockpitInboxNotice = definePoint<null, Component>('cockpit.inbox-notice')

export const CockpitWithAlerts = definePoint<null, Component<{ children: JSX.Element }>>(
  'cockpit.with-alerts',
)

export const CockpitHealth = definePoint<
  null,
  Component<{ part: HealthPart; children?: JSX.Element }>
>('cockpit.health')

export const CockpitSidebarFoot = definePoint<null, Component<{ place: string; page: Page }>>(
  'cockpit.sidebar-foot',
)

export const CockpitNavigation = definePoint<null, Navigation>('cockpit.navigation')
