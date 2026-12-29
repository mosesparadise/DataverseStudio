import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StudioController } from '../src/controller.ts'
import { Workspace } from '../src/workspace.ts'
import { parseSession, safeMessage, validContinuation } from '../src/session.ts'
import type { Session } from '../src/types.ts'

const csrf = 'abcdefghijklmnopqrstuvwxyz'
const fixture = (profileKey = 'dev'): Session => ({
  operatorLabel: 'Reader', generation: csrf + profileKey,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  profiles: [{ profileKey, label: 'Development', environmentType: 'Development', tenantLabel: 'Example' }],
  activeScope: {
    profileKey, accountLabel: 'Reader', organizationId: '33333333-3333-4333-8333-333333333333',
    loggingSetting: 'unknown', captureCoverage: 'unknown', settingObservedAt: null
  },
  capabilities: { investigate: true, inspectMaskedText: false, revealOriginal: false,
    readRegistration: false, exportDiagnostics: false }
})
const reply = (session: Session) => Response.json(session, { headers: { 'X-CSRF-Token': csrf } })

test('A03 switch clears all old data and rejects a late result with the same row and correlation IDs', async () => {
  const old = fixture()
  const row = { traceId: 'shared-id', correlationId: 'shared-correlation' }
  const pending = Promise.withResolvers<string>()
  const updating = Promise.withResolvers<Response>()
  let approved = old.profiles[0]
  let invalidations = 0, terminated = false, aborted = false
  const app = new StudioController({
    request: async (_, options) => options?.method === 'POST' ? updating.promise : reply(old),
    render(snapshot) { if (snapshot.session) approved = snapshot.session.profiles[0] }, invalidate() { ++invalidations }, navigate() { assert.fail('Stale navigation') }
  })
  await app.refresh()
  const w = app.workspace
  w.attachWorker({ terminate() { terminated = true } })
  Object.assign(w.data, { query: 'old input', results: [row], detail: 'old content', cursor: 'cursor', selection: row.traceId })
  const notes = w.data.notes
  notes.set(row.traceId, 'internal note')
  const late = w.run('detail', async (signal, generation) => {
    assert.equal(generation, old.generation)
    signal.addEventListener('abort', () => { aborted = true })
    return pending.promise
  }, (value, data) => { data.detail = value })
  const switchRequest = app.change(approved)
  assert.ok(aborted && terminated)
  assert.equal(invalidations, 1)
  assert.deepEqual(w.data, new Workspace().data)
  assert.equal(notes.size, 0)
  w.reset('uat-generation')
  await w.run('detail', async () => 'new content', (value, data) => {
    data.results = [row]
    data.detail = value
  })
  pending.resolve('old content')
  updating.resolve(Response.json({ continuePath: '/auth/continue', expiresAt: old.expiresAt }, { status: 202 }))
  await Promise.all([late, switchRequest])
  assert.equal(w.data.detail, 'new content')
  app.suspend()
})

test('a newer selection wins within the same generation, including after a late failure', async () => {
  const workspace = new Workspace()
  const old = Promise.withResolvers<string>()
  workspace.reset('current')
  const late = workspace.run('detail', () => old.promise, () => assert.fail())
  await workspace.run('detail', async () => 'current', (value, data) => { data.detail = value })
  old.reject(new Error('expired request'))
  await late
  assert.equal(workspace.data.detail, 'current')
})

test('H02 invalidation while a session body is being decoded cannot restore an old account', async () => {
  const slow = Promise.withResolvers<Session>()
  const decoding = Promise.withResolvers<void>()
  const response = reply(fixture())
  response.json = () => { decoding.resolve(); return slow.promise }
  const seen: string[] = []
  const app = new StudioController({ request: async () => response, render: s => seen.push(s.state),
    invalidate() {}, navigate() {} })
  const read = app.refresh()
  await decoding.promise
  app.revoke()
  slow.resolve(fixture())
  await read
  assert.deepEqual(seen, ['loading', 'revoked'])
})

test('foreground verification refuses another account even if the server replies with 200', async () => {
  let session = fixture()
  const seen: string[] = []
  const app = new StudioController({ request: async () => reply(session), render: s => seen.push(s.state),
    invalidate() {}, navigate() {} })
  await app.refresh()
  session = { ...session, generation: csrf + 'replacement' }
  await app.check()
  assert.equal(seen.at(-1), 'revoked')
})

test('expired grants, ambiguous aliases, unknown scope or privilege escalation fail closed', () => {
  const session = fixture()
  assert.equal(parseSession(session, csrf).session, session)
  for (const invalid of [
    { ...session, expiresAt: '2000-01-01T00:00:00Z' },
    { ...session, profiles: [...session.profiles, ...session.profiles] },
    { ...session, profiles: [] },
    { ...session, activeScope: null },
    { ...session, capabilities: { ...session.capabilities, revealOriginal: true } }
  ]) assert.throws(() => parseSession(invalid, csrf))
  assert.throws(() => parseSession(session, null))
  assert.equal(validContinuation({ continuePath: '/auth/continue', expiresAt: '2000-01-01T00:00:00Z' }), false)
  assert.doesNotMatch(safeMessage('private detail'), /private detail/)
})
