import type { ModelsResponse } from '../../../shared/protocol.ts'
import type { FamiliesView } from '../../models/refs.ts'

export const opus = 'claude-code/claude-opus-5-6'
export const sonnet = 'claude-code/claude-sonnet-5'
export const sol = 'openai-codex/gpt-6.2-sol'

export const workerFile = `---
name: worker
description: Digs one bed.
model: ${sol}
tools: [read, bash]
denyTools: [ask]
isolate: worktree
fast: true
title: Digger
---

Dig one bed, then report.
`

const model = (ref: string, name: string): ModelsResponse['models'][number] => ({
  provider: ref.split('/')[0],
  id: ref.split('/')[1],
  name,
  contextWindow: 200_000,
  maxTokens: 32_000,
  reasoning: true,
  thinkingLevels: ['low', 'medium', 'high'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  available: true,
})
export const models: ModelsResponse = {
  providers: [],
  models: [
    model(opus, 'Claude Opus 5.6'),
    model(sonnet, 'Claude Sonnet 5'),
    model(sol, 'GPT-6.2 Sol'),
    { ...model('claude-code/claude-old', 'Claude Old'), available: false },
  ],
}

const agent = (name: string, family: string): FamiliesView['users'][number] => ({
  id: `agent/${name}`,
  kind: 'agent',
  label: name,
  description: '',
  natural: family,
  family,
  source: 'builtin',
})
export const families = (): FamiliesView => ({
  families: [
    { name: 'default', color: 'sky', model: opus, thinking: 'high', builtin: true },
    { name: 'review', color: 'violet', model: opus, thinking: 'high', builtin: true, fast: false },
    { name: 'tiny', color: 'emerald', model: opus, thinking: 'low', builtin: true },
  ],
  users: [
    agent('ultimate', 'default'),
    agent('reviewer', 'review'),
    agent('scout', 'tiny'),
    agent('brief', 'tiny'),
    { ...agent('worker', 'default'), family: undefined, pinned: sol, source: 'project' },
    {
      id: 'summaries',
      kind: 'feature',
      label: 'Summaries',
      description: '',
      natural: 'tiny',
      family: 'tiny',
    },
  ],
  assign: { summaries: 'tiny' },
  from: 'project',
  errors: [],
})

const login = (name: string, label: string, left: number | null) => ({
  name,
  label,
  hosts: ['box', 'laptop'],
  left,
})
const hostOn = (lanes: object[]) => ({
  state: 'read',
  mode: 'claude-first',
  claude: 'rose',
  codex: 'auto',
  lanes,
  lanes_read: true,
})
export const fleetStatus = () => ({
  v: 1,
  revision: 7,
  mode: 'claude-first',
  until: null,
  accounts: {
    claude: [login('rose', 'Rose', 12), login('fern', 'Fern', 68)],
    codex: [login('moss', 'Moss', null)],
  },
  hosts: {
    box: hostOn([{ lane: 'my-app', agent: 'claude', account: 'rose', move: 'none' }]),
    laptop: hostOn([]),
  },
  ultimate: {
    claude: { preferred: 'rose', active: 'rose' },
    codex: { preferred: 'auto', active: 'moss' },
  },
})
