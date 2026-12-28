export type AccountOrder = {
  revision: string
  automatic: boolean
  order: string[]
  labels: Record<string, string>
}
export type AccountView = AccountOrder & {
  profiles: { name: string; signedIn: boolean; blockedUntil?: number }[]
  last?: { name: string; reason: string }
  managed: boolean
  missingPreference: boolean
}
