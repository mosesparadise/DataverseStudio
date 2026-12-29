import { summary, type TraceRow } from './evidence.ts'
import { correlate, groupExecutions, intervalUnion, nativeRecord } from './reference.mjs'

export type AnalysisInput = {
  organizationId: string
  generation: string
  readRef: string
  version: number
  hitId: string
  complete: boolean
  rows: TraceRow[]
}

// This is a separate, trusted fixture input. Neither the API nor worker messages
// can assert calibration or supply parent claims on individual executions.
type Calibration = { uncertaintyMs: number, claims?: Record<string, string> }

export type Metrics = {
  count: number
  requests: number
  maxDepth: number | null
  startMs: number | null
  endMs: number | null
  spanMs: number | null
  timed: number
  longestMs: number | null
  exceptions: number | null
  knownExceptions: number
  unknownExceptions: number
}

export type Operation = {
  id: string
  requestId: string | null
  message: string
  entity: string
  mode: 'sync' | 'async' | 'unknown'
  depth: number | null
  startMs: number | null
  endMs: number | null
  durationMs: number | null
  status: 'unknown' | 'exception' | 'completed'
  conflict: boolean
  executions: string[]
  parentId: string | null
  candidates: string[]
  evidence: 'root' | 'inferred' | 'explicit' | 'unresolved'
  reasonKind: 'top' | 'inferred' | 'explicit' | 'conflict' | 'cycle' | 'partial' | 'uncorrelated' |
    'async' | 'missing' | 'uncertain' | 'ambiguous'
  reason: string
}

export type GraphEdge = {
  from: string
  to: string
  type: 'calls' | 'spawned_async'
  evidence: 'inferred' | 'explicit'
  reason: string
}

export type Graph = Pick<AnalysisInput, 'organizationId' | 'generation' | 'readRef' | 'version' | 'complete'> & {
  metrics: Metrics
  operations: Operation[]
  edges: GraphEdge[]
  order: string[]
  coveredMs: number | null
  gapMs: number | null
  sumMs: number | null
}

// Only the fields used by the adapter cross the untyped v4 boundary.
type Execution = {
  id: string
  startMs: number | null
  durationMs: number | null
  parentExecutionId: string | null
  source: string
}
type ReferenceGraph = {
  metrics: Metrics
  edges: GraphEdge[]
  operations: (Omit<Operation, 'executions'> & { executions: Execution[] })[]
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid trace investigation')
}

const handle = (value: unknown) => typeof value === 'string' && /^[\w-]{16,256}$/.test(value)
function association(value: string | null): string | null {
  if (value === null) return null
  check(typeof value === 'string')
  const id = value.trim().toLowerCase().replace(/^\{(.+)\}$/, '$1')
  return /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)
    && id !== '00000000-0000-0000-0000-000000000000' ? id : null
}

function requiredId(value: string) {
  const id = association(value)
  check(id)
  return id
}

function records(input: AnalysisInput) {
  check(input && typeof input === 'object' && !Array.isArray(input))
  const keys = ['organizationId', 'generation', 'readRef', 'version', 'hitId', 'complete', 'rows']
  check(Object.keys(input).length === keys.length && keys.every(key => Object.hasOwn(input, key)))
  check(handle(input.generation) && handle(input.readRef) && Number.isSafeInteger(input.version) && input.version > 0
    && typeof input.complete === 'boolean' && Array.isArray(input.rows) && input.rows.length > 0 && input.rows.length <= 10000)
  const organizationId = requiredId(input.organizationId)
  const rows = new Map<string, TraceRow>()
  for (const raw of input.rows) {
    check(raw && typeof raw === 'object' && !Array.isArray(raw))
    // Revalidate the complete closed projection inside the worker. The verified
    // organization is supplied once per investigation, never chosen by a row.
    const row = summary({
      ...raw,
      traceLogId: requiredId(raw.traceLogId),
      correlationId: association(raw.correlationId),
      requestId: association(raw.requestId),
      pluginStepId: association(raw.pluginStepId)
    })
    const previous = rows.get(row.traceLogId)
    if (previous) {
      for (const field of Object.keys(row) as (keyof TraceRow)[]) check(row[field] === previous[field])
    } else rows.set(row.traceLogId, row)
  }
  const hit = rows.get(requiredId(input.hitId))
  check(hit && (hit.correlationId !== null || rows.size === 1))
  for (const row of rows.values()) check(row.correlationId === hit.correlationId)
  return { organizationId, rows }
}

function native(row: TraceRow, organizationId: string): Execution {
  return nativeRecord({
    organizationid: organizationId,
    plugintracelogid: row.traceLogId,
    correlationid: row.correlationId,
    requestid: row.requestId,
    createdon: row.createdOn,
    typename: row.typeName,
    pluginstepid: row.pluginStepId,
    messagename: row.message,
    primaryentity: row.primaryTable,
    depth: row.depth,
    mode: row.mode === 'synchronous' ? 0 : row.mode === 'asynchronous' ? 1 : null,
    operationtype: row.operationType === 'plugin' ? 1 : row.operationType === 'workflowActivity' ? 2 : null,
    performanceexecutionstarttime: row.executionStart,
    performanceexecutionduration: row.executionDurationMs,
    hasexception: row.hasException
  }, organizationId)
}

export function analyze(input: AnalysisInput, calibration?: Calibration): Graph {
  const { organizationId, rows } = records(input)
  const { generation, readRef, version, complete } = input
  if (calibration) check(Number.isFinite(calibration.uncertaintyMs) && calibration.uncertaintyMs >= 0)
  const source = Array.from(rows.values(), row => native(row, organizationId))
  const groups: { executions: Execution[] }[] = groupExecutions(source, {
    live: !calibration, synthetic: false, complete, uncertaintyMs: calibration?.uncertaintyMs ?? null
  })
  check(groups.length === 1 && groups[0].executions.length === rows.size)
  const executions = groups[0].executions
  if (calibration?.claims && complete) {
    const byId = new Map(executions.map(ex => [ex.id, ex]))
    for (const [child, parent] of Object.entries(calibration.claims)) {
      const execution = byId.get(requiredId(child))
      check(execution && execution.parentExecutionId === null)
      execution.source = 'enhanced'
      execution.parentExecutionId = requiredId(parent)
    }
  }
  const graph: ReferenceGraph = correlate(groups[0])
  check((complete && calibration) || graph.edges.length === 0)
  // Keep identity and topology only. The client joins IDs to its own validated
  // snapshot. Filtering a display never narrows the evidence used to infer links.
  const operations = graph.operations.map(op => ({ ...op, executions: op.executions.map(ex => ex.id) }))
  const intervals: [number, number][] = []
  let sumMs: number | null = null
  for (const { startMs, durationMs } of executions) {
    if (durationMs === null) continue
    sumMs = (sumMs ?? 0) + durationMs
    if (startMs !== null) intervals.push([startMs, startMs + durationMs])
  }
  const coveredMs: number | null = intervals.length ? intervalUnion(intervals) : null
  const gapMs = coveredMs === null || graph.metrics.spanMs === null ? null : graph.metrics.spanMs - coveredMs
  return {
    organizationId, generation, readRef, version, complete, operations,
    edges: graph.edges, metrics: graph.metrics, order: executions.map(ex => ex.id), coveredMs, gapMs, sumMs
  }
}
