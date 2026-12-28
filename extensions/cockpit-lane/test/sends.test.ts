import { createModels } from '@earendil-works/pi-ai'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { sender } from '../sends.ts'

it('refuses a late request with a key the page was told never left', async () => {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  const sends = sender(() => harness)
  const message = { lane: 'l-1', session: 's-1', text: 'Water it' }
  let sent = 0
  const deliver = async () => {
    sent++
    return { state: 'sent' as const }
  }
  expect(await sends.refuseIfNeverUsed('a')).toBe(true)
  expect(await sends.send('a', message, deliver)).toMatchObject({ state: 'refused' })
  expect(await sends.send('b', message, deliver)).toEqual({ state: 'sent' })
  expect(await sends.send('b', message, deliver)).toEqual({ state: 'sent' })
  for (const other of [{ lane: 'l-2' }, { session: 's-2' }, { text: 'Wait' }])
    expect(await sends.send('b', { ...message, ...other }, deliver)).toMatchObject({
      state: 'refused',
    })
  expect(await sends.refuseIfNeverUsed('b')).toBe(false)
  expect(sent).toBe(1)
  await harness.close(context)
})

it('does not claim a message never left once its key may have been forgotten', async () => {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  const sends = sender(() => harness)
  const message = { lane: 'l-1', session: 's-1', text: 'Water it' }
  const hour = 60 * 60_000
  vi.useFakeTimers({ toFake: ['Date'] })
  const pressedAt = Date.now()
  expect(await sends.refuseIfNeverUsed('nothing-forgotten')).toBe(true)
  const deliver = async () => ({ state: 'sent' as const })
  for (let n = 0; n <= 200; n++) await sends.send(`key-${n}`, message, deliver)
  expect(await sends.refuseIfNeverUsed('key-0', 0)).toBe(false)
  expect(await sends.arrived('key-0', 0)).toBe('unknown')
  vi.setSystemTime(pressedAt + hour)
  for (const unclear of [undefined, -hour, hour])
    expect(await sends.refuseIfNeverUsed('key-0', unclear)).toBe(false)
  expect(await sends.refuseIfNeverUsed('never-sent', 0)).toBe(true)
  expect(await sends.send('new', message, deliver)).toEqual({ state: 'sent' })
  vi.useRealTimers()
  await harness.close(context)
})
