export type TraceRow = {
  traceLogId: string
  correlationId: string | null
  requestId: string | null
  createdOn: string
  depth: number | null
  mode: 'synchronous' | 'asynchronous' | 'unknown'
  operationType: 'plugin' | 'workflowActivity' | 'unknown'
  typeName: string | null
  pluginStepId: string | null
  message: string | null
  primaryTable: string | null
  executionStart: string | null
  executionDurationMs: number | null
  hasException: boolean | null
}

export type Evidence = {
  generation: string
  requestRevision: number
  readRef: string
  readKind: 'search' | 'investigation'
  observedAt: string
  rows: TraceRow[]
  retrievedCount: number
  retrievalState: 'empty' | 'loading' | 'partial' | 'complete'
  exceptionState: 'pending' | 'partial' | 'complete' | 'unavailable'
  captureCoverage: 'unknown'
  nextCursor: string | null
  warnings: string[]
}

type Update = Pick<TraceRow, 'traceLogId' | 'hasException'>
type Page = Evidence & { exceptionUpdates: Update[] }
const pageKeys = ['generation', 'requestRevision', 'readRef', 'readKind', 'observedAt', 'rows',
  'exceptionUpdates', 'retrievedCount', 'retrievalState', 'exceptionState', 'captureCoverage',
  'nextCursor', 'warnings'] as const
const rowKeys = ['traceLogId', 'correlationId', 'requestId', 'createdOn', 'depth', 'mode', 'operationType',
  'typeName', 'pluginStepId', 'message', 'primaryTable', 'executionStart', 'executionDurationMs', 'hasException'] as const
const warnings = new Set(['read_interrupted', 'limit_reached', 'classification_incomplete', 'source_changed',
  'pinned_hit', 'timing_unavailable', 'capture_unknown'])

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid trace page')
}

export function closed(value: unknown, keys: readonly string[]) {
  check(value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)))
}

export const handle = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(value)
export const integer = (value: number, min: number) => Number.isInteger(value) && value >= min && value <= 2147483647
const flag = (value: unknown) => value === null || typeof value === 'boolean'
const label = (value: unknown, max: number) => value === null ||
  (typeof value === 'string' && value.length > 0 && value.length <= max && !/\p{Cc}/u.test(value))

export function utc(value: unknown) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?Z$/.test(value)) return false
  // Date.parse can silently roll invalid calendar days into the next month.
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19)
}

export function guid(value: unknown) {
  check(typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
    && value !== '00000000-0000-0000-0000-000000000000')
  return value.toLowerCase()
}

export function summary(row: TraceRow): TraceRow {
  closed(row, rowKeys)
  check(utc(row.createdOn) && (row.executionStart === null || utc(row.executionStart))
    && (row.depth === null || integer(row.depth, 1))
    && (row.executionDurationMs === null || integer(row.executionDurationMs, 0))
    && ['synchronous', 'asynchronous', 'unknown'].includes(row.mode)
    && ['plugin', 'workflowActivity', 'unknown'].includes(row.operationType)
    && label(row.typeName, 1024) && label(row.message, 256) && label(row.primaryTable, 256)
    && flag(row.hasException))
  return {
    ...row, traceLogId: guid(row.traceLogId),
    correlationId: row.correlationId === null ? null : guid(row.correlationId),
    requestId: row.requestId === null ? null : guid(row.requestId),
    pluginStepId: row.pluginStepId === null ? null : guid(row.pluginStepId)
  }
}

function pageFrom(body: unknown): Page {
  closed(body, pageKeys)
  const page = body as Page
  const { retrievalState, exceptionState, nextCursor, rows, exceptionUpdates, retrievedCount } = page
  check(handle(page.generation) && handle(page.readRef) && integer(page.requestRevision, 1)
    && utc(page.observedAt) && page.captureCoverage === 'unknown'
    && ['empty', 'loading', 'partial', 'complete'].includes(retrievalState)
    && ['pending', 'partial', 'complete', 'unavailable'].includes(exceptionState)
    && (nextCursor === null || handle(nextCursor))
    && Array.isArray(rows) && rows.length <= 250 && integer(retrievedCount, 0) && retrievedCount <= 10_000
    && Array.isArray(exceptionUpdates) && exceptionUpdates.length <= 250
    && Array.isArray(page.warnings) && page.warnings.length <= warnings.size
    && new Set(page.warnings).size === page.warnings.length && page.warnings.every(w => warnings.has(w)))
  if (retrievalState === 'empty') check(page.readKind === 'search' && retrievedCount === 0
    && exceptionState === 'complete' && nextCursor === null)
  if (retrievalState === 'complete') {
    check(retrievedCount > 0)
    if (exceptionState === 'complete' || exceptionState === 'unavailable') check(nextCursor === null)
  }
  if (retrievalState === 'loading' || exceptionState === 'pending') check(nextCursor !== null)
  if (retrievalState === 'partial' || exceptionState === 'partial' || exceptionState === 'unavailable')
    check(page.warnings.length > 0)
  return page
}

// The server can split a final set of negative observations across 250-update
// pages. Keep them private to this snapshot until classification is complete.
// Discard the cursor history and pending IDs with the in-memory read.
const continuations = new WeakMap<Evidence, { cursors: Set<string>, absences: Set<string>, hit?: string }>()

export function mergeEvidence(previous: Evidence | null, body: unknown, selected?: TraceRow): Evidence {
  const { exceptionUpdates, ...page } = pageFrom(body)
  check(page.readKind === (selected ? 'investigation' : 'search'))
  if (previous) {
    check(previous.nextCursor !== null && previous.readRef === page.readRef && previous.readKind === page.readKind
      && previous.generation === page.generation && previous.requestRevision === page.requestRevision)
    if (previous.retrievalState === 'complete') check(page.retrievalState === 'complete'
      && previous.retrievedCount === page.retrievedCount)
  }

  const priorState = previous && continuations.get(previous)
  const cursors = new Set(priorState?.cursors)
  if (page.nextCursor) {
    check(!cursors.has(page.nextCursor))
    cursors.add(page.nextCursor)
  }
  const rows = new Map(previous?.rows.map(row => [row.traceLogId, row]))
  const absences = new Set(priorState?.absences)
  for (const input of page.rows) {
    const row = summary(input)
    if (row.hasException === false) check(page.exceptionState === 'complete')
    const prior = rows.get(row.traceLogId)
    if (prior) check(rowKeys.every(key => prior[key] === row[key]))
    else rows.set(row.traceLogId, row)
  }
  check(rows.size === page.retrievedCount)
  const hit = selected && guid(selected.traceLogId)
  if (selected && hit) {
    if (priorState) check(priorState.hit === hit)
    const group = selected.correlationId === null ? null : guid(selected.correlationId)
    for (const row of rows.values())
      check(row.correlationId === group && (group !== null || row.traceLogId === hit))
    if (page.retrievalState === 'complete') check(rows.has(hit))
  }

  const changed = new Set<string>()
  for (const update of exceptionUpdates) {
    closed(update, ['traceLogId', 'hasException'])
    const id = guid(update.traceLogId)
    const row = rows.get(id)
    const value = update.hasException
    check(row && !changed.has(id) && flag(value) && (row.hasException === null || row.hasException === value))
    changed.add(id)
    if (value === false) {
      check(page.retrievalState === 'complete' && (page.exceptionState === 'complete' ||
        (page.exceptionState === 'pending' && exceptionUpdates.length === 250)))
      absences.add(id)
    } else {
      check(!absences.has(id))
      rows.set(id, { ...row, hasException: value })
    }
  }

  if (page.exceptionState === 'complete') {
    for (const id of absences) rows.set(id, { ...rows.get(id)!, hasException: false })
    for (const row of rows.values()) check(row.hasException !== null)
  }
  const result = { ...page, rows: [...rows.values()], warnings: [...page.warnings] }
  if (page.nextCursor) continuations.set(result, { cursors, absences, hit })
  return result
}
