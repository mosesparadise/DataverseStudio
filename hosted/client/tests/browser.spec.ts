import { expect, test, type BrowserContext, type Page, type Request } from '@playwright/test'
import type { Profile, Session } from '../src/types'

const sales: Profile = {
  profileKey: 'sales-uat', label: 'Sales UAT', tenantLabel: 'Northwind', environmentType: 'Sandbox',
}
const production: Profile = {
  profileKey: 'ops-live', label: 'Operations EU', tenantLabel: 'Northwind', environmentType: 'Production',
}
const first = 'Alice Example'
const second = 'Bob Example'
const organization = '33333333-3333-4333-8333-333333333333'
const csrf = (n: number) => 'csrf' + String(n).padStart(28, '0')
const generation = (n: number) => 'scope' + String(n).padStart(27, '0')
const expires = () => new Date(Date.now() + 300_000).toISOString()

function session(n: number, profile: Profile | null, operatorLabel = first): Session {
  return {
    operatorLabel, profiles: [sales, production], generation: generation(n), expiresAt: expires(),
    activeScope: profile && {
      profileKey: profile.profileKey,
      organizationId: profile === sales ? organization : '44444444-4444-4444-8444-444444444444',
      accountLabel: operatorLabel, loggingSetting: 'all', settingObservedAt: new Date().toISOString(),
      captureCoverage: 'unknown',
    },
    capabilities: {
      investigate: profile !== null, inspectMaskedText: false, revealOriginal: false,
      readRegistration: false, exportDiagnostics: false,
    },
  }
}

// Simulate the server-side cookie shared by tabs. The browser still runs the built client,
// including its real navigation, history, cross-tab events and response validation.
async function simulate(context: BrowserContext, baseURL: string, initial: Session | null) {
  const server = {
    current: initial, revision: 1, cancelled: false, stale: false,
    continuePath: '/auth/continue', attempts: 0, rejectedRequests: [] as string[],
  }
  let pending: Profile | undefined
  const origin = new URL(baseURL).origin
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const refuse = () => {
      server.rejectedRequests.push(url.origin + url.pathname)
      return route.abort()
    }
    if (url.origin !== origin) return refuse()
    const headers = { 'cache-control': 'no-store' }
    const redirect = (path: string) => route.fulfill({ status: 303, headers: { ...headers, location: path } })
    const error = (status: number, code: string) => route.fulfill({
      status, headers, json: { code, diagnosticRef: 'synthetic_diagnostic_001' },
    })

    switch (url.pathname) {
      case '/auth/login':
        server.current = session(++server.revision, null)
        return redirect('/')
      case '/api/v1/session':
        if (!server.current) return error(401, 'authentication_required')
        return route.fulfill({
          status: 200, json: server.current, headers: { ...headers, 'x-csrf-token': csrf(server.revision) },
        })
      case '/api/v1/connections':
        if (server.stale) return error(409, 'stale_generation')
        pending = server.current?.profiles.find(p => p.profileKey === request.postDataJSON().profileKey)
        if (!pending) return error(403, 'profile_denied')
        return route.fulfill({
          status: 202, headers, json: { continuePath: server.continuePath, expiresAt: expires() },
        })
      case '/auth/continue': {
        server.attempts++
        if (!pending) return error(409, 'stale_generation')
        const changingAccount = pending.profileKey === server.current?.activeScope?.profileKey
        server.current = session(++server.revision, server.cancelled ? null : pending,
          changingAccount && !server.cancelled ? second : first)
        pending = undefined
        return redirect(server.cancelled ? '/#connection-cancelled' : '/')
      }
      case '/api/v1/disconnect':
        server.current = null
        return route.fulfill({ status: 204, headers })
      default:
        if (/^\/(api|auth)\//.test(url.pathname)) return refuse()
        return route.continue()
    }
  })
  return server
}

async function checkMutation(request: Request, revision: number, expected?: Profile) {
  expect(request.method()).toBe('POST')
  expect(new URL(request.url()).search).toBe('')
  const headers = await request.allHeaders()
  expect(headers.origin).toBe(new URL(request.url()).origin)
  expect(headers['x-csrf-token']).toBe(csrf(revision))
  expect(headers['x-studio-generation']).toBe(generation(revision))
  if (expected) expect(request.postDataJSON()).toEqual({ profileKey: expected.profileKey })
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const active = (page: Page) => page.getByRole('region', { name: 'Active connection' })
const signIn = (page: Page) => page.getByRole('link', { name: 'Sign in with Microsoft' })

test('sign in, verify the selected account and rotate the request scope when switching to Production',
  async ({ page, context, baseURL }) => {
    const server = await simulate(context, baseURL!, null)
    await page.goto('/')
    await expect(signIn(page)).toHaveAttribute('href', '/auth/login')
    await expect(page.getByText(sales.label, { exact: true })).toHaveCount(0)
    await page.screenshot({ path: 'test-results/sign-in.png', fullPage: true })
    await signIn(page).click()
    await expect(button(page, 'Sign out')).toBeVisible()
    await page.screenshot({ path: 'test-results/catalog.png', fullPage: true })
    for (const [profile, revision] of [[sales, 2], [production, 3]] as const) {
      const posted = page.waitForRequest('**/api/v1/connections')
      await button(page, 'Connect to ' + profile.label).click()
      await checkMutation(await posted, revision, profile)
      await expect(active(page)).toContainText(profile.label)
      await expect(active(page)).toContainText(first)
      await expect(active(page)).toContainText(profile.environmentType)
    }
    await page.screenshot({ path: 'test-results/connected.png', fullPage: true })
    expect(server.attempts).toBe(2)
    await expect(active(page)).not.toContainText(organization)
    const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    for (const privateValue of [first, organization, csrf(4), generation(4)]) expect(stored).not.toContain(privateValue)
    expect(server.rejectedRequests).toEqual([])
  })

test('H02 changing accounts on the same profile clears the previous identity in both tabs',
  async ({ page, context, baseURL }) => {
    await simulate(context, baseURL!, session(1, sales))
    await page.goto('/')
    const other = await context.newPage()
    await other.goto('/')
    await expect(active(other)).toContainText(first)
    await button(page, 'Change account for Sales UAT').click()
    await expect(active(page)).toContainText(second)
    await expect(page.locator('body')).not.toContainText(first)
    await expect(button(other, 'Refresh')).toBeVisible()
    await expect(other.locator('body')).not.toContainText(first)
    await other.screenshot({ path: 'test-results/revoked.png', fullPage: true })
    await expect(active(other)).toHaveCount(0)
    await button(other, 'Refresh').click()
    await expect(active(other)).toContainText(second)
  })

test('A03 disconnect invalidates the other tab and browser Back cannot restore the old session',
  async ({ page, context, baseURL }) => {
    await simulate(context, baseURL!, session(1, sales))
    await page.goto('/')
    await expect(active(page)).toContainText(organization)
    // Use a distinct document so Back exercises either bfcache or a fresh load.
    await page.goto('/?before=disconnect')
    await expect(active(page)).toContainText(organization)
    const other = await context.newPage()
    await other.goto('/')
    await expect(active(other)).toContainText(first)
    const posted = page.waitForRequest('**/api/v1/disconnect')
    await button(page, 'Disconnect').click()
    await checkMutation(await posted, 1)
    await expect(signIn(page)).toBeVisible()
    await expect(button(other, 'Refresh')).toBeVisible()
    await expect(other.locator('body')).not.toContainText(first)
    await expect(other.locator('body')).not.toContainText(organization)
    await button(other, 'Refresh').click()
    await expect(signIn(other)).toBeVisible()
    const rechecked = page.waitForResponse('**/api/v1/session')
    await page.goBack()
    expect((await rechecked).status()).toBe(401)
    await expect(signIn(page)).toBeVisible()
    await expect(active(page)).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(first)
  })

test('cancelled sign-in leaves an authenticated operator disconnected with a way to retry',
  async ({ page, context, baseURL }) => {
    const server = await simulate(context, baseURL!, session(1, sales))
    server.cancelled = true
    await page.goto('/')
    await button(page, 'Connect to Operations EU').click()
    await expect(page.getByRole('alert')).toContainText('Connection cancelled. Choose an environment to try again.')
    await expect(active(page)).toHaveCount(0)
    await expect(button(page, 'Connect to Sales UAT')).toBeVisible()
    await button(page, 'Sign out').click()
    await expect(signIn(page)).toBeVisible()
  })

test('cancellation after cookie expiry shows sign-in and clears the callback from history',
  async ({ page, context, baseURL }) => {
    await simulate(context, baseURL!, null)
    await page.goto('/#connection-cancelled')
    await expect(signIn(page)).toBeVisible()
    await expect(page.getByRole('alert')).toContainText('Connection cancelled. Choose an environment to try again.')
    await expect(button(page, 'Connect to Sales UAT')).toHaveCount(0)
    expect(new URL(page.url()).hash).toBe('')
  })

for (const redirect of ['https://unapproved.example.test/auth/continue', '/auth/continue?return=bad', '//other.example.test']) {
  test('refuse unapproved continuation ' + redirect, async ({ page, context, baseURL }) => {
    const server = await simulate(context, baseURL!, session(1, sales))
    server.continuePath = redirect
    await page.goto('/')
    await button(page, 'Connect to Operations EU').click()
    await expect(button(page, 'Refresh')).toBeVisible()
    await expect(active(page)).toHaveCount(0)
    expect(server.attempts).toBe(0)
    expect(server.rejectedRequests).toEqual([])
    expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin)
  })
}

test('a stale-generation rejection clears the account and requires a fresh session',
  async ({ page, context, baseURL }) => {
    const server = await simulate(context, baseURL!, session(1, sales))
    server.stale = true
    await page.goto('/')
    await button(page, 'Connect to Operations EU').click()
    await expect(button(page, 'Refresh')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(first)
    await expect(active(page)).toHaveCount(0)
    expect(server.attempts).toBe(0)
  })

test('mobile filtering and connection keep production designation and account in view',
  async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await simulate(context, baseURL!, session(1, null))
    await page.goto('/')
    await page.getByRole('searchbox', { name: 'Search environments' }).fill('Operations')
    await expect(button(page, 'Connect to Sales UAT')).toHaveCount(0)
    await button(page, 'Connect to Operations EU').click()
    await expect(active(page)).toContainText('Production')
    await expect(active(page)).toContainText(first)
    await page.screenshot({ path: 'test-results/mobile.png', fullPage: true })
    await expect(button(page, 'Disconnect')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

test('navigation within the same workspace preserves the current filter', async ({ page, context, baseURL }) => {
  await simulate(context, baseURL!, session(1, sales))
  await page.goto('/')
  const search = page.getByRole('searchbox', { name: 'Search environments' })
  await search.fill('Operations')
  await page.getByRole('link', { name: 'Active connection' }).click()
  await expect(active(page)).toBeFocused()
  await expect(search).toHaveValue('Operations')
  await page.getByRole('link', { name: 'Environments' }).click()
  await expect(search).toHaveValue('Operations')
})

test('a tab opened during delayed disconnect is invalidated again on acknowledgment',
  async ({ page, context, baseURL }) => {
    await simulate(context, baseURL!, session(1, sales))
    await page.goto('/')
    const received = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    await page.route('**/api/v1/disconnect', async route => {
      received.resolve()
      await release.promise
      await route.fallback()
    })
    await button(page, 'Disconnect').click()
    await received.promise
    const late = await context.newPage()
    await late.goto('/')
    await expect(active(late)).toContainText(first)
    release.resolve()
    await expect(signIn(page)).toBeVisible()
    await expect(active(late)).toHaveCount(0)
    await expect(late.locator('body')).not.toContainText(first)
    await expect(button(late, 'Refresh')).toBeVisible()
  })

for (const status of [401, 403]) {
  test('A04 foreground ' + status + ' clears only tabs sharing the revoked generation',
    async ({ page, context, baseURL }) => {
      const server = await simulate(context, baseURL!, session(1, sales))
      await page.goto('/')
      await expect(active(page)).toContainText(first)
      const other = await context.newPage()
      await other.goto('/')
      await expect(active(other)).toContainText(first)
      server.current = session(2, sales, second)
      const replacement = await context.newPage()
      await replacement.goto('/')
      await expect(active(replacement)).toContainText(second)
      await page.route('**/api/v1/session', route => route.fulfill({
        status, json: { code: status === 401 ? 'session_expired' : 'trace_access_revoked' }
      }))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(active(page)).toHaveCount(0)
      await expect(active(other)).toHaveCount(0)
      await expect(other.locator('body')).not.toContainText(first)
      await expect(active(replacement)).toContainText(second)
    })
}
