import { expect, test, type Page } from '@playwright/test'
import {
  button, correlation, csrf, exact, expansion, fieldResponse, generation, hit, now, open,
  protectedSearch, select, session
} from './traceHarness'

const stopped = { 'x-studio-trace-reads': 'disabled', 'x-csrf-token': csrf }

async function readMessages(page: Page) {
  await exact(page)
  await select(page).click()
  await button(page, 'Trace messages').click()
}

async function cleared(page: Page) {
  await expect(page.getByRole('heading', { name: 'Session ended' })).toBeVisible()
  for (const value of [hit.typeName, hit.traceLogId, 'Info: [masked]', 'late response']) {
    await expect(page.locator('body')).not.toContainText(value)
  }
}

test('H11 disabling reads clears both tabs and aborts a pending field before its late reply',
  async ({ page, context, baseURL }) => {
    const delayed = Promise.withResolvers<void>()
    const calls = await open(page, baseURL!, protectedSearch(), expansion(correlation), fieldResponse(),
      protectedSearch(), expansion(correlation), { ...fieldResponse(hit, 'messageBlock', 'late response'), wait: delayed.promise })
    await readMessages(page)
    await expect(page.locator('body')).toContainText('Info: [masked]')
    const peer = await context.newPage()
    await peer.goto('/')
    await button(peer, 'Trace Explorer').click()
    await readMessages(peer)
    await expect.poll(() => calls.length).toBe(6)
    const aborted = peer.waitForEvent('requestfailed', request => request.url().endsWith('/details'))
    await page.route('**/api/v1/session', route => route.fulfill({ headers: stopped, json: session(0) }))
    try {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await cleared(page)
      await cleared(peer)
      await aborted
    } finally {
      delayed.resolve()
    }
    await expect(page.locator('body')).toContainText('Trace reads have been disabled')
    await peer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await cleared(peer)
    expect(calls.length).toBe(6)
  })

test('H11 a trace shutdown response clears the displayed diagnostics immediately',
  async ({ page, baseURL }) => {
    await open(page, baseURL!, protectedSearch(), expansion(correlation), fieldResponse())
    await readMessages(page)
    await expect(page.locator('body')).toContainText('Info: [masked]')
    await page.route('**/api/v1/details', route => route.fulfill({
      status: 503, headers: stopped, json: { code: 'service_unavailable' }
    }))
    await button(page, 'Exception').click()
    await cleared(page)
  })

test('H11 visible idle diagnostics survive one healthy check and clear when the host is offline',
  async ({ page, baseURL }) => {
    await page.clock.install({ time: new Date(now) })
    const calls = await open(page, baseURL!, protectedSearch(), expansion(correlation), fieldResponse())
    await readMessages(page)
    await expect(page.locator('body')).toContainText('Info: [masked]')
    let checks = 0
    await page.route('**/api/v1/session', route => {
      expect(route.request().headers()['x-studio-generation']).toBe(generation(0))
      if (++checks === 1) return route.fallback()
      return route.abort('failed')
    })
    const healthy = page.waitForResponse('**/api/v1/session')
    await page.clock.fastForward(30_000)
    await healthy
    await expect(page.locator('body')).toContainText('Info: [masked]')
    await page.clock.fastForward(30_000)
    await cleared(page)
    await page.clock.fastForward(60_000)
    expect(checks).toBe(2)
    expect(calls.length).toBe(3)
  })

for (const restore of ['visibility', 'persisted page']) {
  test('H11 ' + restore + ' restoration cannot revive a revoked investigation', async ({ page, baseURL }) => {
    const calls = await open(page, baseURL!, protectedSearch(), expansion(correlation), fieldResponse())
    await readMessages(page)
    await expect(page.locator('body')).toContainText('Info: [masked]')
    if (restore === 'persisted page') {
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
      await expect(page.getByRole('heading', { name: 'Loading your workspace' })).toBeVisible()
      await expect(page.locator('body')).not.toContainText('Info: [masked]')
    }
    await page.route('**/api/v1/session', route => route.fulfill({
      status: 403, json: { code: 'trace_access_revoked' }
    }))
    if (restore === 'persisted page')
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
    else
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await cleared(page)
    expect(calls.length).toBe(3)
  })
}
