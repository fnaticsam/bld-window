import { DatabaseSync } from 'node:sqlite'

const usage = `WITH model_calls AS (
  SELECT ok, CASE WHEN ok = 1 AND json_valid(result) THEN result END AS counters
  FROM calls WHERE kind = 'model' AND at >= ? AND at < ?
), measured AS (
  SELECT ok, counters,
    json_type(counters, '$.input') = 'integer' AND counters ->> '$.input' >= 0 AND
    json_type(counters, '$.cacheRead') = 'integer' AND counters ->> '$.cacheRead' >= 0 AND
    json_type(counters, '$.cacheWrite') = 'integer' AND counters ->> '$.cacheWrite' >= 0 AND
    json_type(counters, '$.output') = 'integer' AND counters ->> '$.output' >= 0 AS valid
  FROM model_calls
)
SELECT count(*) AS calls, count(*) FILTER (WHERE ok = 0) AS failedCalls,
  count(*) FILTER (WHERE valid) AS measuredCalls,
  total(counters ->> '$.input') FILTER (WHERE valid) AS freshInput,
  total(counters ->> '$.cacheRead') FILTER (WHERE valid) AS cachedInput,
  total(counters ->> '$.cacheWrite') FILTER (WHERE valid) AS cacheWrites,
  total(counters ->> '$.output') FILTER (WHERE valid) AS output,
  count(*) FILTER (WHERE valid AND counters ->> '$.stopReason' = 'toolUse') AS toolTurns,
  count(*) FILTER (WHERE valid AND json_type(counters, '$.stopReason') = 'text') AS classifiedTurns
FROM measured`

function scorecard(file: string, start: number, end: number, landings: number) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema = OFF')
    const counts = db.prepare(usage).get(start, end) as Record<string, number>
    const { measuredCalls, classifiedTurns, freshInput, cachedInput, cacheWrites, output } = counts
    const input = freshInput + cachedInput + cacheWrites
    return {
      ...counts,
      landings,
      unmeasuredCalls: counts.calls - measuredCalls,
      callsPerLanding: counts.calls / landings,
      toolTurnShare: classifiedTurns ? counts.toolTurns / classifiedTurns : null,
      inputPerLanding: measuredCalls ? input / landings : null,
      outputPerLanding: measuredCalls ? output / landings : null,
    }
  } finally {
    db.close()
  }
}

if (import.meta.main) {
  const [file, from, to, count] = process.argv.slice(2)
  const landings = Number(count)
  const start = Date.parse(from)
  const end = Date.parse(to)
  if (
    process.argv.length !== 6 ||
    !file ||
    !from.endsWith('Z') ||
    !to.endsWith('Z') ||
    !(start < end) ||
    !Number.isSafeInteger(landings) ||
    landings < 1
  ) {
    console.error(
      'Usage: node scripts/coordination-usage.ts TRACE.sqlite START_UTC END_UTC LANDINGS (ISO UTC with Z, start before end, positive landing count)',
    )
    process.exitCode = 2
  } else {
    try {
      console.log(JSON.stringify(scorecard(file, start, end, landings)))
    } catch {
      console.error('Cannot read model counters. Check the offline trace snapshot and schema.')
      process.exitCode = 1
    }
  }
}
