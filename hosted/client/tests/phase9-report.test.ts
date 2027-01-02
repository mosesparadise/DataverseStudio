// T45 midnight-invoice. The search has 24 hits, 22 measured durations and
// 5 exceptions. An execution at the exclusive end stays in the population,
// outside all 16 bins. Unknown outcomes cannot become negatives, partial
// populations cannot yield percentiles, and expanded parents cannot join a pivot.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareInvestigations } from '../src/comparison.ts'
import { mergeEvidence, type Evidence, type TraceRow } from '../src/evidence.ts'
import { report } from '../src/report.ts'

const id = (n: number) => 'c0900000-1000-4000-8000-' + String(n).padStart(12, '0')
const stamp = (tick: number) => tick < 16
  ? '2026-12-31T23:59:59.' + (9999984 + tick) + 'Z'
  : '2027-01-01T00:00:00.' + String(tick - 16).padStart(7, '0') + 'Z'
const query = { kind: 'createdOn', from: stamp(0), to: stamp(33) } as const
const a = id(101), b = id(102)

function hit(n: number, tick: number, ms: number | null, correlationId: string | null): TraceRow {
  const post = n >= 20
  return {
    traceLogId: id(n), correlationId, requestId: correlationId ? id((post ? 300 : 200) + (correlationId === a ? 1 : 2)) : null,
    createdOn: stamp(Math.max(0, Math.min(32, tick))), executionStart: n === 23 ? null : stamp(tick),
    executionDurationMs: ms, depth: 2, mode: post ? 'asynchronous' : 'synchronous',
    operationType: post ? 'workflowActivity' : 'plugin', typeName: post ? 'Invoice.Post' : 'Invoice.Validate',
    pluginStepId: post ? id(402) : id(401), message: post ? 'Create' : 'Update', primaryTable: 'invoice',
    hasException: [0, 2, 19, 20, 23].includes(n)
  }
}

// Durations by correlation for Validate are 0..9 and 10..18 plus 990.
// Post adds 19, 20 and two missing timings. The isolated hit uses creation time.
const hits = [
  hit(0, 0, 9, a), hit(1, 2, 10, b), hit(2, 3, 8, a), hit(3, 4, 11, b),
  hit(4, 5, 7, a), hit(5, 7, 12, b), hit(6, 9, 6, a), hit(7, 11, 13, b),
  hit(8, 13, 5, a), hit(9, 15, 14, b), hit(10, 16, 4, a), hit(11, 17, 15, b),
  hit(12, 19, 3, a), hit(13, 21, 16, b), hit(14, 23, 2, a), hit(15, 25, 17, b),
  hit(16, 27, 1, a), hit(17, 29, 18, b), hit(18, 31, 0, a), hit(19, 32, 990, b),
  hit(20, 6, 19, a), hit(21, -1, 20, a), hit(22, 33, null, b), hit(23, 16, null, null)
]

function page(rows: TraceRow[]) {
  return {
    generation: 'midnight_invoice_scope', requestRevision: 1, readRef: 'midnight_invoice_search',
    readKind: 'search', observedAt: stamp(50), rows, retrievedCount: rows.length, retrievalState: 'complete',
    exceptionState: 'complete', captureCoverage: 'unknown', nextCursor: null, warnings: [], exceptionUpdates: []
  } satisfies Evidence & { exceptionUpdates: [] }
}

test('T45 midnight-invoice reconciles 16 uneven buckets through exception classification', () => {
  const pending = mergeEvidence(null, {
    ...page(hits.map(row => ({ ...row, hasException: row.hasException || null }))),
    exceptionState: 'pending', nextCursor: 'midnight_invoice_classification'
  })
  const before = report(pending, query, false)
  assert.deepEqual(before.totals, {
    executions: 24, requests: 4, correlations: 2, isolated: 1,
    knownExceptions: 5, unknownExceptions: 19, affectedCorrelations: 2, exceptions: null,
    timed: 22, sumMs: 1200, longestMs: 990, medianMs: 10, p95Ms: 20
  })
  const classified = mergeEvidence(pending, {
    ...page([]), retrievedCount: 24,
    exceptionUpdates: hits.filter(row => !row.hasException).map(({ traceLogId }) => ({ traceLogId, hasException: false }))
  })
  const after = report(classified, query, false)
  assert.deepEqual(after.totals, { ...before.totals, exceptions: 5, unknownExceptions: 0 })
  assert.deepEqual(report(pending, query, false), before)
  assert.deepEqual([after.outside, after.fallback], [2, 1])
  const boundaries = [0, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31, 33].map(stamp)
  assert.deepEqual(after.buckets.map(bin => bin.from), boundaries.slice(0, -1))
  assert.deepEqual(after.buckets.map(bin => bin.to), boundaries.slice(1))
  assert.deepEqual(after.buckets.map(bin => bin.executions), [2, 2, 2, 1, 1, 1, 1, 3, 1, 1, 1, 1, 1, 1, 1, 2])
  assert.deepEqual(after.buckets.map(bin => bin.sumMs), [19, 19, 26, 12, 6, 13, 5, 18, 15, 3, 16, 2, 17, 1, 18, 990])
  assert.deepEqual(after.buckets.map(bin => bin.exceptions), [1, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1])
})

test('T45 midnight-invoice sample thresholds apply independently to each report population', () => {
  const search = mergeEvidence(null, page(hits))
  const full = report(search, query, false)
  assert.deepEqual(full.groups.map(g => [g.typeName, g.executions, g.timed, g.sumMs, g.medianMs, g.p95Ms]), [
    ['Invoice.Validate', 20, 20, 1161, 9, 18], ['Invoice.Post', 4, 2, 39, 19, null]
  ])
  const fewer = report(mergeEvidence(null, page(hits.map((row, i) =>
    i === 19 ? { ...row, executionDurationMs: null } : row))), query, false)
  assert.deepEqual([fewer.groups[0].executions, fewer.groups[0].timed, fewer.groups[0].p95Ms], [20, 19, null])
  assert.deepEqual([fewer.totals.timed, fewer.totals.p95Ms], [21, 19])
  const partial = report({ ...search, warnings: ['source_changed'] }, query, false)
  for (const stats of [partial.totals, ...partial.groups, ...partial.buckets])
    assert.deepEqual([stats.medianMs, stats.p95Ms, stats.exceptions], [null, null, null])
})

function expand(selected: TraceRow, n: number, ms: number) {
  const parent = { ...hit(n, -1, ms, selected.correlationId), typeName: 'Invoice.Entry', depth: 1, createdOn: stamp(-1) }
  const rows = [parent, ...hits.filter(row => row.correlationId === selected.correlationId)]
  return mergeEvidence(null, { ...page(rows), readKind: 'investigation', readRef: 'midnight_invoice_' + n }, selected)
}

test('T45 midnight-invoice comparison includes expanded parents while the original search pivot stays intact', () => {
  const search = mergeEvidence(null, page(hits))
  const original = report(search, query, false)
  const [first, second] = original.groups[0].rows
  const left = expand(first, 30, 4), right = expand(second, 31, 9)
  const comparison = compareInvestigations(left, right)
  assert.ok(comparison)
  assert.deepEqual([comparison.left.count, comparison.right.count], [13, 12])
  assert.deepEqual(comparison.types.map(t => [t.name, t.left.duration, t.right.duration, t.difference]), [
    ['Invoice.Entry', 4, 9, -5], ['Invoice.Post', 39, null, null], ['Invoice.Validate', 45, 1116, -1071]
  ])
  assert.equal(compareInvestigations(left, { ...right, generation: 'another_invoice_scope' }), null)
  assert.throws(() => report(left, query, false), /search snapshot/)
  const restored = report(search, query, false)
  assert.deepEqual(restored, original)
  assert.deepEqual(restored.groups[0].rows, hits.slice(0, 20))
  assert.deepEqual(restored.groups[1].rows, hits.slice(20))
})
