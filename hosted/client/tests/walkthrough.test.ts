import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createContext, runInContext } from 'node:vm'
import type { TraceRow } from '../src/evidence.ts'
import { analyze, type Graph, type Operation } from '../src/graph.ts'

// Load the original classic scripts in their own realm, as v4/tests/core.test.js
// does. No demo generator, protected text or calibration enters the hosted worker.
const v4 = createContext({ document: { addEventListener() {} } })
for (const filename of ['engine.js', 'core.js', 'data.js', 'insights.js']) {
  const source = new URL('../../../v4/src/' + filename, import.meta.url)
  runInContext(readFileSync(source, 'utf8'), v4, { filename })
}

type Sample = {
  id: string, correlationId: string, requestId: string, createdAt: string, typeName: string,
  mode: 'sync' | 'async', operationType: string, stepId: string, message: string, entity: string,
  depth: number, sourceStart: string | null, durationMs: number, hasException: boolean,
  messageBlock: string, exception: string | null
}
type Group = {
  title: string, envId: string, organizationId: string, uncertaintyMs: number, executions: Sample[]
}
type Original = Pick<Graph, 'edges' | 'metrics'> & {
  operations: (Omit<Operation, 'executions'> & { executions: Sample[] })[]
}
const samples: Group[] = v4.studioSamples()

function project(ex: Sample): TraceRow {
  return {
    traceLogId: ex.id, correlationId: ex.correlationId, requestId: ex.requestId,
    createdOn: ex.createdAt, typeName: ex.typeName, depth: ex.depth, message: ex.message,
    primaryTable: ex.entity, mode: ex.mode === 'sync' ? 'synchronous' : 'asynchronous',
    operationType: ex.operationType === 'Plug-in' ? 'plugin' : 'workflowActivity',
    pluginStepId: ex.stepId, executionStart: ex.sourceStart, executionDurationMs: ex.durationMs,
    hasException: ex.hasException
  }
}

function compare(title: string, typeName: string) {
  const group = structuredClone(samples.find(g => g.envId === 'contoso-uat' && g.title === title))
  assert.ok(group)
  assert.equal(group.uncertaintyMs, 1)
  const originals: Original = structuredClone(v4.correlate(group))
  const hits: Sample[] = structuredClone(v4.matchingExecutions(group, { typeName }))
  assert.ok(hits.length)
  const rows = group.executions.map(project).reverse()
  const input = {
    organizationId: group.organizationId, generation: 'synthetic_generation', readRef: 'synthetic_walkthrough',
    version: 1, hitId: hits[0].id, complete: true, rows
  }
  const graph = analyze(input, { uncertaintyMs: group.uncertaintyMs })
  assert.deepEqual(graph.order, group.executions.map(ex => ex.id))
  assert.deepEqual(graph.metrics, originals.metrics)
  assert.deepEqual(graph.edges, originals.edges)
  assert.deepEqual(graph.operations, originals.operations.map(op => ({
    ...op, executions: op.executions.map(ex => ex.id)
  })))
  const matches = new Set(rows.filter(row => row.typeName === typeName).map(row => row.traceLogId))
  assert.deepEqual(graph.order.filter(id => matches.has(id)), hits.map(hit => hit.id))
  assert.deepEqual(analyze(input).edges, [], 'Default hosted timing is uncalibrated')
  assert.deepEqual(analyze({ ...input, complete: false }, { uncertaintyMs: 1 }).edges, [])
  return { graph, hits, rows }
}

test('T16 · v4 stock reservation keeps the allocation hit and two inferred callers', () => {
  const { graph, hits, rows } = compare('Stock reservation', 'Warehouse.ValidateAllocation')
  assert.equal(hits.length, 1)
  // These are facts in the original synthetic fixture only. The hosted API
  // applies masking independently and must never expose these source lines.
  assert.match(hits[0].messageBlock, /^Requested units = 8\nAvailable units = 5$/m)
  assert.match(hits[0].exception ?? '', /Insufficient stock/)
  assert.doesNotMatch(JSON.stringify({ rows, graph }), /Requested units|Available units|Insufficient stock/)
  assert.equal(graph.metrics.requests, 3)
  assert.equal(graph.metrics.exceptions, 3)
  assert.deepEqual(rows.filter(row => row.hasException).map(row => row.typeName).sort(),
    ['Warehouse.RecalculateAvailability', 'Warehouse.ReserveStock', 'Warehouse.ValidateAllocation'])
  const names = new Map(rows.map(row => [row.traceLogId, row.typeName]))
  assert.deepEqual(graph.order.map(id => names.get(id)), [
    'Sales.ValidateOrder', 'Warehouse.ReserveStock', 'Warehouse.RecalculateAvailability', 'Warehouse.ValidateAllocation'
  ])
  assert.deepEqual(graph.edges.map(edge => [edge.evidence, edge.from, edge.to]), [
    ['inferred', graph.order[1], graph.operations[1].id],
    ['inferred', graph.order[2], graph.operations[2].id]
  ])
  assert.deepEqual(graph.operations[2].executions, [hits[0].id])
  assert.deepEqual([graph.metrics.spanMs, graph.metrics.longestMs, graph.sumMs, graph.coveredMs, graph.gapMs],
    [225, 200, 390, 220, 5])
})

test('T16 · v4 catalog has 24 SKU matches and one additional import execution', () => {
  const { graph, hits, rows } = compare('Product catalog import', 'Catalog.NormalizeSku')
  assert.equal(hits.length, 24)
  assert.equal(v4.p95(hits.map(hit => hit.durationMs)), 82)
  assert.equal(graph.metrics.count, 25)
  assert.equal(graph.metrics.requests, 25)
  const root = rows.find(row => row.typeName === 'Catalog.ImportProducts')
  assert.ok(root)
  assert.equal(graph.edges.length, 24)
  assert.ok(graph.edges.every(edge => edge.from === root.traceLogId && edge.evidence === 'inferred'))
  assert.deepEqual([graph.metrics.spanMs, graph.sumMs, graph.coveredMs, graph.gapMs], [2650, 3766, 2650, 0])
})

test('T16 · v4 credit verification has duration but no start or inferred interval', () => {
  const { graph } = compare('Credit verification', 'Finance.CheckCredit')
  assert.equal(graph.metrics.timed, 0)
  assert.equal(graph.metrics.longestMs, 32)
  assert.equal(graph.sumMs, 32)
  assert.deepEqual([graph.metrics.startMs, graph.metrics.endMs, graph.metrics.spanMs, graph.coveredMs, graph.gapMs],
    [null, null, null, null, null])
  assert.equal(graph.operations[0].reasonKind, 'missing')
  assert.deepEqual(graph.edges, [])
})

test('T16 · v4 order pricing preserves both candidates without selecting a caller', () => {
  const { graph, hits, rows } = compare('Order pricing', 'Billing.CalculateTax')
  const tax = graph.operations.find(op => op.executions.includes(hits[0].id))
  assert.ok(tax)
  assert.equal(tax.reasonKind, 'ambiguous')
  assert.equal(tax.parentId, null)
  assert.deepEqual(tax.candidates.map(id => rows.find(row => row.traceLogId === id)?.typeName).sort(),
    ['Sales.ApplyDiscount', 'Sales.PriceOrder'])
  assert.deepEqual(graph.edges, [])
  assert.deepEqual([graph.metrics.spanMs, graph.sumMs, graph.coveredMs, graph.gapMs], [180, 410, 180, 0])
})
