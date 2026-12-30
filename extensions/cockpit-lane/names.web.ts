import type { Worker } from '../cockpit/refs.ts'
export { leadNames } from '../cockpit/ui.solid.tsx'

export const shownWorkers = (workers: readonly Worker[]) =>
  workers.filter(({ kind }) => kind !== 'command')
export const helpers = (workers: readonly Worker[]) =>
  shownWorkers(workers).filter(({ kind }) => kind !== 'workflow')
export const countIn = (workers: readonly Worker[], state: Worker['state']) =>
  workers.filter((worker) => worker.state === state).length
