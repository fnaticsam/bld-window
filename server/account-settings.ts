import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readJson, writeJson } from '../lib/json-file.ts'
import type { AccountView, AccountOrder } from '../shared/account-settings.ts'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { lockProfile } from './codex-profile.ts'
import { codexPool } from './codex-routing.ts'

function parse(value: unknown, names?: string[]): AccountOrder {
  if (!value || typeof value !== 'object') throw new Error('Refresh account settings.')
  const { revision, order, automatic, labels } = value as AccountOrder
  if (
    typeof revision !== 'string' ||
    typeof automatic !== 'boolean' ||
    !Array.isArray(order) ||
    !order.includes('default') ||
    new Set(order).size !== order.length ||
    order.some((n) => typeof n !== 'string' || (names && !names.includes(n)))
  )
    throw new Error('Refresh the allowed Codex accounts and keep the primary login in the list.')
  if (!labels || typeof labels !== 'object' || Array.isArray(labels))
    throw new Error('Refresh account names.')
  const entries = Object.entries(labels)
  for (const [name, label] of entries) {
    if (
      (names && !names.includes(name)) ||
      typeof label !== 'string' ||
      !label.trim() ||
      label.length > 40 ||
      /[\p{Cc}\p{Cf}]/u.test(label)
    )
      throw new Error('Use a visible account name of up to 40 characters.')
  }
  return {
    revision,
    order: [...order],
    automatic,
    labels: Object.fromEntries(entries.map(([n, l]) => [n, l.trim()])),
  }
}

export async function accountSettings(home: string, names: string[]) {
  const file = join(home, 'codex-accounts.json')
  let last: AccountView['last']
  let saved = await readJson<AccountOrder | null>(file, null)
  let current: AccountOrder = { order: names, automatic: true, labels: {}, revision: randomUUID() }
  if (saved !== null) {
    const checked = parse(saved)
    current = {
      ...checked,
      order: checked.order.filter((n) => names.includes(n)),
      labels: Object.fromEntries(
        Object.entries(checked.labels).filter(([name]) => names.includes(name)),
      ),
    }
  }
  const missingPreference = () => !!saved && !saved.automatic && !names.includes(saved.order[0])
  let pending = false
  return {
    policy: () => (missingPreference() ? { ...current, order: [] } : saved ? current : undefined),
    selected(name: string, reason: string) {
      last = { name, reason }
    },
    view(
      signedIn: (name: string) => boolean,
      blockedUntil?: (name: string) => number | undefined,
    ): AccountView {
      return {
        ...current,
        managed: !!saved,
        missingPreference: missingPreference(),
        profiles: names.map((name) => ({
          name,
          signedIn: signedIn(name),
          ...(blockedUntil?.(name) ? { blockedUntil: blockedUntil(name) } : {}),
        })),
        ...(last ? { last } : {}),
      }
    },
    async save(value: unknown) {
      const next = parse(value, names)
      if (pending || next.revision !== current.revision)
        throw new Error('Accounts changed. Refresh and try again.')
      pending = true
      try {
        if (!isDeepStrictEqual(saved, await readJson(file, null)))
          throw new Error(
            'Account settings changed outside this instance. Reload the instance before saving.',
          )
        next.revision = randomUUID()
        await writeJson(file, next, { mode: 0o600 })
        saved = current = next
      } finally {
        pending = false
      }
    },
  }
}

export async function prepareAccounts(
  primary: ModelRuntime,
  userHome: string,
  home: string,
  config: string | undefined,
  owner: string | undefined,
) {
  if (!config?.trim()) return undefined
  const settings = await accountSettings(home, [
    ...new Set(['default', ...config.split(',').map((n) => n.trim())]),
  ])
  const pool = await codexPool(primary, userHome, config, settings)
  if (!pool) return undefined
  const signedIn = (name: string) => !!pool.runtimes.get(name)?.isUsingOAuth('openai-codex')
  return {
    stream: pool.stream,
    close: pool.close,
    accounts: {
      owner,
      changed: pool.changed,
      save: (value: unknown) => settings.save(value),
      view: () => settings.view(signedIn, pool.blockedUntil),
      async loginTarget(name: string) {
        const runtime = pool.runtimes.get(name)
        if (!runtime || name === 'default' || signedIn(name))
          throw new Error('Choose an allowed, signed-out backup profile.')
        const locked = await lockProfile(userHome, name)
        if (locked.runtime.isUsingOAuth('openai-codex')) {
          await locked.release()
          throw new Error('This profile was connected elsewhere. Reload the instance.')
        }
        return { runtime, release: locked.release }
      },
    },
  }
}
