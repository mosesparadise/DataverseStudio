import type { Evidence, TraceRow } from './evidence.ts'

type Side = 'left' | 'right'
type Work = { count: number, duration: number | null }
type Operation = Pick<TraceRow, 'message' | 'primaryTable' | 'depth' | 'mode' | 'operationType'> & Record<Side, number>
type Bucket = Record<Side, Work> & { operations: Map<string, Operation> }

// Retain all seven Dataverse fractional digits when finding creation bounds.
const order = (utc: string) => utc.slice(0, 19) + utc.slice(20, -1).padEnd(7, '0')

function scope(read: Evidence, seen: Set<string>) {
  const first = read.rows[0]
  if (!first || read.readKind !== 'investigation' || read.retrievedCount !== read.rows.length) return null
  const isolated = first.correlationId === null
  if (isolated && read.rows.length !== 1) return null
  let from = first.createdOn, to = from, timed = 0
  for (const row of read.rows) {
    if (row.correlationId !== first.correlationId || seen.has(row.traceLogId)) return null
    seen.add(row.traceLogId)
    if (order(row.createdOn) < order(from)) from = row.createdOn
    if (order(row.createdOn) > order(to)) to = row.createdOn
    if (row.executionDurationMs !== null) timed++
  }
  return {
    id: first.correlationId ?? first.traceLogId, isolated, from, to, count: read.rows.length, timed,
    partial: read.retrievalState !== 'complete' || read.exceptionState !== 'complete' ||
      read.nextCursor !== null || read.warnings.includes('source_changed'),
    retrieval: read.retrievalState, exceptions: read.exceptionState
  }
}

function collect(buckets: Map<string | null, Bucket>, side: Side, rows: TraceRow[]) {
  for (const row of rows) {
    const { typeName, executionDurationMs, message, primaryTable, depth, mode, operationType } = row
    let bucket = buckets.get(typeName)
    if (!bucket) {
      bucket = { left: { count: 0, duration: null }, right: { count: 0, duration: null }, operations: new Map() }
      buckets.set(typeName, bucket)
    }
    const work = bucket[side]
    if (work.count === 0) work.duration = executionDurationMs
    else if (work.duration !== null && executionDurationMs !== null) work.duration += executionDurationMs
    else work.duration = null
    work.count++

    // Count executions in each recorded operation context. Request IDs are
    // specific to a single investigation and cannot align separate samples.
    const key = JSON.stringify([message, primaryTable, depth, mode, operationType])
    const operation = bucket.operations.get(key) ??
      { message, primaryTable, depth, mode, operationType, left: 0, right: 0 }
    operation[side]++
    bucket.operations.set(key, operation)
  }
}

const sortKeys = (a: string | null, b: string | null) => a === b ? 0 : a === null ? 1 : b === null || a < b ? -1 : 1

// A hosted generation binds one verified operator, organization and profile.
// Both reads come from mergeEvidence after fresh resolution and expansion.
export function compareInvestigations(a: Evidence, b: Evidence) {
  if (!a.generation || a.generation !== b.generation) return null
  const seen = new Set<string>()
  const left = scope(a, seen)
  const right = scope(b, seen)
  if (!left || !right || (left.id === right.id && left.isolated === right.isolated)) return null

  const buckets = new Map<string | null, Bucket>()
  collect(buckets, 'left', a.rows)
  collect(buckets, 'right', b.rows)
  const types = [...buckets.keys()].sort(sortKeys).map(name => {
    const bucket = buckets.get(name)!
    const operations = [...bucket.operations.keys()].sort().map(key => bucket.operations.get(key)!)
    const x = bucket.left.duration, y = bucket.right.duration
    const difference = left.partial || right.partial || name === null || x === null || y === null ? null : x - y
    return { name, left: bucket.left, right: bucket.right, difference, operations }
  })
  return { left, right, types }
}

export type InvestigationComparison = NonNullable<ReturnType<typeof compareInvestigations>>
