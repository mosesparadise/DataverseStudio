import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { syntheticClock } from './calibration'
import {
  availability, hit, notice, result, expansion, fault, button,
  select, investigation, items, open, exact, selectedExecution
} from './traceHarness'

const reason = (page: Page) => page.getByRole('region', { name: 'Caller evidence' })

test('T16 C03 filtering out a competitor cannot establish a caller', async ({ page, baseURL }) => {
  const raw = JSON.parse(readFileSync(new URL('../../../specs/001-trace-explorer/fixtures/rows.json',
    import.meta.url), 'utf8')).value
  const [price, discount, tax] = ['Sales.PriceOrder', 'Sales.ApplyDiscount', 'Billing.CalculateTax'].map(typeName => {
    const source = raw.find((row: { typename: string }) => row.typename === typeName)
    return { ...hit, typeName, traceLogId: source.plugintracelogid, requestId: source.requestid,
      createdOn: source.createdon, correlationId: source.correlationid, pluginStepId: null,
      message: source.messagename, primaryTable: source.primaryentity, depth: source.depth,
      executionStart: source.performanceexecutionstarttime, executionDurationMs: source.performanceexecutionduration,
      hasException: source.hasexception }
  })
  const calls = await open(page, baseURL!, result([tax]), expansion([price, discount, tax]))
  await syntheticClock(page)
  await exact(page, 'traceLogId', tax)
  await select(page, tax).click()
  await button(page, 'Operation tree').click()
  await expect(reason(page)).toContainText('2 possible callers')
  await page.getByRole('searchbox', { name: 'Filter executions' }).fill('CalculateTax')
  await expect(items(page)).toHaveCount(1)
  await expect(reason(page)).toContainText('No caller was selected')
  for (const option of [price, discount]) await expect(reason(page)).toContainText(option.typeName)
  await reason(page).getByRole('button', { name: /ApplyDiscount/ }).click()
  await selectedExecution(page, discount)
  await button(page, 'Return to selection').click()
  await selectedExecution(page, tax)
  await expect(items(page)).toHaveCount(3)
  expect(calls).toHaveLength(2)
})

for (const [label, patch, explanation] of [
  ['tied start', { executionStart: availability.executionStart }, 'boundary is tied'],
  ['unknown mode', { mode: 'unknown' }, 'synchronous mode'],
  ['missing request ID', { requestId: null }, 'No request ID was recorded'],
  ['queued work', { mode: 'asynchronous' }, 'Queued work'],
  ['partial read', {}, 'group is incomplete'],
  ['unverified clock', {}, 'Clock precision has not been verified']
] as const) {
  test('T16 C05 explain ' + label, async ({ page, baseURL }) => {
    const row = { ...hit, ...patch }
    const partial = label === 'partial read' ? { retrievalState: 'partial', warnings: ['limit_reached'] } : {}
    await open(page, baseURL!, result([row]), expansion([row, availability], partial))
    if (label !== 'unverified clock') await syntheticClock(page)
    await exact(page)
    await select(page).click()
    await expect(investigation(page)).toContainText(explanation)
    await selectedExecution(page, row)
    if (label !== 'missing request ID') await expect(reason(page)).toContainText('Caller unresolved')
    else {
      await button(page, 'Operation tree').click()
      await expect(investigation(page)).toContainText('Request ID Unknown')
    }
  })
}

test('T16 H08 throttling cannot redirect a different group to the previous investigation', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 810 })
  const calls = await open(page, baseURL!, result([hit, notice]), fault(429, 'throttled'))
  await exact(page, 'requestId')
  await select(page).click()
  await expect(page.getByText(/Try again in 120 s/).first()).toBeVisible()
  await button(page, 'Groups').click()
  await select(page, notice).click()
  await expect(select(page, notice)).toBeVisible()
  await expect(investigation(page)).toBeHidden()
  expect(calls).toHaveLength(2)
})

test('T43 partial reads keep unknown exception totals and explain a missing pinned hit', async ({ page, baseURL }) => {
  const partial = { retrievalState: 'partial', warnings: ['limit_reached'] }
  const matches = [hit, availability]
  await open(page, baseURL!, result(matches), expansion([availability], partial), expansion(matches, partial))
  await exact(page, 'correlationId')
  await select(page).click()
  await expect(investigation(page)).toContainText('2 original matches')
  await expect(reason(page)).toContainText('The selected match has not arrived')
  await expect(investigation(page).getByRole('group', { name: 'Observed timing' })).toHaveCount(0)
  await button(page, 'Back to results').click()
  await select(page).click()
  await expect(reason(page)).toContainText('group is incomplete')
  await expect(investigation(page).getByRole('group', { name: 'Observed timing' }))
    .toContainText('2 known · total unknown')
})
