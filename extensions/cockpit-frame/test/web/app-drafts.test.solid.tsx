import { expect, it, vi } from 'vitest'
import { keepDraftsInApp } from '../../app-drafts.web.ts'

const lanes = 'cockpit-lane.drafts'
const answers = 'cockpit-inbox.drafts'

it('hands the bld app every unsent word at once, and nothing that was sent or is not a draft', () => {
  const keepDrafts = vi.fn<(drafts: string) => void>()
  const latest = () => JSON.parse(keepDrafts.mock.lastCall![0]) as unknown
  const setItem = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')!
  localStorage.setItem(answers, JSON.stringify({ q1: { comments: ['Given back'] } }))
  vi.stubGlobal('buildApp', { keepDrafts })
  try {
    keepDraftsInApp()
    expect(latest()).toEqual({ [lanes]: {}, [answers]: { q1: { comments: ['Given back'] } } })

    localStorage.setItem(answers, '{}')
    const cutOff = { state: 'sending', text: 'On its way' }
    const outgoing = [cutOff, { state: 'sent', text: 'Arrived' }]
    localStorage.setItem(
      lanes,
      JSON.stringify({
        huge: { text: 'x'.repeat(200_000), outgoing: [] },
        a: { text: 'Water it', outgoing },
        b: { text: '', outgoing: outgoing.slice(1) },
      }),
    )
    expect(latest()).toEqual({
      [lanes]: { a: { text: 'Water it', outgoing: [cutOff] } },
      [answers]: {},
    })

    const calls = keepDrafts.mock.calls.length
    localStorage.setItem('ultimate.theme', 'light')
    sessionStorage.setItem(lanes, '{}')
    expect(keepDrafts).toHaveBeenCalledTimes(calls)

    localStorage.setItem(lanes, '{}')
    expect(latest()).toEqual({ [lanes]: {}, [answers]: {} })
  } finally {
    Object.defineProperty(Storage.prototype, 'setItem', setItem)
    vi.unstubAllGlobals()
    localStorage.clear()
  }
})
