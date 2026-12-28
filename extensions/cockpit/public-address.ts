import { createPublicKey, verify } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import type { IncomingHttpHeaders } from 'node:http'
import { dirname } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-durable'
import { isMissing, meansNone } from '../../lib/errors.shared.ts'
import { localCaller } from '../../lib/local-caller.ts'
import type { AccessRule } from '../../server/request-security.ts'
import { addressOf, cockpitSettings } from './settings.ts'

export const assertionKeyPath = '/etc/cockpit-ingress/assertion-public.pem'
export const signInPath = '/etc/cockpit-ingress/sign-in.json'
export type SignIn = { header: string; issuer: string; name: string; services: string[] }
const unnamed: SignIn = {
  header: 'x-cockpit-assertion',
  issuer: 'cockpit-ingress',
  name: 'owner',
  services: ['caddy.service', 'cockpit-auth.service'],
}
const assertionHeader = Buffer.from('{"alg":"EdDSA","typ":"JWT"}').toString('base64url')
const validForSeconds = 10

async function readRootFile(path: string) {
  for (let part = path; ; part = dirname(part)) {
    const { uid, mode } = await lstat(part)
    const othersCanWrite = (mode & 0o022) !== 0
    if (uid !== 0 || othersCanWrite)
      throw new Error(`${part} must belong to root and be writable only by root`)
    if (part === dirname(part)) break
  }
  return await readFile(path, 'utf8')
}

export async function readRootKey(path: string) {
  const key = createPublicKey(await readRootFile(path))
  if (key.asymmetricKeyType !== 'ed25519') throw new Error(`${path} must be an Ed25519 public key`)
  return key
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

export function signInFrom(text: string): SignIn {
  const given: unknown = JSON.parse(text)
  const isPlain = typeof given === 'object' && given !== null && !Array.isArray(given)
  const { header, issuer, name, services, ...unknown } = (isPlain ? given : {}) as Partial<
    Record<string, unknown>
  >
  if (
    Object.keys(unknown).length ||
    !isText(header) ||
    !/^x-[a-z0-9-]+$/.test(header) ||
    !isText(issuer) ||
    !isText(name) ||
    !Array.isArray(services) ||
    !services.length ||
    !services.every((service) => isText(service) && /^[\w-]+\.service$/.test(service))
  )
    throw new Error(
      'it must give these four and nothing else: header as a lowercase x- name, issuer and name as texts, and services as system services like caddy.service',
    )
  return { header, issuer, name, services }
}

export async function readSignIn(path: string, notice: (message: string) => void) {
  try {
    return signInFrom(await readRootFile(path))
  } catch (error) {
    if (!isMissing(error))
      throw new Error(
        `${path} cannot be used: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    notice(
      `There is no ${path}, so the cockpit's public address takes only sign-ins signed as ${JSON.stringify({ issuer: unnamed.issuer, name: unnamed.name })}. Write that file with the names your ingress uses, then restart.`,
    )
    return unnamed
  }
}

function claimsOf(payload: string) {
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
  } catch (error) {
    return meansNone(error)
  }
}

export function assertedBy(
  headers: IncomingHttpHeaders,
  origin: string,
  key: KeyObject,
  header: string,
  now = Date.now(),
) {
  const token = headers[header]
  if (typeof token !== 'string') return undefined
  const [algorithm, payload, signature, ...extra] = token.split('.')
  if (algorithm !== assertionHeader || !payload || !signature || extra.length) return undefined
  if (
    !verify(null, Buffer.from(`${algorithm}.${payload}`), key, Buffer.from(signature, 'base64url'))
  )
    return undefined
  const { iss, aud, sub, iat, exp } = claimsOf(payload) ?? {}
  const seconds = Math.floor(now / 1000)
  const isCurrent =
    aud === origin &&
    typeof iat === 'number' &&
    exp === iat + validForSeconds &&
    iat <= seconds &&
    seconds < exp
  return isCurrent ? { issuer: iss, name: sub } : undefined
}

export function publicAddressRule(
  origin: string,
  key: KeyObject,
  signIn: SignIn,
  serverPort: () => number,
  readSettings: () => Promise<JsonObject>,
  notice: (message: string) => void,
  callerOf = localCaller,
): AccessRule {
  const { header, issuer, name } = signIn
  const services = signIn.services.map((service) => `/system.slice/${service}`)
  return {
    origin,
    verify: async ({ headers, caller }) => {
      const by = assertedBy(headers, origin, key, header)
      if (!by) return undefined
      if (by.issuer !== issuer || by.name !== name) {
        notice(
          `Refused a sign-in at ${origin}: the ingress signed it as ${JSON.stringify(by)}, not ${JSON.stringify({ issuer, name })}. Name what your ingress signs in ${signInPath}, then restart.`,
        )
        return undefined
      }
      const { uid, cgroup } = await callerOf(await caller(), serverPort())
      if (uid === undefined || !cgroup || !services.includes(cgroup)) {
        notice(
          `Refused a sign-in at ${origin}: ${cgroup ?? 'an unknown program'} sent it, not ${services.join(' or ')}. Name your ingress services in ${signInPath}, then restart.`,
        )
        return undefined
      }
      const settings = await readSettings()
      const { owner } = cockpitSettings(settings)
      return typeof owner === 'string' && owner && addressOf(settings) === origin
        ? { login: owner, signedIn: true }
        : undefined
    },
  }
}
