import { mkdir, rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { JsonValue } from '@earendil-works/chord/json'
import { parseFrontmatter } from '@earendil-works/pi-coding-agent'
import { afterEach, expect, it } from 'vitest'
import { serializeDefinition } from '../../../lib/agents.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { createTestExtensionHost, removeTemps, temp } from '../../../test/helpers.ts'
import type { AgentCall, UltimateSaid } from '../../cockpit-lane/api.ts'
import { CockpitApi } from '../../cockpit/api.ts'
import type { SaveFamilies } from '../../models/refs.ts'
import type { DefinitionFields } from '../../subagents/refs.ts'
import { actions } from '../server.ts'
import { families, models, opus, sol, sonnet, workerFile } from './fixtures.ts'

afterEach(removeTemps)

async function garden({ codexOffUntil }: { codexOffUntil?: string } = {}) {
  const userHome = await temp()
  if (codexOffUntil !== undefined) {
    await mkdir(join(userHome, '.config/fleet'), { recursive: true })
    await writeFile(
      join(userHome, '.config/fleet/no-codex.json'),
      JSON.stringify({ until: codexOffUntil }),
    )
  }
  const folder = join(userHome, 'garden/.ultimate/agents')
  const path = join(folder, 'worker.md')
  await mkdir(folder, { recursive: true })
  await writeFile(path, workerFile)
  const state = {
    view: families(),
    worker: workerFile,
    lost: undefined as Extract<UltimateSaid, { state: 'unavailable' }> | undefined,
  }
  const saves: AgentCall[] = []
  const definition = () => {
    const { frontmatter } = parseFrontmatter(state.worker)
    const [provider, modelId] = String(frontmatter.model).split('/')
    return { ...frontmatter, source: 'project', model: { provider, modelId } }
  }
  const answers: Record<AgentCall, (args: JsonValue) => unknown> = {
    'models/families': () => {
      const { model } = definition()
      return {
        ...state.view,
        users: state.view.users.map((user) =>
          user.label === 'worker'
            ? { ...user, pinned: `${model.provider}/${model.modelId}` }
            : user,
        ),
      }
    },
    'subagents/definitions': () => ({
      definitions: [
        ...['ultimate', 'reviewer', 'scout', 'brief'].map((name) => ({ name })),
        definition(),
      ],
    }),
    'subagents/definition': () => ({
      raw: state.worker,
      path,
    }),
    'models/saveFamilies': (args) => {
      saves.push('models/saveFamilies')
      const next = args as unknown as SaveFamilies
      state.view.families = state.view.families.map((family) => ({
        ...family,
        ...next.families[family.name],
      }))
      state.view.assign = next.assign
      return null
    },
    'subagents/saveDefinition': (args) => {
      saves.push('subagents/saveDefinition')
      const { name, scope, frontmatter, instructions } = args as {
        name: string
        scope: string
        frontmatter: JsonValue
        instructions: string
      }
      if (scope !== 'project') throw new Error('It wrote outside the project')
      const fields = {
        ...(frontmatter as unknown as DefinitionFields),
        title: String(parseFrontmatter(state.worker).frontmatter.title),
      }
      state.worker = serializeDefinition(name, fields, instructions)
      return null
    },
  }
  const lanes = {
    agents: async (_: string, call: AgentCall, args: JsonValue): Promise<UltimateSaid> =>
      state.lost && call.includes('/save')
        ? state.lost
        : { state: 'answered', answer: answers[call](args) },
    models: async (): Promise<UltimateSaid> => ({ state: 'answered', answer: models }),
  }
  const cockpit = {
    admit: async () => {},
    leadName: async () => 'Head gardener',
    places: async () => [{ id: 'garden', title: 'Garden', ultimate: 4999 }],
  }
  const host = createTestExtensionHost({
    userHome,
    need: (api) => (api === CockpitApi ? cockpit : lanes),
  })
  const ctx = { host, signal: new AbortController().signal } as unknown as ActionContext
  const read = async () => {
    const agents = await actions.agents({ place: 'garden' }, ctx)
    if (agents.state !== 'read') throw new Error(agents.reason)
    return agents
  }
  const settingOf = async (agent: string) =>
    (await read()).settings.find(({ agents }) => agents.some(({ name }) => name === agent))!
  const save = async (
    { id, revision }: { id: string; revision: string },
    model: string,
    effort: string,
  ) =>
    await actions.saveAgent(
      { place: 'garden', setting: id, revision, model, effort, timeZone: 'Australia/Sydney' },
      ctx,
    )
  return { path, read, save, saves, settingOf, state, userHome }
}

it('saves a family for every agent on it and leaves the other families alone', async () => {
  const { save, settingOf, state } = await garden()
  const before = families()
  const setting = await settingOf('Scout')
  expect(setting.agents.map(({ name }) => name)).toEqual(['Scout', 'Brief'])
  expect(setting.features).toEqual(['Summaries'])
  expect(await save(setting, sonnet, 'medium')).toEqual({ state: 'saved' })
  expect(await settingOf('Brief')).toMatchObject({ modelName: 'Claude Sonnet 5', effort: 'medium' })
  expect(state.view.families.slice(0, 2)).toEqual(before.families.slice(0, 2))
  expect(state.view.assign).toEqual(before.assign)
})

it('changes only the model and effort in the file of an agent set on its own', async () => {
  const { save, settingOf, state } = await garden()
  expect(await save(await settingOf('Worker'), opus, 'high')).toEqual({ state: 'saved' })
  const [old, now] = [workerFile, state.worker].map((text) => parseFrontmatter(text))
  expect(now.frontmatter).toEqual({ ...old.frontmatter, model: opus, thinking: 'high' })
  expect(now.body.trim()).toBe(old.body.trim())
})

it('refuses to save over what changed meanwhile', async () => {
  const { save, saves, settingOf, state } = await garden()
  const [family, alone] = [await settingOf('Reviewer'), await settingOf('Worker')]
  state.view.families[1].thinking = 'low'
  state.worker = workerFile.replace('one bed', 'two beds')
  const reason = 'This changed meanwhile. Check it and save again.'
  expect(await save(family, sonnet, 'high')).toEqual({ state: 'refused', reason })
  expect(await save(alone, opus, 'high')).toEqual({ state: 'refused', reason })
  expect(saves).toEqual([])
})

it('refuses and does not offer a model that is not Claude while Codex is off', async () => {
  const until = new Date(Date.now() + 86_400_000).toISOString()
  const { read, save, saves, settingOf } = await garden({ codexOffUntil: until })
  expect((await read()).models.map(({ ref }) => ref)).toEqual([opus, sonnet])
  expect(await settingOf('Worker')).toMatchObject({ problem: 'codex' })
  const result = await save(await settingOf('Reviewer'), sol, 'high')
  expect(result).toMatchObject({
    state: 'refused',
    reason: expect.stringMatching(/^Codex is off until \d+ \w+\.$/),
  })
  const unreadable = await garden({ codexOffUntil: 'soon' })
  expect(await unreadable.save(await unreadable.settingOf('Reviewer'), sol, 'high')).toEqual({
    state: 'refused',
    reason: 'Codex is off.',
  })
  expect([...saves, ...unreadable.saves]).toEqual([])
})

it.each(['3 January', 'Jan 3', '2', '2020-01-01', '2020-01-01T00:00:00'])(
  'keeps Codex off when the end of the rule is not an exact time: %s',
  async (codexOffUntil) => {
    const { read } = await garden({ codexOffUntil })
    expect((await read()).codexOff).toEqual({ until: null })
  },
)

it('says a save is unknown when its answer is lost, and not saved when it was refused', async () => {
  const { save, settingOf, state } = await garden()
  state.lost = { state: 'unavailable', reason: 'This Ultimate did not answer.' }
  expect(await save(await settingOf('Reviewer'), sonnet, 'high')).toMatchObject({
    state: 'unknown',
  })
  state.lost = { state: 'unavailable', reason: 'No such model.', refused: true }
  expect(await save(await settingOf('Reviewer'), sonnet, 'high')).toEqual({
    state: 'refused',
    reason: 'Not saved. No such model. It is set to Claude Opus 5.6, High.',
  })
})

it('does not save through a link to a file outside the project', async () => {
  const { path, save, saves, settingOf, userHome } = await garden()
  await rename(path, join(userHome, 'shared.md'))
  await symlink(join(userHome, 'shared.md'), path)
  const setting = await settingOf('Worker')
  expect(setting.locked).toContain('outside this project')
  expect(await save(setting, opus, 'high')).toMatchObject({ state: 'refused' })
  expect(saves).toEqual([])
})
