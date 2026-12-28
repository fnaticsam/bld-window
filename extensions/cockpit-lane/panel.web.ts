import { holdEscape } from '@/sdk/solid'

export function holdPanel(panel: HTMLElement, close: () => void) {
  const opener = document.activeElement
  panel.focus({ preventScroll: true })
  const release = holdEscape(close)
  return () => {
    release()
    const focused = document.activeElement
    const isLost = !focused || focused === document.body || panel.contains(focused)
    if (isLost && opener instanceof HTMLElement) opener.focus({ preventScroll: true })
  }
}
