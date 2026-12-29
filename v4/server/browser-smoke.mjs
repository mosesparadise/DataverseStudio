// Optional browser check. Run npm run smoke with Playwright and Chromium installed.
// The real Studio server and HTML are used. Both external services are simulated.
import { createRequire } from 'node:module';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { studioServer } from './server.mjs';
import { validateConfig, ORIGIN, randomId } from './auth.mjs';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Install optional Playwright and Chromium as described in server/README.md.');
  process.exit(1);
}

const id = n => '218BC3A3-22AA-43CE-BA6E-' + String(n).padStart(12, '0');
const profile = (n, key, name, type) => ({
  key, name, type, organizationId: id(n), url: 'https://' + key + '.crm4.dynamics.com'
});
const config = validateConfig({
  tenantId: id(1), clientId: id(2), tenantName: 'Northwind',
  environments: [
    profile(3, 'test', 'Mock Azure Lab', 'Sandbox'),
    { ...profile(4, 'other', 'Mock Commerce', 'Production'), tenantName: 'Contoso',
      tenantId: id(7), clientId: id(8), secretEnv: 'STUDIO_OTHER_CLIENT_SECRET' }
  ]
}, { STUDIO_CLIENT_SECRET: randomId(), STUDIO_OTHER_CLIENT_SECRET: randomId() });

let accountName = 'engineer';
const clientFactory = ({tenantId, clientId}) => {
  const account = { username: accountName + '@example.test', homeAccountId: accountName };
  return {
    async getAuthCodeUrl({state, prompt}) {
      assert.equal(prompt, 'select_account');
      return 'https://login.microsoftonline.com/authorize?state=' + state;
    },
    acquireTokenByCode: async ({ nonce }) => ({
      account, tenantId, idTokenClaims: { nonce, tid: tenantId, aud: clientId }
    }),
    acquireTokenSilent: async () => ({ account, tenantId, accessToken: 'mock-' + tenantId })
  };
};

const start = Date.now() - 120000;
const time = ms => new Date(start + ms).toISOString();
const trace = (org, i) => ({
  plugintracelogid: id(9 + i), correlationid: id(6), requestid: id(20 + i),
  createdon: time(200 - i * 25), depth: i + 1, mode: 0, operationtype: 1,
  typename: org.key + '.' + (i ? 'LookupStock' : 'CheckInventory'),
  pluginstepid: id(90 + i), messagename: i ? 'Create' : 'Update',
  primaryentity: i ? 'new_inventory' : 'order', performanceexecutionstarttime: time(20 * i),
  performanceexecutionduration: i ? 30 : 200
});

let reads = 0;
let details = 0;
let detailError = 0;
let partialExpansion = false;
let correlationReads = 0;
async function fetchImpl(url, init) {
  const { origin, pathname, searchParams } = new URL(url);
  const org = config.environments.find(e => e.url === origin);
  assert.ok(org);
  assert.equal(init.method, 'GET');
  assert.equal(init.headers.Authorization, 'Bearer mock-' + id(org.key === 'test' ? 1 : 7).toLowerCase());
  reads++;
  if (pathname.endsWith('WhoAmI')) return Response.json({ OrganizationId: org.organizationId, UserId: id(org.key === 'test' ? 5 : 55) });
  if (pathname.includes('organizations(')) return Response.json({ plugintracelogsetting: org.key === 'test' ? 2 : 1 });
  if (searchParams.has('$top')) return Response.json({ value: [] });
  const rows = [trace(org, 0), trace(org, 1)];
  if (pathname.includes('plugintracelogs(')) {
    details++;
    if (detailError) return new Response('upstream-only', { status: detailError });
    const row = rows.find(t => pathname.includes(t.plugintracelogid.toLowerCase()));
    return Response.json({
      ...row, messageblock: org.name + ' <b>data</b> <script>window.bad=true</script>',
      exceptiondetails: row.depth === 2 ? 'Synthetic failure in ' + org.key : null
    });
  }
  const filter = searchParams.get('$filter');
  if (filter.startsWith('correlationid eq ') && !filter.includes('exceptiondetails')) {
    correlationReads++;
    if (partialExpansion) {
      // The source keeps repeating the parent across continuation pages, with
      // the exact request hit still beyond the adapter's bounded page budget.
      const next = new URL(url);
      next.searchParams.set('$skiptoken', String(correlationReads));
      return Response.json({ value: [rows[0]], '@odata.nextLink': next.href });
    }
  }
  let matches = rows.filter(t => !filter.includes('exceptiondetails') || t.depth === 2);
  for (const field of ['requestid', 'plugintracelogid', 'correlationid']) {
    if (filter.includes(field + ' eq ')) matches = matches.filter(t => filter.includes(t[field].toLowerCase()));
  }
  return Response.json({ value: matches });
}

const server = studioServer({ config, clientFactory, fetchImpl });
// Replace the redirect in this fixture only. The browser never leaves localhost.
// Both the form and the callback go through the adapter's real cookie and CSRF checks.
server.prependListener('request', (req, res) => {
  const write = res.writeHead.bind(res);
  res.writeHead = (status, headers, ...args) => {
    if (headers?.Location?.startsWith('https://login.microsoftonline.com/')) {
      const state = new URL(headers.Location).searchParams.get('state');
      headers.Location = '/auth/callback?state=' + encodeURIComponent(state) + '&code=FAKE';
    }
    return write(status, headers, ...args);
  };
});

let browser;
try {
  server.listen(4317, '127.0.0.1');
  await once(server, 'listening');
  browser = await chromium.launch({
    headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  });
  const context = await browser.newContext({ viewport: { width: 1550, height: 940 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.context().route('**/*', route => {
    if (new URL(route.request().url()).origin === ORIGIN) return route.continue();
    errors.push('Unexpected browser destination');
    return route.abort();
  });
  page.setDefaultTimeout(8000);
  const click = (action, selector = '') => page.locator('[data-action="' + action + '"]' +
    selector + ':visible').first().click();
  const ready = selector => page.locator(selector).first().waitFor();
  const present = text => page.getByText(text, { exact: false }).first().waitFor();
  const body = () => page.locator('body').innerText();
  const inspector = tab => click('detail-tab', '[data-tab="' + tab + '"]');
  const chooseExecution = () => page.locator('.execution-row .node-label')
    .filter({hasText: 'LookupStock'}).first().click();

  async function checkPhoneWidth(selector) {
    const control = page.locator(selector).first();
    await control.waitFor();
    const box = await control.boundingBox();
    assert.ok(box && box.width > 20 && box.x >= -1 &&
      box.x + box.width <= page.viewportSize().width + 1, selector + ' should fit on the phone screen');
  }
  async function signIn(key, user, mobile = false) {
    accountName = user;
    if (mobile) await checkPhoneWidth('[data-action="live-select"][data-key="' + key + '"]');
    await click('live-select', '[data-key="' + key + '"]');
    if (mobile) await checkPhoneWidth('[data-action="live-confirm"]');
    await click('live-confirm');
    await ready('.trace-card');
    const target = config.environments.find(e => e.key === key);
    await present(target.name);
    await present(user + '@example.test');
    if (mobile) {
      for (const selector of ['.live-context', '#live-kind', '#trace-search', '#live-range'])
        await checkPhoneWidth(selector);
      await page.locator('.live-context').click();
      await checkPhoneWidth('[data-action="live-select"][data-key="other"]');
      await click('close-modal');
      await page.setViewportSize({ width: 1550, height: 940 });
      console.log('Passed mobile profile picker, account menu and search control visibility.');
    }
    await ready('.execution-row .node-label');
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(ORIGIN);
  await signIn('test', 'engineer', true);
  partialExpansion = true;
  await page.locator('#live-kind').selectOption('requestid');
  await page.locator('#trace-search').fill(id(21));
  await page.locator('#trace-search').press('Enter');
  await present('Exact ID');
  await present('Kept 1 original search row');
  partialExpansion = false;
  await ready('.execution-row .node-label');
  await click('graph-view', '[data-view="tree"]');
  assert.equal(await page.locator('.execution-row').count(), 2);
  assert.equal(await page.locator('.operation-row').count(), 2);
  await chooseExecution();
  assert.ok((await page.locator('.execution-inspector').innerText()).includes('LookupStock'));
  console.log('Passed partial expansion with a retained request match beyond the page limit.');
  await inspector('logs');
  await present('Mock Azure Lab <b>data</b>');
  assert.equal(await page.evaluate(() => !!window.bad), false);
  await inspector('exception');
  await present('Synthetic failure in test');
  assert.ok(details >= 2);
  await click('save');
  await page.locator('#save-title').fill('Inventory review');
  await page.locator('#save-note').fill('Recheck the selected inventory execution.');
  await click('confirm-save');
  await click('nav', '[data-route="investigations"]');
  await present('Inventory review');
  await present('Recheck the selected inventory execution.');
  const beforeReopen = correlationReads;
  await click('open-saved');
  await ready('.execution-row .node-label');
  assert.ok(correlationReads > beforeReopen, 'Opening a saved investigation should query Dataverse again');
  assert.ok((await page.locator('.execution-inspector').innerText()).includes('LookupStock'));
  const persisted = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  assert.ok(!persisted.includes('Mock Azure Lab <b>data</b>'));
  assert.ok(!persisted.includes('Synthetic failure in test'));
  assert.ok(!persisted.includes('Recheck the selected inventory execution.'));
  console.log('Passed in-tab bookmark, saved note, fresh read and execution selection.');
  await click('copy-link');
  await page.waitForFunction(() => !!location.hash);
  const link = page.url();
  await page.reload();
  await ready('.execution-row .node-label');
  assert.equal(page.url(), link);
  console.log('Passed sign-in, request search, correlation expansion, escaped text and deep link.');

  const secondTab = await page.context().newPage();
  secondTab.setDefaultTimeout(8000);
  secondTab.on('pageerror', error => errors.push(error.message));
  await secondTab.goto(link);
  await secondTab.locator('.execution-row').first().waitFor();
  await page.bringToFront();
  await click('live-account');
  await signIn('other', 'analyst');
  await secondTab.getByText('Reconnect to continue', {exact: false}).first().waitFor();
  assert.equal(await secondTab.locator('.execution-row').count(), 0);
  assert.ok(!(await secondTab.locator('body').innerText()).includes('engineer@example.test'));
  await secondTab.close();
  await chooseExecution();
  await inspector('logs');
  await present('Mock Commerce <b>data</b>');
  assert.ok(!(await body()).includes('Mock Azure Lab'));
  assert.ok(!(await body()).includes('engineer@example.test'));
  detailError = 404;
  await inspector('exception');
  await present('may have expired');
  detailError = 403;
  await inspector('logs');
  await present('Dataverse denied');
  assert.ok(!(await body()).includes('Mock Commerce <b>data</b>'));
  detailError = 0;
  console.log('Passed tenant and account switch, stale-tab clearing, expired row and access revocation.');

  await signIn('test', 'engineer');
  await chooseExecution();
  await page.context().clearCookies();
  await inspector('logs');
  await present('Reconnect to continue');
  await signIn('test', 'reviewer');
  await click('live-account');
  await click('live-logout');
  await ready('[data-action="live-select"]');
  await page.goBack();
  await ready('[data-action="live-select"]');
  assert.ok(!(await body()).includes('reviewer@example.test'));
  assert.ok(!(await body()).includes('LookupStock'));
  assert.deepEqual(errors, []);
  console.log('Passed expired session, reconnection, sign-out and browser Back.');
  console.log(reads + ' simulated Dataverse reads. All browser checks passed.');
} finally {
  await browser?.close();
  server.close();
}
