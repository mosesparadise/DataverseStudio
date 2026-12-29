import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { mergeEvidence, type Evidence, type TraceRow } from '../src/evidence.ts'

const id = (n: number) => 'aba12345-1111-4222-8333-' + String(n).padStart(12, '0')
const instant = '2026-12-29T09:00:00.1234567Z'
const cursor = 'opaque_continuation_001'
const row = (n: number): TraceRow => ({
  traceLogId: id(n), correlationId: id(800), requestId: id(900), createdOn: instant, depth: 1,
  mode: 'synchronous', operationType: 'plugin', typeName: 'Stock.Check', pluginStepId: null,
  message: 'Update', primaryTable: 'account', executionStart: null, executionDurationMs: 0, hasException: null
})
const page = {
  generation: 'generation_for_alice', requestRevision: 1, readRef: 'search_read_reference',
  readKind: 'search', observedAt: instant, rows: [row(1)], exceptionUpdates: [],
  retrievedCount: 1, retrievalState: 'loading', exceptionState: 'pending',
  captureCoverage: 'unknown', nextCursor: cursor, warnings: []
}
const ready = { ...page, retrievalState: 'complete' }
const complete = { ...ready, rows: [], exceptionState: 'complete', nextCursor: null }
const update = (n: number, hasException: boolean | null) => ({ traceLogId: id(n), hasException })
const reject = (body: unknown, previous: Evidence | null = null, selected?: TraceRow) =>
  assert.throws(() => mergeEvidence(previous, body, selected), { message: 'Invalid trace page' })

test('the hosted contract examples preserve the pinned hit and apply the final classifier update', () => {
  const file = new URL('../../../specs/001-trace-explorer/contracts/examples/success.json', import.meta.url)
  const cases: { name: string, response: unknown }[] = JSON.parse(readFileSync(file, 'utf8'))
  const get = (name: string) => cases.find(example => example.name === name)?.response
  const hit = mergeEvidence(null, get('one matching row')).rows[0]
  const partial = mergeEvidence(null, get('pinned child after interruption'), hit)
  const full = mergeEvidence(partial, get('resumed investigation with duplicate child merged'), hit)
  assert.equal(full.rows.length, 4)
  assert.equal(full.rows.filter(r => r.traceLogId === hit.traceLogId).length, 1)
  const pending = mergeEvidence(null, get('metadata ready with exception classification pending'))
  assert.equal(mergeEvidence(pending, get('classification without extra execution')).rows[0].hasException, true)
})

test('H06 deduplicates overlap without merging distinct executions or mutating previous evidence', () => {
  const first = mergeEvidence(null, page)
  const next = mergeEvidence(first, {
    ...ready, rows: [{ ...row(1), traceLogId: id(1).toUpperCase() }, row(2)],
    retrievedCount: 2, nextCursor: 'opaque_continuation_002'
  })
  assert.equal(next.retrievedCount, 2)
  assert.deepEqual(next.rows, [row(1), row(2)])
  assert.equal(next.rows[0].createdOn, instant)
  assert.equal(next.rows[0].executionDurationMs, 0)
  assert.deepEqual(first.rows, [row(1)])
  assert.ok(!('exceptionUpdates' in next))
  reject({ ...ready, rows: [{ ...row(1), depth: 3 }], nextCursor: 'opaque_continuation_002' }, first)
  reject({ ...ready, rows: [row(1), row(1)], retrievedCount: 2, nextCursor: 'opaque_continuation_002' }, first)
  reject({ ...ready, rows: [row(3)], retrievedCount: 3 }, next)
})

test('H02 rejects stale continuations and a change of read kind', () => {
  const previous = mergeEvidence(null, page)
  for (const change of [{ generation: 'another_session_generation' }, { readRef: 'another_read_reference' },
    { requestRevision: 2 }, { readKind: 'investigation' }])
    reject({ ...ready, nextCursor: 'opaque_continuation_002', ...change }, previous)
  const empty = mergeEvidence(null, { ...complete, retrievalState: 'empty', retrievedCount: 0 })
  assert.deepEqual(empty.rows, [])
  reject(page, empty)
})

test('repeating a continuation cannot cause automatic paging to loop', () => {
  const first = mergeEvidence(null, page)
  reject(page, first)
  const next = mergeEvidence(first, { ...page, nextCursor: 'opaque_continuation_002' })
  reject(page, next)
})

test('H05 keeps request search groups separate, rejects wrong correlations and requires the final hit', () => {
  const other = { ...row(2), correlationId: id(801) }
  const search = mergeEvidence(null, { ...ready, rows: [row(1), other], retrievedCount: 2 })
  const hit = search.rows[0]
  const expansion = { ...ready, readRef: 'expanded_reference', readKind: 'investigation' }
  reject(expansion)
  reject(ready, null, hit)
  reject({ ...expansion, rows: [hit, other], retrievedCount: 2 }, null, hit)
  reject({ ...expansion, rows: [row(2)] }, null, hit)
  const partial = mergeEvidence(null, { ...expansion, rows: [row(2)], retrievalState: 'partial',
    warnings: ['pinned_hit', 'limit_reached'] }, hit)
  assert.deepEqual(partial.rows, [row(2)])
  assert.equal(partial.retrievedCount, 1)
  const next = { ...expansion, retrievedCount: 2, nextCursor: 'opaque_continuation_002' }
  reject(next, partial, row(2))
  const resumed = mergeEvidence(partial, next, hit)
  assert.deepEqual(resumed.rows, [row(2), hit])
  assert.deepEqual(search.rows, [hit, other])
})

test('an isolated hit cannot expand by request, change group or borrow another isolated trace', () => {
  const hit = { ...row(1), correlationId: null }
  const isolated = { ...ready, readKind: 'investigation', rows: [hit] }
  assert.deepEqual(mergeEvidence(null, isolated, hit).rows, [hit])
  reject({ ...isolated, rows: [row(1)] }, null, hit)
  reject({ ...isolated, rows: [hit, { ...hit, traceLogId: id(2) }], retrievedCount: 2 }, null, hit)
  reject({ ...isolated, rows: [hit] }, null, row(1))
  reject({ ...complete, retrievalState: 'empty', readKind: 'investigation', retrievedCount: 0 }, null, hit)
})

test('classification can only change known IDs in this read and absence needs explicit proof', () => {
  const first = mergeEvidence(null, { ...ready, rows: [row(1), row(2)], retrievedCount: 2 })
  const classifier = { ...ready, rows: [], retrievedCount: 2, nextCursor: 'opaque_continuation_002' }
  const positive = mergeEvidence(first, { ...classifier, exceptionUpdates: [update(1, true)] })
  const failed = mergeEvidence(positive, { ...classifier, exceptionState: 'partial',
    warnings: ['classification_incomplete'], nextCursor: null })
  assert.deepEqual(failed.rows.map(r => r.hasException), [true, null])
  const last = { ...complete, retrievedCount: 2 }
  reject(last, positive)
  reject({ ...last, exceptionUpdates: [update(3, true)] }, positive)
  reject({ ...last, exceptionUpdates: [update(2, true), update(2, false)] }, positive)
  reject({ ...classifier, nextCursor: 'opaque_continuation_003', exceptionUpdates: [update(2, false)] }, positive)
  reject({ ...last, exceptionUpdates: [update(1, false), update(2, false)] }, positive)
  const final = mergeEvidence(positive, { ...last, exceptionUpdates: [update(2, false)] })
  assert.deepEqual(final.rows.map(r => r.hasException), [true, false])
  assert.deepEqual(first.rows.map(r => r.hasException), [null, null])
})

test('multi-page negative updates remain unknown through the last pending batch', () => {
  const summaries = Array.from({ length: 250 }, (_, i) => row(i + 1))
  const first = mergeEvidence(null, { ...page, rows: summaries, retrievedCount: 250 })
  const second = mergeEvidence(first, { ...ready, rows: [row(251)], retrievedCount: 251,
    nextCursor: 'opaque_continuation_002' })
  const pending = mergeEvidence(second, { ...ready, rows: [], retrievedCount: 251,
    nextCursor: 'opaque_continuation_003', exceptionUpdates: summaries.map((_, i) => update(i + 1, false)) })
  assert.ok(pending.rows.every(r => r.hasException === null))
  const last = { ...complete, retrievedCount: 251, exceptionUpdates: [update(251, false)] }
  reject(last, second)
  const final = mergeEvidence(pending, last)
  assert.ok(final.rows.every(r => r.hasException === false))
  assert.ok(pending.rows.every(r => r.hasException === null))
})

test('a direct source predicate can prove absence while summary retrieval is still partial', () => {
  const filtered = { ...page, rows: [{ ...row(1), hasException: false }], exceptionState: 'complete',
    retrievalState: 'partial', warnings: ['limit_reached'] }
  assert.equal(mergeEvidence(null, filtered).rows[0].hasException, false)
  reject({ ...filtered, exceptionState: 'partial' })
  reject({ ...filtered, warnings: [] })
})

test('reject extra page, summary or classifier fields, malformed metadata and missing fields', () => {
  for (const body of [null, [], {}, { ...page, messageBlock: 'private' }, { ...page, warnings: ['private'] },
    { ...page, nextCursor: 'https://private.invalid/' }, { ...page, nextCursor: null }, { ...page, requestRevision: 0 },
    { ...page, captureCoverage: 'complete' }, { ...page, rows: Array(251).fill(row(1)) },
    { ...page, observedAt: '2026-02-30T12:00:00Z' }, { ...page, retrievalState: 'empty' },
    { ...page, exceptionState: 'complete' }, { ...page, readKind: 'detail' }]) reject(body)
  for (const change of [{ exceptionDetails: 'private' }, { pluginStepId: 1 }, { mode: 'private' }, { depth: 0 },
    { traceLogId: '00000000-0000-0000-0000-000000000000' }, { typeName: 'a'.repeat(1025) },
    { createdOn: '2026-12-29T10:00:00+00:00' }, { operationType: 'step' }, { message: 'private\ntext' },
    { hasException: 0 }, { executionDurationMs: -1 }, { requestId: {} }, { primaryTable: undefined }])
    reject({ ...page, rows: [{ ...row(1), ...change }] })
  const { message, ...missing } = row(1)
  reject({ ...page, rows: [missing] })
  const initial = mergeEvidence(null, ready)
  reject({ ...complete, exceptionUpdates: [{ ...update(1, true), detail: 'private' }] }, initial)
  reject({ ...complete, exceptionUpdates: [{ traceLogId: id(1), hasException: 'private' }] }, initial)
})
