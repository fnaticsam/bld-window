import { defineExtension } from '@earendil-works/pi-durable'
import { lstat } from 'node:fs/promises'
import { implementAction } from '../../lib/actions.ts'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import { exec } from '../../lib/exec.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { CockpitApi } from '../cockpit/api.ts'
import { ConfirmApi } from './api.ts'
import { StatusAction } from './refs.ts'
import type { Status } from './refs.ts'
import { replies, statusOf } from './replies.ts'

export const traceSealed = true
export const pollActions = ['status']

const installedChecker = '/usr/local/libexec/fleet-confirm'
const enrolledKeys = '/etc/fleet-confirm/keys.json'

const exists = async (path: string) => (await lstat(path).catch(ignoring(isMissing))) !== undefined

export async function readStatus(checker: string, keys = enrolledKeys): Promise<Status> {
  try {
    if (!(await exists(checker)))
      return (await exists(keys))
        ? {
            state: 'broken',
            reason: 'A key is set up, but its checker is missing. Install it again.',
          }
        : { state: 'off' }
    const { stdout } = await exec(checker, ['status'], { timeout: 10_000, maxBuffer: 64 * 1024 })
    return statusOf(stdout)
  } catch (error) {
    const refusedWithReason =
      error instanceof Error && 'stdout' in error && typeof error.stdout === 'string'
    const status = statusOf(refusedWithReason ? (error.stdout as string) : '')
    return status.state === 'broken' ? status : statusOf('')
  }
}

async function checkerOf(host: ExtensionHost) {
  const setting = await host.need(CockpitApi).setting('fleetConfirm')
  if (setting === undefined) return installedChecker
  if (typeof setting !== 'string' || !setting.startsWith('/'))
    throw new Error(
      'Set cockpit.fleetConfirm to an absolute path in the cockpit project .ultimate/settings.json.',
    )
  return setting
}

async function needed(host: ExtensionHost) {
  try {
    return (await readStatus(await checkerOf(host))).state !== 'off'
  } catch (error) {
    console.warn('Cockpit: scans count as on, because their setting was not read:', error)
    return true
  }
}

const recentForMs = 10_000

function neededReader(host: ExtensionHost) {
  let last: { at: number; answer: Promise<boolean> } | undefined
  return (options?: { recent: true }) => {
    if (!options?.recent) return needed(host)
    if (!last || Date.now() - last.at >= recentForMs)
      last = { at: Date.now(), answer: needed(host) }
    return last.answer
  }
}

export const actions = {
  status: implementAction(StatusAction, async (_, ctx) => {
    await ctx.host.need(CockpitApi).admit(ctx, 'read')
    const login = ctx.device?.login
    return {
      ...(await readStatus(await checkerOf(ctx.host))),
      ...(login ? { actor: `ultimate:${login}` } : {}),
    }
  }),
}

export default function confirm(host: ExtensionHost) {
  host.need(CockpitApi)
  host.implement(ConfirmApi, { ...replies, needed: neededReader(host) })
  return defineExtension({ name: 'cockpit-confirm' })
}
