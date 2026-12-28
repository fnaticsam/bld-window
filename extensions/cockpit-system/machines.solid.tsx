import { Clock, Cpu, Database, Laptop, MemoryStick, Monitor, Server } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { cn } from '@/sdk/solid'
import { LineChart } from './chart.solid.tsx'
import { ago, clock, HOUR, localWeekday, since } from './figures.web.ts'
import { anchorOf, Box, Mark, playOnce, Reason } from './parts.solid.tsx'
import type { Sign, Tone } from './parts.solid.tsx'
import type { Machine, PanelAction } from './refs.ts'
import { fullness } from './ui.solid.tsx'
import { useTelemetry } from './view.web.ts'

const KINDS = {
  laptop: { sign: Laptop, tone: 'slate' },
  desktop: { sign: Monitor, tone: 'olive' },
  server: { sign: Server, tone: 'violet' },
} as const
export const kindOf = (kind: Machine['kind']): { sign: Sign; tone: Tone } =>
  kind ? KINDS[kind] : { sign: Server, tone: 'slate' }

export function Half(props: { name: string; sign: Sign; value: number | null; index: number }) {
  return (
    <div class="tm-half">
      <svg aria-hidden="true" viewBox="0 0 84 52">
        <path class="tm-rail" d="M6 47A36 36 0 0 1 78 47" />
        <Show when={props.value}>
          {(value) => (
            <path
              class={cn('tm-gauge', `is-${fullness(value())}`)}
              d="M6 47A36 36 0 0 1 78 47"
              pathLength="100"
              style={{ 'stroke-dasharray': `${value()} 200`, '--n': props.index }}
            />
          )}
        </Show>
      </svg>
      <b>
        <Show
          fallback={
            <>
              <span aria-hidden="true">–</span>
              <span class="sr-only">Not read</span>
            </>
          }
          when={props.value !== null}
        >
          {Math.round(props.value!)}%
        </Show>
      </b>
      <span class="tm-of">
        <props.sign />
        {props.name}
      </span>
    </div>
  )
}

function stateOf(machine: Machine) {
  if (machine.state === 'silent')
    return { text: machine.at === null ? 'Never seen' : 'Not answering', look: 'is-warning' }
  if (machine.state === 'asleep') return { text: 'Asleep', look: 'is-quiet' }
  if (fullness(machine.disk) === 'full') return { text: 'Disk nearly full', look: 'is-warning' }
  return { text: machine.state === 'busy' ? 'Busy' : 'Healthy', look: 'is-good' }
}

function MachineBox(props: { machine: Machine }) {
  const view = useTelemetry()
  let root!: HTMLElement
  playOnce(() => root)
  const kind = () => kindOf(props.machine.kind)
  const isQuiet = () => props.machine.state === 'silent' || props.machine.state === 'asleep'
  const hours = () => {
    const read = props.machine.hours
    return read?.cpu.some((value) => value !== null) ? read : undefined
  }
  const points = ({ startsAt, cpu }: NonNullable<Machine['hours']>) =>
    cpu.map((value, index) => {
      const hour = startsAt + index * HOUR
      return { value, name: `${localWeekday(hour).slice(0, 3)} ${clock(hour)}` }
    })
  return (
    <section
      aria-label={props.machine.host}
      class={cn('tm-box tm-machine', `is-${kind().tone}`)}
      ref={root}
    >
      <header>
        <Mark sign={kind().sign} tone={kind().tone} />
        <h2>{props.machine.host}</h2>
        <span class={cn('tm-state', stateOf(props.machine).look)}>
          <i />
          {stateOf(props.machine).text}
        </span>
      </header>
      <div class="tm-halves">
        <Half index={0} name="CPU" sign={Cpu} value={props.machine.cpu} />
        <Half index={1} name="Memory" sign={MemoryStick} value={props.machine.memory} />
        <Half index={2} name="Disk" sign={Database} value={props.machine.disk} />
      </div>
      <footer>
        <Show when={props.machine.at}>
          {(at) => (
            <span class="tm-seen">
              <Clock />
              {isQuiet() ? `Last seen ${since(at(), view.now())}` : `Seen ${ago(at(), view.now())}`}
            </span>
          )}
        </Show>
        <span>CPU, last 24 h{hours() ? '' : ': not read'}</span>
        <Show when={hours()}>
          {(read) => (
            <LineChart
              class="is-spark"
              id={`cpu-${props.machine.host}`}
              points={points(read())}
              title={`How busy ${props.machine.host} was, last 24 hours`}
              top={Math.max(1, ...read().cpu.map((value) => value ?? 0)) * 1.04}
              unit="busy"
            />
          )}
        </Show>
      </footer>
    </section>
  )
}

export function MachineBoxes(props: {
  part: NonNullable<(typeof PanelAction)['result']>['machines']
}) {
  return (
    <Show
      fallback={
        <Box
          freshness={props.part.freshness}
          part="machines"
          sign={Server}
          title="Machines"
          tone="violet"
        />
      }
      when={props.part.items.length || props.part.freshness.state === 'fresh'}
    >
      <div class="tm-stack" data-part="machines">
        <h2 class="sr-only" id={anchorOf('machines')} tabindex={-1}>
          Machines
        </h2>
        <Show when={props.part.freshness.state !== 'fresh'}>
          <section class="tm-box">
            <Reason freshness={props.part.freshness} />
          </section>
        </Show>
        <For each={props.part.items} keyed={(machine) => machine.host}>
          {(machine) => <MachineBox machine={machine()} />}
        </For>
      </div>
    </Show>
  )
}
