import { afterEach, expect, it, vi } from 'vitest'
import { follow } from '../../web/src/app/follow.ts'
import { keepInPlace } from '../../web/src/app/keep-in-place.ts'

const observers: (() => void)[] = []
const disposers: (() => void)[] = []
vi.stubGlobal(
  'ResizeObserver',
  class {
    constructor(callback: () => void) {
      observers.push(callback)
    }
    observe() {}
    disconnect() {}
  },
)
Element.prototype.checkVisibility = () => true
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  observers.length = 0
  document.body.replaceChildren()
})

const viewport = 700

function chat(rows: number[], question: number) {
  const scroll = document.createElement('div')
  const content = document.createElement('div')
  scroll.append(content)
  document.body.append(scroll)
  let top = 0
  const heights = new Map<Element, number>()
  const height = () => [...content.children].reduce((sum, child) => sum + heights.get(child)!, 0)
  Object.defineProperties(scroll, {
    clientHeight: { value: viewport },
    scrollHeight: { get: height },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(value, height() - viewport))
      },
    },
  })
  scroll.getBoundingClientRect = () => new DOMRect(0, 0, 375, viewport)
  const add = (tall: number, through?: number) => {
    const element = document.createElement(through === undefined ? 'section' : 'div')
    if (through !== undefined) element.dataset.through = String(through)
    heights.set(element, tall)
    element.getBoundingClientRect = () => {
      const above = [...content.children].slice(0, [...content.children].indexOf(element))
      const start = above.reduce((sum, child) => sum + heights.get(child)!, 0)
      return new DOMRect(0, start - top, 375, heights.get(element))
    }
    if (through === undefined) content.append(element)
    else content.insertBefore(element, content.querySelector('section'))
    return element
  }
  const card = add(question)
  const drawn = rows.map((tall, index) => add(tall, (index + 1) * 10))
  const follower = follow(scroll, content, () => {})
  const holder = keepInPlace(scroll, content, follower)
  disposers.push(follower.dispose, holder.dispose)
  return {
    card,
    drawn,
    holder,
    follower,
    add,
    grow: (element: Element, tall: number) => heights.set(element, tall),
    layout: () => observers.forEach((observe) => observe()),
    lookAt: (next: number) => {
      scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }))
      top = next
      scroll.dispatchEvent(new Event('scroll'))
    },
    at: (element: Element) => element.getBoundingClientRect().top,
  }
}

it('keeps an open question under the finger while new messages arrive above it', () => {
  const { card, add, layout, lookAt, at, follower } = chat([500, 500, 500], 900)
  lookAt(1400)
  expect(at(card)).toBe(100)
  add(260, 40)
  layout()
  expect(at(card)).toBe(100)
  add(135, 50)
  layout()
  expect([at(card), follower.following()]).toEqual([100, false])
})

it('keeps the message being read, or the work just unfolded, in place instead', () => {
  const { card, drawn, add, grow, layout, lookAt, at } = chat([500, 500, 500], 900)
  lookAt(200)
  add(260, 40)
  layout()
  expect(at(drawn[0])).toBe(-200)

  lookAt(1300)
  const [, , last] = drawn
  const toggle = document.createElement('button')
  toggle.setAttribute('aria-expanded', 'false')
  last.append(toggle)
  expect([at(last), at(card)]).toEqual([-300, 460])
  toggle.click()
  grow(last, 800)
  layout()
  expect([at(last), at(card)]).toEqual([-300, 760])
})

it('goes back to the message that was read before a reload, also when it was loaded later', () => {
  const before = chat([500, 500, 500, 500], 100)
  before.lookAt(600)
  const reading = before.holder.reading()
  expect(reading).toEqual({ through: 20, top: -100 })
  const after = chat([300, 500, 500, 500, 500], 100)
  after.drawn.forEach((row, index) => (row.dataset.through = String(index * 10)))
  after.holder.goTo(reading!)
  expect(after.at(after.drawn[2])).toBe(-100)
})
