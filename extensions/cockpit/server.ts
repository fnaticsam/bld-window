import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import type { JsonObject } from '@earendil-works/pi-durable'
import { keepLast } from '../../lib/errors.shared.ts'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { isHere } from '../../lib/is-here.ts'
import { defineExtension } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { bldPath, gateIsRequired, gateSwitch, shutOnLinux } from '../../lib/start-switches.ts'
import { helpCommand } from '../../lib/help-commands.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import { every } from '../../lib/timers.shared.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { readJson, writeJson } from '../../lib/json-file.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { CockpitApi } from './api.ts'
import type { CockpitService, ServerLane } from './api.ts'
import { lastActive, rememberActive } from './active.ts'
import { rememberPlace, withAdded } from './added.ts'
import { feedOf, lanesOf, strayLanes, withOther } from './feed.ts'
import { chosenLeadName, defaultLeadName, leadName, leadNameFrom, nameLead } from './lead-name.ts'
import { chooseMain, chosenMain, eachOnce, rememberSession, withMain } from './mains.ts'
import {
  ChooseMainAction,
  AllLanesAction,
  EveryLaneAction,
  LanesAction,
  MarkSeenAction,
  NameLeadAction,
  PlacesAction,
} from './refs.ts'
import { laneName, shownLane } from '../../lib/lane-name.shared.ts'
import { answersKept, lookedAt, markSeen, readMarks, seenAt } from './seen.ts'
import { pairedDevices } from './pairing/devices.ts'
import { askBldAt, listFromBld, pairingGate } from './pairing/gate.ts'
import {
  assertionKeyPath,
  publicAddressRule,
  readRootKey,
  readSignIn,
  signInPath,
} from './public-address.ts'
import {
  addressOf,
  admitOwner,
  cockpitSettings,
  commandOf,
  laneLabels,
  placesOf,
  deviceGuard,
  refuseUnsafeStart,
} from './settings.ts'

export const traceSealed = true
export const pollActions = ['places', 'lanes', 'allLanes']

const shownName = ({ id, host, name, label }: ServerLane, lanes: ServerLane[]) => {
  const short = shownLane({ lane: name, label })
  const isShared = lanes.some(
    (other) =>
      other.id !== id &&
      other.host === host &&
      shownLane({ lane: other.name, label: other.label }) === short,
  )
  return isShared ? name : short
}

const forBrowser = ({
  tmux: _tmux,
  claudeLink: _claudeLink,
  claudeSession: _claudeSession,
  isSessionUnsure: _isSessionUnsure,
  pid: _pid,
  thread: _thread,
  gemini: _gemini,
  port: _port,
  ended: _ended,
  silent: _silent,
  label: _label,
  ...lane
}: ServerLane) => lane

const inArgs = (args: unknown, name: string) =>
  typeof args === 'object' && args ? (args as Record<string, unknown>)[name] : undefined

function named(args: unknown, name: 'place' | 'lane') {
  const value = inArgs(args, name)
  if (typeof value !== 'string') throw new Error(`Name the ${name}.`)
  return value
}

export async function mainFrom(
  cockpit: Pick<CockpitService, 'lanes'>,
  harness: Harness,
  place: string,
  lane: string,
) {
  const { lanes } = await cockpit.lanes(place)
  const found = lanes.find((item) => item.id === lane)
  if (!found) throw new Error('This lane is no longer in the list. Choose one that is.')
  await chooseMain(harness, place, found)
  return (await cockpit.lanes(place)).main
}

export const actions = {
  places: implementAction(PlacesAction, async (_, ctx) => {
    const settings = await ctx.host.projectSettings()
    admitOwner(settings, ctx, 'read')
    const cockpit = ctx.host.need(CockpitApi)
    const places = await cockpit.places()
    const names = await Promise.all(
      places.map(async ({ id, ultimate }) =>
        ultimate === undefined ? {} : { leadName: await cockpit.leadName(id) },
      ),
    )
    return {
      places: places.map(({ id, title, color, tool, repo, app }, index) => ({
        ...names[index],
        id,
        title,
        color,
        tool: tool === true,
        docs: repo !== undefined,
        design: repo !== undefined && !tool,
        ...(app ? { app } : {}),
      })),
      leadName: await leadName(ctx.host.harness(), cockpitSettings(settings).leadName),
      active: await lastActive(ctx.host.harness()),
      looked: lookedAt(
        await readMarks(ctx.host.harness()),
        places.map(({ id }) => id),
      ),
    }
  }),
  lanes: implementAction(LanesAction, async (args, ctx) => {
    const cockpit = ctx.host.need(CockpitApi)
    await cockpit.admit(ctx, 'read')
    const { lanes, main, hosts } = await cockpit.lanes(named(args, 'place'))
    const active = await lastActive(ctx.host.harness())
    const looked = lookedAt(
      await readMarks(ctx.host.harness()),
      (await cockpit.places()).map(({ id }) => id),
    )
    return {
      lanes: lanes.map((lane) => ({ ...forBrowser(lane), name: shownName(lane, lanes) })),
      main,
      hosts: hosts.map((each) =>
        isHere(each.host, hostname()) ? { ...each, isOwn: true as const } : each,
      ),
      active,
      looked,
    }
  }),
  markSeen: implementAction(MarkSeenAction, async (args, ctx) => {
    const cockpit = ctx.host.need(CockpitApi)
    await cockpit.admit(ctx, 'write')
    const place = named(args, 'place')
    const lane = inArgs(args, 'lane') === undefined ? undefined : named(args, 'lane')
    const { lanes } = await cockpit.lanes(place)
    const places = (await cockpit.places()).map(({ id }) => id)
    const at = inArgs(args, 'at')
    await markSeen(ctx.host.harness(), { place, lane, at }, { places, lanes })
    return null
  }),
  allLanes: implementAction(AllLanesAction, async (_, ctx) => {
    const cockpit = ctx.host.need(CockpitApi)
    await cockpit.admit(ctx, 'read')
    const each = await Promise.all((await cockpit.places()).map(({ id }) => cockpit.lanes(id)))
    return {
      hosts: each.at(0)?.hosts ?? [],
      lanes: eachOnce(
        each.flatMap(({ lanes }) =>
          lanes.map((lane) => ({ ...forBrowser(lane), name: shownName(lane, lanes) })),
        ),
      ),
    }
  }),
  everyLane: implementAction(EveryLaneAction, async (_, ctx) => {
    const cockpit = ctx.host.need(CockpitApi)
    await cockpit.admit(ctx, 'read')
    const each = await Promise.all(
      (await cockpit.places()).map(async (place) => {
        const { lanes } = await cockpit.lanes(place.id)
        return lanes.map((lane) => ({
          place: place.id,
          id: lane.id,
          name: shownName(lane, lanes),
          host: lane.host,
        }))
      }),
    )
    return { lanes: each.flat() }
  }),
  nameLead: implementAction(NameLeadAction, async (args, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'write')
    const given = inArgs(args, 'name')
    const isCleared = typeof given === 'string' && !given.trim()
    await nameLead(ctx.host.harness(), isCleared ? undefined : leadNameFrom(given))
    const { leadName: setting } = cockpitSettings(await ctx.host.projectSettings())
    return { leadName: await leadName(ctx.host.harness(), setting) }
  }),
  chooseMain: implementAction(ChooseMainAction, async (args, ctx) => {
    const cockpit = ctx.host.need(CockpitApi)
    await cockpit.admit(ctx, 'write')
    const [place, lane] = [named(args, 'place'), named(args, 'lane')]
    return { main: await mainFrom(cockpit, ctx.host.harness(), place, lane) }
  }),
}

async function openPublicAddress(host: ExtensionHost) {
  const settings = await host.projectSettings()
  if (settings.cockpit === undefined) return
  const address = addressOf(settings)
  if (address === undefined || process.env.ULTIMATE_INSTANCE_OWNER) return
  try {
    const rule = publicAddressRule(
      address,
      await readRootKey(assertionKeyPath),
      await readSignIn(signInPath, (message) => host.notice(message)),
      () => Number(new URL(host.system().process.url).port),
      () => host.projectSettings(),
      (message) => host.notice(message),
    )
    host.access.allow(rule)
  } catch (error) {
    host.notice(
      `The cockpit does not open at ${address}: ${(error instanceof Error ? error.message : String(error)).replace(/\.$/, '')}. Correct that or install its ingress, then restart.`,
    )
  }
}

const recheckMs = 15_000

async function requirePairing(host: ExtensionHost) {
  if (!gateIsRequired()) return undefined
  const bld = process.env[bldPath]
  const isUsable =
    bld?.startsWith('/') &&
    (await access(bld, constants.X_OK).then(
      () => true,
      () => false,
    ))
  if (!bld || !isUsable)
    throw new Error(
      `${gateSwitch} is set, so ${bldPath} must be the absolute path of a bld that runs, not ${JSON.stringify(bld ?? '')}. Correct it where the service starts, or run bld setup, then restart.${shutOnLinux}`,
    )
  const notice = (message: string) => host.notice(message)
  const path = join(host.home, 'paired-devices.json')
  const forgotten = (error: unknown) => {
    notice(
      `${path} was not used, so paired devices wait in line with unknown ones: ${String(error)}`,
    )
    return []
  }
  const saved: unknown = await readJson<unknown>(path, []).catch(forgotten)
  const known = Array.isArray(saved) ? saved.filter((key) => typeof key === 'string') : []
  const { gate, recheck, close } = pairingGate(askBldAt(bld), notice, Date.now, known, (keys) =>
    inProcess('paired devices are read again', writeJson(path, keys, { mode: 0o600 })),
  )
  host.access.gate(gate)
  const stop = every(recheckMs, recheck, { unref: true })
  host.onClose(async () => {
    stop()
    close()
  })
  return pairedDevices(listFromBld(bld))
}

const feedIn = (host: ExtensionHost, settings: JsonObject) =>
  feedOf(
    commandOf(settings, 'laneList'),
    helpCommand(cockpitSettings(settings).helpCommands, 'check', (message) => host.notice(message)),
  )

type NameOf = (place: string) => Promise<string | undefined>
export async function calledIn(
  host: Pick<ExtensionHost, 'harness' | 'projectSettings'>,
  nameOf: NameOf,
  place: string | undefined,
) {
  const { leadName: setting } = cockpitSettings(await host.projectSettings())
  const chosen = await chosenLeadName(host.harness(), setting)
  if (chosen !== undefined || place === undefined) return chosen ?? defaultLeadName
  return (await nameOf(place).catch(keepLast)) ?? defaultLeadName
}

export default async function shared(host: ExtensionHost) {
  host.access.guard(deviceGuard(join(host.projectRoot, '.ultimate/settings.json')))
  const atStart = await host.projectSettings()
  const paired = await requirePairing(host)
  refuseUnsafeStart(atStart, await readSettings(userSettingsPath(host.userHome)), process.platform)
  await openPublicAddress(host)
  const answers = answersKept()
  let nameOf: NameOf = async () => undefined
  const allPlaces = async () => {
    const settings = await host.projectSettings()
    const places = await withAdded(host.harness(), placesOf(settings))
    return withOther(places, await feedIn(host, settings).known())
  }
  host.implement(CockpitApi, {
    admit: async (ctx, to) => admitOwner(await host.projectSettings(), ctx, to),
    pairingOf: async (device) =>
      device?.pairedAs === undefined ? undefined : await paired?.markOf(device.pairedAs),
    isStillPaired: async (pairing) => !paired || (await paired.isPaired(pairing)),
    places: allPlaces,
    addPlace: async (name, color) =>
      rememberPlace(host.harness(), placesOf(await host.projectSettings()), { name, color }),
    setting: async (key) => cockpitSettings(await host.projectSettings())[key],
    leadName: (place) => calledIn(host, nameOf, place),
    nameUltimates(given) {
      nameOf = given
    },
    lanes: async (id, { again } = {}) => {
      const settings = await host.projectSettings()
      const feed = await feedIn(host, settings)(again)
      const places = await allPlaces()
      const place = [...places, strayLanes].find((item) => item.id === id)
      if (!place) throw new Error(`The cockpit has no place ${id}. Add it to cockpit.places.`)
      const { lanes, hosts } = await lanesOf(place, places, async () => feed)
      await rememberActive(
        host.harness(),
        id,
        lanes.map((lane) => lane.lastActivity),
      )
      const name = await calledIn(host, nameOf, id)
      const labels = laneLabels(settings)
      const called = <T extends { lead: ServerLane['lead']; name: string }>(lane: T) => {
        const label = labels.get(laneName(lane.name))
        return { ...lane, ...(lane.lead === 'ultimate' ? { name } : label ? { label } : {}) }
      }
      const chosen = await chosenMain(host.harness(), id)
      const shown = withMain(place, lanes.map(called), hosts, chosen && called(chosen))
      const marks = await readMarks(host.harness())
      return { ...shown, lanes: answers.unseen(marks, id, shown.lanes), hosts }
    },
    seen: (place, lane, session) => rememberSession(host.harness(), place, lane, session),
    answered: (...read) => answers.add(...read),
    seenIn: async (place) => {
      const marks = await readMarks(host.harness())
      return (lane) => seenAt(marks, place, lane)
    },
    activeAt: (place, at) => rememberActive(host.harness(), place, [at]),
  })
  return defineExtension({ name: 'cockpit' })
}
