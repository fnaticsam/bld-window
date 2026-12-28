import type { JsonValue } from '@earendil-works/chord/json'
import type { JsonObject } from '@earendil-works/pi-durable'
import type { Walkthrough } from './docs-refs.shared.ts'

type PlanSetting = { extension: string; walkthrough: Walkthrough | null }

export const field = (args: unknown, name: string): unknown =>
  typeof args === 'object' && args !== null
    ? Object.entries(args).find(([key]) => key === name)?.[1]
    : undefined

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const fix = 'in the cockpit project .ultimate/settings.json'

export function textsBy(value: JsonValue | undefined, name: string): Map<string, string> {
  if (value === undefined) return new Map()
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`Set ${name} to names and paths ${fix}.`)
  return new Map(
    Object.entries(value).map(([key, item]) => {
      if (typeof item !== 'string' || !item) throw new Error(`Set ${name}.${key} to a path ${fix}.`)
      return [key, item]
    }),
  )
}

export function absolute(path: string, name: string) {
  if (!path.startsWith('/')) throw new Error(`Set ${name} to an absolute path ${fix}.`)
  return path
}

export function planOf(value: JsonValue | undefined, place: string): PlanSetting | undefined {
  if (value === undefined) return undefined
  const name = `cockpit.plans.${place}`
  if (!isObject(value)) throw new Error(`Set cockpit.plans to an object by place ${fix}.`)
  const plan = Object.hasOwn(value, place) ? value[place] : undefined
  if (plan === undefined) return undefined
  if (!isObject(plan) || typeof plan.extension !== 'string' || !/^[\w-]+$/.test(plan.extension))
    throw new Error(`Set ${name}.extension to the extension that reads the plan ${fix}.`)
  const { extension, walkthrough } = plan
  if (walkthrough === undefined) return { extension, walkthrough: null }
  const texts = isObject(walkthrough) ? walkthrough : {}
  const text = (key: string) => {
    const found = texts[key]
    if (typeof found !== 'string' || !found)
      throw new Error(`Set ${name}.walkthrough.${key} to a text ${fix}.`)
    return found
  }
  return {
    extension,
    walkthrough: {
      heading: text('heading'),
      title: text('title'),
      about: text('about'),
      earlier: text('earlier'),
      path: text('path'),
    },
  }
}
