import assert from 'node:assert/strict'
import { test } from 'node:test'
import { distinctGroups, parseLink, traceLink, type TraceTarget } from '../src/links.ts'

const origin = 'https://studio.example.test'
const target: TraceTarget = {
  profileKey: 'sales-uat',
  organizationId: 'aaaaaaaa-1111-4111-8111-123456789abc',
  traceLogId: 'bbbbbbbb-2222-4222-8222-123456789abc',
  correlationId: 'cccccccc-3333-4333-8333-123456789abc'
}
const isolated = { ...target, correlationId: null }
const row = '#trace/sales-uat/' + target.organizationId + '/' + target.traceLogId
const fragment = row + '/' + target.correlationId
const zero = '00000000-0000-0000-0000-000000000000'

test('H13 and H17 use only the profile, verified organization and identifiers in the fragment', () => {
  for (const [data, hash] of [[target, fragment], [isolated, row]] as const) {
    const link = traceLink(origin, data)
    assert.equal(link, origin + '/' + hash)
    assert.deepEqual(parseLink(origin, link), data)
    assert.deepEqual(parseLink(origin, hash), data)
    const url = new URL(link)
    url.hash = ''
    assert.equal(url.href, origin + '/')
  }
})

test('H13 normalizes GUIDs and accepts exact profile boundaries and non-default ports', () => {
  const upper = {
    ...target, organizationId: target.organizationId.toUpperCase(), traceLogId: target.traceLogId.toUpperCase(),
    correlationId: target.correlationId!.toUpperCase()
  }
  assert.equal(traceLink(origin, upper), origin + '/' + fragment)
  assert.deepEqual(parseLink(origin, fragment.replace(/[a-f0-9-]{36}/g, id => id.toUpperCase())), target)
  for (const profileKey of ['a', 'x' + '9'.repeat(39)]) {
    for (const site of [origin + ':8443', 'http://localhost:4173', 'http://127.0.0.1:4173', 'http://[::1]']) {
      const data = { ...target, profileKey }
      assert.deepEqual(parseLink(site, traceLink(site, data)), data)
    }
  }
})

test('H13 rejects foreign, noncanonical and credential-bearing destinations before URL normalization', () => {
  for (const prefix of [
    '/', '//studio.example.test/', 'https://elsewhere.example.test/', origin + '.invalid/',
    'https://user:secret@studio.example.test/', 'https://@studio.example.test/',
    origin + '@elsewhere.example.test/', origin + ':443/', origin + ':8443/', origin + '//',
    origin + '/?', origin + '/?token=secret', origin + '?', origin + '/index.html',
    origin + '/./', origin + '/other/../', origin + '/%2e/', origin + '\\',
    'https://STUDIO.example.test/', 'http://studio.example.test/', 'https://studio.\nexample.test/',
    ' ' + origin + '/', 'javascript:', 'blob:' + origin + '/', 'data:text/plain,'
  ]) assert.equal(parseLink(origin, prefix + fragment), null)
  for (const site of [origin + '/', origin + '?', origin + '/path', origin + '#', origin + ':443',
    'https://secret@studio.example.test', 'http://example.test', 'http://localhost.example.test',
    'javascript:', 'ftp://studio.example.test', 'file://', 'null', '']) {
    assert.equal(parseLink(site, fragment), null)
    assert.equal(parseLink(site, site + '/' + fragment), null)
    assert.throws(() => traceLink(site, target), { message: 'Invalid trace link' })
  }
})

test('H13 rejects extra fields, misplaced delimiters, dot segments, whitespace and encoded fragments', () => {
  for (const bad of [
    '', '#trace', '#trace/', row.slice(1), row.replace('#trace', '#Trace'), row.replace('#', '##'),
    fragment.replace('sales-uat', '%73ales-uat'), row.replace('sales-uat/', 'sales-uat%2F'),
    row.replace('sales-uat', '../sales-uat'), row.replace('sales-uat', 'sales-uat:secret'),
    row.replace('sales-uat', 'Sales-uat'), row.replace('sales-uat', '-profile'),
    row.replace('sales-uat', '0profile'), row.replace('sales-uat', 'a'.repeat(41)),
    row.replace('sales-uat', ''), row.replace('sales-uat', 'sa_les'), row.replace('sales-uat', 'sáles'),
    row.replace(target.organizationId, ''), row.replace(target.traceLogId, ''), row + '/',
    row + '//' + target.correlationId, fragment + '/', fragment + '/note', fragment + '#',
    fragment + '?', fragment + '?code=private', fragment + '\n', fragment + '\u0000', ' ' + row, fragment + ' '
  ]) {
    assert.equal(parseLink(origin, bad), null)
    assert.equal(parseLink(origin, origin + '/' + bad), null)
  }
})

test('H13 rejects malformed or zero GUIDs in every position and refuses to serialize private data', () => {
  for (const key of ['organizationId', 'traceLogId', 'correlationId'] as const) {
    const id = target[key]!
    for (const value of [zero, id.replaceAll('-', ''), '{' + id + '}', id.slice(1), 'g' + id.slice(1),
      id.replace('-', '%2d'), id + ' ', 'private']) {
      assert.equal(parseLink(origin, fragment.replace(id, value)), null)
      assert.throws(() => traceLink(origin, { ...target, [key]: value }), { message: 'Invalid trace link' })
    }
  }
  for (const invalid of [{ ...target, note: 'private' }, { ...target, profileKey: 'private/other' },
    { ...target, correlationId: undefined }, { ...target, traceLogId: undefined }, null]) {
    assert.throws(() => traceLink(origin, invalid as TraceTarget), { message: 'Invalid trace link' })
  }
})

test('H14 comparison binds the profile and organization and distinguishes isolated executions', () => {
  const second = { ...isolated, traceLogId: 'dddddddd-3333-4333-8333-123456789abc' }
  assert.ok(distinctGroups(isolated, second))
  assert.ok(distinctGroups(second, target))
  assert.ok(distinctGroups(target, second))
  assert.ok(!distinctGroups(isolated, target))
  assert.ok(!distinctGroups(target, { ...second, correlationId: target.correlationId }))
  assert.ok(!distinctGroups(target, { ...second, profileKey: 'other-qa' }))
  assert.ok(!distinctGroups(target, { ...second, organizationId: second.traceLogId }))
})
