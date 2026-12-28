import { Blend } from '@lucide/solid'
import { createMemo } from 'solid-js'
import type { Component } from 'solid-js'
import type { Viewport } from '@/sdk/solid'
import type { Place } from '../cockpit/refs.ts'
import type { Page } from '../cockpit/ui.solid.tsx'
import { AgentsIcon, InboxIcon, PlansIcon } from './page-icons.solid.tsx'

export type Item = {
  page: 'agent' | 'lanes' | 'inbox' | 'docs' | 'design'
  title: string
  icon: Component<{ class?: string; 'stroke-width'?: number }>
}

export const itemOf = ({ page }: Page) => (page === 'messages' ? 'inbox' : page)

const itemsOf = (place: Place, viewport: Viewport): Item[] => [
  { page: viewport === 'phone' ? 'lanes' : 'agent', title: 'Agents', icon: AgentsIcon },
  { page: 'inbox', title: 'Inbox', icon: InboxIcon },
  ...(place.docs ? [{ page: 'docs' as const, title: 'Plans', icon: PlansIcon }] : []),
  ...(place.design ? [{ page: 'design' as const, title: 'Designs', icon: Blend }] : []),
]

export const useItems = (
  place: () => Place | undefined,
  viewport: () => Viewport,
  ofAll = () => false,
) =>
  createMemo((): Item[] => {
    const at = place()
    return at ? itemsOf(ofAll() ? { ...at, docs: false, design: false } : at, viewport()) : []
  })
