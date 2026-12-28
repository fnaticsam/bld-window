import { ChartNoAxesColumn, Gauge } from '@lucide/solid'
import { createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn } from '@/sdk/solid'
import { LeadMark } from '../cockpit/ui.solid.tsx'
import { LineChart } from './chart.solid.tsx'
import { ago, HOUR, lasting, localDay, localWeekday, LOW, when } from './figures.web.ts'
import { Box, Warning } from './parts.solid.tsx'
import type { AccountQuota, PanelAction } from './refs.ts'
import { useTelemetry } from './view.web.ts'

type Panel = NonNullable<(typeof PanelAction)['result']>

const NAMES = { claude: 'Claude', codex: 'Codex' }
const oldAfterMs = 1.5 * HOUR
const pastWeeks = 2

const Rate = (props: { value: number }) => (
  <span class="tm-pace">
    {props.value > 0 && props.value < 1 ? '<1' : Math.round(props.value)}% a day
  </span>
)

function History(props: { account: AccountQuota }) {
  const points = () => {
    const { startsAt, step, left } = props.account.weeks!
    return left.map((value, index) => {
      const isLast = index === left.length - 1
      const at = startsAt + index * step
      return {
        value,
        name: isLast ? 'Now' : localWeekday(at),
        tick: isLast ? 'Now' : index % 14 || index > left.length - 10 ? undefined : localDay(at),
      }
    })
  }
  return (
    <div class="tm-history">
      <Show
        fallback={<p class="tm-nothing">No history yet</p>}
        when={props.account.weeks?.left.some((left) => left !== null)}
      >
        <LineChart
          hasAxis
          id="history"
          points={points()}
          title={`${NAMES[props.account.provider]} ${props.account.label}, quota left over four weeks`}
          unit="left"
        />
      </Show>
      <Show when={props.account.resets.length}>
        <p class="is-quiet">
          Used by each reset:{' '}
          {props.account.resets.map(({ used }) => `${Math.round(used)}%`).join(', ')}
        </p>
      </Show>
    </div>
  )
}

function Account(props: { account: AccountQuota; isOpen: boolean; toggle: () => void }) {
  const view = useTelemetry()
  const name = () => NAMES[props.account.provider]
  const left = () => (props.account.left === null ? undefined : Math.round(props.account.left))
  const isLow = () => left() !== undefined && left()! < LOW
  const state = () => (left() === 0 ? 'Used up. ' : isLow() ? 'Low. ' : '')
  const resets = () =>
    props.account.resetsAt === null
      ? 'No known reset'
      : `Resets ${when(props.account.resetsAt, view.now())}`
  const isOld = () => {
    const { at } = props.account
    return at !== null && view.now() - at > oldAfterMs
  }
  const runsOut = () => {
    const { runsOutAt, resetsAt } = props.account
    if (left() === 0 || runsOutAt === null || resetsAt === null || runsOutAt <= view.now())
      return undefined
    return `At this pace, runs out ${when(runsOutAt, view.now())}, ${lasting(resetsAt - runsOutAt)} early`
  }
  return (
    <li>
      <Button
        aria-expanded={props.isOpen ? 'true' : 'false'}
        aria-label={`${name()} ${props.account.label}, ${left() === undefined ? 'not read' : `${left()}% left`}. ${state()}${resets()}. Four weeks`}
        class="tm-account"
        onClick={() => props.toggle()}
        size={null}
        variant={null}
      >
        <span class={cn('tm-sign', `is-${props.account.provider}`)}>
          <LeadMark lead={props.account.provider} />
        </span>
        <span class="tm-name">
          <b>{name()}</b> {props.account.label}
        </span>
        <span class={cn('tm-left', (isLow() || runsOut()) && 'is-warning')}>
          <ChartNoAxesColumn />
          <Show fallback={<small>Not read</small>} when={left() !== undefined}>
            {left()}
            <small>%</small>
          </Show>
        </span>
        <span class={cn('tm-meter', `is-${props.account.provider}`, isLow() && 'is-low')}>
          <i style={{ width: `${left() ?? 0}%` }} />
        </span>
        <span class={cn('tm-when', state() && 'is-warning')}>
          <span>
            {state()}
            {resets()}
          </span>
          <Show
            fallback={<Show when={props.account.pace}>{(pace) => <Rate value={pace()} />}</Show>}
            when={isOld()}
          >
            <span class="tm-pace">read {ago(props.account.at!, view.now())}</span>
          </Show>
        </span>
      </Button>
      <div class="tm-more">
        <Show when={runsOut()}>{(text) => <Warning>{text()}</Warning>}</Show>
        <p class="tm-past">
          <For each={props.account.resets.slice(-pastWeeks).toReversed()} keyed={false}>
            {(reset) => (
              <span>
                {localDay(reset().at)} <b>{Math.round(reset().used)}% used</b>
              </span>
            )}
          </For>
        </p>
        <Show when={props.isOpen}>
          <History account={props.account} />
        </Show>
      </div>
    </li>
  )
}

export function QuotaBox(props: { section: Panel['quota'] }) {
  const [open, setOpen] = createSignal<string | undefined>(undefined)
  return (
    <Box
      end={<span class="tm-age">this week</span>}
      freshness={props.section.freshness}
      part="quota"
      sign={Gauge}
      title="Quota left"
      tone="teal"
    >
      <Show when={props.section.content}>
        {(accounts) => (
          <ul class="tm-quota">
            <For
              each={accounts()}
              fallback={<li class="is-quiet">No accounts yet</li>}
              keyed={(account) => account.id}
            >
              {(account) => (
                <Account
                  account={account()}
                  isOpen={open() === account().id}
                  toggle={() => {
                    setOpen((now) => (now === account().id ? undefined : account().id))
                  }}
                />
              )}
            </For>
          </ul>
        )}
      </Show>
    </Box>
  )
}
