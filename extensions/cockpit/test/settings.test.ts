import type { JsonValue } from '@earendil-works/chord/json'
import { expect, it } from 'vitest'
import { admitOwner, placesOf, refuseUnsafeStart } from '../settings.ts'
import { helpCommand } from '../../../lib/help-commands.ts'
import { settings } from './fixtures.ts'

const person = { by: { source: 'person' as const } }
const phone = { device: 'phone', login: 'owner@example.com', address: '100.64.0.2' }
const owner = { ...person, device: phone }

it('admits only the owner, and only a person to write', () => {
  admitOwner(settings, owner, 'write')
  admitOwner(settings, { ...owner, by: { source: 'app' } }, 'read')
  const other = { ...person, device: { device: 'phone', login: 'other@example.com' } }
  for (const [who, to] of [
    [other, 'read'],
    [person, 'read'],
    [{ ...owner, by: { source: 'agent' as const } }, 'write'],
    [{ ...owner, by: { source: 'app' as const } }, 'write'],
  ] as const)
    expect(() => admitOwner(settings, who, to)).toThrow(/owner/)
  const local = { cockpit: { ...settings.cockpit, local: true } }
  admitOwner(local, person, 'read')
  expect(() => admitOwner(local, other, 'read')).toThrow(/owner/)
  expect(() => admitOwner({ cockpit: { local: true } }, person, 'read')).toThrow('cockpit.owner')
})

it("admits the owner's login only from a listed device", () => {
  for (const address of [undefined, '100.64.0.9'])
    expect(() =>
      admitOwner(settings, { ...person, device: { ...phone, address } }, 'read'),
    ).toThrow('cockpit.devices')
  for (const devices of [undefined, [], ['my-phone']])
    expect(() =>
      admitOwner({ cockpit: { owner: 'owner@example.com', devices } } as never, owner, 'read'),
    ).toThrow('Set cockpit.devices')
})

it('does not start where another login, or an unchecked one, could get in', () => {
  const allow = (...logins: string[]) => ({ tailscale: { allow: logins } })
  refuseUnsafeStart(settings, {}, 'linux')
  refuseUnsafeStart(settings, allow('owner@example.com'), 'linux')
  expect(() =>
    refuseUnsafeStart(settings, allow('owner@example.com', 'guest@example.com'), 'linux'),
  ).toThrow('tailscale.allow')
  expect(() => refuseUnsafeStart(settings, {}, 'darwin')).toThrow('needs Linux')
})

it('reads places, and names the setting to fix when one is malformed', () => {
  expect(placesOf(settings).map(({ id, ultimate, tool }) => [id, ultimate, tool])).toEqual([
    ['garden', 4999, undefined],
    ['tools', undefined, true],
  ])
  const place = settings.cockpit.places[0]
  for (const [change, fix] of [
    [{ id: '../x' }, 'places[0].id'],
    [{ ultimate: 'http://elsewhere' }, 'places[0].ultimate'],
    [{ repo: 'relative' }, 'places[0].repo'],
    [{ color: 'red' }, 'places[0].color'],
    [{ tool: 'yes' }, 'places[0].tool'],
    [{ app: 'http://my-app.example.com' }, 'places[0].app'],
  ] as const)
    expect(() =>
      placesOf({ cockpit: { ...settings.cockpit, places: [{ ...place, ...change }] } }),
    ).toThrow(fix)
})

it('takes only a plain https address as the link to a place’s own app', () => {
  const appOf = (app: unknown) =>
    placesOf({
      cockpit: { ...settings.cockpit, places: [{ ...settings.cockpit.places[0], app } as never] },
    })[0].app
  expect(appOf(undefined)).toBeUndefined()
  expect(appOf('https://my-app.example.com/')).toBe('https://my-app.example.com')
  expect(appOf('https://box.example.ts.net:8443')).toBe('https://box.example.ts.net:8443')
  for (const wrong of [
    '',
    4749,
    'my-app.example.com',
    'javascript:alert(1)',
    'https://you:secret@my-app.example.com',
    'https://my-app.example.com/inbox',
    'https://my-app.example.com/?conversation=1',
    'https://my-app.example.com/#here',
  ])
    expect(() => appOf(wrong)).toThrow('Set cockpit.places[0].app to an https address')
})

it('shows the default help command, and says so once, when the setting is wrong', () => {
  const notices: string[] = []
  const check = (setting: Parameters<typeof helpCommand>[0]) =>
    helpCommand(setting, 'check', (message) => notices.push(message))
  expect(check({ check: 'my-check' })).toBe('my-check')
  for (const wrong of [
    'my-check',
    ['my-check'],
    { check: 5 },
    { chekc: 'my-check' },
  ] as JsonValue[])
    expect(check(wrong)).toBe('bld check')
  expect(notices).toEqual([expect.stringContaining('cockpit.helpCommands')])
})
