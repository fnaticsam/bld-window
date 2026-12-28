import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

type Shown = { title: string; tag: string; silent: boolean; actions?: object[]; close(): void }
type Event = { data: { json(): object }; waitUntil(work: Promise<unknown>): void }

async function safari() {
  const listeners = new Map<string, (event: Event) => void>()
  const shown = new Set<Shown>()
  const buzzes: string[] = []
  const windows: { visibilityState: string; postMessage(): void }[] = []
  let pushesThatShowedSomething = 0
  let badge = 0
  const self = {
    addEventListener: (type: string, listener: (event: Event) => void) =>
      void listeners.set(type, listener),
    clients: { matchAll: async () => windows },
    registration: {
      getNotifications: async ({ tag }: { tag: string }) =>
        [...shown].filter((each) => each.tag === tag),
      async showNotification(title: string, options: Omit<Shown, 'title' | 'close'>) {
        const made: Shown = { ...options, title, close: () => void shown.delete(made) }
        shown.add(made)
        pushesThatShowedSomething++
        if (!options.silent) buzzes.push(title)
      },
    },
  }
  const navigator = { setAppBadge: async (count: number) => void (badge = count) }
  const code = await readFile(join(import.meta.dirname, '../../../web/public/sw.js'), 'utf8')
  runInNewContext(code, { self, navigator, console, SyntaxError })
  return {
    windows,
    buzzes,
    shown: () => [...shown],
    counted: () => ({ badge, pushesThatShowedSomething }),
    async push(data: object) {
      const work: Promise<unknown>[] = []
      listeners.get('push')!({
        data: { json: () => data },
        waitUntil: (each) => void work.push(each),
      })
      await Promise.all(work)
    },
  }
}

const waiting = { cockpit: 'waiting', quiet: false, path: '/?waits=all' }

it('keeps one notification where Safari would stack them, and shows something for every push', async () => {
  const phone = await safari()
  await phone.push({ ...waiting, title: 'Garden needs an answer', count: 1 })
  await phone.push({ ...waiting, title: '2 things need you: Garden, Tools', count: 2 })
  expect(phone.shown().map(({ title }) => title)).toEqual(['2 things need you: Garden, Tools'])
  expect(phone.shown()[0]).not.toHaveProperty('actions')
  expect(phone.counted()).toEqual({ badge: 2, pushesThatShowedSomething: 2 })
  await phone.push({ ...waiting, title: 'Nothing needs you', count: 0, quiet: true })
  expect(phone.shown()).toEqual([])
  expect(phone.counted()).toEqual({ badge: 0, pushesThatShowedSomething: 3 })
  expect(phone.buzzes).toHaveLength(2)
})

it('does not buzz while the cockpit is on screen', async () => {
  const phone = await safari()
  phone.windows.push({ visibilityState: 'visible', postMessage() {} })
  await phone.push({ ...waiting, title: 'Garden needs an answer', count: 1 })
  expect(phone.buzzes).toEqual([])
  expect(phone.shown()).toHaveLength(1)
})

it('still shows the pushes of the push extension with their actions', async () => {
  const phone = await safari()
  await phone.push({ title: 'Ultimate', body: 'Go?', tag: 'message:3', message: 3, approve: [] })
  expect(phone.shown()[0].actions).toHaveLength(2)
})
