import { settle } from '@ui-sdk/core/testing'
import { createSignal, flush } from 'solid-js'
import { expect, it } from 'vitest'
import { renderSolid } from './solid-dom-setup.ts'

async function moves(move: () => void, times = 1) {
  for (let turn = 0; turn < times; turn++) {
    const popped = new Promise((done) => addEventListener('popstate', done, { once: true }))
    if (turn === 0) move()
    await popped
  }
  await settle()
  flush()
}

it('closes the panel on top first, and leaves no step behind after a reload, a close or forward', async () => {
  location.hash = '#/lanes'
  location.hash = '#/inbox'
  history.pushState({ ultimatePanels: { depth: 1, href: location.href } }, '')
  let load: Promise<typeof import('../../web/src/sdk/back.ts')> | undefined
  await moves(() => (load = import('../../web/src/sdk/back.ts')))
  const { useBackCloses } = await load!
  expect(history.state ?? null).toBeNull()

  const [open, setOpen] = createSignal<string[]>([])
  const close = (name: string) => () => setOpen((all) => all.filter((each) => each !== name))
  const root = renderSolid(() => {
    useBackCloses(() => open().includes('settings'), close('settings'))
    useBackCloses(() => open().includes('picture'), close('picture'))
    return <>{open().join()}</>
  })
  const show = async (...names: string[]) => {
    setOpen(names)
    flush()
    await settle()
  }
  const seen = () => [location.hash, root.textContent]

  await show('settings')
  await show('settings', 'picture')
  await moves(() => history.back())
  expect(seen()).toEqual(['#/inbox', 'settings'])
  await moves(() => history.back())
  expect(seen()).toEqual(['#/inbox', ''])
  await moves(() => history.forward(), 2)
  expect(seen()).toEqual(['#/inbox', ''])

  await show('settings')
  await moves(() => void show())
  expect(seen()).toEqual(['#/inbox', ''])
  await moves(() => history.back())
  expect(seen()).toEqual(['#/lanes', ''])
})
