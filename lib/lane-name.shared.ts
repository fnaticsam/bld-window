export const takesMessages = (lead: string | null) => lead !== 'codex' && lead !== 'gemini'

export const laneName = (name: string) => name.replace(/^lane-(?=.)/, '')

export const shownLane = ({ lane, label }: { lane: string; label?: string }) =>
  label ?? laneName(lane)

const plainName = (name: string) => name.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, '')
export const otherThan = (lane: string, project = '') =>
  plainName(laneName(lane)) === plainName(project) ? '' : project
