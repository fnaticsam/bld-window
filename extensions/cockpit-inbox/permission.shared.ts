import type { Waiting } from '../cockpit-lane/api.ts'
import type { Permission } from '../cockpit-lane/refs.ts'
import type { Ask } from './refs.ts'

type Asked = Extract<Waiting, { permission: Permission }>

const prefix = 'permission:'
export const isPermission = (qid: string) => qid.startsWith(prefix)
export const permissionIn = (qid: string) => qid.split(':').at(-1)!

const changesFile = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']

function titleOf(tool: string, host: string) {
  if (tool === 'terminal') return `Open in its terminal on ${host}`
  if (tool === 'ExitPlanMode') return 'Start on this plan?'
  if (tool === 'Bash') return 'Run this command?'
  return changesFile.includes(tool) ? 'Change this file?' : `Use ${tool}?`
}

export const askOfPermission = (
  { permission, laneId, lane, host }: Omit<Asked, 'laneId'> & { laneId?: string },
  place: string | null,
  project?: string,
): Ask => ({
  qid: `${prefix}${host}:${permission.id}`,
  revision: permission.revision,
  place,
  project,
  host,
  lane,
  laneId,
  lead: permission.codex ? 'codex' : 'claude',
  at: permission.at,
  delivery: permission.onlyThere ? 'terminal' : 'ready',
  truncated: false,
  approval: null,
  comments: false,
  prototype: null,
  permission,
  questions: [
    {
      header: '',
      question: titleOf(permission.tool, host),
      multiSelect: false,
      options: [],
      pictures: [],
    },
  ],
})
