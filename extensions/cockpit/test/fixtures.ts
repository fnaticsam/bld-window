import type { JsonObject } from '@earendil-works/pi-durable'
import type { Lane, LanesAction, Place, Worker } from '../refs.ts'

const at = Date.parse('2026-01-05T10:00:00Z')

const placeSettings: JsonObject[] = [
  {
    id: 'garden',
    title: 'Garden',
    color: '#7341ce',
    lanes: ['garden'],
    ultimate: 4999,
    repo: '/srv/garden',
    prototypes: ['Garden'],
  },
  {
    id: 'tools',
    title: 'Tools',
    color: '#2f7d5b',
    tool: true,
    lanes: ['tools'],
  },
]
export const settings = {
  cockpit: { owner: 'owner@example.com', devices: ['100.64.0.2'], places: placeSettings },
}

export const places: Place[] = [
  { id: 'garden', title: 'Garden', color: '#7341ce', tool: false, docs: true, design: true },
  { id: 'tools', title: 'Tools', color: '#2f7d5b', tool: true, docs: false, design: false },
]

export const worker = (
  id: string,
  parent: string | null,
  change: Partial<Worker> = {},
): Worker => ({
  id,
  parent,
  name: `Worker ${id}`,
  kind: 'claude-agent',
  state: 'working',
  startedAt: at - 600_000,
  lastActivity: at - 5000,
  ...change,
})

export const lane = (id: string, change: Partial<Lane> = {}): Lane => ({
  id,
  place: 'tools',
  host: 'box',
  name: id,
  lead: 'claude',
  state: 'working',
  task: 'Water the tomatoes',
  lastActivity: at - 5000,
  questions: 0,
  unseen: 0,
  prs: [],
  workers: [],
  workersComplete: true,
  workersOlder: 0,
  ...change,
})

export const lanes: NonNullable<(typeof LanesAction)['result']> = {
  active: {},
  looked: {},
  main: { state: 'set', lane: 'l-1', reason: 'You chose it as the main lane of Tools.' },
  hosts: [
    { host: 'box', freshness: { state: 'fresh', at } },
    {
      host: 'laptop',
      freshness: {
        state: 'stale',
        at: at - 900_000,
        reason: 'laptop has not answered since 09:45.',
      },
    },
  ],
  lanes: [
    lane('l-1', {
      name: 'tools',
      questions: 1,
      prs: [{ repo: 'example/tools', number: 12, action: 'opened' }],
      workers: [
        worker('w-1', null),
        worker('w-2', 'w-1', { state: 'finished' }),
        worker('w-3', null, { state: 'failed' }),
      ],
    }),
    lane('l-2', { name: 'codex-shed', lead: 'codex', state: 'idle' }),
    lane('l-3', {
      name: 'far-shed',
      host: 'laptop',
      state: 'offline',
      questions: null,
      prs: null,
      workers: null,
      workersComplete: false,
    }),
  ],
}
