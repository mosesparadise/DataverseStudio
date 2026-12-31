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
  await image('home')
  await click('Sign in with Microsoft')
  await expect(page.getByText('Directory (tenant) ID', { exact: true })).toBeVisible()
  await page.getByRole('combobox').selectOption('manual')
  await image('settings')
  await click('Back')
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
