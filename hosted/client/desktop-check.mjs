// Start the actual sandboxed Electron host with its published .NET engine.
// No tenant or test server. All four executions come from the offline fixtures.
import { _electron as electron } from 'playwright'
import { expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const shell = resolve(import.meta.dirname, '../../desktop/electron')
const app = await electron.launch({
  executablePath: createRequire(resolve(shell, 'package.json'))('electron'),
  args: [shell], chromiumSandbox: true, timeout: 25_000
})
try {
  const page = await app.firstWindow({ timeout: 15_000 })
  page.setDefaultTimeout(5500)
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const image = async name => {
    if (process.env.STUDIO_SHOTS) await page.screenshot({ path: resolve(process.env.STUDIO_SHOTS, name + '.png') })
  }
  const requests = []
  page.on('request', r => requests.push(new URL(r.url())))
  await expect(button('Explore sample data')).toBeVisible()
  const { urlSignIn } = await page.evaluate(async () => (await fetch('/desktop/options')).json())
  const environment = page.getByRole('textbox', { name: 'Environment URL' })
  if (urlSignIn) {
    await expect(environment).toBeVisible()
  } else {
    await expect(page.getByText(/URL sign-in needs a copy configured/)).toBeVisible()
    await expect(button('Sign in with Microsoft')).toHaveCount(0)
  }
  await image('home')
  await click('Advanced sign-in')
  await expect(page.getByText('Directory (tenant) ID', { exact: true })).toBeVisible()
  await page.getByRole('combobox').selectOption('manual')
  await image('settings')
  await click('Back')

  // Exercise the actual UI with a local sign-in stub. No account, browser prompt or
  // tenant requests. Restore the normal transport before testing the offline engine.
  await page.evaluate(() => {
    const original = window.fetch
    const starts = []
    const clipboard = navigator.clipboard
    window.desktopTest = {
      starts, restore: () => { window.fetch = original; delete clipboard.writeText }
    }
    // Keep the host clipboard untouched, including when the platform denies write access.
    clipboard.writeText = async value => {
      if (window.desktopTest.denyCopy) throw Error('Clipboard unavailable')
      window.desktopTest.copied = value
    }
    window.fetch = async (url, options) => {
      if (url === '/desktop/options') return Response.json({ urlSignIn: true })
      if (window.desktopTest.connected && url === '/api/v1/session') {
        const organizationId = 'cccccccc-3333-4333-8333-123456789abc'
        const profileKey = 'org-' + organizationId.replaceAll('-', '')
        return Response.json({
          generation: 'synthetic_connection_01', operatorLabel: 'Demo tester',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          profiles: [{ profileKey, label: 'Synthetic sandbox', tenantLabel: 'sales-uat.crm4.dynamics.com', environmentType: 'Sandbox' }],
          activeScope: { profileKey, organizationId, accountLabel: 'Demo tester', loggingSetting: 'unknown',
            settingObservedAt: null, captureCoverage: 'unknown' },
          capabilities: { investigate: true, inspectMaskedText: true, revealOriginal: false,
            readRegistration: false, exportDiagnostics: false }
        }, { headers: { 'X-CSRF-Token': 'synthetic_request_token', 'X-Studio-Features': 'views,links,bookmarks,analytics' } })
      }
      if (window.desktopTest.connected && url === '/api/v1/disconnect') {
        window.desktopTest.connected = false
        return new Response(null, { status: 204 })
      }
      if (url !== '/desktop/start') return original(url, options)
      starts.push(JSON.parse(options.body))
      if (starts.length === 4) return Response.json({ code: 'tenant_discovery_failed' }, { status: 403 })
      if (starts.length === 3 || starts.length === 6 || starts.length === 7) {
        window.desktopTest.connected = true
        return new Response(null, { status: 204 })
      }
      if (starts.length === 2 || starts.length === 5) {
        await new Promise((_, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
        })
      }
      return Response.json({ code: 'profile_denied' }, { status: 403 })
    }
  })
  const submitted = () => page.evaluate(() => window.desktopTest.starts)
  const tenantId = 'aaaaaaaa-1111-4111-8111-123456789abc'
  const clientId = 'bbbbbbbb-2222-4222-8222-123456789abc'
  const organizationId = 'cccccccc-3333-4333-8333-123456789abc'
  const origin = 'https://sales-uat.crm4.dynamics.com'
  const string = page.getByRole('textbox', { name: 'Connection string', exact: true })
  const tenant = page.getByLabel('Directory (tenant) ID')
  const client = page.getByLabel('Application (client) ID')
  const approve = page.getByRole('checkbox', { name: /permission to read/ })
  const alert = page.getByRole('alert')
  await click('Use a connection string')
  await expect(string).toBeFocused()
  await string.evaluate(input => {
    const data = new DataTransfer()
    data.setData('text/plain', 'Url=https://demo.crm.dynamics.com;ClientSecret=synthetic-private')
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    if (input.dispatchEvent(event)) throw Error('Expected credential paste to be rejected')
  })
  await expect(string).toHaveValue('')
  await expect(alert).toContainText(/credentials/)
  await string.fill('AuthType=OAuth;Password=synthetic-private')
  await click('Review connection')
  await expect(string).toHaveValue('')
  await expect(page.locator('body')).not.toContainText('synthetic-private')
  await string.fill('Url=' + origin + ';Server=' + origin)
  await click('Review connection')
  await expect(alert).toContainText('only once')
  await click('Use template')
  await expect(string).toHaveValue(/AuthType=OAuth;/)
  await string.fill('AuthType=OAuth;\nServiceUri=' + origin + '/;\nAppId=' + clientId + ';\nTenantId=' + tenantId + ';')
  await image('connection-string')
  await click('Review connection')
  await expect(page.getByText(origin, { exact: true })).toBeVisible()
  await expect(tenant).toHaveValue(tenantId)
  await expect(client).toHaveValue(clientId)
  await expect(string).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Review connection' })).toBeFocused()
  await image('review-connection')
  const safeString = 'AuthType=OAuth;Url=' + origin + ';TenantId=' + tenantId + ';ClientId=' + clientId + ';'
  await click('Copy connection string')
  assert.equal(await page.evaluate(() => window.desktopTest.copied), safeString)
  await page.evaluate(() => { window.desktopTest.denyCopy = true })
  await click('Copy connection string')
  await expect(page.getByLabel('Press Ctrl+C to copy the connection string')).toHaveValue(safeString)
  await click('Sign in and connect')
  assert.deepEqual(await submitted(), [])
  await approve.check()
  await tenant.fill('invalid')
  await expect(approve).not.toBeChecked()
  await approve.check()
  await click('Sign in and connect')
  await expect(alert).toContainText('nonzero GUID')
  await tenant.fill(tenantId)
  await approve.check()
  await click('Sign in and connect')
  await expect(alert).toContainText('No approved sandbox')
  const request = { mode: 'connectionString', approved: true, origin, tenantId, clientId }
  assert.deepEqual(await submitted(), [request])
  await click('Back')
  await expect(string).toHaveValue(safeString)
  await string.fill('Url=' + origin + ';OrgId=' + organizationId + (urlSignIn ? ';TenantId=' + tenantId : ''))
  await click('Review connection')
  await expect(tenant).toHaveValue(urlSignIn ? tenantId : '')
  await expect(client).toHaveValue('')
  await expect(approve).not.toBeChecked()
  await tenant.fill(tenantId)
  await client.fill(clientId)
  await approve.check()
  await click('Sign in and connect')
  await click('Cancel')
  await expect(alert).toContainText('Sign-in cancelled')
  assert.deepEqual(await submitted(), [request, { ...request, organizationId }])
  await click('Back')
  await click('Back')
  await click('Use a connection string')
  await expect(string).toHaveValue('')
  await string.fill(urlSignIn ? 'Url=' + origin + ';ClientId=' + clientId : origin)
  await click('Review connection')
  await expect(page.getByText(origin, { exact: true })).toBeVisible()
  await expect(tenant).toHaveValue('')
  await expect(client).toHaveValue(urlSignIn ? clientId : '')
  await expect(button('Copy connection string')).toHaveCount(0)
  await tenant.fill(tenantId)
  await client.fill(clientId)
  await approve.check()
  await click('Sign in and connect')
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Synthetic sandbox')
  await expect(page.getByText('Live sandbox', { exact: true })).toBeVisible()
  await click('Trace Explorer')
  await expect(button('Search')).toBeVisible()
  await expect(button('Run sample trace')).toHaveCount(0)
  await click('Disconnect')
  await expect(button('Use a connection string')).toBeVisible()
  assert.deepEqual(await submitted(), [request, { ...request, organizationId }, request])
  console.log('Passed connection string validation, review, approval, sanitized requests, rejection and cancellation.')

  // The URL path never submits tenant or client settings. Simulate configured packages
  // even when exercising the standalone, unconfigured engine distribution.
  await expect(environment).toBeVisible()
  await expect(tenant).toHaveCount(0)
  await expect(client).toHaveCount(0)
  await environment.evaluate(input => {
    const data = new DataTransfer()
    data.setData('text/plain', 'https://org.crm4.dynamics.com/?token=synthetic-private')
    if (input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))) {
      throw Error('URL field accepted a pasted token')
    }
  })
  await expect(environment).toHaveValue('')
  await expect(alert).toContainText('Paste only')
  await environment.fill('https://sales-uat.crm4.dynamics.com.invalid')
  await approve.check()
  await click('Sign in with Microsoft')
  await expect(alert).toContainText('HTTPS environment URL')
  await expect(approve).not.toBeChecked()
  await environment.fill('https://another.crm.dynamics.com')
  await approve.check()
  await environment.fill(origin.toUpperCase() + '/')
  await expect(approve).not.toBeChecked()
  await click('Sign in with Microsoft')
  assert.equal((await submitted()).length, 3)
  await approve.check()
  await click('Sign in with Microsoft')
  await expect(alert).toContainText('identify the Microsoft directory')
  await expect(approve).not.toBeChecked()
  const quick = { mode: 'url', approved: true, origin }
  assert.deepEqual((await submitted()).at(-1), quick)
  await image('directory-unavailable')
  await approve.check()
  await click('Sign in with Microsoft')
  await click('Cancel')
  await expect(alert).toContainText('Sign-in cancelled')
  await environment.fill(origin + '/')
  await approve.check()
  await environment.blur()
  await image('url-sign-in')
  await click('Sign in with Microsoft')
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Synthetic sandbox')
  await click('Trace Explorer')
  await expect(button('Search')).toBeVisible()
  await click('Disconnect')
  await expect(environment).toHaveValue('')
  await click('Use a connection string')
  await string.fill('Url=' + origin + ';OrgId=' + organizationId)
  await click('Review connection')
  await expect(tenant).toHaveCount(0)
  await expect(client).toHaveCount(0)
  await expect(button('Copy connection string')).toBeVisible()
  await image('url-review')
  await approve.check()
  await click('Sign in and connect')
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Synthetic sandbox')
  await click('Disconnect')
  await expect(environment).toBeVisible()
  assert.deepEqual((await submitted()).slice(3), [quick, quick, quick, { ...quick, organizationId }])
  await page.evaluate(() => {
    window.desktopTest.restore()
    delete window.desktopTest
  })
  console.log('Passed URL-only sign-in, no ID fields, changed destination, denial, cancel, success and organization pinning.')
  await click('Explore sample data')
  await click('Connect to Sales UAT')
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Sales UAT')
  await click('Trace Explorer')
  await click('Run sample trace')
  const results = page.getByTestId('search-results')
  await results.getByRole('button', { name: /Warehouse.ValidateAllocation/ }).click()
  const executions = page.getByTestId('investigation-row')
  await expect(executions).toHaveCount(4)
  await expect(page.getByTestId('investigation')).toContainText('3 request IDs')
  await expect(page.getByTestId('investigation')).toContainText('225 ms')
  await image('investigation')
  await click('Trace messages')
  await expect(page.getByRole('region', { name: 'Synthetic trace messages' })).toContainText('Requested units = 8')
  await click('Expand')
  const reader = page.getByRole('dialog', { name: 'Diagnostic reader' })
  await reader.getByRole('button', { name: 'Exception', exact: true }).click()
  await expect(reader).toContainText('0x80040265')
  await reader.getByRole('searchbox').fill('CheckQuantity')
  await click('Next frame')
  await image('exception')
  await page.keyboard.press('Escape')
  await click('Environments')
  await click('Connect to Service QA')
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Service QA')
  await click('Trace Explorer')
  await click('Run sample trace')
  await results.getByRole('button', { name: /Wingtip.IssueTicket/ }).click()
  await expect(executions).toHaveCount(2)
  await expect(page.locator('body')).not.toContainText('Warehouse.ValidateAllocation')
  await click('Disconnect')
  await expect(button('Explore sample data')).toBeVisible()
  assert(requests.every(r => r.origin === new URL(page.url()).origin))
  assert.equal(requests.filter(r => r.pathname === '/api/v1/details').length, 2)
  console.log('Passed desktop sign-in UI, samples, 4 → 2 execution isolation, trace and exception reader, disconnect.')
} finally {
  await app.close()
}
