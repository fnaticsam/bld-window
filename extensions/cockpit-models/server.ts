import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import type { ActionContext } from '../../server/actions.ts'
import { CockpitApi } from '../cockpit/api.ts'
import { CockpitLaneApi } from '../cockpit-lane/api.ts'
import { agentsOf, saveAgent } from './agents.ts'
import type { Ultimate } from './agents.ts'
import { CockpitModelsApi } from './api.ts'
import { codexOff } from './codex-off.ts'
import { accountsIn, changeFrom, fleetCommand, switchingOff } from './fleet.ts'
import {
  AgentsAction,
  AskAgainAction,
  CheckAction,
  FleetAction,
  LastSwitchAction,
  LeaveAction,
  ProjectsAction,
  SaveAgentAction,
  SwitchAction,
} from './refs.ts'
import { fleetSwitch } from './switching.ts'
import type { FleetSwitch } from './switching.ts'

export const traceSealed = true

const textIn = (args: unknown, name: string) => {
  const value =
    typeof args === 'object' && args ? (args as Record<string, unknown>)[name] : undefined
  if (typeof value !== 'string' || !value) throw new Error(`Give ${name} as a text.`)
  return value
}

const revisionIn = (args: unknown) => {
  const { revision } = (args ?? {}) as { revision?: unknown }
  if (!Number.isSafeInteger(revision)) throw new Error('Give the revision the page showed.')
  return revision as number
}

const projectsOf = async ({ host }: ActionContext) =>
  (await host.need(CockpitApi).places())
    .filter(({ ultimate }) => ultimate !== undefined)
    .map(({ id, title }) => ({ id, title }))

async function ultimateOf(ctx: ActionContext, place: string): Promise<Ultimate> {
  if (!(await projectsOf(ctx)).some(({ id }) => id === place))
    throw new Error('This project has no Ultimate of its own. Choose one that has.')
  const lanes = ctx.host.need(CockpitLaneApi)
  return {
    place,
    leadName: await ctx.host.need(CockpitApi).leadName(place),
    run: (call, args) => lanes.agents(place, call, args, ctx.signal),
    models: () => lanes.models(place, ctx.signal),
  }
}

const saving = new Map<string, Promise<void>>()
async function inTurn<T>(place: string, save: () => Promise<T>) {
  const before = saving.get(place)
  const turn = Promise.withResolvers<void>()
  saving.set(place, turn.promise)
  await before
  try {
    return await save()
  } finally {
    turn.resolve()
  }
}

const switches = new WeakMap<ActionContext['host'], FleetSwitch>()
function fleetIn({ host }: Pick<ActionContext, 'host'>) {
  const known = switches.get(host)
  if (known) return known
  const made = fleetSwitch(
    () => host.harness(),
    fleetCommand(host.userHome, () => accountsIn(host.need(CockpitApi))),
  )
  switches.set(host, made)
  return made
}

export const actions = {
  fleet: implementAction(FleetAction, async (_, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    return await fleetIn(ctx).read()
  }),
  lastSwitch: implementAction(LastSwitchAction, async (_, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    return { last: await fleetIn(ctx).last() }
  }),
  check: implementAction(CheckAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    return await fleetIn(ctx).check(textIn(args, 'account'))
  }),
  switch: implementAction(SwitchAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    const { change } = (args ?? {}) as { change?: unknown }
    const revision = revisionIn(args)
    if (!(await accountsIn(ctx.host.need(CockpitApi))))
      return { state: 'refused' as const, reason: switchingOff.reason }
    return await fleetIn(ctx).start(changeFrom(change), revision)
  }),
  askAgain: implementAction(AskAgainAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    const { lane } = (args ?? {}) as { lane?: unknown }
    const revision = revisionIn(args)
    if (!(await accountsIn(ctx.host.need(CockpitApi))))
      return { state: 'refused' as const, reason: switchingOff.reason }
    const one =
      lane === undefined ? lane : { host: textIn(lane, 'host'), name: textIn(lane, 'name') }
    return await fleetIn(ctx).askAgain(revision, one)
  }),
  leave: implementAction(LeaveAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    await fleetIn(ctx).leave({ id: textIn(args, 'id'), cause: textIn(args, 'cause') })
    return null
  }),
  projects: implementAction(ProjectsAction, async (_, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    return { projects: await projectsOf(ctx) }
  }),
  agents: implementAction(AgentsAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const ultimate = await ultimateOf(ctx, textIn(args, 'place'))
    return await agentsOf(ultimate, await codexOff(ctx.host.userHome, Date.now()))
  }),
  saveAgent: implementAction(SaveAgentAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    const effort = (args as { effort?: unknown } | null)?.effort
    const wanted = {
      setting: textIn(args, 'setting'),
      revision: textIn(args, 'revision'),
      model: textIn(args, 'model'),
      effort: effort === null ? null : textIn(args, 'effort'),
      timeZone: textIn(args, 'timeZone'),
    }
    const place = textIn(args, 'place')
    const ultimate = await ultimateOf(ctx, place)
    return await inTurn(place, async () => {
      const now = Date.now()
      return await saveAgent(ultimate, wanted, {
        codexOff: await codexOff(ctx.host.userHome, now),
        now,
      })
    })
  }),
}

export default function models(host: ActionContext['host']) {
  host.implement(CockpitModelsApi, { stuck: async () => await fleetIn({ host }).stuck() })
  return defineExtension({ name: 'cockpit-models' })
}
