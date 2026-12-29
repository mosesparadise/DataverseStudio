import type { Page } from '@playwright/test'
import { csrf, session } from './traceHarness'

// Real workspace and controller with a synthetic, verified browser session.
export async function enable(page: Page, features: string, account = 0) {
  const data = session(account)
  data.expiresAt = '2026-12-29T16:30:00.000Z'
  data.capabilities.inspectMaskedText = account === 0
  await page.route('**/api/v1/session', route => route.fulfill({
    headers: { 'cache-control': 'no-store', 'x-csrf-token': csrf, 'x-studio-features': features },
    json: data
  }))
}
