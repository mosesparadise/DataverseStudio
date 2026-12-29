import { expect, test, type Page } from '@playwright/test'
import { syntheticClock } from './calibration'
import {
  stock, availability, hit, correlation, expansion, button,
  select, investigation, open, exact, selectedExecution, protectedSearch, fieldResponse
} from './traceHarness'

const reason = (page: Page) => page.getByRole('region', { name: 'Caller evidence' })
const trace = (page: Page) => page.getByRole('region', { name: 'Masked trace messages' })

// Recording is opt-in so developers who supply a local Chromium do not need
// Playwright's video encoder. Only synthetic test routes are active here.
const record = process.env.STUDIO_RECORD === '1'
test.use({ video: record ? { mode: 'on', size: { width: 1440, height: 1000 } } : 'off',
  viewport: { width: 1440, height: 1000 } })

test('T16 C01 H08 H09 follow both inferred callers and return to the original selection',
  async ({ page, baseURL }) => {
    // These pauses pace only the optional recording. Assertions synchronize the test.
    const frame = async () => { if (record) await page.waitForTimeout(1400) }
    const calls = await open(page, baseURL!, protectedSearch(), expansion(correlation),
      fieldResponse(hit, 'messageBlock', Array(4).fill('[masked]').join('\n')),
      fieldResponse(hit, 'exceptionDetails', '[masked]'))
    await syntheticClock(page)
    await exact(page)
    await select(page).press('Enter')
    await selectedExecution(page, hit)
    await expect(reason(page)).toContainText('Inferred caller')
    await expect(investigation(page)).toContainText('Exceptions 3')
    await frame()
    await button(page, 'Focus').click()
    await button(page, 'Operation tree').click()
    await expect(investigation(page).getByText('Inferred', { exact: true })).toHaveCount(2)
    await frame()
    for (const caller of [availability, stock]) {
      await reason(page).getByRole('button', { name: new RegExp(caller.typeName) }).press('Enter')
      await selectedExecution(page, caller)
      await expect(reason(page)).toBeFocused()
      await frame()
    }
    await button(page, 'Return to selection').press('Enter')
    await selectedExecution(page, hit)
    await expect(reason(page)).toBeFocused()
    await button(page, 'Executions').click()
    await selectedExecution(page, hit)
    await frame()
    await button(page, 'Trace messages').click()
    await expect(trace(page)).toHaveText(Array(4).fill('[masked]').join('\n'))
    await trace(page).scrollIntoViewIfNeeded()
    await frame()
    await button(page, 'Exception').click()
    await expect(trace(page)).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Masked exception' })).toHaveText('[masked]')
    await frame()
    await button(page, 'Hide details').click()
    await button(page, 'Waterfall').click()
    await page.keyboard.press('Escape')
    await selectedExecution(page, hit)
    await expect(button(page, 'Focus')).toBeVisible()
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations', 'details', 'details'])
    await frame()
  })
