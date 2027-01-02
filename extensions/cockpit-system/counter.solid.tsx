import { ChartPie, Check, CodeXml, HardDrive, Info, MemoryStick, Monitor } from '@lucide/solid'
import { For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { cn, useCopy } from '@/sdk/solid'
import { tokenColumns } from './columns.web.ts'
import { percents, signed, sum, tokens, together, weekdayText, whole } from './figures.web.ts'
import type { PlaceKey } from './figures.web.ts'
import { Half } from './machines.solid.tsx'
import { Box, Choice, WaitingLines, Warning } from './parts.solid.tsx'
import type { ChangesChart, CodeChart, Counter, PanelAction } from './refs.ts'
import { Dial, Projects } from './tokens.solid.tsx'
import { useTelemetry } from './view.web.ts'
import './counter.css'

type Panel = NonNullable<(typeof PanelAction)['result']>

const NAMES = { all: 'All', claude: 'Claude', codex: 'Codex', gemini: 'Gemini' }
const TOOLS = ['claude', 'codex', 'gemini'] as const
const PERIODS: { id: 'hours' | 'days'; label: string }[] = [
  { id: 'hours', label: '24 hours' },
  { id: 'days', label: '7 days' },
]
const switchOff = 'bld telemetry off'
const shownDays = 7
const heading = 'text-[14px] font-semibold text-foreground'

export function CounterInfo() {
  const { copied, copy } = useCopy()
  return (
    <Popover>
      <PopoverTrigger aria-label="About these numbers" class="tm-as-tables">
        <Info />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        class="w-80 max-w-[calc(100vw-24px)] text-[13px] text-muted-foreground"
      >
        <h2 class={heading}>It stays on this computer</h2>
        <p>
          bld counts from your agents’ chats on this computer. It keeps numbers, project names and
          one-way hashes, never the words, and sends nothing away.
        </p>
        <hr class="my-3.5" />
        <h2 class={heading}>Switch off</h2>
        <p>This stops the counter and deletes its numbers. Your chats stay.</p>
        <div class="mt-2 flex items-center justify-between rounded-lg bg-muted p-1 pl-3 text-foreground">
          <code>{switchOff}</code>
          <Button
            class="min-w-18 max-md:min-h-11"
            onClick={() => copy(switchOff)}
            size="sm"
            variant="outline"
          >
            {copied() ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

const FirstReading = (props: { done: number | null }) => (
  <div class="tm-use">
    <i
      aria-hidden="true"
      class="aspect-square w-50 justify-self-center rounded-full border-14 border-(--rail)"
    />
    <div>
      <p class="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <output>Reading your last 7 days.</output>
        <Show when={props.done !== null}>
          <span class="tm-track h-1.5 max-w-70 flex-1 bg-(--rail)">
            <i style={{ '--p': 'var(--cockpit-green)', width: `${props.done}%` }} />
            <span class="sr-only">{Math.round(props.done!)}% read</span>
          </span>
        </Show>
      </p>
      <WaitingLines count={3} />
    </div>
  </div>
)

function Tokens(props: { counter: Counter; section: Panel['tokens'] }) {
  const view = useTelemetry()
  const content = () => props.section.content
  const used = () => TOOLS.filter((id) => content()?.[id]?.days.shares.length)
  const sources = () => (content()?.all && used().length > 1 ? (['all', ...used()] as const) : [])
  const source = () =>
    sources().find((id) => id === view.source()) ??
    sources()[0] ??
    used()[0] ??
    TOOLS.find((id) => content()?.[id]) ??
    'claude'
  const chart = () => content()?.[source()]?.[view.period()]
  const rows = () => {
    const shown = chart()
    return shown ? percents(together(tokenColumns(shown, [], view.now()).series.steps)) : []
  }
  const lit = () => rows().find(({ key }) => key === view.lit())?.key
  const order = () => [...view.places().map(({ id }): PlaceKey => id), null]
  const nothing = () => {
    const { freshness } = props.section
    if (freshness.state === 'unavailable') return freshness.reason
    if (props.counter.unreadable.length) return ''
    return chart() ? 'Nothing counted in this time.' : 'Nothing to count yet.'
  }
  return (
    <Box
      end={
        <Show when={chart()}>
          <div class="tm-switches">
            <Show when={sources().length}>
              <Choice
                choose={view.setSource}
                name="Tokens from"
                options={sources().map((id) => ({ id, label: NAMES[id] }))}
                value={source()}
              />
            </Show>
            <Choice choose={view.setPeriod} name="Time" options={PERIODS} value={view.period()} />
          </div>
        </Show>
      }
      part="tokens"
      sign={ChartPie}
      title="Tokens by project"
      tone="green"
    >
      <Show when={props.counter.reading}>
        {(reading) => <FirstReading done={reading().done} />}
      </Show>
      <Show when={!props.counter.reading && !rows().length && nothing()}>
        <p class="tm-missing">{nothing()}</p>
      </Show>
      <Show when={rows().length ? chart() : undefined}>
        {(shown) => (
          <div class="tm-use">
            <Dial
              lit={lit()}
              order={order()}
              rows={rows()}
              span=""
              what={source() === 'all' ? 'tokens' : `${NAMES[source()]} tokens`}
            />
            <div>
              <Projects chart={shown()} isWhole={false} lit={lit()} rows={rows()} />
              <p class="tm-under">
                {tokens(shown().reread)} of these were read again from the cache.
              </p>
            </div>
          </div>
        )}
      </Show>
      <Show when={chart()?.uncounted}>
        <p class="tm-under">The count is incomplete.</p>
      </Show>
      <For each={props.counter.skipped}>
        {(tool) => (
          <p class="tm-under">Some {NAMES[tool]} chats were not counted. Run bld check.</p>
        )}
      </For>
      <For each={props.counter.unreadable}>
        {(tool) => <p class="tm-missing">{NAMES[tool]} chats could not be read. Run bld check.</p>}
      </For>
    </Box>
  )
}

const Days = () => <span class="tm-age">7 days</span>

function Week(props: { chart: CodeChart | ChangesChart; today: string }) {
  const isCode = () => 'rival' in props.chart
  const days = () =>
    props.chart.dates.slice(-shownDays).map((date) => {
      const index = props.chart.dates.indexOf(date)
      const { shares, coverage } = props.chart
      const main = sum(shares.map((of) => ('added' in of ? of.added : of.amounts)[index]))
      const removed = sum(shares.map((of) => ('removed' in of ? of.removed[index] : 0)))
      const isPartial = coverage[index] === 'partial'
      const isKnown = main + removed > 0 || coverage[index] === 'complete'
      const counted = isCode() ? `${whole(main)} added, ${whole(removed)} removed` : whole(main)
      const said = isKnown ? `${isPartial ? 'at least ' : ''}${counted}` : 'not counted'
      const isToday = date === props.today
      return { date, main, removed, isPartial, isKnown, isToday, said }
    })
  const known = () => days().filter(({ isKnown }) => isKnown)
  const main = () => sum(known().map((day) => day.main))
  const removed = () => sum(known().map((day) => day.removed))
  const most = () => Math.max(1, ...known().map((day) => day.main + day.removed))
  const today = () => known().find(({ isToday }) => isToday)
  return (
    <>
      <Show fallback={<p class="tm-missing">Not counted yet</p>} when={known().length}>
        <p class="tm-big">
          <b>{isCode() ? signed(main() - removed()) || '0' : whole(main())}</b>
          {known().length < shownDays ? ` in ${known().length} of 7 days` : ''}
        </p>
        <p>
          <Show fallback={today() && `${today()!.said} today`} when={isCode()}>
            <b class="text-(--cockpit-green)">{whole(main())}</b> added,{' '}
            <b class="text-(--cockpit-claude)">{whole(removed())}</b> removed
          </Show>
        </p>
      </Show>
      <ul class="mt-3.5 flex gap-2 text-center text-[12px] text-(--quiet)">
        <For each={days()} keyed={(day) => day.date}>
          {(day) => (
            <li class={cn('min-w-0 flex-1', day().isToday && 'font-semibold text-(--ink)')}>
              <span aria-hidden="true" class="mb-1 flex h-22 flex-col justify-end gap-0.5">
                <For each={[day().main, day().removed]} keyed={false}>
                  {(lines, side) => (
                    <Show when={lines()}>
                      <i
                        class={cn(
                          'min-h-0.5 rounded-[3px]',
                          side
                            ? 'bg-(--cockpit-claude)/55'
                            : isCode()
                              ? 'bg-(--cockpit-green)'
                              : 'bg-(--cockpit-blue)',
                        )}
                        style={{ height: `${(lines() / most()) * 100}%` }}
                      />
                    </Show>
                  )}
                </For>
              </span>
              {day().isToday ? 'Today' : weekdayText(day().date).slice(0, 3)}
              <span class="sr-only">: {day().said}</span>
            </li>
          )}
        </For>
      </ul>
      <Show when={days().some(({ isPartial, isKnown }) => isPartial || !isKnown)}>
        <p class="tm-under">Not every project was counted. Run bld check.</p>
      </Show>
    </>
  )
}

export function CounterPage(props: { counter: Counter; panel: Panel }) {
  const has = (part: Counter['parts'][number]) =>
    props.counter.parts.includes(part) && (part === 'machines' || !props.counter.reading)
  const today = () => props.panel.today.date
  const machine = () => props.panel.machines.items.at(0)
  const missing = ({ freshness }: Pick<Panel['tokens'], 'freshness'>) => (
    <p class="tm-missing">{freshness.state === 'unavailable' && freshness.reason}</p>
  )
  return (
    <div class="tm-counter">
      <Show when={props.counter.problem}>{(problem) => <Warning>{problem()}</Warning>}</Show>
      <Show when={props.counter.isZoneUnknown}>
        <Warning>Your time zone is not known, so days are counted in UTC. Run bld check.</Warning>
      </Show>
      <Show when={props.counter.parts.includes('usage')}>
        <Tokens counter={props.counter} section={props.panel.tokens} />
      </Show>
      <div class="tm-row">
        <Show when={has('code')}>
          <Box end={<Days />} part="code" sign={CodeXml} title="Lines of code" tone="green">
            <Show fallback={missing(props.panel.code)} when={props.panel.code.content?.days}>
              {(days) => <Week chart={days()} today={today()} />}
            </Show>
          </Box>
        </Show>
        <Show when={has('changes')}>
          <Box end={<Days />} part="changes" sign={Check} title="Finished changes" tone="blue">
            <Show fallback={missing(props.panel.changes)} when={props.panel.changes.content}>
              {(chart) => <Week chart={chart()} today={today()} />}
            </Show>
          </Box>
        </Show>
        <Show when={has('machines')}>
          <Box part="machines" sign={Monitor} title="This computer" tone="violet">
            <Show fallback={missing(props.panel.machines)} when={machine()}>
              {(computer) => (
                <div class="tm-halves">
                  <Half index={0} name="Disk" sign={HardDrive} value={computer().disk} />
                  <Half index={1} name="Memory" sign={MemoryStick} value={computer().memory} />
                </div>
              )}
            </Show>
          </Box>
        </Show>
      </div>
    </div>
  )
}
