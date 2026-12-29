import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseView } from '../src/views.ts'

const id = '11111111-1111-4111-8111-111111111111'
const relative = { kind: 'createdOn', minutes: 60, predicates: { maxDepth: 4, stepId: id } }

test('H12 restore only a closed query and reject untrusted payloads before rendering', () => {
  for (const query of [relative, { kind: 'requestId', id }])
    assert.deepEqual(parseView('open', { query }), { query })
  for (const query of [null, { ...relative, minutes: '60' }, { ...relative, minutes: -1 },
    { ...relative, criteria: 'unsolicited' }, { kind: 'createdOn', from: 'not UTC', to: 'not UTC' },
    ...[{ minDepth: 4, maxDepth: 3 }, { stepId: 'wrong' }, { messageBlock: 'unrequested' },
      { message: 9 }, { minDurationMs: -1 }, { mode: 'unknown' }].map(predicates => ({ ...relative, predicates }))])
    assert.throws(() => parseView('open', { query }))
  assert.throws(() => parseView('open', { query: relative, token: 'unrequested' }))
  const entry = { id: 'opaque_view_handle_01', name: 'Private' }
  for (const views of [[entry, entry], [{ ...entry, query: relative }], [{ ...entry, name: ' ' }]])
    assert.throws(() => parseView('list', { views }))
})
