import assert from 'node:assert/strict'
import { test } from 'node:test'
import { desktopRequestOptions, isDesktopGuid, parseDesktopConnection, sandboxOrigin } from '../src/desktopConnection.ts'

test('desktop POSTs preserve the WebKit origin without allowing external requests, redirects or caching', () => {
  const signal = new AbortController().signal
  const headers = { 'X-CSRF-Token': 'fixture' }
  const post = { method: 'POST', body: '{}', signal, headers }
  const policy = { mode: 'same-origin', redirect: 'error', cache: 'no-store' }
  assert.deepEqual(desktopRequestOptions({ ...post, referrerPolicy: 'no-referrer', mode: 'cors', redirect: 'follow' }),
    { ...post, ...policy, referrerPolicy: 'same-origin' })
  assert.deepEqual(desktopRequestOptions({ signal }), { ...policy, signal, referrerPolicy: 'no-referrer' })
})

const origin = 'https://sales-uat.crm4.dynamics.com'
const url = 'Url=' + origin
const tenantId = 'aaaaaaaa-1111-4111-8111-123456789abc'
const clientId = 'bbbbbbbb-2222-4222-8222-123456789abc'
const organizationId = 'cccccccc-3333-4333-8333-123456789abc'
const zero = '00000000-0000-0000-0000-000000000000'

function rejected(raw: string, sensitive?: boolean) {
  const result = parseDesktopConnection(raw)
  assert.equal(result.ok, false)
  if (typeof sensitive === 'boolean') assert.equal(result.sensitive, sensitive)
  assert.ok(result.error.length > 0)
  assert.deepEqual(Object.keys(result).sort(), ['error', 'ok', 'sensitive'])
  assert.doesNotMatch(JSON.stringify(result), /fixture-private|sales-uat|123456789abc/i)
}

test('desktop import reduces an OAuth string to normalized public settings only', () => {
  const raw = [
    "  Auth Type = 'oAuth' ", ' SERVICE URI = "HTTPS://SALES-UAT.CRM4.DYNAMICS.COM/"',
    "App Id = '" + clientId.toUpperCase() + "'", ' DirectoryId=' + tenantId,
    'OrgId=' + organizationId, 'Reply URL=HTTP://LOCALHOST/', 'Login Prompt=selectAccount',
    'Skip Discovery="False"'
  ].join(';\r\n') + ';\t'
  assert.deepEqual(parseDesktopConnection(raw), { ok: true, value: { origin, clientId, tenantId, organizationId } })
})

test('desktop import supports alternate names and leaves missing settings absent', () => {
  for (const key of ['URL', 'server', 'ServiceUrl', 'Service Url', 'ServiceUri', 'Service URI']) {
    assert.deepEqual(parseDesktopConnection(key + '=' + origin), { ok: true, value: { origin } })
  }
  for (const key of ['ClientId', 'Client ID', 'ApplicationId', 'Application Id', 'AppId']) {
    assert.deepEqual(parseDesktopConnection(url + ';' + key + '=' + clientId), { ok: true, value: { origin, clientId } })
  }
  for (const prompt of ['Always', 'Auto', 'SelectAccount']) {
    const raw = url + ';AuthType=OAuth;TenantId=' + tenantId + ';Organization ID=' + organizationId +
      ';RedirectUri=http://localhost;LoginPrompt=' + prompt
    assert.deepEqual(parseDesktopConnection(raw), { ok: true, value: { origin, tenantId, organizationId } })
  }
})

test('a bare sandbox URL and a connection string use the same normalized destination', () => {
  for (const raw of [origin, origin.toUpperCase() + '/', ' ' + origin + '; ', url + ';RequireNewInstance=true']) {
    assert.deepEqual(parseDesktopConnection(raw), { ok: true, value: { origin } })
  }
  for (const suffix of ['/api/data/v9.2', ':443', '/..', ';AuthType=OAuth', '?code=fixture-private', '#token']) {
    rejected(origin + suffix)
  }
  rejected(url + ';RequireNewInstance=false')
  rejected(url + ';RequireNewInstance=True;Require New Instance=True')
})

test('quick sign-in accepts only the sandbox root, never new settings or a connection string', () => {
  assert.equal(sandboxOrigin('  ' + origin.toUpperCase() + '/ '), origin)
  for (const input of ['', url, url + ';ClientId=' + clientId, origin + '?token=fixture-private',
    origin + '#foo', origin + ';', origin + '/main.aspx', 'https://user@sales.crm4.dynamics.com']) {
    assert.equal(sandboxOrigin(input), null)
  }
})

test('desktop import validates raw commercial organization origins before normalization', () => {
  for (const host of ['a.crm.dynamics.com', 'a'.repeat(63) + '.crm21.dynamics.com']) {
    const target = 'https://' + host
    assert.deepEqual(parseDesktopConnection('Url=' + target + '/'), { ok: true, value: { origin: target } })
  }
  for (const candidate of [
    'http://sales.crm4.dynamics.com', '//sales.crm4.dynamics.com', 'https://127.0.0.1', 'http://localhost',
    'https://GLOBALDISCO.crm.dynamics.com', 'https://sales.api.crm4.dynamics.com', origin + '.example.org',
    'https://-a.crm.dynamics.com', 'https://a-.crm.dynamics.com', 'https://a.crm123.dynamics.com',
    'https://' + 'a'.repeat(64) + '.crm.dynamics.com', origin + '.', origin + '//', origin + '/.',
    origin + '/api/data/v9.2', origin + '/a/..', origin + '/%2e', origin + ':443', origin + ':8000/',
    origin + '\\', origin.replace('sales', 'sa\tles'), origin.replace('sales', 'sa\nles'),
    origin.replace('sales', 'sáles'), origin.replace('sales', 'K'), origin.replace('sales', 's%61les')
  ]) {
    rejected('URL=' + candidate)
    assert.equal(sandboxOrigin(candidate), null)
  }
})

test('desktop import rejects duplicate options across aliases, including equal values', () => {
  for (const pair of [
    url, 'Server=https://elsewhere.crm.dynamics.com', 'Service URI=' + origin,
    'ClientId=' + clientId + ';APP ID=' + clientId, 'TenantId=' + tenantId + ';directory id=' + organizationId,
    'OrganizationId=' + organizationId + ';orgId=' + organizationId, 'authType=OAuth;Authentication Type=OAuth',
    'RedirectUri=http://localhost;replyURL=http://localhost/', 'LoginPrompt=Auto;login prompt=Always',
    'SkipDiscovery=false;Skip Discovery=False'
  ]) rejected(url + ';' + pair, false)
})

test('desktop import rejects malformed strings, unsupported settings and noninteractive options', () => {
  for (const raw of [
    '', '   ', ';', 'AuthType=OAuth', 'TenantId=' + tenantId, 'Url', 'Url=', 'Url=""', 'Url=="' + origin + '"',
    'Url="' + origin + "'", 'Url="' + origin + '"ignored', "Url='" + origin + ";ignored=value'",
    'Url=' + origin + '\0', ';' + url, url + ';;', url + ';;TenantId=' + tenantId, url + ';=ignored',
    url + ';fixture-private=ignored', url + ';constructor=private', url + ';__proto__=private',
    url + ';LoginPrompt=Never', url + ';SkipDiscovery=true', url + ';Redirect URI=http://localhost:8080',
    url + ';RedirectUri=https://elsewhere.example.org', url + ';ReplyUrl=http://localhost.example.org',
    url + ';redirecturi=http://localhost/../', url + ';replyUrl=https://localhost'
  ]) rejected(raw)
  assert.ok(parseDesktopConnection(url.padEnd(4096)).ok)
  rejected(url.padEnd(4097), true)
})

test('desktop IDs must be nonzero GUIDs and a supplied invalid ID cannot become an omitted field', () => {
  assert.ok(isDesktopGuid(tenantId.toUpperCase()))
  for (const bad of ['', zero, tenantId.replaceAll('-', ''), '{' + clientId + '}', 'fixture-private']) {
    assert.equal(isDesktopGuid(bad), false)
    for (const name of ['TenantId', 'ClientId', 'OrganizationId']) rejected(url + ';' + name + '=' + bad)
  }
})

test('desktop import flags credentials for clearing even after a syntax error, alias or malformed quote', () => {
  for (const name of [
    'Password', 'PassWord', 'pwd', 'User ID', 'username', 'UID', 'UPN', 'LoginHint', 'Client Secret',
    'Client_Secret', 'ClientSecretValue', 'BearerToken', 'TokenCacheStorePath', 'Access Token',
    'RefreshToken', 'API Key', 'CertificateThumbprint', 'ClientAssertion', 'Private Key', 'Client Credentials',
    'SharedAccessKey', 'AuthCode', 'Access Code', 'SAS'
  ]) {
    for (const prefix of [url, 'bad;' + url, url + ';' + url, 'Url="fixture-private'])
      rejected(prefix + ';' + name + ' = "fixture-private;more"', true)
  }
  for (const auth of ['ClientSecret', 'Certificate', 'Office365', 'AD', 'OAuth2', 'fixture-private']) {
    rejected(url + ';AuthType=OAuth;Authentication Type="' + auth + '"', true)
  }
  rejected(url + '?code=fixture-private', true)
  rejected(url + '#fixture-private', true)
  rejected('Url=https://user:fixture-private@sales.crm4.dynamics.com', true)
})
