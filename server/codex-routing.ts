import { isDeepStrictEqual } from 'node:util'
import { lazyStream } from '@earendil-works/pi-ai'
import type { AssistantMessage, AssistantMessageEvent, Models } from '@earendil-works/pi-ai'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { readCapacity } from './codex-capacity.ts'
import { observeQuota } from './codex-failure.ts'
import { openProfile, validateProfileName } from './codex-profile.ts'
import { codexSelection } from './codex-selection.ts'

type Stream = Models['streamSimple']
const provider = 'openai-codex'

type Controls = {
  policy: () => { order: string[]; automatic: boolean } | undefined
  selected: (name: string, reason: string) => void
}

function preferredOrder(controls?: Controls) {
  const policy = controls?.policy()
  return policy?.order.slice(0, policy.automatic ? undefined : 1)
}

function empty(message: AssistantMessage) {
  const { input, output, cacheRead, cacheWrite, totalTokens } = message.usage
  return (
    !message.content.length &&
    !message.deferred &&
    !message.responseId &&
    !(input || output || cacheRead || cacheWrite || totalTokens)
  )
}

export function routeCodex(
  stream: Stream,
  accounts: Map<string, Stream>,
  read: (name: string) => ReturnType<typeof readCapacity>,
  controls?: Controls,
) {
  const selection = codexSelection([...accounts.keys()], read)
  let revision = 0
  const streamWithProfiles: Stream = (model, context, options = {}) => {
    if (
      model.provider !== provider ||
      model.api !== 'openai-codex-responses' ||
      model.baseUrl !== 'https://chatgpt.com/backend-api' ||
      options.apiKey !== undefined ||
      options.deferred
    )
      return stream(model, context, options)

    async function* run(): AsyncGenerator<AssistantMessageEvent> {
      const startRevision = revision
      const order = preferredOrder(controls)
      if (order?.length === 0)
        throw new Error(
          'No eligible Codex profile selected. Choose an allowed profile in Settings.',
        )
      const attempted = new Set<string>()
      for (;;) {
        options.signal?.throwIfAborted()
        const name = await selection.choose(attempted, order)
        if (revision !== startRevision || !isDeepStrictEqual(order, preferredOrder(controls)))
          throw new Error(
            'Codex accounts changed. Start the request again with the current settings.',
          )
        options.signal?.throwIfAborted()
        const open = name && accounts.get(name)
        if (!name || !open)
          throw new Error(
            'No confirmed Codex allowance left. Check profile logins and usage, then try again after the next reading or reset.',
          )
        controls?.selected(
          name,
          attempted.size
            ? 'The previous account reached its usage limit.'
            : !order
              ? 'Automatic selection by available allowance.'
              : name === order[0]
                ? 'First in the account order.'
                : 'An earlier account has low or unconfirmed allowance.',
        )
        attempted.add(name)
        const observed = observeQuota(options)
        let start: AssistantMessageEvent | undefined
        let sent = false
        let retry = false
        for await (const event of open(model, context, observed.options)) {
          if (event.type === 'start' && !sent && empty(event.partial)) {
            start = event
            continue
          }
          if (event.type === 'error' && event.reason === 'error' && !options.signal?.aborted) {
            let quota = observed.quota()
            if (
              revision === startRevision &&
              !quota &&
              observed.ambiguous() &&
              /you have hit your chatgpt usage limit/i.test(event.error.errorMessage ?? '')
            ) {
              const fresh = await read(name)
              if (fresh && fresh.used >= 100 && fresh.resetAt > Date.now())
                quota = { resetAt: fresh.resetAt }
            }
            if (quota && revision === startRevision) {
              selection.exhaust(name, quota.resetAt)
              if (
                order?.length !== 1 &&
                !sent &&
                !observed.accepted() &&
                empty(event.error) &&
                (!start || (start.type === 'start' && empty(start.partial))) &&
                !options.signal?.aborted
              ) {
                retry = true
                break
              }
            }
          }
          if (start) {
            yield start
            start = undefined
          }
          sent = true
          yield event
        }
        if (!retry) return
      }
    }
    return lazyStream(model, async () => run(), undefined, options.signal)
  }
  return Object.assign(streamWithProfiles, {
    blockedUntil: selection.blockedUntil,
    changed(name: string) {
      revision++
      selection.changed(name)
    },
  })
}

export async function codexPool(
  primary: ModelRuntime,
  userHome: string,
  config: string | undefined,
  controls?: Controls,
) {
  if (!config?.trim()) return undefined
  const names = new Set(config.split(',').map((name) => name.trim()))
  for (const name of names) validateProfileName(name)
  const runtimes = new Map([['default', primary]])
  for (const name of names) {
    const runtime = await openProfile(userHome, name)
    runtime.registerProvider(provider, {
      api: 'openai-codex-responses',
      streamSimple(model, context, options) {
        const current = primary.getProvider(provider)
        if (!current) throw new Error('Codex provider unavailable. Check the primary login.')
        return current.streamSimple(model, context, options)
      },
    })
    runtimes.set(name, runtime)
  }
  const direct: Stream = primary.streamSimple.bind(primary)
  const accounts = new Map<string, Stream>()
  for (const [name, runtime] of runtimes) accounts.set(name, runtime.streamSimple.bind(runtime))
  const route = routeCodex(
    direct,
    accounts,
    async (name) => {
      const runtime = runtimes.get(name)
      if (!runtime?.isUsingOAuth(provider)) return undefined
      try {
        const token = (await runtime.getAuth(provider))?.auth.apiKey
        return token ? readCapacity(token) : undefined
      } catch {
        console.warn('Could not read quota for Codex profile %s. Check its login.', name)
        return undefined
      }
    },
    controls,
  )
  const stream: Stream = (model, context, options) =>
    primary.isUsingOAuth(provider)
      ? route(model, context, options)
      : direct(model, context, options)
  return {
    stream,
    runtimes,
    blockedUntil: route.blockedUntil,
    changed: (name: string) => route.changed(name),
    close: async () => {
      for (const runtime of runtimes.values())
        if (runtime !== primary) await runtime.settleCredentialWrites()
    },
  }
}
