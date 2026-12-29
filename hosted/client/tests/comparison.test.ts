import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareInvestigations } from '../src/comparison.ts'
import type { Evidence, TraceRow } from '../src/evidence.ts'

const id = (n: number) => 'a11ce000-1111-4222-8333-' + String(n).padStart(12, '0')
const instant = '2026-01-03T00:00:00Z'

function row(n: number, ms: number | null, patch: Partial<TraceRow> = {}): TraceRow {
  return {
    traceLogId: id(n), correlationId: id(n < 10 ? 100 : 200), requestId: id(n + 300),
    createdOn: instant, executionStart: instant, executionDurationMs: ms, depth: 1,
    mode: 'synchronous', operationType: 'plugin', typeName: 'Orders.Check', pluginStepId: null,
    message: 'Create', primaryTable: 'order', hasException: false, ...patch
  }
}

const expanded = (...rows: TraceRow[]): Evidence => ({
  generation: 'alice_current_scope', requestRevision: 1, readRef: 'investigation_ref',
  readKind: 'investigation', observedAt: instant, rows, retrievedCount: rows.length,
  retrievalState: 'complete', exceptionState: 'complete', captureCoverage: 'unknown',
  nextCursor: null, warnings: []
})

test('H14 sums overlapping durations by full type, identifies differing operations and preserves zero', () => {
  const a = expanded(row(1, 13), row(2, 12), row(3, 0, { typeName: 'Shipping.Check' }))
  const b = expanded(row(11, 8, { message: 'Update', depth: 2 }), row(12, 20, { typeName: 'Shipping.Check' }))
  const result = compareInvestigations(a, b)!
  assert.equal(result.left.count, 3)
  assert.equal(result.right.count, 2)
  assert.deepEqual(result.types.map(t => [t.name, t.left, t.right, t.difference]), [
    ['Orders.Check', { count: 2, duration: 25 }, { count: 1, duration: 8 }, 17],
    ['Shipping.Check', { count: 1, duration: 0 }, { count: 1, duration: 20 }, -20]
  ])
  assert.deepEqual(result.types[0].operations.map(o => [o.message, o.primaryTable, o.depth, o.left, o.right]), [
    ['Create', 'order', 1, 2, 0], ['Update', 'order', 2, 0, 1]
  ])
  assert.deepEqual(compareInvestigations(expanded(...a.rows.toReversed()), expanded(...b.rows.toReversed())), result)
  assert.equal(compareInvestigations(expanded(row(1, 0)), expanded(row(10, 0)))!.types[0].difference, 0)
})

test('H14 missing durations affect the relevant type only and unobserved types never become zero', () => {
  const a = expanded(row(1, 6), row(2, null), row(3, 26, { typeName: 'Other' }), row(4, 2, { typeName: null }))
  const b = expanded(row(11, 7), row(12, 6, { typeName: 'Other' }), row(13, 3, { typeName: null }),
    row(14, 5, { typeName: 'OneSide' }))
  const result = compareInvestigations(a, b)!
  assert.equal(result.left.timed, 3)
  assert.equal(result.types.find(t => t.name === 'Orders.Check')?.left.duration, null)
  assert.deepEqual(result.types.map(t => [t.name, t.difference]), [
    ['OneSide', null], ['Orders.Check', null], ['Other', 20], [null, null]
  ])
})

test('H14 a partial read on either side suppresses differences even when every duration is known', () => {
  const left = expanded(row(1, 10))
  const right = expanded(row(11, 5))
  for (const partial of [
    { retrievalState: 'partial', warnings: ['limit_reached'] },
    { retrievalState: 'loading', nextCursor: 'next_page_handle' },
    { exceptionState: 'partial', warnings: ['classification_incomplete'] },
    { exceptionState: 'unavailable', warnings: ['classification_incomplete'] },
    { warnings: ['source_changed'] }
  ] satisfies Partial<Evidence>[]) {
    const a = compareInvestigations({ ...left, ...partial }, right)!
    const b = compareInvestigations(left, { ...right, ...partial })!
    assert.ok(a.left.partial && !a.right.partial && b.right.partial && !b.left.partial)
    assert.equal(a.types[0].difference, null)
    assert.equal(b.types[0].difference, null)
  }
})

test('H14 records actual creation windows in UTC without dropping sub-millisecond precision', () => {
  const mid = instant.replace('Z', '.0000004Z')
  const last = instant.replace('Z', '.0000005Z')
  const a = expanded(row(1, 4, { createdOn: mid }), row(2, 3, { createdOn: last }), row(3, 4))
  const b = expanded(row(10, 4, { createdOn: mid, executionStart: null }))
  const { left, right } = compareInvestigations(a, b)!
  assert.deepEqual([left.from, left.to, right.from, right.to], [instant, last, mid, mid])
})

test('H14 rejects cross-generation, mixed, repeated or unexpanded investigation inputs before disclosure', () => {
  const a = expanded(row(1, 3))
  const b = expanded(row(10, 7))
  for (const other of [
    a, expanded(), expanded(row(2, 4)), expanded(row(2, 4), row(10, 7)), expanded(row(10, 4), row(10, 4)),
    { ...b, readKind: 'search' }, { ...b, retrievedCount: 4 }, { ...b, generation: 'another_generation' },
    expanded(row(1, 3, { correlationId: id(200) }))
  ] satisfies Evidence[]) assert.equal(compareInvestigations(a, other), null)
})

test('H17 isolated executions use their trace IDs and cannot form one uncorrelated group', () => {
  const a = row(1, 6, { correlationId: null })
  const b = row(2, 6, { correlationId: null })
  const result = compareInvestigations(expanded(a), expanded(b))!
  assert.ok(result.left.isolated && result.right.isolated)
  assert.deepEqual([result.left.id, result.right.id], [id(1), id(2)])
  assert.equal(compareInvestigations(expanded(a, b), expanded(row(10, 8))), null)
})
