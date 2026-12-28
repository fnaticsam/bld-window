import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { CockpitApi } from '../cockpit/api.ts'
import { cockpitUse, countCockpits } from './cockpits.ts'
import { ask, fleetReader, targetOf } from './read.ts'
import type { Reading, Source } from './read.ts'
import {
  activityPart,
  cleanupPart,
  costsPart,
  disksPart,
  fields,
  storageOf,
  usagePart,
} from './readings.ts'
import {
  DayAction,
  FleetAction,
  IconsAction,
  LandedAction,
  PanelAction,
  UsageAction,
} from './refs.ts'
import { repositoryIcons } from './icons.ts'
import { dayOf, panelOf } from './panel.ts'
import { landedPart, setCalendar, setIcons, setKinds } from './summary.ts'

export const traceSealed = true
export const pollActions = ['usage', 'fleet', 'landed', 'icons', 'panel', 'day']

const readFleet = fleetReader(ask)
const withOwnIcons = repositoryIcons()

async function sources(ctx: ActionContext) {
  const cockpit = ctx.host.need(CockpitApi)
  await cockpit.admit(ctx, 'read')
  const setting = await cockpit.setting('telemetry')
  const read = (source: Source): Promise<Reading> => {
    const target = targetOf(setting, source === 'summary' ? 'summary' : 'socket')
    return 'failure' in target ? Promise.resolve(target) : readFleet(target, source)
  }
  return { read, setting, places: () => cockpit.places() }
}

export const actions = {
  usage: implementAction(UsageAction, async (_, ctx) => {
    const { read } = await sources(ctx)
    const [machines, policy] = await Promise.all([read('machines'), read('policy')])
    const now = Date.now()
    const usage = usagePart(machines, policy, now)
    return {
      providers: usage.items,
      storage: storageOf(disksPart(machines, now), now),
      freshness: usage.freshness,
    }
  }),
  icons: implementAction(IconsAction, async (_, ctx) => {
    const { setting, places } = await sources(ctx)
    return { icons: Object.fromEntries(await withOwnIcons(setIcons(setting), await places())) }
  }),
  landed: implementAction(LandedAction, async (_, ctx) => {
    const { read } = await sources(ctx)
    return landedPart(await read('summary'), Date.now())
  }),
  panel: implementAction(PanelAction, async (_, ctx) => {
    const { read, setting, places } = await sources(ctx)
    return panelOf(
      await read('summary'),
      await places(),
      setKinds(setting),
      setCalendar(setting),
      Date.now(),
      await cockpitUse(ctx.host),
    )
  }),
  day: implementAction(DayAction, async (args, ctx) => {
    const { date } = fields(args)
    if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date))
      throw new Error('Give date as a day, YYYY-MM-DD.')
    const { read, setting, places } = await sources(ctx)
    return dayOf(await read('summary'), await places(), setCalendar(setting), date, Date.now())
  }),
  fleet: implementAction(FleetAction, async (_, ctx) => {
    const { read } = await sources(ctx)
    const [machines, dashboard] = await Promise.all([read('machines'), read('dashboard')])
    const now = Date.now()
    return {
      disks: disksPart(machines, now),
      cleanup: cleanupPart(machines, now),
      costs: costsPart(machines, now),
      activity: activityPart(dashboard, now),
    }
  }),
}

export default function system(host: ExtensionHost) {
  host.need(CockpitApi)
  countCockpits(host)
  return defineExtension({ name: 'cockpit-system' })
}
