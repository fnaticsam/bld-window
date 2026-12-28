import type { FleetAction, UsageAction } from '../refs.ts'

const at = Date.parse('2026-01-05T10:00:00Z')
const fresh = { state: 'fresh' as const, at }

export const usage: NonNullable<(typeof UsageAction)['result']> = {
  freshness: fresh,
  providers: [
    {
      provider: 'claude',
      accounts: [
        {
          id: 'claude-1',
          label: 'One',
          plan: 'max',
          left: 57,
          resetsAt: at + 86_400_000,
          at,
          inUse: true,
        },
        {
          id: 'claude-2',
          label: 'Two',
          plan: null,
          left: null,
          resetsAt: null,
          at: null,
          inUse: false,
        },
      ],
    },
    {
      provider: 'codex',
      accounts: [
        {
          id: 'codex-1',
          label: 'One',
          plan: 'pro',
          left: 9,
          resetsAt: at + 172_800_000,
          at,
          inUse: null,
        },
      ],
    },
  ],
  storage: [
    { host: 'box', free: 120e9, total: 700e9, memory: 54, at },
    { host: 'laptop', free: null, total: null, memory: null, at: null },
  ],
}

export const fleet: NonNullable<(typeof FleetAction)['result']> = {
  disks: {
    freshness: fresh,
    items: [
      {
        host: 'box',
        disks: [{ name: 'Main disk', free: 67e9, total: 960e9 }],
        memory: 54,
        at,
      },
      { host: 'laptop', disks: null, memory: null, at: null },
    ],
  },
  cleanup: {
    freshness: fresh,
    items: [
      {
        host: 'box',
        at,
        partial: true,
        items: [
          { what: 'Caches and builds', bytes: 14e9, safe: true },
          { what: 'Needs a look first', bytes: 60e9, safe: false },
        ],
      },
    ],
  },
  costs: {
    items: [],
    freshness: { state: 'unavailable', reason: 'The cost report has not run. Run it on laptop.' },
  },
  activity: {
    freshness: fresh,
    coverage: 'Partial: 3 of 5 sources',
    periods: [
      { id: 'week', label: 'This week', commits: 12, merged: 3, added: 5400, complete: false },
      {
        id: 'month',
        label: 'This month',
        commits: 90,
        merged: null,
        added: 41_000,
        complete: false,
      },
    ],
    days: [
      { date: '2026-01-03', commits: 4 },
      { date: '2026-01-04', commits: null },
      { date: '2026-01-05', commits: 8 },
    ],
  },
}
