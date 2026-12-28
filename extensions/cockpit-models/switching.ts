import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { inProcess } from '../../lib/errors.shared.ts'
import { identify } from '../../lib/process-group.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { laneAsking } from './asking.ts'
import { isOffered } from './fleet.ts'
import type { FleetCommand } from './fleet.ts'
import type { Change, Fleet, LaneRef, LastSwitch, StuckLane } from './refs.ts'
import { stuckLanes } from './stuck.ts'

type Kept = { last: LastSwitch; process: string }

const thisProcess = `${process.pid} ${identify(process.pid)}`
const lookAgainMs = 60_000
const changedMeanwhile = 'This changed meanwhile. Check it and choose again.'

const SwitchDoc = defineDoc<{ kept: Kept | null }>({
  kind: 'cockpit-models.switch',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ kept: null }),
  checkpointWhen: checkpointEvery(100),
})

const nowOf = (kept: Kept | null | undefined): LastSwitch | null => {
  if (!kept) return null
  const { last, process: owner } = kept
  return last.state === 'running' && owner !== thisProcess
    ? { change: last.change, at: last.at, state: 'interrupted' }
    : last
}

const refused = (reason: string) => ({ state: 'refused' as const, reason })

export function fleetSwitch(harness: () => Harness, command: FleetCommand) {
  let reading: Promise<Fleet> | undefined
  let seen: Fleet | undefined
  let nextLook = 0
  const asking = laneAsking(command)
  const stuck = stuckLanes(harness)

  async function readAgain() {
    const mine = command.read()
    reading = mine
    try {
      const fleet = await mine
      if (reading === mine) {
        seen = fleet
        asking.due(fleet)
        inProcess('the next reading follows it again', stuck.follow(fleet))
      }
      return fleet
    } finally {
      if (reading === mine) reading = undefined
    }
  }
  const read = async () => await (reading ?? readAgain())

  const claim = async (change: Change, at: number) =>
    await harness().commit(async (tx) => {
      const doc = await tx.doc(SwitchDoc, ROOT_CONVERSATION_ID)
      if (nowOf(doc.kept)?.state === 'running') return false
      doc.kept = { last: { change, at, state: 'running' }, process: thisProcess }
      return true
    }, BACKGROUND_CONTEXT)

  const settle = async (last: LastSwitch) =>
    await harness().commit(async (tx) => {
      const doc = await tx.doc(SwitchDoc, ROOT_CONVERSATION_ID)
      doc.kept = { last, process: thisProcess }
    }, BACKGROUND_CONTEXT)

  async function carryOut(change: Change, revision: number, at: number) {
    const results = await asking.alone(() => command.change(change, revision))
    const isRefused = results?.length === 1 && results[0].result === 'refused'
    const after = isRefused ? await readAgain() : undefined
    reading = undefined
    nextLook = 0
    const endedAt = Date.now()
    if (!results?.length) return await settle({ change, at, endedAt, state: 'unknown' })
    const hasChanged = after?.state === 'read' && after.revision !== revision
    await settle({
      change,
      at,
      endedAt,
      state: 'ended',
      results,
      ...(hasChanged ? { conflict: true as const } : {}),
    })
  }

  return {
    read,

    async check(account: string) {
      const fleet = seen ?? (await read())
      const isKnown =
        fleet.state === 'read' &&
        fleet.asksAgain &&
        isOffered({ kind: 'claude', to: account }, fleet)
      return { hosts: isKnown ? await command.check(account) : null }
    },

    async askAgain(revision: number, lane?: LaneRef) {
      const asked = await asking.again(seen ?? (await read()), revision, lane)
      reading = undefined
      nextLook = 0
      return asked
    },

    async stuck() {
      const now = Date.now()
      if (now >= nextLook) {
        nextLook = now + lookAgainMs
        inProcess('the next look reads it again', read())
      }
      return await stuck.list()
    },

    async leave(lane: Pick<StuckLane, 'id' | 'cause'>) {
      await stuck.leave(lane)
    },

    async last() {
      const doc = await harness().snapshot(SwitchDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
      return nowOf(doc?.kept)
    },

    async start(change: Change, revision: number) {
      const fleet = seen ?? (await read())
      if (fleet.state !== 'read') return refused(fleet.reason)
      if (!isOffered(change, fleet)) return refused('That account is no longer offered.')
      if (fleet.revision !== revision) return refused(changedMeanwhile)
      const endsRule = change.kind === 'mode' && change.to === 'claude-first' && !change.liftRule
      if (endsRule && fleet.rule !== null && Date.now() < fleet.rule)
        return refused('This ends your rule early. Choose Claude first again and confirm it.')
      const at = Date.now()
      if (!(await claim(change, at))) return refused('Another switch is still running.')
      inProcess(
        'a restart shows it as interrupted, and only the owner repeats it',
        carryOut(change, revision, at),
      )
      return { state: 'started' as const }
    },
  }
}
export type FleetSwitch = ReturnType<typeof fleetSwitch>
