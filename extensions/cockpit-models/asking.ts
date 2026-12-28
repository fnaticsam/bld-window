import { inProcess } from '../../lib/errors.shared.ts'
import type { FleetCommand } from './fleet.ts'
import { canAskAgain, canAskAlone } from './fleet-words.shared.ts'
import type { Asked, Fleet, LaneRef } from './refs.ts'

const refused = (reason: string): Asked => ({ state: 'refused', reason })

export function laneAsking(command: FleetCommand) {
  let last = Promise.resolve()
  let inLine = 0
  let isTapped = false

  async function alone<T>(work: () => Promise<T>): Promise<T> {
    const before = last
    const turn = Promise.withResolvers<void>()
    last = turn.promise
    inLine += 1
    await before
    try {
      return await work()
    } finally {
      inLine -= 1
      turn.resolve()
    }
  }

  return {
    alone,

    due(fleet: Fleet) {
      if (inLine || fleet.state !== 'read' || !fleet.asksAgain) return
      const { hosts, revision } = fleet
      if (revision === null) return
      if (!hosts.some(({ lanes }) => lanes?.some(({ next }) => next === 'ask'))) return
      inProcess(
        'the next reading names the lanes that are still due',
        alone(() => command.ask(['--due'], revision)),
      )
    },

    async again(fleet: Fleet, revision: number, lane?: LaneRef): Promise<Asked> {
      if (fleet.state !== 'read') return refused(fleet.reason)
      if (!fleet.asksAgain)
        return refused('Update the accounts command first: this one can’t ask lanes again.')
      if (fleet.revision !== revision)
        return refused('This changed meanwhile. Check it and ask again.')
      const isListed = fleet.hosts.some(({ host, lanes }) =>
        lanes?.some((each) =>
          lane
            ? canAskAlone(each) && host === lane.host && each.name === lane.name
            : canAskAgain(each),
        ),
      )
      if (!isListed) return refused('Nothing to ask here now. Look at the list again.')
      if (isTapped) return refused('Lanes are being asked right now. Look again in a minute.')
      isTapped = true
      try {
        const which = lane ? ['--lane', `${lane.host}:${lane.name}`] : []
        return await alone(() => command.ask(['--again', ...which], revision))
      } finally {
        isTapped = false
      }
    },
  }
}
