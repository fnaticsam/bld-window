import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { JsonValue } from '@earendil-works/chord/json'
import type { ModelsResponse } from '../../shared/protocol.ts'
import type { AgentCall, UltimateSaid } from '../cockpit-lane/api.ts'
import type { FamiliesView, FamilyUser, SaveFamilies } from '../models/refs.ts'
import type { Definition, Discovery, Shown } from '../subagents/refs.ts'
import { isClaude, isCodex } from './codex-off.ts'
import { changedParts, lostBySaving, savedAs } from './definition-file.ts'
import type { Agents, CodexOff, ModelChoice, Saved, Setting } from './refs.ts'
import { capitalised, codexOffWords, effortWords } from './words.shared.ts'

export type Ultimate = {
  place: string
  leadName: string
  run: (call: AgentCall, args: JsonValue) => Promise<UltimateSaid>
  models: () => Promise<UltimateSaid>
}
export type Wanted = {
  setting: string
  revision: string
  model: string
  effort: string | null
  timeZone: string
}
type Rule = { codexOff: CodexOff | undefined; now: number }
type Levels = FamiliesView['families'][number]['thinking']

class Unavailable extends Error {}

async function answered<T extends object>(said: Promise<UltimateSaid>, list: keyof T & string) {
  const answer = await said
  if (answer.state === 'unavailable') throw new Unavailable(answer.reason)
  const value = answer.answer as T | null
  if (!value || !(list in value))
    throw new Unavailable(
      'This Ultimate describes its agents in a way bld does not know. Update it, then try again.',
    )
  return value
}

const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('base64url')

function offeredBy({ models, providers }: ModelsResponse, codexOff: CodexOff | undefined) {
  const usable = models.filter(
    ({ provider, id, available }) => available && (!codexOff || isClaude(`${provider}/${id}`)),
  )
  const timesNamed = Map.groupBy(usable, ({ name }) => name)
  const providerNames = new Map(providers.map(({ id, name }) => [id, name]))
  return usable.map(({ provider, id, name, thinkingLevels }): ModelChoice => ({
    ref: `${provider}/${id}`,
    name:
      timesNamed.get(name)!.length > 1
        ? `${name} (${providerNames.get(provider) ?? provider})`
        : name,
    efforts: thinkingLevels,
  }))
}

async function isLinkedAway(path: string) {
  const project = await realpath(resolve(dirname(path), '../..'))
  return dirname(await realpath(path)) !== join(project, '.ultimate/agents')
}

async function whyLocked(user: FamilyUser, definition: Definition, shown: Shown | undefined) {
  if (definition.overlays?.length)
    return 'It is set in more than one file, so it can’t be changed here.'
  if (user.source === 'user')
    return 'Its file is shared by every project, so it can’t be changed here.'
  if (user.source !== 'project' || !shown)
    return 'It comes with Ultimate, so it can’t be changed here.'
  if (await isLinkedAway(shown.path))
    return 'Its file is a link to one outside this project, so it can’t be changed here.'
  const lost = lostBySaving(definition.name, shown.path, shown.raw)
  return lost.length
    ? `Saving here would lose part of its file (${lost.join(', ')}), so change it there.`
    : undefined
}

async function look(ultimate: Ultimate, codexOff: CodexOff | undefined) {
  const [families, { definitions }, catalogue] = await Promise.all([
    answered<FamiliesView>(ultimate.run('models/families', null), 'users'),
    answered<Discovery>(ultimate.run('subagents/definitions', null), 'definitions'),
    answered<ModelsResponse>(ultimate.models(), 'models'),
  ])
  const files = new Map<string, Shown>()
  const known = new Map(definitions.map((each) => [each.name, each]))
  const nameOf = (user: FamilyUser) =>
    user.label === 'ultimate' ? ultimate.leadName : capitalised(user.label.replaceAll('-', ' '))
  const modelOf = (ref: string) =>
    catalogue.models.find(({ provider, id }) => `${provider}/${id}` === ref)
  const about = (ref: string | undefined) => {
    if (ref === undefined) return { model: null, modelName: 'Not chosen' }
    const model = modelOf(ref)
    const problem =
      codexOff && !isClaude(ref)
        ? isCodex(ref)
          ? ('codex' as const)
          : ('other' as const)
        : model?.available
          ? undefined
          : ('unusable' as const)
    return {
      model: ref,
      modelName: model?.name ?? ref.slice(ref.lastIndexOf('/') + 1),
      ...(problem ? { problem } : {}),
    }
  }
  const broken = families.errors.length
    ? 'This project’s saved models have a mistake, so they can’t be changed here.'
    : undefined
  const shared = families.families.flatMap((family): Setting[] => {
    const users = families.users.filter((user) => user.family === family.name)
    const effort = family.thinking ?? family.followsThinking ?? null
    const agents = users
      .filter(({ kind }) => kind === 'agent')
      .map((user) => {
        const own = known.get(user.label)?.thinking
        return {
          name: nameOf(user),
          effort: own ?? effort,
          ...(own ? { ownEffort: true as const } : {}),
        }
      })
    if (!agents.length) return []
    const shown = {
      id: `family/${family.name}`,
      ...about(family.model ?? family.follows),
      effort,
      agents,
      features: users.filter(({ kind }) => kind === 'feature').map(({ label }) => label),
      ...(broken ? { locked: broken } : {}),
    }
    return [{ ...shown, revision: digest(shown) }]
  })
  const alone = await Promise.all(
    families.users
      .filter((user) => user.kind === 'agent' && user.pinned !== undefined)
      .map(async (user): Promise<Setting> => {
        const definition = known.get(user.label)
        if (!definition)
          throw new Unavailable('Its agents changed while they were read. Open this again.')
        const isOwnFile = user.source === 'project' && !definition.overlays?.length
        const file = isOwnFile
          ? await answered<Shown>(
              ultimate.run('subagents/definition', { name: definition.name }),
              'raw',
            )
          : undefined
        if (file) files.set(user.id, file)
        const locked = await whyLocked(user, definition, file)
        const effort = definition.thinking ?? null
        const shown = {
          id: user.id,
          ...about(user.pinned),
          effort,
          agents: [{ name: nameOf(user), effort }],
          features: [],
          alone: true as const,
          ...(locked ? { locked } : {}),
        }
        return { ...shown, revision: digest([shown, file?.raw]) }
      }),
  )
  return {
    families,
    files,
    settings: [...shared, ...alone],
    models: offeredBy(catalogue, codexOff),
  }
}
type Look = Awaited<ReturnType<typeof look>>

export async function agentsOf(
  ultimate: Ultimate,
  codexOff: CodexOff | undefined,
): Promise<Agents> {
  const { place } = ultimate
  try {
    const { settings, models } = await look(ultimate, codexOff)
    return { place, state: 'read', settings, models, ...(codexOff ? { codexOff } : {}) }
  } catch (error) {
    if (!(error instanceof Unavailable)) throw error
    return { place, state: 'unavailable', reason: error.message }
  }
}

function familiesWith(
  { families: view }: Look,
  setting: Setting,
  { model, effort }: Wanted,
): SaveFamilies {
  const decidedByProject = new Set(
    view.from === 'project' ? [] : view.users.filter((user) => user.project).map(({ id }) => id),
  )
  return {
    families: Object.fromEntries(
      view.families.map(({ name, ...family }) => {
        const { color, fast, followsThinking } = family
        const isChosen = setting.id === `family/${name}`
        return [
          name,
          {
            model: isChosen && model !== setting.model ? model : family.model,
            thinking:
              isChosen && (followsThinking || effort !== setting.effort)
                ? (effort as Levels)
                : family.thinking,
            color,
            fast,
          },
        ]
      }),
    ),
    assign: Object.fromEntries(
      Object.entries(view.assign).filter(([feature]) => !decidedByProject.has(feature)),
    ),
    unpin: [],
  }
}

const withoutUndefined = (value: object) => JSON.parse(JSON.stringify(value)) as JsonValue
const refused = (reason: string): Saved => ({ state: 'refused', reason })

function whyNot(
  { models }: Look,
  setting: Setting,
  { model, effort, timeZone }: Wanted,
  { codexOff, now }: Rule,
) {
  if (codexOff && !isClaude(model)) return codexOffWords(codexOff, now, timeZone)
  const choice = models.find(({ ref }) => ref === model)
  if (!choice) return 'This project can’t use that model now. Choose another.'
  if (effort === null ? setting.effort !== null : !choice.efforts.includes(effort))
    return `${choice.name} doesn’t have that effort. Choose another.`
  return undefined
}

const lookedAgain = async (ultimate: Ultimate, codexOff: CodexOff | undefined) => {
  try {
    return await look(ultimate, codexOff)
  } catch (error) {
    if (error instanceof Unavailable) return undefined
    throw error
  }
}

export async function saveAgent(ultimate: Ultimate, wanted: Wanted, rule: Rule): Promise<Saved> {
  const { model, effort } = wanted
  const before = await lookedAgain(ultimate, rule.codexOff)
  if (!before) return refused('This project’s Ultimate doesn’t answer. Nothing was changed.')
  const setting = before.settings.find(({ id }) => id === wanted.setting)
  if (!setting || setting.revision !== wanted.revision)
    return refused('This changed meanwhile. Check it and save again.')
  if (setting.locked) return refused(setting.locked)
  const reason = whyNot(before, setting, wanted, rule)
  if (reason) return refused(reason)

  const file = before.files.get(setting.id)
  const said = file
    ? await ultimate.run(
        'subagents/saveDefinition',
        withoutUndefined({
          name: setting.id.slice('agent/'.length),
          scope: 'project',
          ...savedAs(file.raw, model, effort),
        }),
      )
    : await ultimate.run(
        'models/saveFamilies',
        withoutUndefined(familiesWith(before, setting, wanted)),
      )

  const isLost = said.state === 'unavailable' && !said.refused
  const after = await lookedAgain(ultimate, rule.codexOff)
  if (!after)
    return {
      state: 'unknown',
      reason: 'This project’s Ultimate stopped answering. Check here later whether it was saved.',
    }
  const now = after.settings.find(({ id }) => id === setting.id)
  if (now?.model !== model || now.effort !== effort) {
    if (isLost)
      return {
        state: 'unknown',
        reason: 'This project’s Ultimate didn’t confirm it. It may still be saved, so check again.',
      }
    const set = now ? ` It is set to ${now.modelName}, ${effortWords(now.effort)}.` : ''
    return refused(`Not saved.${said.state === 'unavailable' ? ` ${said.reason}` : ''}${set}`)
  }
  const saved = after.files.get(setting.id)
  const changed = file && saved ? changedParts(file.raw, saved.raw) : []
  return changed.length
    ? {
        state: 'unknown',
        reason: `The model is saved, but its file changed too: ${changed.join(', ')}. Check ${saved!.path}.`,
      }
    : { state: 'saved' }
}
