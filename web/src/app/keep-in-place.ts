import type { Follow } from './follow.ts'

type Held = { element: Element; top: number }
type Reading = { through: number; top: number }

const rowsOnly = ':scope > [data-through]'
const throughOf = (row: Element) => Number(row.getAttribute('data-through'))

export function keepInPlace(scroll: HTMLElement, content: HTMLElement, follower: Follow) {
  let held: Held[] = []
  let placedAt: number | undefined
  const topOf = (element: Element) =>
    element.getBoundingClientRect().top - scroll.getBoundingClientRect().top
  const heldNow = (element: Element): Held => ({ element, top: topOf(element) })
  const inView = () => {
    const view = scroll.getBoundingClientRect()
    const found: Element[] = []
    for (let child = content.lastElementChild; child; child = child.previousElementSibling) {
      const { top, bottom, height } = child.getBoundingClientRect()
      if (height === 0 || child.matches('[data-ui="typing-row"]')) continue
      if (bottom <= view.top) break
      if (top < view.bottom) found.unshift(child)
    }
    return found
  }
  const pick = (first?: Element) => {
    if (follower.following()) {
      held = []
      return
    }
    const seen = inView()
    const lastRow = [...content.querySelectorAll(rowsOnly)].at(-1)
    const isUnderRows = (element: Element) =>
      !lastRow || !!(lastRow.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)
    held = [
      ...(first ? [first] : []),
      ...seen.filter(isUnderRows),
      ...seen.filter((element) => !isUnderRows(element)),
    ].map(heldNow)
  }
  const keep = () => {
    const kept = held.find(({ element }) => element.isConnected && element.checkVisibility())
    if (!kept || follower.following()) {
      pick()
      return
    }
    const move = topOf(kept.element) - kept.top
    if (Math.abs(move) >= 1) {
      follower.place(scroll.scrollTop + move)
      placedAt = scroll.scrollTop
    }
    const isThere = Math.abs(topOf(kept.element) - kept.top) < 1
    if (isThere) pick()
  }
  const onScroll = () => {
    if (scroll.scrollTop === placedAt) return
    placedAt = undefined
    pick()
  }
  const onClick = ({ target }: MouseEvent) => {
    if (!(target instanceof Element) || !target.closest('[aria-expanded]')) return
    const child = [...content.children].find((element) => element.contains(target))
    if (child) pick(child)
  }
  const onFocus = ({ target }: FocusEvent) => {
    if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLFieldSetElement)) return
    follower.stop()
    pick()
  }
  const resized = new ResizeObserver(keep)
  resized.observe(content)
  scroll.addEventListener('scroll', onScroll, { passive: true })
  content.addEventListener('click', onClick, { capture: true })
  content.addEventListener('focusin', onFocus)
  return {
    reading: (): Reading | undefined => {
      if (follower.following()) return undefined
      const viewTop = scroll.getBoundingClientRect().top
      const rows = [...content.querySelectorAll(rowsOnly)]
      const row =
        rows.find((element) => element.getBoundingClientRect().bottom > viewTop) ?? rows.at(-1)
      return row && { through: throughOf(row), top: topOf(row) }
    },
    goTo: ({ through, top }: Reading) => {
      const row = [...content.querySelectorAll(rowsOnly)].find(
        (element) => throughOf(element) >= through,
      )
      if (!row) return
      follower.stop()
      held = [{ element: row, top }]
      keep()
    },
    dispose: () => {
      resized.disconnect()
      scroll.removeEventListener('scroll', onScroll)
      content.removeEventListener('click', onClick, { capture: true })
      content.removeEventListener('focusin', onFocus)
    },
  }
}
export type InPlace = ReturnType<typeof keepInPlace>
export type { Reading }
