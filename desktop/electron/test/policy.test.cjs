'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { isLocal, parseHandshake, installPolicy } = require('../policy.cjs')

const origin = 'http://127.0.0.1:38180'
const secret = 'a'.repeat(43)

test('accept only a canonical loopback origin and a fixed-size secret', () => {
  const valid = { origin, secret }
  assert.deepEqual(parseHandshake(JSON.stringify(valid)), valid)
  for (const value of [
    null, false, { origin, secret: secret + 'x' }, { origin, secret: 'z'.repeat(42) },
    { origin, secret: secret.slice(1) + '\n' }, { origin, secret: [secret] },
    ...['http://127.0.0.1','http://127.0.0.1:0', 'http://127.0.0.1:65536',
      'http://localhost:38180', 'https://127.0.0.1:38180',
      origin + '/', origin + '#x', origin + '@example.com', 'file:///tmp/index.html',
      'blob:' + origin + '/file'].map(value => ({origin: value, secret}))
  ]) assert.throws(() => parseHandshake(JSON.stringify(value)), /^Error: Invalid desktop service handshake\.$/)
  assert.throws(() => parseHandshake(secret), /^Error: Invalid desktop service handshake\.$/)
})

test('the entire app URL must be anchored at the exact local origin', () => {
  for (const url of ['/', '/auth/continue', '/assets/worker.js?x=4', '/#connection-cancelled']) {
    assert.ok(isLocal(origin + url, origin))
  }
  for (const url of ['http://127.0.0.1:38181/', 'http://127.0.0.1/', 'file:///sample',
    'blob:' + origin + '/', 'data:text/html,hello', 'javascript:void(0)', 'about:blank',
    origin + '@example.com/', 'https://example.com/?q=' + origin + '/']) {
    assert.equal(isLocal(url, origin), false)
  }
})

test('all local requests get one native-only desktop header and all other origins are blocked', () => {
  let before, send
  installPolicy({
    setPermissionCheckHandler() {}, setPermissionRequestHandler() {}, on() {},
    webRequest: { onBeforeRequest(h) { before = h }, onBeforeSendHeaders(h) { send = h } }
  }, { origin, secret })
  const local = { url: origin + '/assets/worker.js', requestHeaders: {
    Accept: '*/*', 'x-Studio-Desktop': 'client', 'X-STUDIO-DESKTOP': 'client'
  } }
  before(local, state => assert.equal(state.cancel, false))
  send(local, ({ requestHeaders }) => assert.deepEqual(requestHeaders,
    { Accept: '*/*', 'X-Studio-Desktop': secret }))
  const foreign = { url: 'http://127.0.0.1:38182/' }
  for (const handler of [before, send]) handler(foreign, state => assert.deepEqual(state, { cancel: true }))
})
