import { expect, it } from 'vitest'
import { accountSettings } from '../server/account-settings.ts'
import { temp } from './helpers.ts'

it('keeps preferences in the instance and limits restored profiles to the current allowlist', async () => {
  const home = await temp()
  const settings = await accountSettings(home, ['default', 'work', 'spare'])
  const signedIn = (name: string) => name !== 'spare'
  const original = settings.view(signedIn)
  expect(settings.policy()).toBeUndefined()
  await expect(settings.save({ ...original, order: ['other', 'default'] })).rejects.toThrow(
    /allowed/,
  )
  const edit = {
    ...original,
    order: ['work', 'default'],
    labels: { work: 'Office' },
    automatic: false,
  }
  const save = settings.save(edit)
  await expect(settings.save(original)).rejects.toThrow(/changed/)
  await save
  await expect(settings.save(original)).rejects.toThrow(/changed/)
  settings.selected('work', 'Preferred')
  expect(settings.view(signedIn).last?.name).toBe('work')
  const resumed = await accountSettings(home, ['default', 'work', 'spare'])
  expect(resumed.policy()).toMatchObject({
    order: edit.order,
    labels: edit.labels,
    automatic: false,
  })
  expect((await accountSettings(home, ['default', 'spare'])).policy()).toMatchObject({
    order: [],
    labels: {},
  })
})

it('allows just one instance to enrol a shared profile at a time', async () => {
  const { lockProfile } = await import('../server/codex-profile.ts')
  const home = await temp()
  const first = await lockProfile(home, 'work')
  try {
    await expect(lockProfile(home, 'work')).rejects.toThrow(/already owns/)
  } finally {
    await first.release()
  }
  const next = await lockProfile(home, 'work')
  await next.release()
})
