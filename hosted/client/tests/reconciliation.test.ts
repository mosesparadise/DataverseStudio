import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createContext, runInContext } from 'node:vm'
import type { Evidence, TraceRow } from '../src/evidence.ts'
import { report, type Stats } from '../src/report.ts'

// Only the synthetic raw rows come from the v4 engine. Python independently
// computes expected measures from the frozen phase 0 contract and source rows.
type Reference = {
  totals: Stats, groups: Record<string, Stats>, buckets: Record<string, Stats>,
  fallback: number, outside: number
}
const expected: Record<'stock' | 'catalog' | 'sparse', Reference> &
  Record<'empty' | 'nineteen' | 'twenty' | 'unresolved' | 'partial', Stats> = JSON.parse(readFileSync(
    new URL('../../../specs/001-trace-explorer/phase-5/expected.json', import.meta.url), 'utf8'))

type Raw = {
  demoTitle: string, plugintracelogid: string, correlationid: string | null, requestid: string | null,
  typename: string, pluginstepid: string, messagename: string, primaryentity: string, mode: number,
  operationtype: number, depth: number, createdon: string, performanceexecutionstarttime: string | null,
  performanceexecutionduration: number | null, hasexception: boolean
}
const v4 = createContext({})
runInContext(readFileSync(new URL('../../../v4/src/engine.js', import.meta.url), 'utf8'), v4)
const anchor = '2026-12-29T10:42:00.000Z'
const raw: Raw[] = structuredClone(v4.StudioEngine.demo('uat', Date.parse(anchor)))
function rows(title: string): TraceRow[] {
  return raw.filter(row => row.demoTitle === title).map<TraceRow>(row => ({
    traceLogId: row.plugintracelogid, correlationId: row.correlationid, requestId: row.requestid,
    typeName: row.typename, pluginStepId: row.pluginstepid, message: row.messagename,
    primaryTable: row.primaryentity, mode: row.mode ? 'asynchronous' : 'synchronous',
    operationType: row.operationtype === 1 ? 'plugin' : 'workflowActivity', depth: row.depth,
    createdOn: row.createdon, executionStart: row.performanceexecutionstarttime,
    executionDurationMs: row.performanceexecutionduration, hasException: row.hasexception
  })).sort((a, b) => Date.parse(a.executionStart ?? a.createdOn) - Date.parse(b.executionStart ?? b.createdOn))
}

const catalog = rows('Product catalog import')
const sku = catalog.filter(row => row.typeName === 'Catalog.NormalizeSku')
const stock = rows('Stock reservation')
const catalogStart = '2026-12-29T10:25:00.000Z'

function snapshot(rows: TraceRow[], partial = false): Evidence {
  const unknown = rows.some(row => row.hasException === null)
  return {
    rows, readKind: 'search', readRef: 'synthetic_reporting_search', requestRevision: 1,
    generation: 'synthetic_reporting_generation', observedAt: anchor, nextCursor: null,
    retrievedCount: rows.length, retrievalState: partial ? 'partial' : 'complete',
    captureCoverage: 'unknown', exceptionState: unknown ? 'partial' : 'complete',
    warnings: unknown ? ['classification_incomplete'] : partial ? ['limit_reached'] : []
  }
}

function measures(stats: Stats) {
  const names = Object.keys(expected.empty) as (keyof Stats)[]
  return Object.fromEntries(names.map(name => [name, stats[name]]))
}

function reconcile(rows: TraceRow[], from: string, intervalMs: number, reference: Reference) {
  const start = Date.parse(from)
  const to = new Date(start + intervalMs * 16).toISOString()
  const data = snapshot(rows)
  const result = report(data, { kind: 'createdOn', from, to }, false)
  assert.deepEqual(result.totals, reference.totals)
  assert.equal(result.outside, reference.outside)
  assert.equal(result.fallback, reference.fallback)
  assert.equal(result.groups.length, Object.keys(reference.groups).length)
  assert.deepEqual(Object.fromEntries(result.groups.map(group => [group.typeName, measures(group)])), reference.groups)
  assert.deepEqual(result.groups.flatMap(group => group.rows.map(row => row.traceLogId)).sort(),
    rows.map(row => row.traceLogId).sort())
  assert.equal(result.buckets.length, 16)
  for (const [i, bin] of result.buckets.entries()) {
    assert.equal(Date.parse(bin.from), start + i * intervalMs)
    assert.equal(Date.parse(bin.to), start + (i + 1) * intervalMs)
    assert.deepEqual(measures(bin), reference.buckets[i] ?? expected.empty, 'UTC interval ' + i)
  }
  return result
}

test('T24 H15 · v4 catalog reconciles 24 matches without the import parent in all 16 UTC intervals', () => {
  assert.equal(catalog.length, 25)
  const data = reconcile(sku, catalogStart, 160, expected.catalog)
  assert.deepEqual([data.totals.executions, data.totals.medianMs, data.totals.p95Ms], [24, 47, 82])
  assert.equal(data.buckets.reduce((sum, bin) => sum + bin.correlations, 0), 16)
  assert.equal(data.totals.correlations, 1)
})

test('T24 C07 · v4 stock has three requests and one affected correlation across four executions', () => {
  const data = reconcile(stock, '2026-12-29T10:41:00.000Z', 16, expected.stock)
  assert.equal(data.buckets.reduce((sum, bin) => sum + bin.requests, 0), 4)
  assert.equal(data.totals.requests, 3)
  assert.equal(data.buckets.reduce((sum, bin) => sum + bin.affectedCorrelations, 0), 3)
  assert.equal(data.totals.affectedCorrelations, 1)
})

test('T24 · unknowns, missing duration, a true zero and an isolated exception preserve coverage', () => {
  const [a, b, c, d] = stock
  const [credit] = rows('Credit verification')
  reconcile([
    { ...a, executionDurationMs: null, hasException: null, executionStart: catalogStart },
    { ...b, executionDurationMs: 0, hasException: null },
    { ...c, hasException: null },
    d,
    { ...credit, requestId: null, correlationId: null }
  ], '2026-12-29T10:26:00.000Z', 60_000, expected.sparse)
})

test('T24 H15 · the duration threshold and incomplete row reads are separate from unknown exceptions', () => {
  const unresolved = sku.map((row, i) => ({ ...row, hasException: i < 2 ? true : null }))
  const query = { kind: 'createdOn' as const, from: '2026-12-29T09:42:00.000Z', to: anchor,
    predicates: { classPrefix: 'Catalog.NormalizeSku' } }
  for (const [input, reference] of [
    [snapshot(sku.slice(0, 19)), expected.nineteen],
    [snapshot(sku.slice(0, 20)), expected.twenty],
    [snapshot(sku, true), expected.partial],
    [snapshot(unresolved), expected.unresolved]
  ] as const) {
    const data = report(input, query, false)
    assert.deepEqual(data.totals, reference)
    assert.equal(data.groups.length, 1)
    assert.deepEqual(measures(data.groups[0]), reference)
    // In this one-hour search all SKU matches land in the same interval.
    assert.deepEqual(measures(data.buckets[11]), reference)
  }
})
