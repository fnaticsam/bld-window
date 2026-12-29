import {
  Activity,
  ChartPie,
  CodeXml,
  Cpu,
  Database,
  Gauge,
  GitMerge,
  HardDrive,
  MemoryStick,
  Server,
  Table2,
  Wallet,
} from '@lucide/solid'
import { createEffect, createMemo, For, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'
import { Toggle } from '@/components/ui/toggle.solid.tsx'
import { cn, errorMessage, keepLast, ROOT, useAction, useNow } from '@/sdk/solid'
import { PlacesAction } from '../cockpit/refs.ts'
import type { Freshness, Place } from '../cockpit/refs.ts'
import { asOf, BarStart, readingAgain, useOldSince } from '../cockpit/ui.solid.tsx'
import type { Page } from '../cockpit/ui.solid.tsx'
import { ChangesBox } from './changes.solid.tsx'
import { CodeBox } from './code.solid.tsx'
import { changeColumns, codeColumns, gapsOf } from './columns.web.ts'
import { CounterInfo, CounterPage } from './counter.solid.tsx'
import { ago, MINUTE } from './figures.web.ts'
import type { PlaceKey } from './figures.web.ts'
import { Half, MachineBoxes } from './machines.solid.tsx'
import { Box, Mark, Waiting, WaitingLines, Warning } from './parts.solid.tsx'
import { QuotaBox } from './quota.solid.tsx'
import { FleetAction, IconsAction, PanelAction } from './refs.ts'
import { showPart, Tiles } from './tiles.solid.tsx'
import { TokensBox } from './tokens.solid.tsx'
import { ActivityBox, CostsBox, StorageBox } from './upkeep.solid.tsx'
import { createView, Telemetry } from './view.web.ts'
import './telemetry.css'

type Panel = NonNullable<(typeof PanelAction)['result']>
type Fleet = NonNullable<(typeof FleetAction)['result']>
type Parts = Record<string, { freshness: Freshness }>

const SIGNS = {
  tokens: { sign: ChartPie, tone: 'green', title: 'Token use by project' },
  code: { sign: CodeXml, tone: 'green', title: 'Net code lines' },
  quota: { sign: Gauge, tone: 'teal', title: 'Quota left' },
  changes: { sign: GitMerge, tone: 'blue', title: 'Changes merged' },
  machines: { sign: Server, tone: 'violet', title: 'Machines' },
  storage: { sign: HardDrive, tone: 'olive', title: 'Storage' },
  costs: { sign: Wallet, tone: 'amber', title: 'Costs' },
  activity: { sign: Activity, tone: 'blue', title: 'Activity' },
} as const

const reasonOf = (freshness: Freshness) =>
  freshness.state === 'stale' || freshness.state === 'unavailable' ? [freshness.reason] : []

const sectionsOf = ({ tokens, code, changes, quota, machines }: Panel) => ({
  tokens,
  code,
  changes,
  quota,
  machines,
})

const keptParts = <T extends Parts>(parts: T, at: number | undefined) =>
  Object.fromEntries(
    Object.entries(parts).map(([name, part]) => [
      name,
      { ...part, freshness: asOf(part.freshness, at) },
    ]),
  ) as T

const sharedReasons = (parts: Parts) => {
  const reasons = Object.values(parts).flatMap(({ freshness }) => reasonOf(freshness))
  return [...new Set(reasons.filter((reason, index) => reasons.indexOf(reason) !== index))]
}

const Empty = (props: { part: keyof typeof SIGNS; children: JSX.Element }) => (
  <Box part={props.part} {...SIGNS[props.part]}>
    {props.children}
  </Box>
)

function WaitingPanel(props: { error: string | undefined }) {
  return (
    <>
      <Empty part="tokens">
        <Show
          fallback={<output class="tm-reading">Reading the figures for the first time.</output>}
          when={props.error}
        >
          {(error) => <Warning>{error()}</Warning>}
        </Show>
        <Waiting class="is-tall" count={24} />
      </Empty>
      <div class="tm-tiles">
        <For
          each={
            [
              ['code', 'Net code, 7 days'],
              ['changes', 'Changes merged'],
              ['quota', 'Weekly quota left'],
              ['machines', 'Machines'],
            ] as const
          }
        >
          {([part, title]) => (
            <div class={cn('tm-tile', `is-${SIGNS[part].tone}`)}>
              <span class="tm-top">
                <Mark sign={SIGNS[part].sign} tone={SIGNS[part].tone} />
                <span>{title}</span>
              </span>
              <WaitingLines count={2} />
            </div>
          )}
        </For>
      </div>
      <div class="tm-row is-wide-left">
        <Empty part="code">
          <Waiting class="is-tall" count={14} />
        </Empty>
        <Empty part="quota">
          <WaitingLines count={6} />
        </Empty>
      </div>
      <div class="tm-row is-half">
        <Empty part="changes">
          <Waiting class="is-low" count={14} />
        </Empty>
        <Empty part="machines">
          <div class="tm-halves">
            <Half index={0} name="CPU" sign={Cpu} value={null} />
            <Half index={1} name="Memory" sign={MemoryStick} value={null} />
            <Half index={2} name="Disk" sign={Database} value={null} />
          </div>
        </Empty>
      </div>
    </>
  )
}

function PanelBoxes(props: { panel: Panel; now: number }) {
  const at = () => props.panel.at ?? props.now
  const code = createMemo(() => {
    const { content } = props.panel.code
    return content ? codeColumns(content.days, 'days', props.panel.today, props.now) : undefined
  })
  const changes = createMemo(() => {
    const { content, freshness } = props.panel.changes
    const stale =
      freshness.state === 'stale' ? `Last read ${ago(freshness.at, props.now)}` : undefined
    return content ? changeColumns(content, props.panel.today, props.now, stale) : undefined
  })
  return (
    <>
      <TokensBox
        code={code()}
        gaps={gapsOf(props.panel.machines.items, at())}
        merged={changes()}
        section={props.panel.tokens}
      />
      <Tiles changes={changes()} code={code()} panel={props.panel} />
      <div class="tm-row is-wide-left">
        <CodeBox days={code()} merged={changes()} panel={props.panel} />
        <QuotaBox section={props.panel.quota} />
      </div>
      <div class="tm-row is-half">
        <ChangesBox days={changes()} section={props.panel.changes} />
        <MachineBoxes part={props.panel.machines} />
      </div>
    </>
  )
}

export function TelemetryView(props: {
  panel: Panel | undefined
  fleet: Fleet | undefined
  places: Place[]
  icons: Record<string, string>
  now: number
  view: ReturnType<typeof createView>
  error?: string
  opened?: { part?: string }
}) {
  createEffect(
    () => (props.panel && props.fleet ? props.opened?.part : undefined),
    (part) => {
      if (part) showPart(part === 'usage' ? 'quota' : part)
    },
  )
  const problems = createMemo(() =>
    props.panel?.counter
      ? []
      : sharedReasons({ ...(props.panel && sectionsOf(props.panel)), ...props.fleet }),
  )
  const places = createMemo(() => [...props.places, ...(props.panel?.own ?? [])])
  const icons = createMemo(() => new Map(Object.entries(props.icons)))
  const look = (key: PlaceKey) => {
    const place = places().find(({ id }) => id === key)
    return place
      ? { name: place.title, color: place.color }
      : { name: key ?? 'Other', color: 'var(--cockpit-other)' }
  }
  return (
    <Telemetry
      value={{
        ...props.view,
        now: () => props.now,
        timeZone: () => props.panel?.today.timeZone ?? 'UTC',
        places,
        icons,
        look,
        isSaid: (freshness) => reasonOf(freshness).some((reason) => problems().includes(reason)),
      }}
    >
      <div
        aria-busy={props.panel ? 'false' : 'true'}
        class={cn('tm-page', props.view.isMoving() && 'is-moving')}
        onPointerDown={(event) => {
          if (!event.target.closest('.tm-plot')) props.view.touch(undefined)
        }}
      >
        <For each={problems()}>{(reason) => <Warning>{reason}</Warning>}</For>
        <Show fallback={<WaitingPanel error={props.error} />} when={props.panel}>
          {(panel) => (
            <Show fallback={<PanelBoxes now={props.now} panel={panel()} />} when={panel().counter}>
              {(counter) => <CounterPage counter={counter()} panel={panel()} />}
            </Show>
          )}
        </Show>
        <div class="tm-row is-three" hidden={!!props.panel?.counter}>
          <Show
            fallback={
              <For each={['storage', 'costs', 'activity'] as const}>
                {(part) => (
                  <Empty part={part}>
                    <WaitingLines count={3} />
                  </Empty>
                )}
              </For>
            }
            when={props.fleet}
          >
            {(fleet) => (
              <>
                <StorageBox cleanup={fleet().cleanup} disks={fleet().disks} />
                <CostsBox costs={fleet().costs} />
                <ActivityBox activity={fleet().activity} />
              </>
            )}
          </Show>
        </div>
      </div>
    </Telemetry>
  )
}

export function SystemPage(props: { place: string; page: Page }) {
  const read = { conversation: ROOT, onError: keepLast }
  const panel = useAction(PanelAction, null, { ...read, every: MINUTE })
  const fleet = useAction(FleetAction, null, {
    ...read,
    every: () => (panel.data()?.counter ? undefined : MINUTE),
  })
  const places = useAction(PlacesAction, null, read)
  const icons = useAction(IconsAction, null, read)
  const panelOldSince = useOldSince(panel.kept)
  const fleetOldSince = useOldSince(fleet.kept)
  const isCounterOld = () => !!panel.data()?.counter && panelOldSince() !== undefined
  const shownPanel = createMemo(() => {
    const data = panel.data()
    if (!data || !places.data()) return undefined
    const counter =
      data.counter && isCounterOld()
        ? { ...data.counter, problem: data.counter.problem ?? readingAgain }
        : data.counter
    return { ...data, ...keptParts(sectionsOf(data), panelOldSince()), counter }
  })
  const shownFleet = createMemo(() => {
    const data = fleet.data()
    return data && keptParts(data, fleetOldSince())
  })
  const now = useNow(MINUTE, () => true)
  const view = createView()
  const opened = () => (props.page.page === 'system' ? props.page : undefined)
  const error = () => {
    const failed = panel.error() ?? places.error()
    return failed ? errorMessage(failed) : undefined
  }
  return (
    <div class="telemetry">
      <header>
        <BarStart />
        <h1>Telemetry</h1>
        <Show when={shownPanel()?.at}>
          {(at) => (
            <span class="tm-written">
              <i
                class={cn(
                  (shownPanel()?.counter?.problem || now() - at() > 10 * MINUTE) && 'is-old',
                )}
              />
              {ago(at(), now())}
            </span>
          )}
        </Show>
        <Show when={shownPanel()?.counter}>
          <CounterInfo />
        </Show>
        <Show when={shownPanel() && !shownPanel()?.counter}>
          <Toggle
            aria-label="Show the charts as tables"
            class="tm-as-tables"
            onPressedChange={view.setAsTables}
            pressed={view.asTables()}
            size={null}
            title="Show the charts as tables"
            variant={null}
          >
            <Table2 />
          </Toggle>
        </Show>
      </header>
      <div class="tm-scroll">
        <TelemetryView
          error={error()}
          fleet={shownFleet()}
          icons={icons.data()?.icons ?? {}}
          now={now()}
          opened={opened()}
          panel={shownPanel()}
          places={places.data()?.places ?? []}
          view={view}
        />
      </div>
    </div>
  )
}
