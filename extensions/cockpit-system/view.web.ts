import { createContext, createSignal, useContext } from 'solid-js'
import type { Accessor } from 'solid-js'
import { deadline } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import type { Freshness } from '../cockpit/refs.ts'
import type { PlaceKey } from './figures.web.ts'
import type { OwnRow } from './refs.ts'

const settledAfterMs = 900

export function createView() {
  const [source, setSource] = createSignal<'all' | 'claude' | 'codex' | 'gemini'>('all')
  const [period, setPeriod] = createSignal<'hours' | 'days'>('hours')
  const [range, setRange] = createSignal<'hours' | 'days' | 'weeks' | 'months' | undefined>(
    undefined,
  )
  const [lit, setLit] = createSignal<PlaceKey | undefined>(undefined)
  const [asTables, setAsTables] = createSignal(false)
  const [touched, touch] = createSignal<{ chart: string; at: number } | undefined>(undefined)
  const [isMoving, setMoving] = createSignal(false)
  let settle: Cancel | undefined
  const moving =
    <T>(set: (value: T) => void) =>
    (value: T) => {
      set(value)
      setMoving(true)
      settle?.()
      settle = deadline(settledAfterMs, () => setMoving(false))
    }
  return {
    source,
    setSource: moving(setSource),
    period,
    setPeriod: moving(setPeriod),
    range,
    setRange: moving(setRange),
    lit,
    light: moving((key: PlaceKey) => setLit((now) => (now === key ? undefined : key))),
    asTables,
    setAsTables,
    touched,
    touch,
    isMoving,
  }
}

type Shared = ReturnType<typeof createView> & {
  now: Accessor<number>
  timeZone: Accessor<string>
  places: Accessor<OwnRow[]>
  icons: Accessor<Map<string, string>>
  look: (key: PlaceKey) => { name: string; color: string }
  isSaid: (freshness: Freshness) => boolean
}

export const Telemetry = createContext<Shared>()
export const useTelemetry = () => useContext(Telemetry)
