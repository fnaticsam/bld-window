import { meansNone } from '../lib/errors.shared.ts'

type Capacity = { used: number; resetAt: number }
type UsageWindow = { used_percent?: number; reset_at?: number }
type Usage = {
  rate_limit?: {
    allowed?: boolean
    limit_reached?: boolean
    primary_window?: UsageWindow
    secondary_window?: UsageWindow
  }
}

export async function readCapacity(token: string): Promise<Capacity | undefined> {
  if (!token) return undefined
  try {
    const payload = token.split('.')[1]
    const claims = payload && JSON.parse(Buffer.from(payload, 'base64url').toString())
    const account = claims?.['https://api.openai.com/auth']?.chatgpt_account_id
    if (typeof account !== 'string' || !account) return undefined
    const response = await fetch('https://chatgpt.com/backend-api/wham/usage', {
      headers: {
        authorization: `Bearer ${token}`,
        'chatgpt-account-id': account,
        originator: 'pi',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
    })
    if (!response.ok) return undefined
    const limit = ((await response.json()) as Usage | null)?.rate_limit
    if (!limit) return undefined
    const now = Date.now()
    let incomplete = false
    let capacity: Capacity | undefined
    for (const window of [limit.primary_window, limit.secondary_window]) {
      if (window == null) continue
      const used = window.used_percent
      const reset = window.reset_at
      if (
        typeof used !== 'number' ||
        !Number.isFinite(used) ||
        used < 0 ||
        typeof reset !== 'number' ||
        !Number.isFinite(reset * 1000) ||
        reset * 1000 <= now
      ) {
        incomplete = true
        continue
      }
      const resetAt = reset * 1000
      if (capacity && capacity.used >= 100 && used >= 100) {
        capacity = {
          used: Math.max(capacity.used, used),
          resetAt: Math.max(capacity.resetAt, resetAt),
        }
      } else if (!capacity || used > capacity.used) {
        capacity = { used, resetAt }
      }
    }
    if (
      (incomplete || limit.allowed === false || limit.limit_reached === true) &&
      (!capacity || capacity.used < 100)
    )
      return undefined
    return capacity
  } catch (error) {
    return meansNone(error)
  }
}
