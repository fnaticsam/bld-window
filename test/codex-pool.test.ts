import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { it, expect, vi } from 'vitest'
import { temp } from './helpers.ts'
import { openProfile } from '../server/codex-profile.ts'
import { codexPool } from '../server/codex-routing.ts'
import { guardToolArguments } from '../server/tool-arguments.ts'

it('routes guarded completions through independent subscription logins without changing the primary', async () => {
  const home = await temp()
  const provider = 'openai-codex'
  async function enroll(name: string) {
    await openProfile(home, name)
    const payload = Buffer.from(
      JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: name } }),
    ).toString('base64')
    const credential = {
      type: 'oauth',
      access: 'fake.' + payload + '.fake',
      refresh: 'unused',
      expires: Date.now() + 3600000,
    }
    await writeFile(
      join(home, '.ultimate/codex-profiles', name, 'auth.json'),
      JSON.stringify({ [provider]: credential }),
    )
    return openProfile(home, name)
  }
  const primary = await enroll('first')
  await enroll('second')
  const model = primary.getModels(provider)[0]
  let policy: { order: string[]; automatic: boolean } | undefined
  const selected: string[] = []
  const pool = await codexPool(primary, home, 'signed-out,second', {
    policy: () => policy,
    selected: (name) => selected.push(name),
  })
  expect(pool?.runtimes.get('signed-out')?.getProvider(provider)?.auth.oauth).toBeDefined()
  const guarded = guardToolArguments(primary, undefined, pool?.stream)
  const seen: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const account = new Headers(init?.headers).get('chatgpt-account-id')!
    if (typeof input === 'string' && input.endsWith('/wham/usage'))
      return Response.json({
        rate_limit: {
          primary_window: {
            used_percent: account === 'first' ? 99 : 5,
            reset_at: Date.now() / 1000 + 3600,
          },
        },
      })
    seen.push(account)
    return Response.json({ error: { message: 'fixture rejection' } }, { status: 400 })
  })
  try {
    const result = await guarded.completeSimple(model, { messages: [] }, { transport: 'sse' })
    expect(result.stopReason).toBe('error')
    policy = { order: ['default', 'second'], automatic: false }
    await guarded.completeSimple(model, { messages: [] }, { transport: 'sse' })
    expect(seen).toEqual(['second', 'first'])
    expect(selected).toEqual(['second', 'default'])
    expect((await primary.getAuth(provider))?.auth.apiKey).not.toEqual(
      (await (await openProfile(home, 'second')).getAuth(provider))?.auth.apiKey,
    )
  } finally {
    vi.unstubAllGlobals()
    await pool?.close()
  }
})
