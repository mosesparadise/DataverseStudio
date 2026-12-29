import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Workspace } from '../src/workspace.ts'
import { startAnalysis } from '../src/analysis.ts'
import type { AnalysisInput, Graph } from '../src/graph.ts'

const input = {
  organizationId: '33333333-3333-4333-8333-333333333333', generation: 'scoped_generation_01',
  hitId: '10000000-0000-4000-8000-000000000005', readRef: 'scoped_investigation', rows: [], complete: true
}
function fake() {
  let sent: AnalysisInput
  const port = {
    onmessage: null, onerror: null, onmessageerror: null,
    postMessage(value: AnalysisInput) { sent = value },
    closed: false,
    terminate() { this.closed = true }
  }
  return {
    port, version: () => sent.version,
    reply: (extra = {}) => (port.onmessage as unknown as Function)({ data: { ...sent, ...extra } })
  }
}

test('A switched generation or newer snapshot prevents a late worker result', () => {
  const w = new Workspace()
  w.reset(input.generation)
  const a = fake(), b = fake(), c = fake()
  const accepted: number[] = []
  const apply = (graph: Graph | null) => accepted.push(graph?.version ?? -1)
  startAnalysis(w, input, apply, () => a.port)
  startAnalysis(w, input, apply, () => b.port)
  assert.ok(a.port.closed && b.version() > a.version())
  a.reply()
  b.reply()
  assert.deepEqual(accepted, [b.version()])
  startAnalysis(w, input, apply, () => c.port)
  w.reset('next_session_generation')
  assert.ok(c.port.closed)
  c.reply()
  startAnalysis(w, input, apply, () => assert.fail('Inactive generation'))
  assert.deepEqual(accepted, [b.version()])
})

test('A mismatched worker response never reaches the current investigation as evidence', () => {
  const w = new Workspace()
  w.reset(input.generation)
  for (const wrong of [{ organizationId: 'another' }, { version: 0 }, { complete: false },
    { generation: 'stale' }, { readRef: 'other' }]) {
    const f = fake()
    const output: (Graph | null)[] = []
    startAnalysis(w, input, graph => output.push(graph), () => f.port)
    f.reply(wrong)
    assert.ok(f.port.closed)
    assert.deepEqual(output, [null])
  }
})
