import { createModels } from '@earendil-works/pi-ai'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { lastActive, rememberActive } from '../active.ts'

it('keeps when a place was last active after its lanes closed, and ignores the future', async () => {
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry: createRegistry() },
    context,
  )
  await harness.root(context)
  await rememberActive(harness, 'garden', [null, 100_000, 300_000], 200_000)
  await rememberActive(harness, 'garden', [159_999], 200_000)
  await rememberActive(harness, 'garden', [], 200_000)
  expect(await lastActive(harness)).toEqual({ garden: 100_000 })
  await harness.close(context)
})
