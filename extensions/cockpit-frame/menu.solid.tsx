import { Dynamic } from '@solidjs/web'
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { plural } from '@/sdk/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import type { Place } from '../cockpit/refs.ts'
import { Badge, WaitsDot } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { itemOf, useItems } from './pages.web.ts'
import type { Item } from './pages.web.ts'

export function hasMenu(page: Page) {
  if (page.page === 'inbox') return !page.question?.startsWith('chat:')
  return ['lanes', 'docs', 'design', 'messages', 'system'].includes(page.page)
}

const typedIn = 'textarea, input, [contenteditable]'
const keyboardAtLeast = 120

export function useKeyboardUp() {
  const [isUp, setIsUp] = createSignal(false)
  onSettled(() => {
    const view = window.visualViewport
    if (!view) return undefined
    let full = { width: 0, height: 0 }
    const look = () => {
      const width = Math.round(view.width * view.scale)
      const height = view.height * view.scale
      if (width !== full.width || height > full.height) full = { width, height }
      setIsUp(full.height - height > keyboardAtLeast && !!document.activeElement?.matches(typedIn))
    }
    look()
    view.addEventListener('resize', look)
    document.addEventListener('focusin', look)
    document.addEventListener('focusout', look)
    return () => {
      view.removeEventListener('resize', look)
      document.removeEventListener('focusin', look)
      document.removeEventListener('focusout', look)
    }
  })
  return isUp
}

const turnsAfter = 8

function useScrolled() {
  const [isSmall, setIsSmall] = createSignal(false)
  let page: HTMLElement | undefined
  let from = 0
  onSettled(() => {
    const scrolled = ({ target }: Event) => {
      if (!(target instanceof HTMLElement) || target.clientHeight < innerHeight / 2) return
      const top = Math.max(0, Math.min(target.scrollTop, target.scrollHeight - target.clientHeight))
      if (page !== target) {
        page = target
        from = 0
      }
      if (top <= turnsAfter) setIsSmall(false)
      else if (Math.abs(top - from) < turnsAfter) return
      else setIsSmall(top > from)
      from = top
    }
    document.addEventListener('scroll', scrolled, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', scrolled, { capture: true })
  })
  const toTop = () => {
    if (!page?.isConnected || page.scrollTop <= 0) return false
    const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches
    page.scrollTo({ top: 0, behavior: isCalm ? 'instant' : 'smooth' })
    return true
  }
  return { isSmall, grow: () => void setIsSmall(false), toTop }
}

export function Menu(props: {
  place: Place
  page: Page
  questions: number | undefined
  isUnread: boolean
  elsewhere: number
  ofAll: boolean
  elsewhereUnread: boolean
  waits: boolean
  open: (page: Page) => void
}) {
  const scroll = useScrolled()
  const items = useItems(
    () => props.place,
    () => 'phone',
    () => props.ofAll,
  )
  const at = () => items().findIndex(({ page }) => page === itemOf(props.page))
  const last = createMemo((before?: number) => (at() < 0 ? (before ?? 0) : at()))
  createEffect(
    () => `${props.place.id}/${props.page.page}`,
    () => scroll.grow(),
  )
  const label = ({ page, title }: Item) => {
    if (page === 'lanes') return props.waits ? `${title}, waiting for you` : title
    if (page !== 'inbox') return title
    return [
      title,
      props.questions && plural(props.questions, 'question'),
      props.isUnread && 'some questions could not be read',
      props.elsewhere && `${props.elsewhere} in other projects`,
      props.elsewhereUnread && 'some projects could not be read',
    ]
      .filter(Boolean)
      .join(', ')
  }
  const all = () => (props.questions ?? 0) + props.elsewhere
  const choose = ({ page }: Item) => {
    if (page !== props.page.page || !scroll.toTop()) props.open({ page })
  }
  const inInbox = () => {
    const { page } = props
    if (page.page === 'messages') return page.thread ? 'open' : 'list'
    return page.page === 'inbox' ? (page.question ? 'open' : 'list') : undefined
  }
  return (
    <nav
      aria-label={props.place.title}
      data-inbox={inInbox()}
      data-small={scroll.isSmall() ? '' : undefined}
      data-ui="cockpit-menu"
      style={{ '--items': items().length }}
    >
      <i
        aria-hidden="true"
        data-ui="cockpit-menu-open"
        style={{ opacity: at() < 0 ? 0 : 1, transform: `translateX(${last() * 100}%)` }}
      />
      <For each={items()} keyed={(item) => item.page}>
        {(item) => (
          <Button
            aria-current={item().page === itemOf(props.page) ? 'page' : undefined}
            aria-label={label(item())}
            class="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full"
            onClick={() => choose(item())}
            size={null}
            variant={null}
          >
            <span class="relative">
              <Dynamic class="size-5" component={item().icon} stroke-width={1.5} />
              <Show when={item().page === 'inbox'}>
                <Badge class="absolute -top-1 left-3" count={all()} />
                <Show when={props.isUnread && !all()}>
                  <span class="absolute -top-1.5 left-4 text-[12px] leading-none font-semibold">
                    ?
                  </span>
                </Show>
              </Show>
              <Show when={item().page === 'lanes' && props.waits}>
                <WaitsDot class="absolute -top-0.5 -right-1" />
              </Show>
            </span>
            <span class="text-[12px] leading-3.5 font-[550]">{item().title}</span>
          </Button>
        )}
      </For>
    </nav>
  )
}
