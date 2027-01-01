// Shared native-host check. Use only the packaged offline sample, never a tenant.
import { expect } from '@playwright/test'

const correlation = 'c87dd1f8-2da3-4a71-a276-da5d1151a640'

export async function compareSample(page) {
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const panel = page.getByTestId('investigation')
  const rows = panel.getByTestId('investigation-row')
  const match = rows.and(page.locator('[data-match="true"][aria-pressed="true"]'))

  async function open(environment, plugin, count) {
    await click('Connect to ' + environment)
    await expect(page.getByRole('region', { name: 'Active connection' })).toContainText(environment)
    await click('Trace Explorer')
    await click('Run sample trace')
    await page.getByTestId('search-results').getByRole('button', { name: plugin }).click()
    await expect(panel.locator('header').getByText(correlation, { exact: true })).toBeVisible()
    await expect(rows).toHaveCount(count)
    await expect(match).toContainText(plugin)
    return rows.count()
  }

  await click('Explore sample data')
  await expect(page.getByText('Sample data', { exact: true })).toBeVisible()
  const salesRows = await open('Sales UAT', /Warehouse\.ValidateAllocation/, 4)
  await expect(match).toContainText('Depth 3')
  await expect(panel).toContainText('3 request IDs')
  const timing = panel.getByRole('group', { name: 'Observed timing' })
  await expect(timing).toContainText('Observed span 225 ms')

  await click('Trace messages')
  await expect(page.getByRole('region', { name: 'Synthetic trace messages' })).toContainText('Requested units = 8')
  await click('Expand')
  const reader = page.getByRole('dialog', { name: 'Diagnostic reader' })
  await reader.getByRole('button', { name: 'Exception', exact: true }).click()
  await expect(reader).toContainText('0x80040265')
  const frames = reader.locator('[data-kind="frame"]')
  await expect(frames).toHaveCount(6)
  const exceptionFrames = await frames.count()
  await reader.getByRole('searchbox', { name: 'Find in text' }).fill('CheckQuantity')
  await expect(frames.locator('mark')).toHaveText('CheckQuantity')
  await click('Next frame')
  await expect(frames.first()).toHaveAttribute('data-active', 'true')
  await page.keyboard.press('Escape')
  await expect(reader).toBeHidden()

  // The second organization deliberately reuses both the hit ID and correlation.
  await click('Environments')
  const serviceRows = await open('Service QA', /Wingtip\.IssueTicket/, 2)
  await expect(rows.filter({ hasText: 'Wingtip.' })).toHaveCount(2)
  await expect(page.locator('body')).not.toContainText('Warehouse.ValidateAllocation')
  await click('Disconnect')
  await expect(page.getByRole('button', { name: 'Explore sample data' })).toBeVisible()
  return { salesRows, salesDepth: 3, salesRequests: 3, salesSpanMs: 225, serviceRows, exceptionFrames }
}
