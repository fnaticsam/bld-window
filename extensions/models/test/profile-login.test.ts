import { expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { actions } from '../server.ts'

it.each(['default', 'spare'])(
  'limits %s Codex device codes and login controls to the owner',
  async (profile) => {
    const doc = { flows: {} }
    const tx = { doc: () => doc }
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
        { notify }: { notify: (event: unknown) => void },
      ) => {
        notify(code)
        await finish.promise
      },
    }
    const live = new Map()
    const ctx = {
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
        resource: () => live,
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
    const broken = {
      ...ctx,
      host: {
        ...ctx.host,
        harness: () => ({
          commit: async () => {
            throw new Error('test failure')
          },
        }),
      },
    } as unknown as ActionContext
    await expect(actions.login(args, broken)).rejects.toThrow('test failure')
    expect(events.splice(0)).toEqual(profile === 'default' ? [] : ['settle', 'release'])
    const pending = actions.login(args, ctx)
    await expect(actions.login(args, ctx)).rejects.toThrow(/existing/)
    const result = await pending
    expect(result.code).toEqual(code)
    expect(JSON.stringify(doc)).not.toContain(code.userCode)
    await expect(actions.cancel({ flowId: result.flowId }, other)).rejects.toThrow(/owner/)
    await expect(actions.answer({ flowId: result.flowId, value: 'answer' }, other)).rejects.toThrow(
      /owner/,
    )
    finish.resolve()
    expect(await changed.promise).toBe(profile)
    expect(events).toEqual(profile === 'default' ? [] : ['settle', 'release'])
  },
)
