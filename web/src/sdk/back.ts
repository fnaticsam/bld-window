import { createEffect } from 'solid-js'
import type { Accessor } from 'solid-js'

type Mark = { depth: number; href: string }
type Marked = { ultimatePanels?: Mark } | null

const panels: (() => void)[] = []
let isReturning = false

function depthHere() {
  const mark = (history.state as Marked)?.ultimatePanels
  return mark?.href === location.href ? mark.depth : 0
}

function match() {
  if (isReturning) return
  if (depthHere() > panels.length) {
    isReturning = true
    history.back()
  }
  while (depthHere() < panels.length) {
    const ultimatePanels: Mark = { depth: depthHere() + 1, href: location.href }
    history.pushState({ ...(history.state as Marked), ultimatePanels }, '')
  }
}

addEventListener('popstate', () => {
  if (isReturning) isReturning = false
  else for (const close of panels.slice(depthHere()).toReversed()) close()
  queueMicrotask(match)
})
match()

/**
 * While `open()`, Back calls `close` instead of moving the page behind: for a panel that covers the page. Panels close
 * from the top one down, and closing one any other way takes its step out of the history again.
 */
export function useBackCloses(open: Accessor<boolean>, close: () => void) {
  createEffect(open, (isOpen) => {
    if (!isOpen) return undefined
    const mine = () => close()
    panels.push(mine)
    queueMicrotask(match)
    return () => {
      panels.splice(panels.indexOf(mine), 1)
      queueMicrotask(match)
    }
  })
}
