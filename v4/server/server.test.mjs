import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';
import { ORIGIN, randomId, validateConfig } from './auth.mjs';
import { queryFilter, createReader } from './dataverse.mjs';
import { studioServer } from './server.mjs';

const id = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const env = { key: 'dev', name: 'Demo', type: 'Development',
  url: 'https://example.crm4.dynamics.com', organizationId: id(1) };
const cfg = { tenantId: id(2), clientId: id(3), environments: [env] };
const simulatedValue = randomId();
const config = validateConfig(cfg, simulatedValue);
const filter = new URLSearchParams({ correlationid: id(4) });
const row = i => ({ plugintracelogid: id(i), correlationid: id(4), depth: i, typename: 'Example' });
const list = (value, next) => Response.json({ value, '@odata.nextLink': next });
const next = env.url + '/api/data/v9.2/plugintracelogs?$skiptoken=abc%252f';
const signal = AbortSignal.timeout(20000);
const reader = fetchImpl => createReader(env, async () => 'delegated', fetchImpl);

test('only administrator-defined commercial Dataverse HTTPS origins are accepted', () => {
  assert.deepEqual(validateConfig(null), { environments: [] });
  assert.throws(() => validateConfig(cfg), /STUDIO_CLIENT_SECRET/);
  for (const url of ['http://example.crm.dynamics.com', 'https://other.example',
    'https://a.crm.dynamics.com.evil.example', env.url + '/api', env.url + ':9500']) {
    assert.throws(() => validateConfig({ ...cfg, environments: [{ ...env, url }] }, simulatedValue));
  }
  assert.throws(() => validateConfig({ ...cfg, environments: [env, env] }, simulatedValue));
});

test('typed queries reject extra fields, duplicate IDs, bad dates, zero GUIDs and windows over 24h', () => {
  const from = '2026-04-01T00:00:00Z', to = '2026-04-02T00:00:00Z';
  assert.equal(queryFilter(new URLSearchParams({ from, to })),
    'createdon ge 2026-04-01T00:00:00.000Z and createdon lt 2026-04-02T00:00:00.000Z');
  for (const key of ['correlationid', 'requestid', 'plugintracelogid'])
    assert.equal(queryFilter(new URLSearchParams({ [key]: id(4) })), key + ' eq ' + id(4));
  for (const params of [{}, { from, to: from }, { from, to: '2026-04-02T00:00:00.001Z' },
    { from: '2026-02-30T00:00:00Z', to }, { from, to, '$filter': 'x' },
    { requestid: id(0) }, { requestid: 'invalid' }, 'requestid=' + id(1) + '&requestid=' + id(2)]) {
    assert.throws(() => queryFilter(new URLSearchParams(params)), { status: 400 });
  }
});

test('summaries use opaque links, deduplicate by trace GUID and omit text and configuration', async () => {
  const calls = [];
  const data = [list([{ ...row(1), messageblock: 'private', profile: 'private' }], next),
    list([row(1), row(2)]), list([row(2)])];
  const result = await reader(async (url, init) => {
    calls.push(url);
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Prefer, 'odata.maxpagesize=250');
    return data.shift();
  }).search(filter, signal);
  assert.equal(calls[1], next);
  assert.equal(new URL(calls[2]).searchParams.get('$select'), 'plugintracelogid');
  assert.match(new URL(calls[2]).searchParams.get('$filter'), /exceptiondetails ne null/);
  assert.deepEqual(result.rows.map(r => r.hasexception), [false, true]);
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.equal(result.complete, true);
});

test('partial results and failed exception queries are visible without exposing errors', async () => {
  const data = [list(Array.from({ length: 2000 }, (_, i) => row(i + 1)), next),
    new Response('private upstream message', { status: 400 })];
  const result = await reader(async () => data.shift()).search(filter, signal);
  assert.equal(result.complete, false);
  assert.equal(result.rows.length, 2000);
  assert.ok(result.rows.every(r => r.hasexception === null));
  assert.match(result.warning, /Partial results/);
  assert.ok(!result.warning.includes('private'));
});

test('summary, exception and detail keys agree across GUID casing changes', async () => {
  const key = '218bc3a3-22aa-43ce-ba6e-000000000010';
  const original = { ...row(1), plugintracelogid: key.toUpperCase(), requestid: key.toUpperCase() };
  const data = [list([original]), list([{ plugintracelogid: key }]), Response.json(original)];
  const dv = reader(async () => data.shift());
  const {rows} = await dv.search(filter, signal);
  assert.equal(rows[0].plugintracelogid, key);
  assert.equal(rows[0].requestid, key);
  assert.equal(rows[0].hasexception, true);
  assert.equal((await dv.detail(key, signal)).plugintracelogid, key);
});

test('untrusted continuation, mismatched IDs and wrong organization fail closed', async () => {
  for (const link of ['https://evil.example/api/data/v9.2/plugintracelogs',
    env.url + '/api/data/v9.2/accounts', '/relative']) {
    let calls = 0;
    const dv = reader(async () => { calls++; return list([row(1)], link); });
    await assert.rejects(dv.search(filter, signal), { status: 502 });
    assert.equal(calls, 1);
  }
  await assert.rejects(reader(async () => Response.json(row(1))).detail(id(2), signal), { status: 502 });
  await assert.rejects(reader(async () => list([{ ...row(1), correlationid: id(3) }])).search(filter, signal), { status: 502 });
  await assert.rejects(reader(async () => Response.json({ OrganizationId: id(3), UserId: id(5) })).verify(signal),
    { status: 403 });
});

test('401 refresh and 429 backoff are bounded, long waits are reported', async () => {
  const flags = [];
  const data = [new Response('', { status: 401 }),
    new Response('', { status: 429, headers: { 'retry-after': '0' } }), list([])];
  const dv = createReader(env, async force => { flags.push(force); return 'delegated'; }, async () => data.shift());
  assert.deepEqual((await dv.search(filter, signal)).rows, []);
  assert.deepEqual(flags, [false, true, false]);
  const throttled = reader(async () => new Response('', { status: 429, headers: { 'retry-after': '120' } }));
  await assert.rejects(throttled.search(filter, signal), /120 seconds/);
});

const html = '<!doctype html><script>window.demo=true</script>';
async function setup(t, options = {}) {
  let challenge;
  const clientFactory = registration => {
    const { tenantId, clientId } = registration;
    options.onClient?.(registration);
    const user = options.user?.() || 'operator';
    const account = { username: user + '@example.com', homeAccountId: user };
    return {
      async getAuthCodeUrl(request) {
        assert.equal(request.prompt, 'select_account');
        challenge = request;
        return 'https://login.microsoftonline.com/authorize?state=' + request.state;
      },
      async acquireTokenByCode(request) {
        assert.equal(challenge.codeChallengeMethod, 'S256');
        assert.equal(createHash('sha256').update(request.codeVerifier).digest('base64url'), challenge.codeChallenge);
        assert.equal(request.redirectUri, ORIGIN + '/auth/callback');
        assert.deepEqual(request.scopes, challenge.scopes);
        assert.equal(request.scopes[0].endsWith('/user_impersonation'), true);
        return { tenantId: options.tenant || tenantId, account,
          idTokenClaims: { tid: options.claimTenant || tenantId, aud: options.audience || clientId,
            nonce: options.nonce || challenge.nonce } };
      },
      async acquireTokenSilent(request) {
        assert.equal(request.account.homeAccountId, user);
        return { account: options.silentAccount || account, tenantId: options.silentTenant || tenantId,
          accessToken: 'mock-token' };
      }
    };
  };
  const fetchImpl = async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer mock-token');
    assert.equal(init.method, 'GET');
    if (url.endsWith('WhoAmI')) return Response.json({
      OrganizationId: url.startsWith(env.url) ? env.organizationId : id(7), UserId: id(5)
    });
    if (url.includes('$top=1')) {
      assert.equal(init.headers.Prefer, undefined);
      return options.denied ? new Response('private', { status: 403 }) : list([]);
    }
    if (url.includes('organizations(')) return new Response('private', { status: 403 });
    if (url.includes('plugintracelogs(') && options.readDetail) return options.readDetail(url, init);
    if (url.includes('plugintracelogs('))
      return Response.json({ ...row(1), messageblock: 'hello', secureconfiguration: 'secret', configuration: 'secret' });
    return list([]);
  };
  const server = studioServer({ html, config: options.config || config, clientFactory, fetchImpl });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const request = (path, cookie, form, extra = {}) => new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.address().port, path, method: form ? 'POST' : 'GET',
      headers: { host: 'localhost:4317', cookie: cookie || '', origin: ORIGIN,
        'content-type': 'application/x-www-form-urlencoded', ...extra }
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        assert.equal(res.headers['cache-control'], 'no-store');
        const body = Buffer.concat(chunks).toString();
        resolve({ status: res.statusCode, body, headers: res.headers,
          data: body.startsWith('{') ? JSON.parse(body) : null,
          cookie: res.headers['set-cookie']?.[0].split(';')[0], location: res.headers.location });
      });
    });
    req.on('error', reject);
    req.end(form ? new URLSearchParams(form).toString() : undefined);
  });
  const start = await request('/api/environments');
  const connect = () => request('/auth/connect', start.cookie, { csrf: start.data.csrf, key: env.key });
  const callback = () => '/auth/callback?state=' + challenge.state + '&code=private';
  return { request, connect, callback, start };
}

test('local UI, CSP, no-store, single-use sign-in, CSRF, user isolation, details and logout', async t => {
  const { request, connect, callback, start } = await setup(t);
  const home = await request('/');
  assert.equal(home.body, html);
  assert.equal((await request('/Dataverse-Studio-v4.html')).body, html);
  assert.equal((await request('/environments.local.json')).status, 404);
  assert.equal(home.headers['referrer-policy'], 'same-origin');
  assert.match(home.headers['content-security-policy'], /script-src 'sha256-/);
  assert.match(start.headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Lax/);
  assert.ok(!start.body.includes(simulatedValue));
  assert.equal((await request('/api/environments', '', null, { host: 'invalid.test' })).status, 400);
  assert.equal((await request('/api/environments', '', null, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await request('/auth/connect', start.cookie, { key: 'dev', csrf: 'wrong' })).status, 403);
  assert.equal((await request('/auth/connect', start.cookie, { key: 'dev', csrf: start.data.csrf },
    { origin: 'https://example.com' })).status, 403);
  const pending = await connect();
  assert.equal(pending.status, 303);
  assert.ok(pending.location.startsWith('https://login.microsoftonline.com/'));
  assert.match((await request('/auth/callback?state=bad', pending.cookie)).location, /error=/);
  const signedIn = await request(callback(), pending.cookie);
  assert.equal(signedIn.location, '/');
  assert.notEqual(signedIn.cookie, pending.cookie);
  assert.match((await request(callback(), pending.cookie)).location, /error=/);
  const session = await request('/api/environments', signedIn.cookie);
  assert.equal(session.data.activeKey, env.key);
  assert.equal(session.data.setting, null);
  assert.equal(session.data.user, 'operator@example.com');
  assert.ok(!session.body.includes('mock-token'));
  const path = '/api/dev/traces/' + id(1);
  assert.equal((await request(path, start.cookie)).status, 401);
  assert.equal((await request('/api/another/traces', signedIn.cookie)).status, 403);
  const detail = await request(path, signedIn.cookie);
  assert.equal(detail.data.messageblock, 'hello');
  assert.ok(!detail.body.includes('secret'));
  assert.equal((await request('/auth/logout', signedIn.cookie, { csrf: 'wrong' })).status, 403);
  assert.equal((await request('/auth/logout', signedIn.cookie, { csrf: session.data.csrf })).status, 303);
  assert.equal((await request(path, signedIn.cookie)).status, 401);
});

test('tenant or nonce mismatches and missing read privilege never activate a session', async t => {
  for (const option of [{ tenant: id(8) }, { nonce: 'wrong' }, { denied: true }]) {
    const { connect, request, callback } = await setup(t, option);
    const pending = await connect();
    const failed = await request(callback(), pending.cookie);
    assert.match(failed.location, /error=/);
    assert.doesNotMatch(failed.location, /private/);
    assert.equal((await request('/api/environments', pending.cookie)).data.activeKey, null);
  }
});

test('switching cancels old reads, rejects stale cookies and binds the new organization', async t => {
  const other = { ...env, key: 'uat', organizationId: id(7), url: 'https://uat.crm.dynamics.com' };
  let unblock, started;
  const waiting = new Promise(resolve => { started = resolve; });
  const hold = new Promise(resolve => { unblock = resolve; });
  const options = {
    config: validateConfig({ ...cfg, environments: [env, other] }, simulatedValue),
    async readDetail(url) {
      if (url.startsWith(env.url)) {
        started();
        await hold; // A delayed upstream reply, even after cancellation.
        return Response.json({ ...row(1), messageblock: 'old content' });
      }
      return Response.json({ ...row(1), messageblock: 'new content' });
    }
  };
  const { request, connect, callback } = await setup(t, options);
  const pending = await connect();
  const old = await request(callback(), pending.cookie);
  const oldPath = '/api/dev/traces/' + id(1);
  const delayed = request(oldPath, old.cookie);
  await waiting;
  const session = await request('/api/environments', old.cookie);
  const switchLogin = await request('/auth/connect', old.cookie, { key: other.key, csrf: session.data.csrf });
  const current = await request(callback(), switchLogin.cookie);
  unblock();
  const expiredRead = await delayed;
  assert.notEqual(expiredRead.status, 200);
  assert.doesNotMatch(expiredRead.body, /old content/);
  assert.equal((await request(oldPath, old.cookie)).status, 401);
  assert.equal((await request(oldPath, current.cookie)).status, 403);
  assert.equal((await request('/api/uat/traces/' + id(1), current.cookie)).data.messageblock, 'new content');
});

test('a missing row preserves the session and revoked trace access clears it', async t => {
  let status = 404;
  const { request, connect, callback } = await setup(t, {
    readDetail: () => new Response('private', { status })
  });
  const pending = await connect();
  const { cookie } = await request(callback(), pending.cookie);
  const path = '/api/dev/traces/' + id(1);
  const expired = await request(path, cookie);
  assert.equal(expired.status, 404);
  assert.doesNotMatch(expired.body, /private/);
  assert.equal((await request('/api/environments', cookie)).data.activeKey, 'dev');
  status = 403;
  assert.equal((await request(path, cookie)).status, 403);
  assert.equal((await request('/api/environments', cookie)).data.activeKey, null);
  assert.equal((await request(path, cookie)).status, 401);
});

const partner = {
  key: 'partner', name: 'Partner sandbox', type: 'Sandbox', url: 'https://partner.crm.dynamics.com',
  organizationId: id(7), tenantId: id(9), clientId: id(10), tenantName: 'Partner directory',
  secretEnv: 'STUDIO_PARTNER_CLIENT_SECRET'
};

test('registration defaults, profile overrides and display names stay separate from credentials', () => {
  const variables = { STUDIO_CLIENT_SECRET: randomId(), STUDIO_PARTNER_CLIENT_SECRET: randomId() };
  const inputs = { ...cfg, tenantName: 'Default directory', environments: [env, partner] };
  const validated = validateConfig(inputs, variables);
  assert.equal(validated.environments[0].tenantName, 'Default directory');
  assert.equal(validated.environments[1].tenantName, 'Partner directory');
  for (const value of Object.values(variables)) assert.ok(!JSON.stringify(validated).includes(value));
  const noLabel = validateConfig({ ...inputs, environments: [{ ...partner, tenantName: undefined }] }, variables);
  assert.equal(noLabel.environments[0].tenantName, undefined);
  const explicit = validateConfig({ environments: [partner] }, { [partner.secretEnv]: variables[partner.secretEnv] });
  assert.equal(explicit.environments[0].key, 'partner');
  assert.throws(() => validateConfig(inputs, { STUDIO_CLIENT_SECRET: randomId() }), /STUDIO_PARTNER_CLIENT_SECRET/);
  for (const invalid of [
    { tenantId: 'common' }, { clientId: 'arbitrary' }, { tenantName: '   ' },
    { secretEnv: 'bad name' }, { clientSecret: randomId() }, { secret: randomId() }
  ]) {
    assert.throws(() => validateConfig({ environments: [{ ...partner, ...invalid }] }, variables));
  }
});

test('switching tenants uses only the selected app, account and credential and closes the old session', async t => {
  const variables = { STUDIO_CLIENT_SECRET: randomId(), STUDIO_PARTNER_CLIENT_SECRET: randomId() };
  const registrations = [];
  let user = 'owner';
  const { request, connect, callback, start } = await setup(t, {
    config: validateConfig({ ...cfg, tenantName: 'Home', environments: [env, partner] }, variables),
    onClient: value => registrations.push(value), user: () => user
  });
  assert.deepEqual(start.data.environments.map(e => e.tenantName), ['Home', 'Partner directory']);
  const first = await connect();
  const initial = await request(callback(), first.cookie);
  const home = await request('/api/environments', initial.cookie);
  assert.equal(home.data.user, 'owner@example.com');
  user = 'guest';
  const pending = await request('/auth/connect', initial.cookie, {
    key: partner.key, csrf: home.data.csrf, tenantId: cfg.tenantId, clientId: cfg.clientId
  });
  assert.equal((await request('/api/dev/traces/' + id(1), initial.cookie)).status, 401);
  const result = await request(callback(), pending.cookie);
  assert.equal(result.location, '/');
  const session = await request('/api/environments', result.cookie);
  assert.equal(session.data.user, 'guest@example.com');
  assert.equal(session.data.activeKey, partner.key);
  assert.equal((await request('/api/partner/traces/' + id(1), result.cookie)).status, 200);
  assert.equal((await request('/api/dev/traces/' + id(1), result.cookie)).status, 403);
  assert.deepEqual(registrations.map(r => [r.tenantId, r.clientId]),
    [[cfg.tenantId, cfg.clientId], [partner.tenantId, partner.clientId]]);
  assert.ok(registrations[0].secret === variables.STUDIO_CLIENT_SECRET);
  assert.ok(registrations[1].secret === variables.STUDIO_PARTNER_CLIENT_SECRET);
  for (const reply of [start, first, initial, home, pending, result, session]) {
    for (const value of [...Object.values(variables), partner.secretEnv, cfg.clientId, partner.clientId,
      cfg.tenantId, partner.tenantId]) assert.ok(!JSON.stringify(reply).includes(value));
  }
});

test('choosing another account in the same profile rotates the cookie and the MSAL cache', async t => {
  let count = 0;
  const { request, connect, callback } = await setup(t, { user: () => 'user' + (++count) });
  const first = await connect();
  const initial = await request(callback(), first.cookie);
  const home = await request('/api/environments', initial.cookie);
  assert.equal(home.data.user, 'user1@example.com');
  const pending = await request('/auth/connect', initial.cookie, { key: env.key, csrf: home.data.csrf });
  const current = await request(callback(), pending.cookie);
  const session = await request('/api/environments', current.cookie);
  assert.equal(session.data.user, 'user2@example.com');
  assert.equal(session.data.activeKey, env.key);
  assert.notEqual(session.data.csrf, home.data.csrf);
  assert.notEqual(current.cookie, initial.cookie);
  assert.equal((await request('/api/dev/traces/' + id(1), initial.cookie)).status, 401);
  const path = '/api/dev/traces/' + id(1);
  const staleTab = await request(path, current.cookie, null, { 'X-Studio-Session': home.data.csrf });
  assert.equal(staleTab.status, 401);
  assert.ok(!staleTab.body.includes('hello'));
  const newTab = await request(path, current.cookie, null, { 'X-Studio-Session': session.data.csrf });
  assert.equal(newTab.status, 200);
  assert.equal(newTab.data.messageblock, 'hello');
});

test('mismatched audience, tenant claims or refreshed account cannot activate a profile', async t => {
  for (const options of [
    { audience: partner.clientId }, { claimTenant: partner.tenantId },
    { silentTenant: partner.tenantId }, { silentAccount: { homeAccountId: 'other' } }
  ]) {
    const { request, connect, callback } = await setup(t, options);
    const pending = await connect();
    const rejected = await request(callback(), pending.cookie);
    assert.match(rejected.location, /error=/);
    assert.equal((await request('/api/environments', pending.cookie)).data.activeKey, null);
  }
});
