import type { Search } from './controller.ts'
import { integer, type Evidence, type TraceRow } from './evidence.ts'

const bucketCount = 16
const ticksPerMs = 10_000n

// Date.parse alone truncates up to four significant fractional digits.
// Keep UTC instants in 100 ns ticks until the labels are formatted.
function ticks(utc: string) {
  const whole = Date.parse(utc.slice(0, 19) + 'Z')
  return BigInt(whole) * ticksPerMs + BigInt(utc.slice(20, -1).padEnd(7, '0'))
}

function instant(value: bigint) {
  const remainder = (value % ticksPerMs + ticksPerMs) % ticksPerMs
  const ms = Number((value - remainder) / ticksPerMs)
  return new Date(ms).toISOString().slice(0, -1) + remainder.toString().padStart(4, '0') + 'Z'
}

function bounds(query: Search, stamps: bigint[]) {
  if (query.kind === 'createdOn') return { start: ticks(query.from), end: ticks(query.to) }
  let first = stamps[0], last = first
  for (const stamp of stamps) {
    if (stamp < first) first = stamp
    if (stamp > last) last = stamp
  }
  // Exact-ID searches have no supplied interval. Include the last observation
  // and give a single instant a nonempty range.
  return { start: first, end: last + ticksPerMs }
}

export type Stats = ReturnType<typeof stats>
function stats(rows: TraceRow[], partial: boolean) {
  const requests = new Set<string>()
  const correlations = new Set<string>()
  const affected = new Set<string>()
  const durations: number[] = []
  let isolated = 0, knownExceptions = 0, unknownExceptions = 0, sum = 0
  for (const row of rows) {
    const { requestId, correlationId, hasException, executionDurationMs } = row
    if (requestId) requests.add(requestId)
    if (correlationId) correlations.add(correlationId)
    else isolated++
    if (hasException === null) unknownExceptions++
    else if (hasException) {
      knownExceptions++
      if (correlationId) affected.add(correlationId)
    }
    if (executionDurationMs !== null && integer(executionDurationMs, 0)) {
      durations.push(executionDurationMs)
      sum += executionDurationMs
    }
  }
  durations.sort((a, b) => a - b)
  const timed = durations.length
  const rank = (percent: number) => partial || !timed ? null : durations[Math.ceil(timed * percent / 100) - 1]
  return {
    executions: rows.length, requests: requests.size, correlations: correlations.size, isolated,
    knownExceptions, unknownExceptions, affectedCorrelations: affected.size,
    exceptions: partial || unknownExceptions > 0 ? null : knownExceptions,
    timed, sumMs: timed ? sum : null, longestMs: durations.at(-1) ?? null,
    medianMs: rank(50), p95Ms: timed >= 20 ? rank(95) : null
  }
}

export type Group = Stats & Pick<TraceRow, 'typeName' | 'pluginStepId' | 'mode' | 'message' | 'primaryTable'>
  & { key: string, rows: TraceRow[] }
export type Bucket = Stats & { from: string, to: string }
export type Report = ReturnType<typeof report>

function trend(query: Search, rows: TraceRow[], stamps: bigint[], partial: boolean) {
  // Empty ID searches have no period. Observation time is a refresh timestamp.
  if (!rows.length && query.kind !== 'createdOn') return { from: '', to: '', outside: 0, buckets: [] as Bucket[] }
  let outside = 0
  const { start, end } = bounds(query, stamps)
  const from = query.kind === 'createdOn' ? query.from : instant(start)
  const to = query.kind === 'createdOn' ? query.to : instant(end)
  const width = end - start
  if (width <= 0n) throw new Error('A report requires a positive interval')
  const bins = Array.from({ length: bucketCount }, (): TraceRow[] => [])
  const count = BigInt(bucketCount)
  stamps.forEach((stamp, i) => {
    // A matching creation time can have a start outside the search interval.
    // Keep it in period totals and group pivots, without clipping it into a bin.
    if (stamp < start || stamp >= end) outside++
    else bins[Number((stamp - start) * count / width)].push(rows[i])
  })
  // Round boundaries up to the first representable tick in each half-open
  // bucket. This agrees with floor-based assignment for non-divisible ranges.
  const boundary = (i: number) => instant(start + (width * BigInt(i) + count - 1n) / count)
  const buckets: Bucket[] = bins.map((bin, i) => ({
    from: i === 0 ? from : boundary(i),
    to: i === bucketCount - 1 ? to : boundary(i + 1),
    ...stats(bin, partial)
  }))
  return { from, to, outside, buckets }
}

// Only mergeEvidence's normalized search snapshot is admissible. Preserve the
// original search order in each pivot. Expanded context never enters a report.
export function report(snapshot: Evidence, query: Search, partial: boolean) {
  if (snapshot.readKind !== 'search') throw new Error('A report requires a search snapshot')
  partial = partial || !['complete', 'empty'].includes(snapshot.retrievalState) || snapshot.warnings.includes('source_changed')
  const rows = [...new Map(snapshot.rows.map(row => [row.traceLogId, row])).values()]
  const byType = new Map<string, TraceRow[]>()
  let fallback = 0
  const stamps = rows.map(row => {
    const key = JSON.stringify([row.typeName, row.pluginStepId, row.mode, row.message, row.primaryTable])
    const group = byType.get(key)
    if (group) group.push(row)
    else byType.set(key, [row])
    if (row.executionStart === null) fallback++
    return ticks(row.executionStart ?? row.createdOn)
  })
  const groups: Group[] = Array.from(byType, ([key, members]) => {
    const { typeName, pluginStepId, mode, message, primaryTable } = members[0]
    return { key, typeName, pluginStepId, mode, message, primaryTable, rows: members, ...stats(members, partial) }
  })
  groups.sort((a, b) => (b.sumMs ?? -1) - (a.sumMs ?? -1) || b.executions - a.executions ||
    (a.key === b.key ? 0 : a.key < b.key ? -1 : 1))
  return { ...trend(query, rows, stamps, partial), partial, fallback, totals: stats(rows, partial), groups }
}
