import { randomUUID } from 'node:crypto'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { AuthEvent, AuthPrompt, AuthType } from '@earendil-works/pi-ai'
import {
  AgentDoc,
  configure,
  defineDoc,
  defineExtension,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { accountActions, requireAccountOwner } from './accounts.ts'
import { Family, LoginChanged } from './api.ts'
import { implementAction } from '../../lib/actions.ts'
import type { ActionInput } from '../../lib/actions.ts'
import {
  AnswerAction,
  CancelAction,
  FamiliesAction,
  LoginAction,
  LoginDoc,
  LogoutAction,
  RefreshCatalogAction,
  SaveFamiliesAction,
  SetDefaultAction,
  SetFamilyAction,
} from './refs.ts'
import type { ProfileCode, SaveFamilies } from './refs.ts'
import { DEFAULT_FAMILY } from '../../lib/families.shared.ts'
import { familiesView, saveFamilies, setDefault } from './families.ts'
import { checkLogin, fallback, loginChecks as newLoginChecks } from './fallback.ts'
import { inProcess } from '../../lib/errors.shared.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

type MutableJson<T> = T extends readonly (infer U)[]
  ? MutableJson<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: MutableJson<T[K]> }
    : T
type PromptWithoutSignal<T> = T extends AuthPrompt ? Omit<T, 'signal'> : never
export type LoginFlow = {
  provider: string
  type: AuthType
  status: 'running' | 'complete' | 'cancel' | 'error'
  prompt?: MutableJson<PromptWithoutSignal<AuthPrompt>>
  events: MutableJson<AuthEvent>[]
  error?: string
}
export const Logins = defineDoc<{ flows: Record<string, LoginFlow> }>({
  kind: LoginDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ flows: {} }),
})
export const docs = [Logins, Family]

interface ProcessLocalLoginFlow {
  profile?: string
  controller: AbortController
  answer?: (value: string) => void
  writes: Promise<void>
}
const FINISHED_LOGIN_FLOW_LIMIT = 10

function liveFlows(host: ExtensionHost) {
  return host.resource('models.login', () => {
    const live = new Map<string, ProcessLocalLoginFlow>()
    host.onClose(async () => {
      for (const flow of live.values()) flow.controller.abort()
    })
    return live
  })
}

const field = <Name extends string>(args: ActionInput<Record<Name, unknown>>, name: Name) =>
  args && typeof args === 'object' && !Array.isArray(args) ? args[name] : undefined
function text<Name extends string>(args: ActionInput<Record<Name, unknown>>, name: Name) {
  const value = field(args, name)
  if (typeof value !== 'string' || !value) throw new Error(`Expected ${name}`)
  return value
}
function running(host: ExtensionHost, args: ActionInput<{ flowId: string }>) {
  const flow = liveFlows(host).get(text(args, 'flowId'))
  if (!flow) throw new Error('Unknown login flow')
  return flow
}
const withoutUndefined = <T>(value: T): MutableJson<T> => JSON.parse(JSON.stringify(value))

export const traceSealed = true

const recordLoginChangeBestEffort = async (host: ActionContext['host'], provider: string) =>
  host
    .harness()
    .commit((tx) => host.emit(tx, LoginChanged, { provider }), context)
    .catch((error: unknown) => {
      console.error('models: login change not recorded:', error)
    })

export const actions = {
  ...accountActions,
  families: implementAction(FamiliesAction, (_args, { host }) => familiesView(host)),
  saveFamilies: implementAction(SaveFamiliesAction, (args, { host }) => {
    if (!args || typeof args !== 'object' || Array.isArray(args))
      throw new Error('Expected families')
    return saveFamilies(host, args as SaveFamilies)
  }),
  setFamily: implementAction(SetFamilyAction, async (args, { host, conversationId }) => {
    const family = field(args, 'family')
    if (family !== null && (typeof family !== 'string' || !family))
      throw new Error('Expected family: a family name or null')
    const id = conversationId ?? ROOT_CONVERSATION_ID
    await host.harness().commit(async (tx) => {
      if (!(await tx.conversation(id))) throw new Error('Unknown conversation')
      ;(await tx.doc(Family, id)).name = family
    }, context)
    return null
  }),
  setDefault: implementAction(SetDefaultAction, async (args, { host, conversationId }) => {
    const change = await setDefault(host, text(args, 'model'))
    if (conversationId !== undefined)
      await host.harness().commit(async (tx) => {
        const id = conversationId
        if (!(await tx.conversation(id))) throw new Error('Unknown conversation')
        await configure(tx, id, change)
        ;(await tx.doc(Family, id)).name = DEFAULT_FAMILY
      }, context)
    return null
  }),
  login: implementAction(LoginAction, async (args, ctx) => {
    const { host, conversationId } = ctx
    const named = field(args, 'profile') === undefined ? undefined : text(args, 'profile')
    const provider = text(args, 'provider')
    const type = field(args, 'type')
    if (type !== 'api_key' && type !== 'oauth') throw new Error('Invalid auth type')
    const profile =
      named ?? (provider === 'openai-codex' && host.codexAccounts?.owner ? 'default' : undefined)
    if (profile) requireAccountOwner(ctx)
    if (profile !== undefined && (provider !== 'openai-codex' || type !== 'oauth'))
      throw new Error('Use Codex OAuth to connect a profile')
    const live = liveFlows(host)
    const harness = host.harness()
    const flowId = randomUUID()
    if (profile && [...live.values()].some((flow) => flow.profile === profile))
      throw new Error('Finish the existing profile sign-in first.')
    const flow: ProcessLocalLoginFlow = {
      profile,
      controller: new AbortController(),
      writes: Promise.resolve(),
    }
    live.set(flowId, flow)
    let target: { runtime: ModelRuntime; release: () => Promise<void> } | undefined
    const release = async () => {
      if (!target) return
      try {
        await target.runtime.settleCredentialWrites()
      } finally {
        await target.release()
      }
    }
    let runtime: ModelRuntime
    try {
      if (named) target = await requireAccountOwner(ctx).loginTarget(named)
      runtime = target?.runtime ?? host.modelRuntime
      if (!runtime.getProvider(provider)?.auth[type === 'oauth' ? 'oauth' : 'apiKey']?.login)
        throw new Error('Unsupported provider or login type')
      await harness.commit(async (tx) => {
        if (conversationId !== undefined && !(await tx.conversation(conversationId)))
          throw new Error('Unknown conversation')
        const { flows } = await tx.doc(Logins, ROOT_CONVERSATION_ID)
        const finished = Object.keys(flows).filter((key) => flows[key].status !== 'running')
        for (const key of finished.slice(0, -FINISHED_LOGIN_FLOW_LIMIT)) delete flows[key]
        flows[flowId] = { provider, type, status: 'running', events: [] }
      }, context)
    } catch (error) {
      live.delete(flowId)
      await release()
      throw error
    }
    const queueLoginDocumentUpdate = (change: (state: LoginFlow) => void) => {
      flow.writes = flow.writes
        .then(() =>
          host.harness().commit(async (tx) => {
            const state = (await tx.doc(Logins, ROOT_CONVERSATION_ID)).flows[flowId]
            if (state) change(state)
          }, context),
        )
        .catch((error: unknown) => console.error('models: login document not updated:', error))
      return flow.writes
    }
    const { signal } = flow.controller
    const device = profile ? Promise.withResolvers<ProfileCode | undefined>() : undefined
    const credentialSafeLoginRejection = (): 'cancel' | 'error' =>
      signal.aborted ? 'cancel' : 'error'
    const signIn = async () => {
      try {
        signal.throwIfAborted()
        await runtime.login(provider, type, {
          signal,
          prompt: (prompt: AuthPrompt) => {
            if (profile !== undefined) {
              if (
                prompt.type === 'select' &&
                prompt.options.some((option) => option.id === 'device_code')
              )
                return Promise.resolve('device_code')
              return Promise.reject(new Error('Codex device login unavailable'))
            }
            return new Promise<string>((resolve, reject) => {
              const signals = [signal, prompt.signal].filter((item): item is AbortSignal => !!item)
              const cleanup = () => {
                for (const item of signals) item.removeEventListener('abort', abort)
                delete flow.answer
                inProcess(
                  'the login prompt belongs to this process; open cancels stranded flows',
                  queueLoginDocumentUpdate((state) => delete state.prompt),
                )
              }
              const abort = () => {
                cleanup()
                reject(new Error('Login cancelled'))
              }
              flow.answer = (value) => {
                cleanup()
                resolve(value)
              }
              for (const item of signals) {
                if (item.aborted) {
                  abort()
                  return
                }
                item.addEventListener('abort', abort, { once: true })
              }
              const { signal: _signal, ...wire } = prompt
              inProcess(
                'the login prompt belongs to this process; open cancels stranded flows',
                queueLoginDocumentUpdate((state) => {
                  state.prompt = withoutUndefined(wire)
                }),
              )
            })
          },
          notify: (event) => {
            if (device) {
              if (event.type === 'device_code') {
                const { userCode, verificationUri, expiresInSeconds } = event
                device.resolve({ type: event.type, userCode, verificationUri, expiresInSeconds })
              }
              return
            }
            inProcess(
              'login notifications belong to this process; open cancels stranded flows',
              queueLoginDocumentUpdate((state) => state.events.push(withoutUndefined(event))),
            )
          },
        })
      } finally {
        await release()
      }
    }
    inProcess(
      'the login flow belongs to this process; open cancels stranded flows',
      signIn()
        .then(() => {
          if (provider === 'openai-codex') host.codexAccounts?.changed(profile ?? 'default')
          return signal.aborted ? 'cancel' : 'complete'
        }, credentialSafeLoginRejection)
        .then(async (status) => {
          device?.resolve(undefined)
          live.delete(flowId)
          if (status === 'complete') await recordLoginChangeBestEffort(host, provider)
          return queueLoginDocumentUpdate((state) => {
            state.status = status
            delete state.prompt
            if (status === 'error') state.error = 'Login failed'
          })
        })
        .catch(() => host.notice('Login flow finalization failed')),
    )
    const code = await device?.promise
    return code ? { flowId, code } : { flowId }
  }),
  answer: implementAction(AnswerAction, async (args, ctx) => {
    const flow = running(ctx.host, args)
    if (flow.profile) requireAccountOwner(ctx)
    const value = field(args, 'value')
    if (typeof value !== 'string') throw new Error('Expected value')
    if (!flow.answer) throw new Error('No pending prompt for flow')
    flow.answer(value)
    await flow.writes
    return null
  }),
  cancel: implementAction(CancelAction, async (args, ctx) => {
    const flow = running(ctx.host, args)
    if (flow.profile) requireAccountOwner(ctx)
    flow.controller.abort()
    return null
  }),
  logout: implementAction(LogoutAction, async (args, ctx) => {
    const { host } = ctx
    const provider = text(args, 'provider')
    if (provider === 'openai-codex' && host.codexAccounts?.owner) {
      requireAccountOwner(ctx)
      if ([...liveFlows(host).values()].some((flow) => flow.profile === 'default'))
        throw new Error('Finish the existing profile sign-in first.')
    }
    await host.modelRuntime.logout(provider)
    if (provider === 'openai-codex') host.codexAccounts?.changed('default')
    await recordLoginChangeBestEffort(host, provider)
    return null
  }),
  refreshCatalog: implementAction(RefreshCatalogAction, async (_args, { host, signal }) => {
    const { errors } = await host.modelRuntime.refresh({ allowNetwork: true, force: true, signal })
    return {
      errors: Object.fromEntries([...errors].map(([provider, error]) => [provider, error.message])),
    }
  }),
}

export default function models(host: ExtensionHost) {
  const live = liveFlows(host)
  const loginChecks = host.resource('models.login-checks', newLoginChecks)
  host.onOpen(async () => {
    await host.harness().commit(async (tx) => {
      const { flows } = await tx.doc(Logins, ROOT_CONVERSATION_ID)
      for (const [flowId, flow] of Object.entries(flows))
        if (flow.status === 'running' && !live.has(flowId)) {
          flow.status = 'cancel'
          delete flow.prompt
        }
    }, context)
  })
  return defineExtension({
    name: 'models',
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.11.0 — patched transactional beforeInput hook.
        prepareInput: async ({ conversationId }, ctx) => {
          const agent = await host.harness().snapshot(AgentDoc, conversationId, ctx)
          await checkLogin(host, conversationId, agent?.model, loginChecks)
        },
        beforeInput: (_input, { tx, conversationId }) =>
          fallback(host, tx, conversationId, loginChecks),
      }),
    ],
  })
}
