import type { JsonValue } from '@earendil-works/chord/json'
import type { JsonObject } from '@earendil-works/pi-durable'
import { isIP } from 'node:net'
import { basename } from 'node:path'
import { gateIsRequired } from '../../lib/start-switches.ts'
import { readSettings } from '../../lib/settings.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { PlaceSetting } from './api.ts'

const fix = 'in the cockpit project .ultimate/settings.json'
const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function cockpitSettings(settings: JsonObject): JsonObject {
  const value = settings.cockpit
  if (!isObject(value))
    throw new Error(`Set cockpit.owner, cockpit.devices and cockpit.places ${fix}.`)
  return value
}

function httpsAddress(value: JsonValue | undefined, name: string) {
  if (value === undefined) return undefined
  if (typeof value === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(value)) return value
  throw new Error(`Set ${name} to an https address with nothing after its name ${fix}.`)
}

export function addressOf(settings: JsonObject) {
  return httpsAddress(cockpitSettings(settings).address, 'cockpit.address')
}

export function refuseUnsafeStart(
  settings: JsonObject,
  user: JsonObject,
  platform: string,
  isGated = gateIsRequired(),
) {
  const { owner, local } = isObject(settings.cockpit) ? settings.cockpit : {}
  const allow = isObject(user.tailscale) ? user.tailscale.allow : undefined
  if (allow !== undefined && (!Array.isArray(allow) || allow.some((login) => login !== owner)))
    throw new Error(
      'The cockpit serves only its owner. Leave only the login in cockpit.owner in tailscale.allow in ~/.ultimate/settings.json, then restart.',
    )
  const isPairedMac = platform === 'darwin' && isGated
  if (platform !== 'linux' && !isPairedMac && local !== true)
    throw new Error(
      'The cockpit needs Linux, or a Mac with paired devices: elsewhere a local program can claim a Tailscale login unchecked. On a Mac start it with ULTIMATE_REQUIRE_GATE=1 and ULTIMATE_BLD, as bld setup does, serve it from Linux, or set cockpit.local for a loopback test server.',
    )
}

function admitDevice(settings: JsonObject, device: ActionContext['device']) {
  if (device?.signedInAt !== undefined) {
    if (device.signedInAt !== addressOf(settings))
      throw new Error(`cockpit.address does not name ${device.signedInAt}. Set it ${fix}.`)
    return
  }
  const { devices, bld } = cockpitSettings(settings)
  const isBld = typeof bld === 'string' && basename(bld) === 'bld'
  const refused = (withoutBld: string) =>
    new Error(
      isBld
        ? 'This device is not one that may open this window. On the computer, run: bld phone add, or bld setup. Choose this device there, unless agents run on it.'
        : withoutBld,
    )
  if (
    !Array.isArray(devices) ||
    !devices.length ||
    !devices.every((address) => typeof address === 'string' && isIP(address))
  )
    throw refused(`Set cockpit.devices to the tailnet addresses of the owner's devices ${fix}.`)
  const address = device?.address
  if (!address || !devices.includes(address))
    throw refused(
      `cockpit.devices does not list this device (${address ?? 'no tailnet address'}). Add the address ${fix}, unless agents run on it.`,
    )
}

export function deviceGuard(path: string) {
  return async (device: ActionContext['device']) => {
    const settings = await readSettings(path).catch((error: unknown) => {
      throw new Error(
        `The cockpit cannot read which devices it serves. Correct the JSON or the file's permissions ${fix}.`,
        { cause: error },
      )
    })
    admitDevice(settings, device)
  }
}

export function admitOwner(
  settings: JsonObject,
  { device, by }: Pick<ActionContext, 'device' | 'by'>,
  to: 'read' | 'write',
) {
  const { owner, local } = cockpitSettings(settings)
  if (typeof owner !== 'string' || !owner) throw new Error(`Set cockpit.owner ${fix}.`)
  const login = device?.login
  if (login === undefined ? local !== true : login !== owner)
    throw new Error(
      'Only the cockpit owner can open this. Sign in with the login in cockpit.owner.',
    )
  if (login !== undefined) admitDevice(settings, device)
  if (to === 'write' && by.source !== 'person')
    throw new Error('Only the owner can send this, from the cockpit itself.')
}

function text(value: JsonValue | undefined, name: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Set ${name} to a text ${fix}.`)
  return value
}

function names(value: JsonValue | undefined, name: string) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(`Set ${name} to a list of names ${fix}.`)
  return value.map((item) => text(item, name))
}

export function commandOf(settings: JsonObject, name: 'laneList') {
  const command = cockpitSettings(settings)[name]
  if (command === undefined || (typeof command === 'string' && command.startsWith('/')))
    return command
  throw new Error(`Set cockpit.${name} to an absolute path ${fix}.`)
}

function portOf(value: JsonValue | undefined, name: string) {
  if (value === undefined) return undefined
  if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 65536)
    return value
  throw new Error(`Set ${name} to a port number ${fix}.`)
}

function originOf(value: JsonValue | undefined, name: string) {
  if (value === undefined) return undefined
  const url = typeof value === 'string' ? URL.parse(value) : null
  if (url?.protocol === 'https:' && url.href === `${url.origin}/`) return url.origin
  throw new Error(
    `Set ${name} to an https address without a login or a path, like https://my-app.example.com, ${fix}.`,
  )
}

function flag(value: JsonValue | undefined, name: string) {
  if (value === undefined || typeof value === 'boolean') return value === true
  throw new Error(`Set ${name} to true or false ${fix}.`)
}

export function laneLabels(settings: JsonObject): Map<string, string> {
  const { laneNames } = cockpitSettings(settings)
  if (laneNames === undefined) return new Map()
  if (!isObject(laneNames)) throw new Error(`Set cockpit.laneNames to names by lane ${fix}.`)
  return new Map(
    Object.entries(laneNames).map(([lane, name]) => [
      lane,
      text(name, `cockpit.laneNames.${lane}`),
    ]),
  )
}

export function placesOf(settings: JsonObject): PlaceSetting[] {
  const { places } = cockpitSettings(settings)
  if (!Array.isArray(places) || !places.length) throw new Error(`Add cockpit.places ${fix}.`)
  const seen = new Set<string>()
  return places.map((place, index) => {
    const name = `cockpit.places[${index}]`
    if (!isObject(place)) throw new Error(`Set ${name} to a place ${fix}.`)
    const id = text(place.id, `${name}.id`)
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || seen.has(id))
      throw new Error(`Give ${name}.id its own short lowercase name ${fix}.`)
    seen.add(id)
    const color = text(place.color, `${name}.color`)
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error(`Set ${name}.color to #rrggbb ${fix}.`)
    const ultimate = portOf(place.ultimate, `${name}.ultimate`)
    const repo = place.repo === undefined ? undefined : text(place.repo, `${name}.repo`)
    if (repo !== undefined && !repo.startsWith('/'))
      throw new Error(`Set ${name}.repo to an absolute path ${fix}.`)
    if (ultimate !== undefined && repo === undefined)
      throw new Error(
        `Set ${name}.repo to the project that Ultimate runs, so another on its port is refused, ${fix}.`,
      )
    const app = originOf(place.app, `${name}.app`)
    return {
      id,
      title: text(place.title, `${name}.title`),
      color,
      lanes: names(place.lanes, `${name}.lanes`),
      prototypes: names(place.prototypes, `${name}.prototypes`),
      ...(ultimate === undefined ? {} : { ultimate }),
      ...(repo ? { repo } : {}),
      ...(app ? { app } : {}),
      ...(flag(place.tool, `${name}.tool`) ? { tool: true as const } : {}),
    }
  })
}
