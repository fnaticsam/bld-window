import { expect, it, vi } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { actions } from '../server.ts'

it.each(['default', 'spare'])(
  'limits %s Codex device codes and login controls to the owner',
  async (profile) => {
    const doc = { flows: {} }
    const tx = { doc: () => doc }
    vi.useFakeTimers()
    const changed = Promise.withResolvers<string>()
    const finish = Promise.withResolvers<void>()
    const code = {
      type: 'device_code',
      userCode: 'test-only',
      verificationUri: 'https://example.test',
    }
    const events: string[] = []
    const runtime = {
      settleCredentialWrites: async () => {
        events.push('settle')
      },
      getProvider: () => ({ auth: { oauth: { login: true } } }),
      login: async (
        _provider: string,
        _type: string,
        { notify }: { notify: (event: unknown) => void; signal: AbortSignal },
      ) => {
        notify(code)
        await finish.promise
      },
    }
    const kept: Record<string, unknown> = {}
    const ctx = {
      signal: new AbortController().signal,
      by: { source: 'person' },
      writer: { login: 'owner' },
      device: { login: 'owner' },
      host: {
        modelRuntime: runtime,
        codexAccounts: {
          owner: 'owner',
          loginTarget: async () => ({
            runtime,
            release: async () => {
              events.push('release')
            },
          }),
          changed: changed.resolve,
        },
        resource: (key: string, create: () => unknown) => (kept[key] ??= create()),
        onClose: () => undefined,
        harness: () => ({ commit: async (run: (value: unknown) => unknown) => run(tx) }),
        emit: () => undefined,
      },
    } as unknown as ActionContext
    const args = {
      ...(profile === 'default' ? {} : { profile }),
      provider: 'openai-codex',
      type: 'oauth',
    }
    const other = { ...ctx, by: { source: 'agent' as const } }
    await expect(actions.login(args, other)).rejects.toThrow(/owner/)
    await expect(actions.logout({ provider: args.provider }, other)).rejects.toThrow(/owner/)
    vi.spyOn(runtime, 'getProvider').mockReturnValueOnce({ auth: {} } as never)
    await expect(actions.login(args, ctx)).rejects.toThrow('Unsupported')
    expect(events.splice(0)).toEqual(profile === 'default' ? [] : ['settle', 'release'])
    const gone = new AbortController()
    vi.spyOn(runtime, 'login').mockImplementationOnce((_provider, _type, { signal }) => {
      const left = new Promise<void>((_, reject) => signal.addEventListener('abort', reject))
      gone.abort()
      return left
    })
    const { flowId } = await actions.login(args, { ...ctx, signal: gone.signal })
    expect(actions.flow({ flowId }, ctx)?.status).toBe('cancel')
    events.splice(0)
    const pending = actions.login(args, ctx)
    await expect(actions.login(args, ctx)).rejects.toThrow(/existing/)
    const result = await pending
    expect(result.code).toEqual(code)
    const asks = (minutes: number) =>
      vi.advanceTimersByTime(minutes * 60_000) && actions.flow({ flowId: result.flowId }, ctx)
    asks(14)
    expect(asks(14)).toMatchObject({ status: 'running', events: [] })
    await expect(actions.cancel({ flowId: result.flowId }, other)).rejects.toThrow(/owner/)
    await expect(actions.answer({ flowId: result.flowId, value: 'answer' }, other)).rejects.toThrow(
      /owner/,
    )
    expect(asks(15)).toBeNull()
    finish.resolve()
    expect(await changed.promise).toBe(profile)
    expect(events).toEqual(profile === 'default' ? [] : ['settle', 'release'])
  },
)
