import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeEvidence, type TraceRow } from '../src/evidence.ts'
import { analyze, type AnalysisInput, type Graph } from '../src/graph.ts'

// T43 · Order reservation. The independent observation log gives UTC offsets
// in milliseconds. Two Update hits are peers. No caller was instrumented.
// Neither input order nor an uncalibrated clock can establish a caller.
const id = (n: number) => '95000000-0000-4000-8000-' + String(n).padStart(12, '0')
const epoch = Date.parse('2026-11-03T09:00:00.000Z')
const instant = (offset: number) => new Date(epoch + offset).toISOString()
const generation = 'order_reservation_session'
const readRef = 'order_reservation_investigation'
const [a, b, c, d, e, f] = [1, 2, 3, 4, 5, 6].map(id)
const [r1, r2, r3, r4] = [11, 12, 13, 14].map(id)

function step(traceLogId: string, typeName: string, requestId: string, message: string, primaryTable: string,
  depth: number, offset: number, executionDurationMs: number, hasException = false): TraceRow {
  return {
    traceLogId, correlationId: id(20), requestId, message, primaryTable, depth,
    typeName: 'Orders.' + typeName, pluginStepId: id(100 + offset), operationType: 'plugin',
    mode: traceLogId === f ? 'asynchronous' : 'synchronous', executionStart: instant(offset),
    executionDurationMs, createdOn: instant(offset + executionDurationMs), hasException
  }
}

const source = [
  step(a, 'Validate', r1, 'Create', 'salesorder', 1, 0, 180),
  step(b, 'Dispatch', r1, 'Create', 'salesorder', 1, 10, 130),
  step(c, 'Reserve', r2, 'Update', 'inventory', 2, 20, 80),
  step(d, 'Recalculate', r2, 'Update', 'inventory', 2, 102, 24),
  step(e, 'CheckQuantity', r3, 'Create', 'stockledger', 3, 50, 15, true),
  step(f, 'Notify', r4, 'Send', 'email', 1, 600, 60)
]

function input(rows = source, hitId = c, complete = true): AnalysisInput {
  return { organizationId: id(50), generation, readRef, version: 1, hitId, rows, complete }
}

function snapshot(rows: TraceRow[], selected?: TraceRow) {
  return mergeEvidence(null, {
    generation, requestRevision: 1, readRef: selected ? readRef : 'order_reservation_search',
    readKind: selected ? 'investigation' : 'search', observedAt: instant(1_000),
    rows, exceptionUpdates: [], retrievedCount: rows.length, retrievalState: 'complete',
    exceptionState: 'complete', captureCoverage: 'unknown', nextCursor: null, warnings: []
  }, selected)
}

function topology(graph: Graph) {
  return graph.operations.map(op => [
    op.requestId, op.message, op.entity, op.mode, op.depth, op.executions,
    op.evidence, op.reasonKind, op.parentId, op.candidates
  ])
}

test('T43 Order reservation preserves both original hits and reconciles the uncalibrated graph in either order', () => {
  const matches = snapshot([source[3], source[2]])
  const baseline = structuredClone(matches)
  for (const selected of matches.rows) {
    const expanded = snapshot([...source].reverse(), selected)
    const graph = analyze(input(expanded.rows, selected.traceLogId))
    assert.deepEqual(graph, analyze(input(source, selected.traceLogId)))
    assert.deepEqual(graph.order, [a, b, c, e, d, f])
    const hits = new Set(matches.rows.map(row => row.traceLogId))
    assert.deepEqual(graph.order.filter(key => hits.has(key)), [c, d])
    assert.deepEqual(graph.order.filter(key => !hits.has(key)), [a, b, e, f])
    assert.deepEqual(topology(graph), [
      [r1, 'Create', 'salesorder', 'sync', 1, [a, b], 'root', 'top', null, []],
      [r2, 'Update', 'inventory', 'sync', 2, [c, d], 'unresolved', 'ambiguous', null, [a, b]],
      [r3, 'Create', 'stockledger', 'sync', 3, [e], 'unresolved', 'ambiguous', null, [c, d]],
      [r4, 'Send', 'email', 'async', 1, [f], 'unresolved', 'async', null, []]
    ])
    assert.deepEqual(graph.edges, [])
    assert.deepEqual(graph.metrics, {
      count: 6, requests: 4, maxDepth: 3, timed: 6, longestMs: 180, startMs: epoch, endMs: epoch + 660,
      spanMs: 660, exceptions: 1, knownExceptions: 1, unknownExceptions: 0
    })
    // [0,180) and [600,660) form the union. Nested work overlaps.
    assert.deepEqual([graph.coveredMs, graph.gapMs, graph.sumMs], [240, 420, 489])
  }
  assert.deepEqual(matches, baseline)
})

test('T43 only a separate timing calibration can support one inferred edge and never resolves competing callers', () => {
  const calibration = { uncertaintyMs: 1 }
  const graph = analyze(input(), calibration)
  assert.deepEqual(graph, analyze(input([...source].reverse()), calibration))
  const [outer, update, ledger, queued] = graph.operations
  assert.deepEqual(outer.executions, [a, b])
  assert.deepEqual([update.reasonKind, update.parentId, update.candidates], ['ambiguous', null, [a, b]])
  assert.deepEqual([ledger.executions, ledger.evidence, ledger.parentId], [[e], 'inferred', c])
  assert.deepEqual([queued.reasonKind, queued.parentId], ['async', null])
  assert.deepEqual(graph.edges.map(edge => [edge.from, edge.to, edge.evidence, edge.type]),
    [[c, ledger.id, 'inferred', 'calls']])

  // Even a single enclosing candidate is insufficient without a calibrated clock.
  const onlyOne = input([source[0], source[2], source[4]])
  assert.deepEqual(analyze(onlyOne).operations.map(op => op.reasonKind), ['top', 'uncertain', 'uncertain'])
  assert.deepEqual(analyze(onlyOne).edges, [])
  assert.throws(() => analyze({ ...onlyOne, ...calibration }), /Invalid trace investigation/)
})

test('T43 interrupted expansion cannot turn missing siblings into confirmed callers', () => {
  const rows = [source[0], source[2], { ...source[4], hasException: null }]
  for (const calibration of [undefined, { uncertaintyMs: 1 }]) {
    const graph = analyze(input(rows, c, false), calibration)
    assert.deepEqual(graph, analyze(input([...rows].reverse(), c, false), calibration))
    assert.equal(graph.complete, false)
    assert.deepEqual(graph.order, [a, c, e])
    assert.deepEqual(graph.edges, [])
    assert.deepEqual(graph.operations.map(op => [op.evidence, op.reasonKind, op.parentId]), [
      ['unresolved', 'partial', null], ['unresolved', 'partial', null], ['unresolved', 'partial', null]
    ])
    assert.equal(graph.metrics.exceptions, null)
    assert.equal(graph.metrics.unknownExceptions, 1)
  }
  assert.throws(() => snapshot([source[0], source[3], source[4]], source[2]),
    /Invalid trace page/)
})

test('T43 missing and invalid association IDs isolate unrelated executions without merging their request groups', () => {
  for (const invalid of [null, 'malformed', '00000000-0000-0000-0000-000000000000']) {
    const rows = [source[2], source[3]].map(row => ({ ...row, correlationId: invalid }))
    for (const row of rows) {
      const isolated = analyze(input([row], row.traceLogId))
      assert.deepEqual(isolated.order, [row.traceLogId])
      assert.equal(isolated.operations[0].reasonKind, 'uncorrelated')
      assert.deepEqual(isolated.edges, [])
    }
    assert.throws(() => analyze(input(rows)), /Invalid trace investigation/)
    const peers = [source[2], source[3]].map(row => ({ ...row, requestId: invalid }))
    const graph = analyze(input(peers))
    assert.deepEqual(graph, analyze(input([...peers].reverse())))
    assert.deepEqual(graph.operations.map(op => [op.requestId, op.executions, op.reasonKind]),
      [[null, [c], 'missing'], [null, [d], 'missing']])
    assert.equal(graph.metrics.requests, 0)
    assert.deepEqual(graph.edges, [])
  }
})
