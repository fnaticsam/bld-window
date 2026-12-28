import { useExternal } from './page.ts'

const covered = () => {
  const view = window.visualViewport
  return view?.scale === 1 ? Math.max(0, Math.round(innerHeight - view.height - view.offsetTop)) : 0
}

function subscribe(changed: () => void) {
  const view = window.visualViewport
  view?.addEventListener('resize', changed)
  view?.addEventListener('scroll', changed)
  return () => {
    view?.removeEventListener('resize', changed)
    view?.removeEventListener('scroll', changed)
  }
}

/** How many pixels of the page a phone's keyboard covers, for a sheet that ends above it. */
export const useKeyboardHeight = () => useExternal(covered, subscribe)
