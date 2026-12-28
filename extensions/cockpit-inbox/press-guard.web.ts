import { createEffect, createMemo, onCleanup } from 'solid-js'

const tooSoonToHaveReadMs = 700
const secondTapMs = 1500
const sameSpotPx = 40

type Down = { at: number; x: number; y: number; on: EventTarget | null; ignoredFor?: number }
let lastDown: Down | undefined
addEventListener(
  'pointerdown',
  ({ clientX: x, clientY: y, target: on }) => {
    lastDown = { at: performance.now(), x, y, on }
  },
  true,
)

type Clock = { shownAt: number; held: Down[] }
const everyCard: Clock = { shownAt: 0, held: [] }
const topOf = (card: Element) => card.getBoundingClientRect().top
let tops = new Map<Element, number>()

function hold(clock: Clock, down: Down | undefined) {
  if (!down) return
  clock.held = [...clock.held.filter(({ at }) => down.at - at < secondTapMs), down]
}

export function usePressGuard(shown: () => unknown, isAlone?: boolean, isOrdinary = () => false) {
  const clock: Clock = isAlone ? { shownAt: 0, held: [] } : everyCard
  let changedAt = 0
  const restart = () => {
    if (!isAlone && performance.now() - clock.shownAt >= tooSoonToHaveReadMs)
      tops = new Map([...document.querySelectorAll('section')].map((card) => [card, topOf(card)]))
    clock.shownAt = performance.now()
    hold(clock, lastDown)
  }
  const now = createMemo(shown)
  const beforeItIsDrawn = () => {
    restart()
    return now()
  }
  createEffect(beforeItIsDrawn, () => {
    restart()
    changedAt = clock.shownAt
  })
  onCleanup(restart)
  return (event: MouseEvent) => {
    const target = event.currentTarget as Element
    const control = target.closest('label') ?? target
    const card = target.closest('section')
    const ordinary = isOrdinary()
    const isStill = ordinary && card && tops.get(card) === topOf(card)
    const readyAt = (isStill ? changedAt : clock.shownAt) + tooSoonToHaveReadMs
    const isKeyboard = event.detail === 0 || (event as Partial<PointerEvent>).pointerType === ''
    if (isKeyboard) return performance.now() >= readyAt
    const down = lastDown
    if (!down) return false
    const waits = clock.held.flatMap(({ at, x, y, on, ignoredFor }) => {
      const stayed = !ignoredFor && at > changedAt && control.contains(on as Node | null)
      const wait = ordinary ? (ignoredFor ?? (stayed ? 0 : secondTapMs)) : secondTapMs
      return down.at - at < wait && Math.hypot(down.x - x, down.y - y) < sameSpotPx ? [wait] : []
    })
    if (down.at < readyAt || waits.length) {
      const least = ordinary ? tooSoonToHaveReadMs : secondTapMs
      hold(clock, { ...down, ignoredFor: Math.max(least, ...waits) })
      return false
    }
    return control.contains(down.on as Node | null)
  }
}
