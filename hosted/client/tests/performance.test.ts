import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarize, type Sample } from './performance.ts'

function sample(patch: Partial<Sample> = {}): Sample {
  return {
    task: 'search', run: 'warm', outcome: 'ok', elapsedMs: 100,
    networkMs: 10, normalizationMs: 5, correlationMs: 0, renderingMs: 85, ...patch
  }
}

test('H10 uses nearest ranks on unrounded warm timings and independent stage distributions', () => {
  const samples = Array.from({ length: 101 }, (_, i) => sample({
    elapsedMs: i + 100, networkMs: 100 - i, normalizationMs: i / 2, renderingMs: 1.5 * i
  })).reverse()
  const copy = structuredClone(samples)
  const { search } = summarize(samples)
  assert.deepEqual(search.warm, { n: 101, p50: 150, p95: 195, p99: 199, max: 200 })
  assert.deepEqual(search.stageP95Ms, { networkMs: 95, normalizationMs: 47.5, correlationMs: 0, renderingMs: 142.5 })
  assert.deepEqual(samples, copy)
})

test('H10 separates failures, throttles and cold starts even when they would complete the warm cohort', () => {
  const samples = Array.from({ length: 99 }, () => sample())
  const { search } = summarize([...samples,
    sample({ run: 'cold', elapsedMs: 7000 }),
    sample({ outcome: 'failed', elapsedMs: 0 }),
    sample({ run: 'cold', outcome: 'throttled', elapsedMs: 9000 }),
    sample({ outcome: 'throttled', elapsedMs: 8000 })])
  assert.equal(search.status, 'insufficient')
  assert.equal(search.failed, 1)
  assert.deepEqual(search.warm, { n: 99, p50: 100, p95: 100, p99: 100, max: 100 })
  assert.deepEqual(search.cold, { n: 1, p50: 7000, p95: 7000, p99: 7000, max: 7000 })
  assert.deepEqual(search.throttled, { n: 2, p50: 8000, p95: 9000, p99: 9000, max: 9000 })
})

test('H10 evaluates inclusive targets separately, with five and six slow samples in one hundred', () => {
  for (const [task, targetMs] of [['search', 3000], ['graph', 5000], ['selection', 200]] as const) {
    const samples = Array.from({ length: 100 }, (_, i) =>
      sample({ task, elapsedMs: targetMs + (i >= 95 ? 0.01 : 0) }))
    const first = summarize(samples)
    assert.equal(first[task].targetMs, targetMs)
    assert.equal(first[task].status, 'pass')
    assert.equal(first[task === 'search' ? 'graph' : 'search'].status, 'insufficient')
    samples[94].elapsedMs += 0.01
    assert.equal(summarize(samples)[task].status, 'miss')
  }
})

test('H10 never counts missing or invalid timings as fast measurements', () => {
  for (const task of Object.values(summarize([]))) {
    assert.equal(task.status, 'insufficient')
    assert.deepEqual(task.warm, { n: 0, p50: null, p95: null, p99: null, max: null })
    assert.equal(task.stageP95Ms.networkMs, null)
  }
  for (const patch of [{ task: 'constructor' }, { run: 'hot' }, { outcome: 'other' }, { elapsedMs: -1 },
    { networkMs: undefined }, { normalizationMs: null }, { correlationMs: NaN }, { renderingMs: Infinity }])
    assert.throws(() => summarize([{ ...sample(), ...patch } as Sample]), /Invalid performance sample/)
})
