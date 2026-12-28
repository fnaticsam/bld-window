import { compareUrl } from '../../../lib/compare.shared.ts'
import type { Landing } from '../refs.ts'

const hour = 3_600_000
const start = 1_795_000_000_000

const branch = (id: number, title: string, from: number, times: object) => ({
  id,
  branchOf: { conversationId: from, at: id - 2 },
  forkOf: { conversationId: from, at: id - 2 },
  label: 'coordinator',
  title,
  cwd: `/srv/copies/${id}`,
  busy: false,
  ...times,
})
const lander = { id: 28, label: 'lander', title: '@lander', cwd: '/srv/garden', busy: false }
const workspace = (id: number, state = 'ready') => ({
  path: `/srv/copies/${id}`,
  branch: `ultimate/${id}`,
  base: 'a'.repeat(40),
  source: '/srv/garden',
  target: 'main',
  state,
})
const landed = {
  sha: 'c'.repeat(40),
  base: 'b'.repeat(40),
  target: 'main',
  pushed: 'origin/main',
}

export type Older = {
  main: number
  frames: Record<string, unknown>
  docs: Record<string, unknown>
  answers: Record<string, unknown>
}

export const busyRelease = (): Older => ({
  main: 42,
  frames: {
    conversations: [
      { id: 1, busy: false },
      lander,
      {
        id: 42,
        label: 'agent',
        title: '@ultimate',
        inputAt: start + 9 * hour,
        answerAt: start + 9 * hour + 1,
        busy: false,
      },
      branch(205, 'Prune the hedge', 1, { inputAt: start }),
      branch(500, 'Plant the beds', 42, { inputAt: start + 8 * hour, answerAt: start + 8 * hour }),
      branch(600, 'Fix the gate', 42, { inputAt: start + 5 * hour, answerAt: start + 5 * hour }),
      {
        id: 510,
        parentConversationId: 500,
        ownerTaskId: 509,
        label: 'Second look',
        title: 'Check the beds',
        inputAt: start + 8 * hour,
        busy: true,
      },
    ],
    ui: {
      value: { 'ext.conversations.concluded': [205], 'ext.conversations.seen': { 42: start } },
    },
    tasks: {
      tasks: {
        511: {
          id: 511,
          kind: 'pi.turn',
          conversationId: 510,
          background: false,
          abortRequested: false,
          state: { status: 'running' },
          conversations: [],
        },
      },
    },
  },
  docs: {
    'ultimate.conversation-overview': {
      conversations: {
        1: { runState: 'idle' },
        28: { runState: 'idle' },
        42: { runState: 'answered', inputId: 900, internalInput: true, answerId: 901 },
        205: { runState: 'answered', inputId: 330, internalInput: true },
        500: { runState: 'answered', feature: 'Spring Beds', summary: 'Beds are dug.' },
        510: { runState: 'working', activity: 'Reads the beds', assessmentStatus: 'ready' },
        600: { runState: 'answered', feature: 'Gate' },
      },
    },
    'ultimate.workspaces': {
      items: { 205: workspace(205), 500: workspace(500), 600: workspace(600) },
      queue: [],
      landers: {},
      landerConversations: { '/srv/garden': 28 },
      results: {
        '600-ccccccc-x': {
          ...landed,
          outcome: 'landed',
          commits: ['ccccccc Oil the hinge'],
          paths: ['gate.md'],
          weight: { added: 9, removed: 1, tokens: 100 },
          tip: landed.sha,
          at: 700,
          divergence: 'None',
          lander: 28,
          steps: [{ step: 'fast-forwarding', at: start + 6 * hour }],
          conversationId: 600,
        },
      },
    },
    'ultimate.standing-agents': { ultimate: 42 },
    board: { messages: [], next: 1 },
    'subagents.runs': { 510: { model: 'some-model', agent: 'worker', adhoc: true } },
    'coding-tools.background': { started: { 42: ['701'] } },
    'coding-tools.pending': { pending: {} },
    'pause.state': { paused: false },
    'ultimate.event-feed': { events: [] },
    todos: { next: 1, items: [] },
  },
  answers: {
    'workspaces/landings': [
      {
        id: 701,
        name: 'submission landed',
        kind: 'event.workspaces.landed',
        v: 1,
        at: new Date(start + 6 * hour).toISOString(),
        data: {
          ...landed,
          submission: '600-ccccccc-x',
          conversationId: 600,
          at: 700,
          lander: 28,
          divergence: 'None',
          title: 'Fix the gate',
          summary: 'The gate shuts again.',
          feature: 'Gate',
          commits: [{ sha: landed.sha, subject: 'Oil the hinge' }],
          commitCount: 1,
          paths: ['gate.md'],
        },
        context: { traceId: 't', conversationId: 600, taskId: 699, entryId: 700 },
      },
    ],
    'workspaces/github': 'github.com/example/garden',
    'workspaces/progress': [
      { id: 500, unlanded: 3, uncommitted: 1 },
      { id: 600, unlanded: 0, uncommitted: 0 },
    ],
    'conversations/activity': {
      500: { turns: 12, calls: 40, cost: 2, lastAt: start + 8 * hour },
      510: { turns: 3, calls: 9, cost: 1, lastAt: start + 8 * hour },
    },
    'automations/list': [],
  },
})

export const quietRelease = (): Older => ({
  main: 55,
  frames: {
    conversations: [
      { id: 1, busy: false },
      lander,
      {
        id: 55,
        label: 'agent',
        title: '@ultimate',
        inputAt: start,
        answerAt: start + 1,
        busy: false,
      },
      branch(242, 'Prune the hedge', 1, { inputAt: start, answerAt: start + 1 }),
      branch(1343, 'Plant the beds', 55, { inputAt: start, answerAt: start + 1 }),
    ],
    ui: { value: { 'ext.conversations.concluded': [242, 1343] } },
    tasks: { tasks: {} },
  },
  docs: {
    'ultimate.conversation-overview': {
      conversations: {
        28: { runState: 'idle' },
        55: { runState: 'answered', inputId: 3852, internalInput: true, answerId: 3874 },
        242: { runState: 'answered', feature: 'Hedge' },
      },
    },
    'ultimate.workspaces': {
      items: { 242: workspace(242), 1343: workspace(1343) },
      queue: [],
      landers: {},
      landerConversations: { '/srv/garden': 28 },
      results: {},
    },
    'ultimate.standing-agents': { ultimate: 55 },
    board: {
      messages: [
        {
          id: 70,
          from: 55,
          to: 'user',
          text: 'Which beds first?',
          reply: true,
          state: 'delivered',
          call: 'c-1',
          at: start,
          questions: [{ text: 'Which beds first?', kind: 'single', ref: 'q', options: [] }],
        },
      ],
      next: 71,
    },
    'subagents.runs': {},
    'coding-tools.background': { started: {} },
    'coding-tools.pending': { pending: {} },
    'pause.state': { paused: false },
    'ultimate.event-feed': { events: [] },
    todos: { next: 1, items: [] },
  },
  answers: { 'workspaces/landings': [], 'workspaces/github': null, 'automations/list': [] },
})

export const landing: Landing = {
  sha: landed.sha,
  title: 'Fix the gate',
  summary: 'The gate shuts again.',
  feature: 'Gate',
  from: 600,
  at: start + 6 * hour,
  commits: 1,
  subjects: ['Oil the hinge'],
  paths: ['gate.md'],
  target: 'main',
  pushed: 'origin/main',
  compare: compareUrl('github.com/example/garden', landed.base, landed.sha),
}
