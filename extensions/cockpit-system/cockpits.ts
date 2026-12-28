import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { errnoCode, ignoring, inProcess, isMissing, sqliteCode } from '../../lib/errors.shared.ts'
import { every, yieldToIO } from '../../lib/timers.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

const HOUR = 3_600_000
const keptHours = 8 * 24
const lookEveryMs = 5 * 60_000
const batchRows = 5000

export type HourSum = { hour: number; provider: 'claude' | 'codex'; all: number; reread: number }
export type Sums = { wholeSince: number; lastRow: number; sums: HourSum[] }
export type Used = Sums & { root: string | null; name: string }
export type CockpitUse = { allWholeSince: number | null; used: Used[] }

const UseDoc = defineDoc<{ homes: Record<string, Sums> }>({
  kind: 'cockpit.telemetry-use',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ homes: {} }),
  checkpointWhen: checkpointEvery(100),
})

export async function readTrace(file: string, known: Sums, now: number): Promise<Sums> {
  using db = new DatabaseSync(file, { readOnly: true, timeout: 100 })
  const ends = db.prepare(
    'SELECT (SELECT min(rowid) FROM calls) AS first, (SELECT max(rowid) FROM calls) AS last, (SELECT at FROM calls ORDER BY rowid LIMIT 1) AS at',
  )
  const { first, last, at } = ends.get() as Record<'first' | 'last' | 'at', number | null>
  if (first === null || last === null || at === null) return known
  const start = known.lastRow > last ? 0 : known.lastRow
  const sums = new Map(known.sums.map((sum) => [`${sum.hour} ${sum.provider}`, { ...sum }]))
  const read = db.prepare(`SELECT hour, provider, sum(cached) AS reread,
    sum(cached + coalesce(json_extract(result, '$.input'), 0) + coalesce(json_extract(result, '$.output'), 0)
      + coalesce(json_extract(result, '$.cacheWrite'), 0)) AS "all"
    FROM (SELECT result, CAST(at / ${HOUR} AS INTEGER) * ${HOUR} AS hour,
      coalesce(json_extract(result, '$.cacheRead'), 0) AS cached,
      CASE WHEN name LIKE '%claude%' THEN 'claude' WHEN name LIKE 'openai%' THEN 'codex' END AS provider
      FROM calls WHERE rowid > ? AND rowid <= ? AND kind = 'model' AND json_valid(result))
    WHERE provider IS NOT NULL GROUP BY hour, provider`)
  for (let row = Math.max(start, first - 1); row < last; row += batchRows) {
    for (const { hour, provider, all, reread } of read.all(
      row,
      Math.min(last, row + batchRows),
    ) as HourSum[]) {
      const key = `${hour} ${provider}`
      const sum = sums.get(key) ?? { hour, provider, all: 0, reread: 0 }
      sums.set(key, { ...sum, all: sum.all + all, reread: sum.reread + reread })
    }
    await yieldToIO()
  }
  return {
    wholeSince: first > start + 1 || start < known.lastRow ? at : known.wholeSince,
    lastRow: last,
    sums: [...sums.values()].filter(({ hour }) => hour > now - keptHours * HOUR),
  }
}

const shared = (host: ExtensionHost) =>
  host.resource('cockpit-system-use', () => ({ isWhole: false, isLooking: false }))

const keptBy = async (host: ExtensionHost) =>
  (await host.harness().snapshot(UseDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT))?.homes ?? {}

const codeOf = (error: unknown) => sqliteCode(error) ?? errnoCode(error) ?? 'no code'
const keyOf = (home: string) => createHash('sha256').update(home).digest('hex')

export async function look(host: ExtensionHost) {
  let isWhole = true
  for (const { home, root } of await host.projects()) {
    const key = keyOf(home)
    const file = join(home, 'trace.sqlite')
    try {
      const known = (await keptBy(host))[key]
      if (!(await stat(file).catch(ignoring(isMissing)))) {
        const hasRun = root !== undefined || known !== undefined
        if (hasRun) isWhole = false
        continue
      }
      const before = known ?? { wholeSince: 0, lastRow: 0, sums: [] }
      const used = await readTrace(file, before, Date.now())
      if (known?.lastRow === used.lastRow) continue
      await host.harness().commit(async (tx) => {
        const doc = await tx.doc(UseDoc, ROOT_CONVERSATION_ID)
        if (doc.homes[key]?.lastRow === known?.lastRow) doc.homes[key] = used
      }, BACKGROUND_CONTEXT)
    } catch (error) {
      isWhole = false
      console.error(
        `Telemetry leaves out what one project used and reads its trace again soon (${codeOf(error)}).`,
      )
    }
  }
  shared(host).isWhole = isWhole
}

export function countCockpits(host: ExtensionHost) {
  const lookOnce = () => {
    const state = shared(host)
    if (state.isLooking) return
    state.isLooking = true
    inProcess(
      'the next look goes on after the last row it counted',
      look(host)
        .catch((error: unknown) => {
          state.isWhole = false
          console.error(`Telemetry could not list the projects and tries again (${codeOf(error)}).`)
        })
        .finally(() => {
          state.isLooking = false
        }),
    )
  }
  host.onOpen(async () => lookOnce())
  const stop = every(lookEveryMs, lookOnce, { unref: true })
  host.onClose(async () => stop())
}

export async function cockpitUse(host: ExtensionHost): Promise<CockpitUse> {
  const projects = new Map(
    (await host.projects()).map(({ home, root, name }) => [keyOf(home), { root, name }]),
  )
  const used = Object.entries(await keptBy(host)).map(([key, sums]) => {
    const { root = null, name = 'other' } = projects.get(key) ?? {}
    return { ...sums, root, name }
  })
  return {
    allWholeSince: shared(host).isWhole
      ? Math.max(0, ...used.map(({ wholeSince }) => wholeSince))
      : null,
    used,
  }
}
