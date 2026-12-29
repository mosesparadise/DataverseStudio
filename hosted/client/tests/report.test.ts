import assert from 'node:assert/strict'
import { test } from 'node:test'
import { report } from '../src/report.ts'
import type { Evidence, TraceRow } from '../src/evidence.ts'

const id = (n: number) => 'ac715000-1234-4888-8888-' + String(n).padStart(12, '0')
const from = '2026-12-29T09:00:00Z'
const to = '2026-12-29T10:00:00Z'
const query = { kind: 'createdOn', from, to } as const
const exact = { kind: 'correlationId', id: id(800) } as const

function row(n: number, patch: Partial<TraceRow> = {}): TraceRow {
  return {
    traceLogId: id(n), correlationId: id(800), requestId: id(900 + n), createdOn: from,
    depth: 2, mode: 'synchronous', operationType: 'plugin', typeName: 'Catalog.NormalizeSku',
    pluginStepId: id(700), message: 'Update', primaryTable: 'product', executionStart: from,
    executionDurationMs: 20, hasException: false, ...patch
  }
}
const search = (rows: TraceRow[]): Evidence => ({
  generation: 'synthetic_alice_current', requestRevision: 1, readRef: 'synthetic_snapshot',
  readKind: 'search', observedAt: to, rows, retrievedCount: rows.length,
  retrievalState: rows.length ? 'complete' : 'empty', exceptionState: 'complete',
  captureCoverage: 'unknown', nextCursor: null, warnings: []
})

// Fixed v4 catalog timings in execution order. Sorted observations 12, 23 and 24
// give the nearest-rank median, p95 and maximum without averaging the midpoint.
const catalog = [12, 35, 58, 81, 24, 47, 70, 13, 36, 59, 82, 25, 48, 71, 14, 37, 60, 83, 26, 49, 72, 15, 38, 61]
  .map((executionDurationMs, i) => row(i, { executionDurationMs }))

test('C09 H15 a pivot retains exactly the 24 matching executions and the original search order', () => {
  const snapshot = search(structuredClone(catalog))
  const result = report(snapshot, { ...query, predicates: { classPrefix: 'Catalog.NormalizeSku' } }, false)
  assert.equal(result.groups.length, 1)
  for (const stats of [result.totals, result.groups[0], result.buckets[0]]) {
    assert.deepEqual([stats.executions, stats.requests, stats.correlations, stats.timed], [24, 24, 1, 24])
    assert.deepEqual([stats.medianMs, stats.p95Ms, stats.longestMs, stats.sumMs], [47, 82, 83, 1116])
  }
  assert.deepEqual(result.groups[0].rows, catalog)
  assert.deepEqual(snapshot, search(catalog))
  const investigation = { ...search([...catalog, row(99, { typeName: 'Catalog.ImportProducts' })]),
    readKind: 'investigation' as const }
  assert.throws(() => report(investigation, query, false))
  assert.equal(result.groups[0].rows.length, 24)
})

test('C09 uses valid duration count for the 20-sample threshold and keeps a measured zero', () => {
  const invalid = [null, NaN, Infinity, -1, 2147483648].map((executionDurationMs, i) => row(i + 100, { executionDurationMs }))
  const nineteen = report(search([...catalog.slice(0, 19), ...invalid]), query, false).groups[0]
  assert.deepEqual([nineteen.executions, nineteen.timed, nineteen.medianMs, nineteen.p95Ms], [24, 19, 47, null])
  assert.equal(report(search(catalog.slice(0, 20)), query, false).groups[0].p95Ms, 82)
  const zero = report(search([row(1, { executionDurationMs: 0, executionStart: null })]), query, false).totals
  assert.deepEqual([zero.timed, zero.medianMs, zero.p95Ms, zero.sumMs, zero.longestMs], [1, 0, null, 0, 0])
  const empty = report(search(invalid), query, false).totals
  assert.deepEqual([empty.timed, empty.medianMs, empty.p95Ms, empty.sumMs, empty.longestMs], [0, null, null, null, null])
})

test('H15 incomplete row reads withhold population percentiles at every level', () => {
  const snapshot = search(catalog)
  for (const result of [
    report(snapshot, query, true),
    report({ ...snapshot, retrievalState: 'partial', warnings: ['limit_reached'] }, query, false),
    report({ ...snapshot, retrievalState: 'loading' }, query, false),
    report({ ...snapshot, warnings: ['source_changed'] }, query, false)
  ]) {
    assert.ok(result.partial)
    for (const stats of [result.totals, result.groups[0], result.buckets[0]]) {
      assert.deepEqual([stats.timed, stats.sumMs, stats.longestMs], [24, 1116, 83])
      assert.deepEqual([stats.medianMs, stats.p95Ms, stats.exceptions], [null, null, null])
    }
  }
})

test('C07 C08 counts known positives and affected groups separately from unclassified and isolated rows', () => {
  const rows = [
    row(1, { executionDurationMs: 20, hasException: null }),
    row(2, { executionDurationMs: 200, requestId: id(901), hasException: true }),
    row(3, { executionDurationMs: 140, hasException: true }),
    row(4, { executionDurationMs: 30, hasException: true })
  ]
  const { totals, partial } = report({ ...search(rows), exceptionState: 'partial', warnings: ['classification_incomplete'] },
    exact, false)
  assert.equal(partial, false)
  assert.deepEqual(totals, {
    executions: 4, requests: 3, correlations: 1, isolated: 0, knownExceptions: 3, unknownExceptions: 1,
    exceptions: null, affectedCorrelations: 1, timed: 4, longestMs: 200, sumMs: 390, medianMs: 30, p95Ms: null
  })
  const isolated = row(5, { correlationId: null, requestId: null, hasException: true })
  const resolved = report(search([...rows.slice(1), row(1), isolated]), query, false).totals
  assert.deepEqual([resolved.exceptions, resolved.affectedCorrelations, resolved.requests, resolved.isolated], [4, 1, 3, 1])
})

test('REP-01 groups by exactly five dimensions and preserves distinct IDs despite matching metadata', () => {
  const rows = [
    row(1), row(2, { depth: 3 }), row(3, { typeName: 'Inventory.NormalizeSku' }),
    row(4, { pluginStepId: null }), row(5, { pluginStepId: id(701) }), row(6, { mode: 'asynchronous' }),
    row(7, { message: 'Create' }), row(8, { primaryTable: 'account' }), row(9, { typeName: null }),
    row(10, { message: 'x|y', primaryTable: 'z' }), row(11, { message: 'x', primaryTable: 'y|z' })
  ]
  const result = report(search([...rows, { ...rows[1] }]), query, false)
  assert.equal(result.totals.executions, rows.length)
  assert.equal(new Set(result.groups.map(group => group.key)).size, 10)
  assert.deepEqual(result.groups[0].rows, rows.slice(0, 2))
  assert.deepEqual(result.groups.slice(1).map(group => group.executions), Array(9).fill(1))
  assert.deepEqual(report(search(rows.toReversed()), query, false).groups.map(g => g.key), result.groups.map(g => g.key))
})

test('REP-01 16 half-open UTC buckets use starts first, never clamp outliers or add per-bucket distinct counts', () => {
  const bounds = { ...query, to: '2026-12-29T09:00:00.0000016Z' }
  const rows = Array.from({ length: 16 }, (_, n) => row(n, {
    executionStart: from.replace('Z', '.' + String(n).padStart(7, '0') + 'Z'), hasException: true
  }))
  rows.push(row(16, { executionStart: null, createdOn: from }), row(17, { executionStart: bounds.to }),
    row(18, { executionStart: '2026-12-29T08:59:59.9999999Z' }))
  const result = report(search(rows), bounds, false)
  assert.equal(result.buckets.length, 16)
  assert.deepEqual(result.buckets.map(b => b.executions), [2, ...Array(15).fill(1)])
  assert.equal(result.buckets[0].to, '2026-12-29T09:00:00.0000001Z')
  assert.equal(result.buckets.at(-1)?.to, bounds.to)
  assert.equal(result.buckets.reduce((n, b) => n + b.affectedCorrelations, 0), 16)
  assert.deepEqual([result.totals.executions, result.totals.affectedCorrelations, result.totals.correlations,
    result.fallback, result.outside], [19, 1, 1, 1, 2])
})

test('REP-01 exact-ID searches derive inclusive first and exclusive last bounds from effective timestamps', () => {
  const first = '2026-12-29T09:00:00.1234567Z'
  const last = '2026-12-29T09:14:59.9999999Z'
  const result = report(search([row(1, { executionStart: null, createdOn: last }), row(2, { executionStart: first })]),
    exact, false)
  assert.deepEqual([result.from, result.to, result.outside, result.fallback],
    [first, '2026-12-29T09:15:00.0009999Z', 0, 1])
  assert.equal(result.buckets[0].executions, 1)
  assert.equal(result.buckets.at(-1)?.executions, 1)
  for (const [n, bucket] of result.buckets.entries()) {
    assert.equal(bucket.from, n ? result.buckets[n - 1].to : result.from)
  }
  assert.equal(result.buckets.at(-1)?.to, result.to)
})

test('REP-01 an empty search has no group or fabricated timing', () => {
  const result = report(search([]), query, false)
  const noPeriod = report(search([]), exact, false)
  assert.deepEqual([noPeriod.from, noPeriod.to, noPeriod.buckets], ['', '', []])
  assert.equal(result.partial, false)
  assert.deepEqual(result.groups, [])
  assert.deepEqual(result.buckets.map(b => b.executions), Array(16).fill(0))
  assert.deepEqual([result.totals.executions, result.totals.medianMs, result.totals.sumMs], [0, null, null])
})
