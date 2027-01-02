import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseDetail } from '../src/detail.ts'

const response = {
  generation: 'synthetic_generation', investigationRef: 'synthetic_investigation',
  requestRevision: 8, diagnosticRef: 'synthetic_diagnostic',
  traceLogId: '33333333-3333-4333-8333-333333333333', field: 'messageBlock',
  value: { state: 'masked', text: 'Info: [masked]\n\nError: [masked]', truncated: true },
  constructorStart: '2026-12-29T09:01:23.1234567Z', constructorDurationMs: 0
}

test('INS-01 protects source line order, zero constructor time, empty and unavailable values', () => {
  assert.deepEqual(parseDetail(response), response)
  for (const state of ['masked', 'absent', 'unavailable']) {
    const d = { ...response, field: 'exceptionDetails', constructorStart: null, constructorDurationMs: null,
      value: { state, text: state === 'masked' ? '' : null, truncated: false } }
    assert.deepEqual(parseDetail(d), d)
  }
})

test('H09 rejects additional fields, contradictory states, oversized values and invalid timing', () => {
  for (const patch of [{ exceptionDetails: 'private' }, { field: 'original' }, { diagnosticRef: 'x' },
    { constructorStart: '2026-02-30T00:00:00Z' }, { constructorDurationMs: -1 }, { traceLogId: null },
    ...[{ raw: 'private' }, { state: 'absent' }, { state: 'unavailable', text: null },
      { state: 'original' }, { text: null }, { text: 'x'.repeat(100001) }, { truncated: 'true' }]
      .map(value => ({ value: { ...response.value, ...value } }))])
    assert.throws(() => parseDetail({ ...response, ...patch }), /^Error: Invalid (trace page|protected field)$/)
})

test('readable fixture fields require the preview feature and a valid bounded string', () => {
  const value = { state: 'synthetic', text: 'Sample', truncated: false }
  const sample = { ...response, value }
  assert.throws(() => parseDetail(sample))
  assert.deepEqual(parseDetail(sample, true), sample)
  for (const patch of [{ state: 'original' }, { text: null }, { text: 'x'.repeat(100001) }, { raw: 'secret' }])
    assert.throws(() => parseDetail({ ...response, value: { ...value, ...patch } }, true))
})

test('T44 a masked value must use only the exact server templates, even with sample features', () => {
  const masked = (text: string) => ({ ...response, value: { ...response.value, text } })
  const valid = masked('\n[masked]\nInfo: [masked]\nWarning: [masked]\nError: [masked]\n')
  assert.deepEqual(parseDetail(valid), valid)
  for (const text of ['fabricated', 'Info: [masked] extra', 'custom: [masked]', '[masked]\r\n', '[masked]\n<script>']) {
    for (const samples of [true, false])
      assert.throws(() => parseDetail(masked(text), samples), /^Error: Invalid protected field$/)
  }
})
