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
  const { urlSignIn, accountSignIn } = await page.evaluate(async () => (await fetch('/desktop/options')).json())
  const environment = page.getByRole('textbox', { name: 'Environment URL' })
  await expect(environment).toHaveCount(0)
  if (accountSignIn) {
    await expect(button('Sign in with Microsoft')).toBeVisible()
  } else {
    await expect(page.getByText(/publisher/i)).toBeVisible()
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
  const organizationId = 'cccccccc-3333-4333-8333-123456789abc'
  const salesKey = 'org-' + organizationId.replaceAll('-', '')
  const deniedKey = 'org-04e963f19e234ef8bda6f2180206d26f'
  await page.evaluate(({ organizationId, salesKey, deniedKey }) => {
    const original = window.fetch
    const clipboard = navigator.clipboard
    const test = window.desktopTest = {
      starts: [], selections: [], destinations: [], unexpected: [],
      restore: () => { window.fetch = original; delete clipboard.writeText }
    }
    const profile = (label, host, profileKey) => ({
      label, tenantLabel: host + '.crm4.dynamics.com', profileKey, environmentType: 'Sandbox'
    })
    const directory = [
      profile('Customer Service QA', 'contoso-service-qa', deniedKey),
      profile('Field Service Training', 'contoso-training', 'org-04a963f19e234ef8bda6f2180206d26f'),
      profile('Sales Integration', 'contoso-sales-int', 'org-d4e963f19e234ef8bda6f2180206d26f'),
      profile('Sales UAT', 'contoso-sales-uat', salesKey)
    ]
    // Deliberately reuse an organisation key across two synthetic accounts and directories.
    const hints = new Map()
    let operatorLabel, profiles, activeScope, epoch = 0
    const active = () => ({ profileKey: salesKey, organizationId, accountLabel: operatorLabel, loggingSetting: 'unknown',
      settingObservedAt: null, captureCoverage: 'unknown' })
    const destinations = () => hints.get(operatorLabel)
    const generation = () => 'synthetic_generation_' + epoch
    const csrf = () => 'synthetic_csrf_token_' + epoch
    const success = () => {
      epoch++
      return new Response(null, { status: 204 })
    }
    const denied = code => Response.json({ code }, { status: 403 })
    // Keep the host clipboard untouched, including when the platform denies write access.
    clipboard.writeText = async value => {
      if (test.denyCopy) throw Error('Clipboard unavailable')
      test.copied = value
    }
    window.fetch = async (url, options) => {
      if (url === '/desktop/options') return Response.json({ urlSignIn: true, accountSignIn: true })
      if (url === '/desktop/start') {
        const config = JSON.parse(options.body)
        test.starts.push(config)
        const outcome = test.next
        test.next = undefined
        if (outcome === 'pending') {
          await new Promise((_, reject) => {
            options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
          })
        }
        if (outcome !== 'success') return denied(outcome ?? 'invalid_request')
        const picking = config.mode === 'signIn'
        profiles = picking ? directory : [profile('Synthetic sandbox', 'sales-uat', salesKey)]
        operatorLabel = picking ? 'alex@contoso.example' : 'sam@fabrikam.example'
        if (!hints.has(operatorLabel)) hints.set(operatorLabel, { favourites: new Set(), recents: new Set() })
        activeScope = picking ? null : active()
        if (activeScope) destinations().recents.add(salesKey)
        return success()
      }
      if (profiles && url === '/api/v1/session') {
        return Response.json({
          generation: generation(), operatorLabel, profiles, activeScope, expiresAt: new Date(Date.now() + 600_000).toISOString(),
          capabilities: { investigate: !!activeScope, inspectMaskedText: !!activeScope, revealOriginal: false,
            readRegistration: false, exportDiagnostics: false }
        }, { headers: { 'X-CSRF-Token': csrf(), 'X-Studio-Features': 'views,links,bookmarks,analytics' } })
      }
      if (profiles && ['/api/v1/connections', '/api/v1/disconnect', '/api/v1/destinations'].includes(url)) {
        const headers = new Headers(options.headers)
        if (options.method !== 'POST' || headers.get('X-CSRF-Token') !== csrf() ||
            headers.get('X-Studio-Generation') !== generation()) return denied('stale_generation')
        const { favourites, recents } = destinations()
        if (url === '/api/v1/destinations') {
          const command = JSON.parse(options.body)
          test.destinations.push(command)
          const { action, profileKey } = command
          const single = ['favourite', 'unfavourite', 'removeRecent'].includes(action)
          if (!headers.get('Content-Type')?.startsWith('application/json') ||
              Object.keys(command).sort().join() !== (single ? 'action,profileKey' : 'action') ||
              (single && !profiles.some(p => p.profileKey === profileKey))) return denied('invalid_request')
          switch (action) {
            case 'list': break
            case 'favourite': favourites.add(profileKey); break
            case 'unfavourite': favourites.delete(profileKey); break
            case 'removeRecent': recents.delete(profileKey); break
            case 'forget':
              hints.delete(operatorLabel)
              profiles = activeScope = null
              return success()
            default: return denied('invalid_request')
          }
          return Response.json({ generation: generation(), favourites: [...favourites], recents: [...recents] })
        }
        if (url === '/api/v1/connections') {
          const selection = JSON.parse(options.body)
          test.selections.push(selection)
          if (selection.profileKey === deniedKey) {
            favourites.delete(deniedKey)
            recents.delete(deniedKey)
            activeScope = null
            epoch++
            return denied('sandbox_trace_denied')
          }
          if (selection.profileKey !== salesKey) return denied('profile_denied')
          activeScope = active()
          recents.add(salesKey)
        } else {
          profiles = activeScope = null
        }
        return success()
      }
      if (url === '/api/v1/session') return Response.json({ code: 'authentication_required' }, { status: 401 })
      test.unexpected.push(url)
      return denied('capability_denied')
    }
  }, { organizationId, salesKey, deniedKey })
  const submitted = () => page.evaluate(() => window.desktopTest.starts)
  const expected = []
  const start = async (buttonName, request, outcome = 'success') => {
    await page.evaluate(next => { window.desktopTest.next = next }, outcome)
    await click(buttonName)
    expected.push(request)
    assert.deepEqual(await submitted(), expected)
  }
  const tenantId = 'aaaaaaaa-1111-4111-8111-123456789abc'
  const clientId = 'bbbbbbbb-2222-4222-8222-123456789abc'
  const origin = 'https://sales-uat.crm4.dynamics.com'
  const string = page.getByRole('textbox', { name: 'Connection string', exact: true })
  const tenant = page.getByLabel('Directory (tenant) ID')
  const client = page.getByLabel('Application (client) ID')
  const approve = page.getByRole('checkbox', { name: /permission to read/ })
  const alert = page.getByRole('alert')
  await click('Advanced sign-in')
  await page.getByRole('combobox').selectOption('manual')
  await tenant.fill(tenantId)
  await client.fill(clientId)
  const explicit = page.getByLabel('Dataverse organization URL')
  await explicit.fill(origin)
  await page.getByLabel('Dataverse organization ID').fill(organizationId)
  await approve.check()
  await explicit.fill('https://other.crm.dynamics.com')
  await expect(approve).not.toBeChecked()
  await click('Sign in and connect')
  assert.deepEqual(await submitted(), expected)
  await explicit.fill(origin)
  await approve.check()
  await start('Sign in and connect', { mode: 'manual', tenantId, clientId, origin, organizationId, approved: true }, 'profile_denied')
  await expect(alert).toContainText('Check the sandbox URL')
  await expect(approve).not.toBeChecked()
  await click('Back')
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
  assert.deepEqual(await submitted(), expected)
  await approve.check()
  await tenant.fill('invalid')
  await expect(approve).not.toBeChecked()
  await approve.check()
  await click('Sign in and connect')
  await expect(alert).toContainText('nonzero GUID')
  await tenant.fill(tenantId)
  await approve.check()
  const request = { mode: 'connectionString', approved: true, origin, tenantId, clientId }
  await start('Sign in and connect', request, 'profile_denied')
  await expect(alert).toContainText('No approved sandbox')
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
  await start('Sign in and connect', { ...request, organizationId }, 'pending')
  await click('Cancel')
  await expect(alert).toContainText('Sign-in cancelled')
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
  await start('Sign in and connect', request)
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Synthetic sandbox')
  await expect(page.getByText('Live sandbox', { exact: true })).toBeVisible()
  await click('Trace Explorer')
  await expect(button('Search')).toBeVisible()
  await expect(button('Run sample trace')).toHaveCount(0)
  await click('Disconnect')
  await expect(button('Use a connection string')).toBeVisible()
  console.log('Passed connection string validation, review, approval, sanitized requests, rejection and cancellation.')

  // The simulated publisher config takes effect after disconnect, including in an
  // unconfigured package. Discovery authenticates but must never select a target.
  const signIn = { mode: 'signIn', approved: true }
  const signInButton = 'Sign in with Microsoft'
  await expect(button(signInButton)).toBeVisible()
  await expect(environment).toHaveCount(0)
  await expect(tenant).toHaveCount(0)
  await expect(client).toHaveCount(0)
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await image('sign-in')
  await start(signInButton, signIn, 'authentication_required')
  await expect(alert).toContainText('Your organization may need to approve')
  await start(signInButton, signIn, 'discovery_failed')
  await expect(alert).toContainText('Microsoft consent')
  await start(signInButton, signIn, 'profile_denied')
  await expect(alert).toContainText('same work or school account')
  await expect(page.getByRole('region', { name: 'Active connection' })).toHaveCount(0)
  await expect(button('Trace Explorer')).toHaveCount(0)
  await start(signInButton, signIn, 'pending')
  await click('Cancel')
  await expect(alert).toContainText('Sign-in cancelled')
  await start(signInButton, signIn, 'no_sandboxes')
  await expect(alert).toContainText(/sandbox|environment/i)
  await expect(button('Connect to Sales UAT')).toHaveCount(0)
  await start(signInButton, signIn)
  const search = page.getByRole('searchbox', { name: 'Search environments' })
  await expect(search).toBeVisible()
  await expect(page.getByText('alex@contoso.example').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^Connect to / })).toHaveCount(4)
  await expect(button('Trace Explorer')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Active connection' })).toHaveCount(0)
  await image('environment-picker')
  await search.fill('unavailable-test')
  await expect(page.getByText('No matching environments')).toBeVisible()
  await click('Clear filters')
  await expect(search).toHaveValue('')
  await click('Add Sales UAT to favourites')
  await expect(button('Remove Sales UAT from favourites')).toBeVisible()
  await click('Add Customer Service QA to favourites')
  await expect(button('Remove Customer Service QA from favourites')).toBeVisible()
  await click('Favourites')
  await expect(button('Favourites')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /^Connect to / })).toHaveCount(2)
  await click('Recent')
  await expect(page.getByRole('button', { name: /^Connect to / })).toHaveCount(0)
  await click('Sign out')
  await expect(button(signInButton)).toBeVisible()
  await expect(page.locator('body')).not.toContainText('alex@contoso.example')
  await expect(page.locator('body')).not.toContainText('Sales UAT')
  await start(signInButton, signIn)
  await expect(search).toBeVisible()
  await expect(button('Remove Sales UAT from favourites')).toBeVisible()
  await expect(button('Remove Customer Service QA from favourites')).toBeVisible()
  await search.fill('sales')
  await expect(page.getByRole('button', { name: /^Connect to / })).toHaveCount(2)
  await image('environment-search')
  await search.fill('contoso-sales-uat.crm4')
  await expect(page.getByRole('button', { name: /^Connect to / })).toHaveCount(1)
  assert.deepEqual(await page.evaluate(() => window.desktopTest.selections), [])
  assert.deepEqual(await page.evaluate(() => window.desktopTest.unexpected), [])
  await search.clear()
  await click('Connect to Customer Service QA')
  await expect(alert).toContainText('permission to read plug-in traces')
  await expect(button('Trace Explorer')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Active connection' })).toHaveCount(0)
  await image('environment-denied')
  await expect(button('Add Customer Service QA to favourites')).toBeVisible()
  await expect(button('Remove Customer Service QA from recent')).toHaveCount(0)
  await expect(button('Remove Sales UAT from favourites')).toBeVisible()
  await click('Connect to Sales UAT')
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Sales UAT')
  assert.deepEqual(await page.evaluate(() => window.desktopTest.selections), [
    { profileKey: deniedKey }, { profileKey: salesKey }
  ])
  await click('Remove Sales UAT from recent')
  await expect(button('Remove Sales UAT from recent')).toHaveCount(0)
  await expect(button('Remove Sales UAT from favourites')).toBeVisible()
  await click('Remove Sales UAT from favourites')
  await expect(button('Add Sales UAT to favourites')).toBeVisible()
  await click('Connect to Customer Service QA')
  await expect(alert).toContainText('permission to read plug-in traces')
  await expect(button('Trace Explorer')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Active connection' })).toHaveCount(0)
  await click('Connect to Sales UAT')
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Sales UAT')
  await click('Trace Explorer')
  await expect(button('Search')).toBeVisible()
  await click('Disconnect')
  await expect(button(signInButton)).toBeVisible()
  await expect(page.locator('body')).not.toContainText('alex@contoso.example')
  await expect(page.locator('body')).not.toContainText('Sales UAT')
  console.log('Passed sign-in without settings, denial, cancellation, empty discovery, search, selection and account isolation.')

  // A directory switch requires a new sign-in and cannot carry over an active investigation.
  await start(signInButton, signIn)
  await expect(button('Remove Sales UAT from recent')).toBeVisible()
  await click('Add Sales UAT to favourites')
  await expect(button('Remove Sales UAT from favourites')).toBeVisible()
  await click('Connect to Sales UAT')
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Sales UAT')
  await click('Switch directory')
  await expect(environment).toHaveValue('')
  await expect(page.locator('body')).not.toContainText('alex@contoso.example')
  await expect(page.locator('body')).not.toContainText('Sales UAT')
  await expect(button('Trace Explorer')).toHaveCount(0)
  assert.deepEqual(await submitted(), expected)

  // The URL path never submits tenant or client settings.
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
  assert.deepEqual(await submitted(), expected)
  await approve.check()
  const quick = { mode: 'url', approved: true, origin }
  await start(signInButton, quick, 'tenant_discovery_failed')
  await expect(alert).toContainText('identify the Microsoft directory')
  await expect(approve).not.toBeChecked()
  await image('directory-unavailable')
  await approve.check()
  await start(signInButton, quick, 'pending')
  await click('Cancel')
  await expect(alert).toContainText('Sign-in cancelled')
  await environment.fill(origin + '/')
  await approve.check()
  await environment.blur()
  await image('url-sign-in')
  await start(signInButton, quick)
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Synthetic sandbox')
  await expect(page.locator('body')).toContainText('sam@fabrikam.example')
  await expect(page.locator('body')).not.toContainText('alex@contoso.example')
  await expect(page.locator('body')).not.toContainText('Sales UAT')
  await expect(button('Add Synthetic sandbox to favourites')).toBeVisible()
  await expect(button('Remove Synthetic sandbox from recent')).toBeVisible()
  await click('Trace Explorer')
  await expect(button('Search')).toBeVisible()
  await click('Disconnect')
  await click('Use an environment URL')
  await expect(environment).toHaveValue('')
  await click('Back')
  await click('Use a connection string')
  await string.fill('Url=' + origin + ';OrgId=' + organizationId)
  await click('Review connection')
  await expect(tenant).toHaveCount(0)
  await expect(client).toHaveCount(0)
  await expect(button('Copy connection string')).toBeVisible()
  await image('url-review')
  await approve.check()
  await start('Sign in and connect', { ...quick, organizationId })
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Synthetic sandbox')
  await click('Disconnect')
  await expect(button(signInButton)).toBeVisible()

  const forget = page.getByRole('dialog', { name: 'Forget this account?' })
  await start(signInButton, signIn)
  await expect(button('Remove Sales UAT from favourites')).toBeVisible()
  await expect(button('Remove Sales UAT from recent')).toBeVisible()
  await click('Forget account')
  await forget.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(forget).toHaveCount(0)
  await expect(button('Remove Sales UAT from favourites')).toBeVisible()
  await click('Forget account')
  await forget.getByRole('button', { name: 'Forget and sign out', exact: true }).click()
  await expect(button(signInButton)).toBeVisible()
  await expect(page.locator('body')).not.toContainText('Sales UAT')
  await start(signInButton, signIn)
  await expect(button('Add Sales UAT to favourites')).toBeVisible()
  await expect(button('Remove Sales UAT from recent')).toHaveCount(0)
  await click('Sign out')
  await expect(button(signInButton)).toBeVisible()
  assert.deepEqual(await page.evaluate(() => window.desktopTest.destinations.filter(item => item.action !== 'list')), [
    { action: 'favourite', profileKey: salesKey }, { action: 'favourite', profileKey: deniedKey },
    { action: 'removeRecent', profileKey: salesKey }, { action: 'unfavourite', profileKey: salesKey },
    { action: 'favourite', profileKey: salesKey }, { action: 'forget' }
  ])
  assert.deepEqual(await page.evaluate(() => window.desktopTest.unexpected), [])
  await page.evaluate(() => {
    window.desktopTest.restore()
    delete window.desktopTest
  })
  console.log('Passed URL-only sign-in, no ID fields, changed destination, denial, cancel, success and organization pinning.')
  await click('Explore sample data')
  await expect(button('Connect to Sales UAT')).toBeVisible()
  await image('sample-picker')
  await click('Add Sales UAT to favourites')
  await expect(button('Remove Sales UAT from favourites')).toBeVisible()
  await click('Favourites')
  await expect(button('Connect to Service QA')).toHaveCount(0)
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

  // Capture writes in memory. No trace identifier may reach the runner's clipboard.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async fragment => { window.sharedTrace = fragment }
  })
  await click('Copy link')
  await expect(page.getByText('Link copied.', { exact: true })).toBeVisible()
  const fragment = await page.evaluate(() => {
    delete navigator.clipboard.writeText
    const copy = window.sharedTrace
    delete window.sharedTrace
    return copy
  })
  assert.equal(fragment, '#trace/sales-uat/33333333-3333-4333-8333-333333333333/' +
    'f60d32c2-d769-4d2e-ac57-9d37f1157d0d/c87dd1f8-2da3-4a71-a276-da5d1151a640')
  async function pasteTrace() {
    await click('Open link')
    await page.getByRole('textbox', { name: 'Studio link' }).fill(fragment)
    await click('Open trace')
    await expect(page.getByRole('textbox', { name: 'Studio link' })).toHaveCount(0)
  }
  await pasteTrace()
  await expect(executions).toHaveCount(4)
  await expect(executions.filter({ hasText: 'Warehouse.ValidateAllocation' })).toContainText('Original match')
  await expect(page.locator('body')).not.toContainText('0x80040265')
  assert.equal(requests.filter(r => r.pathname === '/api/v1/resolve').length, 1)
  await click('Environments')
  await click('Connect to Service QA')
  await expect(page.getByRole('region', { name: 'Active connection' })).toContainText('Service QA')
  await click('Trace Explorer')
  await click('Run sample trace')
  await results.getByRole('button', { name: /Wingtip.IssueTicket/ }).click()
  await expect(executions).toHaveCount(2)
  await expect(page.locator('body')).not.toContainText('Warehouse.ValidateAllocation')
  await pasteTrace()
  await expect(page.getByRole('alert')).toContainText('Trace unavailable')
  await expect(executions).toHaveCount(0)
  await expect(results).toHaveCount(0)
  assert.equal(requests.filter(r => r.pathname === '/api/v1/resolve').length, 1)
  console.log('T45 portable desktop fragment, fresh investigation and wrong-scope rejection passed.')
  await click('Disconnect')
  await expect(button('Explore sample data')).toBeVisible()

  // No stub here. Reopen the same sample account against the published native engine.
  await click('Explore sample data')
  await expect(button('Remove Sales UAT from favourites')).toBeVisible()
  await expect(button('Trace Explorer')).toHaveCount(0)
  await click('Recent')
  await expect(button('Remove Sales UAT from recent')).toBeVisible()
  await expect(button('Remove Service QA from recent')).toBeVisible()
  await click('Remove Sales UAT from recent')
  await expect(button('Connect to Sales UAT')).toHaveCount(0)
  await click('Favourites')
  await expect(button('Connect to Sales UAT')).toBeVisible()
  await click('Remove Sales UAT from favourites')
  await expect(button('Remove Sales UAT from favourites')).toHaveCount(0)
  await click('All')
  await click('Add Service QA to favourites')
  await expect(button('Remove Service QA from favourites')).toBeVisible()
  await click('Forget account')
  await forget.getByRole('button', { name: 'Forget and sign out', exact: true }).click()
  await expect(button('Explore sample data')).toBeVisible()
  await click('Explore sample data')
  await expect(button('Add Service QA to favourites')).toBeVisible()
  await expect(button('Remove Service QA from recent')).toHaveCount(0)
  await click('Sign out')
  await expect(button('Explore sample data')).toBeVisible()
  assert(requests.some(r => r.pathname === '/api/v1/destinations'))
  console.log('Passed favourite and recent filters, removal, account isolation, switch directory and forget.')
  assert(requests.every(r => r.origin === new URL(page.url()).origin))
  assert.equal(requests.filter(r => r.pathname === '/api/v1/details').length, 2)
  console.log('Passed desktop sign-in UI, samples, 4 → 2 execution isolation, trace and exception reader, disconnect.')
} finally {
  await app.close()
}
