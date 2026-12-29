import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { StudioController, type TraceRequest } from '../src/controller.ts'
import type { Session, StudioProps } from '../src/types.ts'
import { Workspace } from '../src/workspace.ts'

const traceLogId = '33333333-3333-4333-8333-333333333333'
const generation = 'generation_for_synthetic_reader'
const csrf = 'synthetic_request_token'
const summary = { traceLogId, message: 'Update' }
const search = { operation: 'searches', body: { kind: 'traceLogId', id: traceLogId } } as const
const detail = {
  operation: 'details', body: { investigationRef: 'synthetic_investigation', traceLogId, field: 'messageBlock' }
} as const
const denied = (status: number, code: string) => Response.json({ code, description: 'private diagnostic' }, { status })
const unexpected = () => assert.fail('An unauthorized or stale response reached the consumer')

function session(inspectMaskedText: boolean, currentGeneration = generation) {
  const data: Session = {
    operatorLabel: 'Reader', generation: currentGeneration, expiresAt: new Date(Date.now() + 60_000).toISOString(),
    profiles: [{ profileKey: 'dev', label: 'Development', environmentType: 'Development', tenantLabel: 'Example' }],
    activeScope: {
      profileKey: 'dev', accountLabel: 'Reader', organizationId: '44444444-4444-4444-8444-444444444444',
      loggingSetting: 'unknown', captureCoverage: 'unknown', settingObservedAt: null
    },
    capabilities: { investigate: true, inspectMaskedText, revealOriginal: false, readRegistration: false, exportDiagnostics: false }
  }
  return Response.json(data, { headers: { 'X-CSRF-Token': csrf } })
}

async function connected(t: TestContext, inspect = true) {
  const state = {
    invalidations: 0, revokedGeneration: undefined as string | undefined, terminated: false,
    calls: [] as { url: string, init: RequestInit }[],
    screen: null as Omit<StudioProps, 'connect' | 'refresh' | 'disconnect'> | null,
    respond: (): Response | Promise<Response> => session(inspect)
  }
  const app = new StudioController({
    request: async (url, init) => {
      state.calls.push({ url: String(url), init: init! })
      return state.respond()
    },
    render: snapshot => { state.screen = snapshot },
    invalidate: key => { ++state.invalidations; state.revokedGeneration = key },
    navigate: unexpected
  })
  t.after(() => app.suspend())
  await app.refresh()
  state.calls.length = 0
  app.workspace.attachWorker({ terminate: () => { state.terminated = true } })
  const data = app.workspace.data
  Object.assign(data, { selection: traceLogId, results: [summary], detail: inspect ? 'masked text' : null, cursor: 'opaque' })
  data.notes.set(traceLogId, 'private note')
  return { app, state, data }
}

for (const [status, code] of [[403, 'trace_access_revoked'], [401, 'session_expired'], [409, 'stale_generation'],
  [403, 'capability_denied'], [200, 'wrong_generation']] as const) {
  test('A04 summary read broadcasts invalidation and rejects late detail on ' + code, async t => {
    const { app, state, data } = await connected(t)
    const notes = data.notes
    const delayed = Promise.withResolvers<Response>()
    state.respond = () => delayed.promise
    const late = app.postTrace(detail, unexpected)
    state.respond = () => status === 200
      ? Response.json({ generation: 'another_account', requestRevision: 1, readKind: 'search' })
      : denied(status, code)
    await app.postTrace(search, unexpected)
    assert.ok(state.calls[0].init.signal?.aborted)
    assert.ok(state.terminated)
    assert.equal(state.invalidations, 1)
    assert.equal(state.screen?.state, 'revoked')
    assert.equal(state.screen?.session, null)
    assert.doesNotMatch(JSON.stringify(state.screen), /private|Reader|masked text/)
    assert.equal(notes.size, 0)
    delayed.resolve(Response.json({ ...detail.body, generation, requestRevision: 1 }))
    await late
    await app.postTrace(search, unexpected)
    assert.equal(state.calls.length, 2)
    assert.deepEqual(data, new Workspace().data)
  })
}

test('A04 a foreground 403 for the current generation revokes other tabs too', async t => {
  const { app, state, data } = await connected(t)
  state.respond = () => denied(403, 'trace_access_revoked')
  await app.check()
  assert.equal(state.calls[0].url, '/api/v1/session')
  assert.equal(new Headers(state.calls[0].init.headers).get('X-Studio-Generation'), generation)
  assert.deepEqual(data, new Workspace().data)
  assert.ok(state.terminated)
  assert.equal(state.screen?.state, 'revoked')
  assert.equal(state.invalidations, 1)
})

test('a late denial from a replaced session cannot revoke the next workspace', async t => {
  const { app, state, data } = await connected(t)
  const stale = Promise.withResolvers<Response>()
  state.respond = () => stale.promise
  const pending = app.postTrace(search, unexpected)
  state.respond = () => session(false, 'new_generation_for_reader')
  await app.refresh()
  data.results = [summary]
  stale.resolve(denied(403, 'trace_access_revoked'))
  await pending
  assert.equal(state.screen?.state, 'connected')
  assert.equal(state.invalidations, 0)
  assert.deepEqual(data.results, [summary])
  app.invalidateGeneration(generation)
  assert.equal(state.screen?.state, 'connected')
  state.respond = () => denied(401, 'session_expired')
  await app.check()
  assert.equal(state.screen?.state, 'revoked')
  assert.equal(state.invalidations, 1)
  assert.equal(state.revokedGeneration, 'new_generation_for_reader')
  assert.deepEqual(data, new Workspace().data)
})

test('H03 summary-only readers cannot initiate masked, raw, or arbitrary route requests', async t => {
  const { app, state, data } = await connected(t, false)
  await app.postTrace(detail, unexpected)
  await app.postTrace({ ...detail, operation: 'reveal' } as unknown as TraceRequest, unexpected)
  assert.equal(state.calls.length, 0)
  assert.deepEqual(data.results, [summary])
  assert.equal(data.detail, null)
})

test('H03 a detail-only denial drops the field and preserves authorized work', async t => {
  const { app, state, data } = await connected(t)
  const raw = { ...detail, body: { ...detail.body, field: 'original' } } as unknown as TraceRequest
  await app.postTrace(raw, unexpected)
  const reveal = { ...detail, body: { ...detail.body, revealOriginal: true } }
  await app.postTrace(reveal, unexpected)
  assert.equal(state.calls.length, 0)
  state.respond = () => denied(403, 'capability_denied')
  await app.postTrace(detail, unexpected)
  await app.postTrace(detail, unexpected)
  assert.equal(state.calls.length, 1)
  assert.equal(state.calls[0].url, '/api/v1/details')
  assert.equal(state.screen?.session?.capabilities.inspectMaskedText, false)
  assert.equal(state.screen?.state, 'connected')
  assert.doesNotMatch(JSON.stringify(state.screen), /private diagnostic/)
  assert.equal(state.invalidations, 0)
  assert.equal(state.terminated, false)
  assert.equal(data.detail, null)
  assert.equal(data.selection, traceLogId)
  assert.deepEqual(data.results, [summary])
  assert.equal(data.notes.size, 1)
})

test('H03 foreground privilege loss aborts only detail even while its response is being decoded', async t => {
  const { app, state, data } = await connected(t)
  const decoding = Promise.withResolvers<void>()
  const late = Promise.withResolvers<unknown>()
  const response = Response.json({})
  response.json = () => { decoding.resolve(); return late.promise }
  state.respond = () => response
  const detailWork = app.postTrace(detail, unexpected)
  await decoding.promise
  const summaries = Promise.withResolvers<Response>()
  state.respond = () => summaries.promise
  const read = app.postTrace(search, (_, work) => { work.cursor = 'updated' })
  state.respond = () => session(false)
  await app.check()
  assert.ok(state.calls[0].init.signal?.aborted)
  assert.equal(state.calls[1].init.signal?.aborted, false)
  late.resolve({ ...detail.body, generation, requestRevision: 1 })
  summaries.resolve(Response.json({ generation, requestRevision: 1, readKind: 'search' }))
  await Promise.all([detailWork, read])
  assert.equal(data.cursor, 'updated')
  assert.equal(data.detail, null)
  assert.deepEqual(data.results, [summary])
  assert.equal(state.invalidations, 0)
  assert.equal(state.screen?.session?.capabilities.inspectMaskedText, false)
})

test('reads send scope and revision in headers and only reuse a revision for its own pages', async t => {
  const { app, state } = await connected(t)
  const page = {
    operation: 'pages', revision: 1, view: 'search', readRef: 'synthetic_read_ref', body: { cursor: 'synthetic_cursor' }
  } as const
  state.respond = () => Response.json({ generation, requestRevision: 1, readKind: 'search', readRef: page.readRef })
  let accepted = 0
  const apply = () => { ++accepted }
  await app.postTrace(search, apply)
  await app.postTrace(page, apply)
  await app.postTrace(search, unexpected) // response carries the first revision
  await app.postTrace(page, unexpected) // old page cannot start a request
  assert.equal(accepted, 2)
  assert.deepEqual(state.calls.map(c => c.url), ['/api/v1/searches', '/api/v1/pages', '/api/v1/searches'])
  for (const [index, { init }] of state.calls.entries()) {
    assert.equal(init.method, 'POST')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.redirect, 'error')
    assert.equal(init.mode, 'same-origin')
    assert.equal(init.credentials, 'same-origin')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('X-CSRF-Token'), csrf)
    assert.equal(headers.get('X-Studio-Generation'), generation)
    assert.equal(headers.get('X-Request-Revision'), index === 2 ? '2' : '1')
    assert.deepEqual(JSON.parse(String(init.body)), index === 1 ? page.body : search.body)
  }
})

test('a truncated page is a recoverable read failure without session invalidation', async t => {
  const { app, state, data } = await connected(t)
  state.respond = () => new Response('{"generation":', { status: 200 })
  let status = 0
  await app.postTrace(search, unexpected, fault => { status = fault.status })
  assert.equal(status, 502)
  assert.equal(state.invalidations, 0)
  assert.equal(data.cursor, 'opaque')
  assert.equal(state.screen?.state, 'connected')
})

test('Retry-After survives changing the selection or returning to results in the same generation', async t => {
  const { app, state } = await connected(t)
  state.respond = () => Response.json({ retryAfterSeconds: 3, private: 'secret' },
    { status: 429, headers: { 'retry-after': '120' } })
  const faults: unknown[] = []
  await app.postTrace(search, unexpected, fault => faults.push(fault))
  app.workspace.cancel('search')
  await app.postTrace({ operation: 'investigations', body: { searchRef: 'opaque_original_read', hitId: traceLogId } },
    unexpected, fault => faults.push(fault))
  assert.equal(state.calls.length, 1)
  assert.deepEqual(faults, Array(2).fill({ status: 429, retryAfterSeconds: 120 }))
  app.suspend()
  assert.equal(app.retryAt, 0)
})

test('H09 mismatched detail identity terminates the pending read without replacing the selected text', async t => {
  const { app, state } = await connected(t)
  let count = 0
  for (const patch of [{ field: 'exceptionDetails' }, { traceLogId: generation }, { investigationRef: generation },
    { requestRevision: 0 }]) {
    state.respond = () => Response.json({ generation, ...detail.body, requestRevision: ++count, ...patch })
    let status: number | undefined
    await app.postTrace(detail, unexpected, error => { status = error.status })
    assert.equal(status, 409)
    assert.equal(state.screen?.state, 'connected')
  }
})

test('H11 a healthy investigation shares overlapping checks and preserves diagnostics', async t => {
  const { app, state, data } = await connected(t)
  await app.check('periodic')
  assert.equal(state.calls.length, 0)
  state.respond = () => Response.json({ generation, requestRevision: 1, readKind: 'search' })
  await app.postTrace(search, () => {})
  const healthy = Promise.withResolvers<Response>()
  state.respond = () => healthy.promise
  const pending = [app.check('periodic'), app.check(), app.check()]
  assert.equal(state.calls.length, 2)
  healthy.resolve(session(true))
  await Promise.all(pending)
  assert.equal(state.invalidations, 0)
  assert.equal(data.detail, 'masked text')
  assert.equal(data.selection, traceLogId)
  assert.equal(data.notes.size, 1)
  assert.equal(state.terminated, false)
})

test('H11 an already disabled deployment allows connection controls but no trace requests', async t => {
  const { app, state } = await connected(t)
  state.respond = () => {
    const response = session(true)
    response.headers.set('X-Studio-Trace-Reads', 'disabled')
    return response
  }
  await app.refresh()
  await app.check()
  await app.postTrace(search, unexpected)
  await app.postTrace(detail, unexpected)
  await app.check('periodic')
  assert.deepEqual(state.calls.map(c => c.url), ['/api/v1/session', '/api/v1/session'])
  assert.equal(app.readsDisabled, true)
  assert.equal(state.screen?.state, 'connected')
})
