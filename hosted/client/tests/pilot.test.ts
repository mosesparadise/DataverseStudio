import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { mergeEvidence, type TraceRow } from '../src/evidence.ts'
import { analyze } from '../src/graph.ts'

// Mechanical checks of the case cards only. Neither path represents a person
// investigating a case or supplies a result to the pilot scorecard.
// Rotate the middle block so each tool starts at least one pair of each type.
const cases = [
  'nested', 'missing', 'ambiguous', 'exceptions',
  'missing', 'ambiguous', 'exceptions', 'nested',
  'nested', 'missing', 'ambiguous', 'exceptions'
] as const
type Scenario = typeof cases[number]
const organizations = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444']
const answers = {
  nested:     { depth: 3, reason: 'uncertain', candidates: [2] },
  missing:    { depth: 3, reason: 'missing', candidates: [] },
  ambiguous:  { depth: 2, reason: 'ambiguous', candidates: [1, 2] },
  exceptions: { depth: 1, reason: 'top', candidates: [] }
}

function card(pair: number, scenario: Scenario, variant: 'A' | 'B') {
  const index = pair + (variant === 'A' ? 0 : cases.length)
  const scope = Math.floor((pair - 1) / 2) % 2
  const organizationId = organizations[scope]
  const prefix = (variant === 'A' ? 'Inventory' : 'Invoicing') + pair + '.'
  const id = (n: number) => '10000000-1000-4000-8000-' + String(index * 100 + n).padStart(12, '0')
  const timestamp = (offset: number) => new Date(Date.UTC(2026, 11, index, 9, 0, 0, offset)).toISOString()
  function row(n: number, name: string, depth: number, offset: number | null, duration: number): TraceRow {
    return {
      traceLogId: id(n), requestId: id(n + 10), correlationId: id(20), typeName: prefix + name,
      depth, mode: 'synchronous', operationType: 'plugin', pluginStepId: null,
      message: 'Update', primaryTable: variant === 'A' ? 'product' : 'invoice',
      executionStart: offset === null ? null : timestamp(offset), executionDurationMs: duration,
      createdOn: timestamp(300), hasException: n === 3
    }
  }
  const rows: TraceRow[] = []
  if (scenario !== 'exceptions') rows.push(row(1, 'Prepare', 1, 0, 200))
  if (scenario === 'nested') rows.push(row(2, 'Calculate', 2, 30, 130))
  if (scenario === 'ambiguous') rows.push(row(2, 'Adjust', 1, 15, 170))
  const level = scenario === 'exceptions' ? 1 : scenario === 'ambiguous' ? 2 : 3
  const failure = row(3, 'Validate', level, scenario === 'missing' ? null : 70, 20)
  rows.push(failure)
  // A second correlation and a second environment both contain a distracting
  // exception. The latter even repeats the class clue and correlation.
  const distractor = { ...failure, traceLogId: id(4), correlationId: id(21), typeName: prefix + 'Retry' }
  const clue = { organizationId, typeName: prefix + (scenario === 'exceptions' ? 'Validate' : 'Prepare') }
  const sources = [
    { organizationId: organizations[1 - scope], rows: [{ ...rows[0], traceLogId: id(5), hasException: true }] },
    { organizationId, rows: [distractor, ...rows.reverse()] }
  ]
  const setting = scenario === 'exceptions' ? 'exceptions' : 'all'
  const answer = answers[scenario]
  const expected = {
    organizationId, failure: id(3), depth: answer.depth, reason: answer.reason,
    missingStart: scenario === 'missing', candidates: answer.candidates.map(id), captureCoverage: 'unknown', setting
  }
  return { clue, sources, setting, expected }
}

type Card = ReturnType<typeof card>

// Baseline reads the rows directly, without the Studio projection or engine.
// These cards have synchronous operations with overlapping candidate windows.
function baseline({ clue, sources, setting }: Card) {
  const source = sources.find(s => s.organizationId === clue.organizationId)!
  const hits = source.rows.filter(row => row.typeName === clue.typeName)
  assert.equal(hits.length, 1)
  const group = source.rows.filter(row => row.correlationId === hits[0].correlationId)
  const failures = group.filter(row => row.hasException)
  assert.equal(failures.length, 1)
  const failure = failures[0]
  const depth = failure.depth!
  const candidates = group.filter(row => row.depth === depth - 1).map(row => row.traceLogId).sort()
  const reason = depth === 1 ? 'top' : !candidates.length ? 'missing' :
    candidates.length === 1 ? 'uncertain' : 'ambiguous'
  return { organizationId: source.organizationId, failure: failure.traceLogId,
    depth, candidates, reason, missingStart: failure.executionStart === null, captureCoverage: 'unknown', setting }
}

function studio({ clue, sources, setting }: Card) {
  const source = sources.find(s => s.organizationId === clue.organizationId)!
  const hits = source.rows.filter(row => row.typeName === clue.typeName)
  assert.equal(hits.length, 1)
  const hit = hits[0]
  const rows = source.rows.filter(row => row.correlationId === hit.correlationId)
  const page = {
    generation: 'synthetic_pilot_session', requestRevision: 1, readRef: 'synthetic_pilot_read',
    readKind: 'investigation', observedAt: '2026-12-29T10:00:00.000Z', rows,
    retrievedCount: rows.length, exceptionUpdates: [], retrievalState: 'complete',
    exceptionState: 'complete', nextCursor: null, captureCoverage: 'unknown', warnings: ['capture_unknown']
  }
  const evidence = mergeEvidence(null, page, hit)
  // Retrieving all recorded rows cannot establish historical capture, even if
  // today's logging setting is known. Never infer a transaction success rate.
  assert.throws(() => mergeEvidence(null, { ...page, captureCoverage: setting }, hit))
  const graph = analyze({
    organizationId: source.organizationId, generation: evidence.generation, readRef: evidence.readRef,
    version: 1, hitId: hit.traceLogId, rows: evidence.rows, complete: evidence.retrievalState === 'complete'
  })
  assert.equal(graph.metrics.exceptions, 1)
  assert.deepEqual(graph.edges, [], 'Uncalibrated clocks cannot establish a caller')
  const failed = graph.operations.filter(op => op.status === 'exception')
  assert.equal(failed.length, 1)
  const op = failed[0]
  assert.equal(op.executions.length, 1)
  assert.equal(op.parentId, null)
  if (setting === 'exceptions') assert.equal(graph.metrics.count, graph.metrics.exceptions)
  return { organizationId: graph.organizationId, failure: op.executions[0], depth: op.depth,
    missingStart: op.startMs === null, candidates: op.candidates.toSorted(),
    reason: op.reasonKind, captureCoverage: evidence.captureCoverage, setting }
}

function structure(card: Card) {
  return card.sources.map(source => source.rows.map(row => [
    row.typeName === card.clue.typeName, row.depth, row.hasException, row.executionDurationMs,
    row.executionStart === null ? null : Date.parse(row.createdOn) - Date.parse(row.executionStart)
  ]))
}

// Read only the schedule from the separate synthetic scoring input.
type Assignment = { case: string, first: string, baseline: { variant: string }, studio: { variant: string } }
const file = new URL('../../../specs/001-trace-explorer/phase-4/rehearsal.json', import.meta.url)
const rehearsal: { mode: string, pairs: Assignment[] } = JSON.parse(readFileSync(file, 'utf8'))

test('T20 H16 synthetic rehearsal has the expected number of pairs', () => {
  assert.equal(rehearsal.mode, 'synthetic')
  assert.equal(rehearsal.pairs.length, cases.length)
})

for (let pair = 1; pair <= cases.length; pair++) {
  const scenario = cases[pair - 1]
  const [first, second] = pair % 2 ? [baseline, studio] : [studio, baseline]
  test(`T20 H16 pair ${pair} · ${scenario} · ${first.name} A then ${second.name} B`, () => {
    const assignment = rehearsal.pairs[pair - 1]
    assert.equal(assignment.case, scenario)
    assert.equal(assignment.first, first.name)
    assert.equal(assignment.baseline.variant, first === baseline ? 'A' : 'B')
    assert.equal(assignment.studio.variant, first === studio ? 'A' : 'B')
    const a = card(pair, scenario, 'A')
    const b = card(pair, scenario, 'B')
    assert.deepEqual(structure(a), structure(b))
    assert.notEqual(a.clue.typeName, b.clue.typeName)
    assert.notEqual(a.expected.failure, b.expected.failure)
    assert.deepEqual(first(a), a.expected)
    assert.deepEqual(second(b), b.expected)
  })
}
