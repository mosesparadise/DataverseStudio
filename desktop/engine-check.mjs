// Exercise the process boundary with synthetic data. Node 24+, no credentials.
import { checkCorrelation, readAll } from './ci/phase9-correlation.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'

if (!process.argv[2]) throw new Error('Supply the published engine directory')
const dir = resolve(process.argv[2])
const host = spawn(resolve(dir, process.platform === 'win32' ? 'Studio.Engine.exe' : 'Studio.Engine'),
  [], { cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
const timeout = setTimeout(() => host.kill(), 30000)
const closed = once(host, 'close')

try {
  const pipe = createInterface({ input: host.stdout })
  const [line] = await Promise.race([once(pipe, 'line'), closed.then(() => { throw new Error('Engine ended') })])
  const { origin, secret } = JSON.parse(line)
  assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && /^[\w-]{43}$/.test(secret))
  const native = { 'X-Studio-Desktop': secret }
  const headers = { ...native, Origin: origin, 'Content-Type': 'application/json' }
  const call = (path, fields, body) => fetch(origin + path, {
    headers: fields, method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined
  })
  for (const path of ['/', '/api/v1/session', '/desktop/options']) {
    assert.equal((await call(path, {})).status, 403)
    assert.equal((await call(path, { ...native, 'X-Forwarded-Host': 'test.invalid' })).status, 403)
  }
  const sample = { mode: 'sample' }
  for (const fields of [native, { ...headers, Origin: 'https://other.invalid' }]) {
    assert.equal((await call('/desktop/start', fields, sample)).status, 403)
  }
  const home = await call('/', native)
  assert.equal(home.status, 200)
  assert.equal(home.headers.get('cache-control'), 'no-store')
  assert(!(await home.text()).includes(secret))
  assert.equal((await call('/api/v1/session', native)).status, 401)
  const configured = existsSync(resolve(dir, 'Studio.Desktop.clientid'))
  assert.deepEqual(await (await call('/desktop/options', native)).json(),
    { accountSignIn: configured, urlSignIn: configured })
  const signIn = { mode: 'signIn', approved: true }
  const quick = { mode: 'url', origin: 'https://sales-uat.crm4.dynamics.com', approved: true }
  if (!configured) {
    for (const body of [quick, signIn]) {
      const result = await call('/desktop/start', headers, body)
      assert.equal(result.status, 403)
      assert.equal((await result.json()).code, 'publisher_unavailable')
    }
  }
  const target = {
    mode: 'connectionString', origin: 'https://sales-uat.crm4.dynamics.com',
    tenantId: 'aaaaaaaa-1111-4111-8111-123456789abc',
    clientId: 'bbbbbbbb-2222-4222-8222-123456789abc'
  }
  // Invalid requests must stop before Microsoft sign-in. The raw string is never part of the wire format.
  for (const [body, status] of [
    [{ ...signIn, approved: false }, 400],
    [{ ...signIn, origin: quick.origin }, 400],
    [{ ...signIn, tenantId: target.tenantId }, 400],
    [{ ...signIn, clientId: target.clientId }, 400],
    [{ ...quick, approved: false }, 400],
    [{ ...quick, clientId: target.clientId }, 400],
    [{ ...quick, tenantId: target.tenantId }, 400],
    [{ ...quick, origin: 'https://example.invalid/' }, 403],
    [target, 400],
    [{ ...target, approved: true, connectionString: 'Password=fixture-private' }, 400],
    [{ ...target, approved: true, organizationId: null }, 400],
    [{ ...target, approved: true, origin: target.origin + '/?token=fixture-private' }, 403]
  ]) {
    const response = await call('/desktop/start', headers, body)
    assert.equal(response.status, status)
    assert.doesNotMatch(await response.text(), /fixture-private|sales-uat/)
  }
  assert.equal((await call('/api/v1/session', native)).status, 401)
  assert.equal((await call('/desktop/start', headers, sample)).status, 204)
  async function refresh() {
    const session = await call('/api/v1/session', native)
    assert.equal(session.status, 200)
    const data = await session.json()
    headers['X-CSRF-Token'] = session.headers.get('x-csrf-token')
    headers['X-Studio-Generation'] = data.generation
    return data
  }
  assert.equal((await refresh()).profiles.length, 2)
  const stale = { ...headers }
  assert.equal((await call('/api/v1/connections', headers, { profileKey: 'sales-uat' })).status, 204)
  const sales = await refresh()
  assert.equal(sales.activeScope.profileKey, 'sales-uat')
  assert.equal((await call('/api/v1/disconnect', stale, {})).status, 403)
  headers['X-Request-Revision'] = '1'
  const search = await call('/api/v1/searches', headers, {
    kind: 'createdOn', from: new Date(Date.now() - 3600000).toISOString(), to: new Date().toISOString()
  })
  assert.equal(search.status, 200)
  let batch = await search.json()
  let count = batch.rows.length
  const first = batch.nextCursor
  assert(first)
  while (batch.nextCursor) {
    const next = await call('/api/v1/pages', headers, { cursor: batch.nextCursor })
    assert.equal(next.status, 200)
    batch = await next.json()
    count += batch.rows.length
  }
  assert(count > 8 && count === batch.retrievedCount && batch.exceptionState === 'complete')
  const post = async (route, body) => {
    const response = await call('/api/v1/' + route, headers, body)
    assert.equal(response.status, 200)
    return response.json()
  }
  const detail = (read, field) => ({
    investigationRef: read.expanded.readRef, traceLogId: read.search.rows[0].traceLogId, field
  })
  async function inspect(body, generation, status = 200) {
    const response = await call('/api/v1/details', headers, body)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.status, status)
    const result = await response.json()
    if (status !== 200) {
      assert.deepEqual(Object.keys(result).sort(), ['code', 'diagnosticRef'])
      return result.code
    }
    for (const [key, value] of Object.entries({ generation, ...body })) assert.equal(result[key], value)
    return result.value
  }
  const original = await checkCorrelation(dir, sales, post)
  const shared = {
    profileKey: sales.activeScope.profileKey, organizationId: sales.activeScope.organizationId,
    traceLogId: original.search.rows[0].traceLogId, correlationId: original.search.rows[0].correlationId
  }
  const linked = await readAll(post, 'resolve', shared)
  assert.deepEqual(linked.rows.map(row => row.traceLogId), [shared.traceLogId])
  assert.notEqual(linked.readRef, original.search.readRef)
  const reopened = await readAll(post, 'investigations', { searchRef: linked.readRef, hitId: shared.traceLogId })
  assert.deepEqual(reopened.rows, original.expanded.rows)
  async function unavailable(target) {
    const response = await call('/api/v1/resolve', headers, target)
    assert.equal(response.status, 404)
    const failure = await response.json()
    assert.equal(failure.code, 'selection_unavailable')
    assert.deepEqual(Object.keys(failure).sort(), ['code', 'diagnosticRef'])
  }
  await unavailable({ ...shared, correlationId: null })
  await unavailable({ ...shared, correlationId: shared.traceLogId })
  await unavailable({ ...shared, traceLogId: shared.correlationId })
  const trace = detail(original, 'messageBlock')
  const exception = detail(original, 'exceptionDetails')
  const message = await inspect(trace, sales.generation)
  assert.equal(message.state, 'synthetic')
  assert.match(message.text, /Requested units = 8/)
  const failure = await inspect(exception, sales.generation)
  assert.equal(failure.state, 'synthetic')
  assert.match(failure.text, /0x80040265/)
  assert.equal(failure.text.match(/^ +at /gm).length, 6)
  assert.equal(await inspect({ ...trace, investigationRef: original.search.readRef },
    sales.generation, 409), 'stale_read')
  assert.equal((await call('/api/v1/connections', headers, { profileKey: 'service-qa' })).status, 204)
  const service = await refresh()
  assert.equal(service.activeScope.profileKey, 'service-qa')
  // The same trace ID belongs to two different operations. Even a fresh session
  // with an identical trace ID cannot use the previous investigation reference.
  const current = await checkCorrelation(dir, service, post)
  await unavailable(shared)
  await unavailable({ ...shared, profileKey: service.activeScope.profileKey })
  await unavailable({ ...shared, organizationId: service.activeScope.organizationId })
  const permitted = await readAll(post, 'resolve', { ...shared, profileKey: service.activeScope.profileKey,
    organizationId: service.activeScope.organizationId })
  assert.deepEqual(permitted.rows.map(row => row.typeName), ['Wingtip.IssueTicket'])
  console.log('T45 fresh resolution, exact membership, changed scope and missing targets passed.')
  const ticket = detail(current, 'messageBlock')
  assert.equal(ticket.traceLogId, trace.traceLogId)
  for (const staleBody of [trace, exception])
    assert.equal(await inspect(staleBody, service.generation, 409), 'stale_read')
  const issued = await inspect(ticket, service.generation)
  assert.equal(issued.state, 'synthetic')
  assert.match(issued.text, /Issued the ticket/)
  assert.doesNotMatch(issued.text, /Warehouse|Insufficient stock|Requested units/)
  assert.deepEqual(await inspect(detail(current, 'exceptionDetails'), service.generation),
    { state: 'absent', text: null, truncated: false })
  console.log('T44 sample-only messages, six frames, absent field and stale reader isolation passed.')
  assert.equal((await call('/api/v1/pages', headers, { cursor: first })).status, 410)
  assert.equal((await call('/api/v1/disconnect', headers, {})).status, 204)
  assert.equal((await call('/api/v1/session', native)).status, 401)
  console.log('Passed local authorization, no-store, session rotation, paging, stale cursor and disconnect.')
} finally {
  host.stdin.end()
  const [status] = await closed
  clearTimeout(timeout)
  assert.equal(status, 0)
}
