import type { Subscription } from './refs.ts'

const services = [
  /^[a-z0-9-]+(\.[a-z0-9-]+)*\.push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^[a-z0-9-]+(\.[a-z0-9-]+)*\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com$/,
]
const longestEndpoint = 2048

export function endpointOf(value: unknown): string {
  const url = typeof value === 'string' && value.length <= longestEndpoint ? URL.parse(value) : null
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !services.some((service) => service.test(url.hostname))
  )
    throw new Error(
      'This is not the address of a browser’s push service. Turn notifications off and on again.',
    )
  return url.href
}

const bytesOf = (value: unknown) =>
  typeof value === 'string' && /^[\w-]{1,120}={0,2}$/.test(value)
    ? Buffer.from(value, 'base64url')
    : Buffer.alloc(0)

export function subscriptionOf(value: unknown): Subscription {
  const { endpoint, keys } = (value ?? {}) as { endpoint?: unknown; keys?: unknown }
  const { p256dh, auth } = (keys ?? {}) as { p256dh?: unknown; auth?: unknown }
  const point = bytesOf(p256dh)
  const secret = bytesOf(auth)
  if (point.length !== 65 || point[0] !== 4 || secret.length !== 16)
    throw new Error('This browser gave no valid push keys. Turn notifications off and on again.')
  return {
    endpoint: endpointOf(endpoint),
    keys: { p256dh: point.toString('base64url'), auth: secret.toString('base64url') },
  }
}
