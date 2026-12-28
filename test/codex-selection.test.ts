import { expect, it, vi } from 'vitest'
import { yieldToIO } from '../lib/timers.shared.ts'
import { codexSelection } from '../server/codex-selection.ts'

const names = ['default', 'second', 'third']
const usage = (used: number) => ({ used, resetAt: 900_000 })

it('keeps the active account until it runs low and sticks with its replacement', async () => {
  let time = 0
  let used = 98
  const read = vi.fn<Parameters<typeof codexSelection>[1]>(async (name: string) =>
    usage(name === 'default' ? used : 10),
  )
  const selection = codexSelection(names, read, () => time)
  expect(await selection.choose(new Set())).toBe('default')
  used = 99
  time = 119_999
  expect(await selection.choose(new Set())).toBe('default')
  expect(read).toHaveBeenCalledTimes(1)
  time++
  expect(await selection.choose(new Set())).toBe('second')
  used = 0
  time += 120_000
  expect(await selection.choose(new Set())).toBe('second')
})

it('uses remaining allowance and never assumes an unknown account has free quota', async () => {
  const selection = codexSelection(
    names,
    async (name) => (name === 'second' ? undefined : usage(99)),
    () => 0,
  )
  expect(await selection.choose(new Set())).toBe('default')
  selection.exhaust('default')
  expect(await selection.choose(new Set())).toBe('third')
  expect(await selection.choose(new Set(['third']))).toBeUndefined()
})

it('rechecks at reset and disregards a stale exhausted reading', async () => {
  let time = 0
  const read = vi.fn<Parameters<typeof codexSelection>[1]>(async () => ({
    used: 100,
    resetAt: 1000,
  }))
  const selection = codexSelection(['default'], read, () => time)
  expect(await selection.choose(new Set())).toBeUndefined()
  time = 1000
  expect(await selection.choose(new Set())).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(2)
})

it('shares pending reads and honors exhaustion reported during the read', async () => {
  let time = 0
  const pending = Promise.withResolvers<ReturnType<typeof usage>>()
  const read = vi.fn<Parameters<typeof codexSelection>[1]>(() => pending.promise)
  const selection = codexSelection(['default'], read, () => time)
  const choices = [selection.choose(new Set()), selection.choose(new Set())]
  selection.exhaust('default')
  pending.resolve(usage(10))
  expect(await Promise.all(choices)).toEqual([undefined, undefined])
  time = 299_999
  expect(await selection.choose(new Set())).toBeUndefined()
  expect(read).toHaveBeenCalledTimes(1)
  time++
  expect(await selection.choose(new Set())).toBe('default')
})

it('retains the longest known reset across concurrent failures', async () => {
  let time = 0
  const selection = codexSelection(
    ['default', 'backup'],
    async () => usage(10),
    () => time,
  )
  selection.exhaust('default', 600_000)
  selection.exhaust('default')
  selection.exhaust('backup')
  selection.exhaust('backup', 600_000)
  time = 300_001
  expect(await selection.choose(new Set())).toBeUndefined()
  time = 600_000
  expect(await selection.choose(new Set())).toBe('default')
})

it('rechecks unavailable readings and resumes when there is confirmed allowance', async () => {
  let time = 0
  const selection = codexSelection(
    names,
    async (name) => (time && name === 'second' ? usage(20) : undefined),
    () => time,
  )
  expect(await selection.choose(new Set())).toBeUndefined()
  time = 15000
  expect(await selection.choose(new Set())).toBe('second')
})

it('selects a confirmed backup while a lower-priority reading is still pending', async () => {
  const pending = Promise.withResolvers<undefined>()
  const read = vi.fn<Parameters<typeof codexSelection>[1]>(async (name: string) =>
    name === 'third' ? pending.promise : usage(name === 'default' ? 100 : 20),
  )
  const selection = codexSelection(names, read, () => 0)
  const decision = selection.choose(new Set())
  try {
    expect(await Promise.race([decision, yieldToIO()])).toBe('second')
    expect(read).toHaveBeenCalledWith('third')
  } finally {
    pending.reject(new Error('Lower-priority reading failed'))
  }
})

it('surfaces a failed reading required to select a profile', async () => {
  const failure = new Error('Second profile reading failed')
  const selection = codexSelection(
    names,
    async (name) => {
      if (name === 'second') throw failure
      return usage(name === 'default' ? 100 : 20)
    },
    () => 0,
  )
  await expect(selection.choose(new Set())).rejects.toBe(failure)
})

it('drops readings that expire while another profile is responding', async () => {
  let time = 0
  const pending = Promise.withResolvers<undefined>()
  const started = Promise.withResolvers<void>()
  const selection = codexSelection(
    names,
    async (name) => {
      if (name === 'third') {
        started.resolve()
        return pending.promise
      }
      return { used: name === 'default' ? 99 : 100, resetAt: 1 }
    },
    () => time,
  )
  const decision = selection.choose(new Set())
  await started.promise
  time = 1
  pending.resolve(undefined)
  expect(await decision).toBeUndefined()
})
