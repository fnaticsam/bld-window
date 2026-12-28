import { settled } from '../../lib/errors.shared.ts'

export function turns() {
  const lastFor = new Map<string, Promise<void>>()
  return async function inTurn<T>(name: string, act: () => Promise<T>) {
    const acted = (lastFor.get(name) ?? Promise.resolve()).then(act)
    const over = settled(acted)
    lastFor.set(name, over)
    try {
      return await acted
    } finally {
      if (lastFor.get(name) === over) lastFor.delete(name)
    }
  }
}
