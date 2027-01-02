import { expect, test, type Page } from '@playwright/test'
import { enable } from './features'
import {
  button, correlation, exact, expansion, fieldResponse, hit, open, protectedSearch, select, selectedExecution
} from './traceHarness'

const messages = [
  '[+0 ms] [INFO] Requested units = 8',
  '[+1 ms] [DEBUG] <img src=x onerror="alert(1)">',
  ...Array.from({ length: 80 }, (_, i) => '[DEBUG] Record ' + i),
  '[+20 ms] [WARN] Available units = 5',
  '[+30 ms] [ERROR] Insufficient stock. </pre><script>alert(1)</script>'
].join('\n')

const exception = [
  'Microsoft.Xrm.Sdk.InvalidPluginExecutionException: Insufficient stock.',
  ' ---> System.InvalidOperationException: Only 5 available.',
  '   at Warehouse.StockPolicy.CheckQuantity(Int32 requested, Int32 available)',
  '   --- End of inner exception stack trace ---',
  '   at Warehouse.ValidateAllocation.Execute(IServiceProvider provider)',
  '',
  'ErrorCode: 0x80040265'
].join('\n')

function sample(field: string, text: string) {
  const { body } = fieldResponse(hit, field)
  return { body: { ...body, value: { state: 'synthetic', text, truncated: false } } }
}

async function openReader(page: Page, baseURL: string) {
  await enable(page, 'samples')
  const calls = await open(page, baseURL, protectedSearch(), expansion(correlation),
    sample('messageBlock', messages), sample('exceptionDetails', exception))
  await exact(page)
  await select(page).click()
  await button(page, 'Trace messages').click()
  const text = page.getByRole('region', { name: 'Synthetic trace messages' })
  await expect(text).toBeVisible()
  const dialog = page.getByRole('dialog', { name: 'Diagnostic reader' })
  const find = page.getByRole('searchbox', { name: 'Find in text' })
  return { calls, text, dialog, find }
}

test('C06 navigate a long sample, switch views and restore search and focus on Escape', async ({ page, baseURL }) => {
  const { calls, text, dialog, find } = await openReader(page, baseURL!)
  await expect(page.getByRole('region', { name: 'Protected details' })).toContainText('Constructor duration 3 ms')
  await expect(text.locator('img,script')).toHaveCount(0)
  expect(await text.textContent()).toBe(messages)
  await button(page, 'Expand').click()
  await expect(dialog).toBeVisible()
  await button(page, 'Bottom').click()
  await expect.poll(() => text.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await expect.poll(() => text.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2)
  await button(page, 'Top').click()
  await expect.poll(() => text.evaluate(el => el.scrollTop)).toBe(0)
  await button(page, 'Next issue').click()
  await expect(text.locator('[data-active="true"]')).toHaveAttribute('data-kind', 'warning')
  await button(page, 'Next issue').click()
  await expect(text.locator('[data-active="true"]')).toHaveAttribute('data-kind', 'error')
  await expect(text.locator('[data-active="true"]')).toBeInViewport()
  await button(page, 'Source').click()
  await expect(text.locator('img,script')).toHaveCount(0)
  expect(await text.textContent()).toBe(messages)
  await find.fill('UNITS')
  await expect(dialog).toContainText('No matches')
  await find.fill('units')
  await find.press('Enter')
  await expect(dialog).toContainText('2 of 2')
  await button(page, 'Formatted').click()
  await expect(text.locator('mark')).toHaveText('units')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(button(page, 'Expand')).toBeFocused()
  await expect(find).toHaveValue('units')
  await expect(text.locator('[data-kind="warning"] mark')).toHaveText('units')
  expect(calls.map(call => call.route)).toEqual(['searches', 'investigations', 'details'])
})

test('C06 switch fields in the expanded reader, collapse and clear the selection text', async ({ page, baseURL }) => {
  const { calls, text, dialog } = await openReader(page, baseURL!)
  await button(page, 'Expand').click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Exception', exact: true }).click()
  const detail = dialog.getByRole('region', { name: 'Synthetic exception' })
  await expect(detail.locator('[data-line="2"]')).toHaveAttribute('data-kind', 'inner')
  await expect(detail.locator('[data-kind="frame"]')).toHaveCount(2)
  expect(await detail.textContent()).toBe(exception)
  await expect(text).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('Requested units')
  await button(page, 'Collapse').click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('region', { name: 'Synthetic exception' })).toBeVisible()
  await button(page, 'Hide details').click()
  await expect(page.locator('body')).not.toContainText('Insufficient stock.')
  await expect(button(page, 'Exception')).toBeFocused()
  await selectedExecution(page, hit)
  expect(calls.slice(2).map(call => call.body.field)).toEqual(['messageBlock', 'exceptionDetails'])
})

test('H09 a synthetic response without the samples feature fails closed', async ({ page, baseURL }) => {
  await open(page, baseURL!, protectedSearch(), expansion(correlation), sample('messageBlock', messages))
  await exact(page)
  await select(page).click()
  await button(page, 'Trace messages').click()
  await expect(page.getByRole('region', { name: 'Protected details' })).toContainText('Could not safely load this field')
  await expect(page.getByRole('region', { name: 'Synthetic trace messages' })).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('Requested units')
})

test('C06 repeated jumps, manual scroll and collapse during a slow field switch', async ({ page, baseURL }) => {
  const gate = Promise.withResolvers<void>()
  await enable(page, 'samples')
  await open(page, baseURL!, protectedSearch(), expansion(correlation),
    sample('messageBlock', messages.replace('[WARN]', '[INFO]')),
    { ...sample('exceptionDetails', exception), wait: gate.promise })
  await exact(page)
  await select(page).click()
  await button(page, 'Trace messages').click()
  const text = page.getByRole('region', { name: 'Synthetic trace messages' })
  try {
    await button(page, 'Expand').click()
    for (let i = 0; i < 2; i++) {
      await button(page, 'Next issue').click()
      await expect(text.locator('[data-active="true"]')).toBeInViewport()
      await button(page, 'Top').click()
      await expect.poll(() => text.evaluate(el => el.scrollTop)).toBe(0)
    }
    await button(page, 'Collapse').click()
    await expect.poll(() => text.evaluate(el => el.scrollTop)).toBe(0)
    await button(page, 'Expand').click()
    await button(page, 'Exception').click()
    await expect(page.getByRole('dialog')).toContainText('Loading synthetic exception')
    await page.keyboard.press('Escape')
    await expect(button(page, 'Exception')).toBeFocused()
  } finally {
    gate.resolve()
  }
  await expect(page.getByRole('region', { name: 'Synthetic exception' })).toBeVisible()
})

test('C06 compact expanded reader fits without horizontal page scroll', async ({ page, baseURL }) => {
  await openReader(page, baseURL!)
  await button(page, 'Expand').click()
  await button(page, 'Exception').click()
  const panel = page.getByRole('region', { name: 'Synthetic exception' })
  await expect(panel).toBeVisible()
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(panel).toBeInViewport({ ratio: .95 })
  expect(await panel.evaluate(node => node.clientWidth === node.scrollWidth)).toBe(true)
  await button(page, 'Bottom').click()
  await expect(panel.locator('[data-line="7"]')).toBeInViewport()
  await page.getByLabel('Wrap lines', { exact: true }).uncheck()
  await expect.poll(() => panel.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true)
  expect(await page.getByRole('dialog').evaluate(node => node.clientWidth === node.scrollWidth)).toBe(true)
})

test('T44 source-only long exceptions keep keyboard jumps and announce the current line', async ({ page, baseURL }) => {
  await enable(page, 'samples')
  const long = Array(2500).fill('context').join('\n') + '\n' + exception
  await open(page, baseURL!, protectedSearch(), expansion(correlation), sample('exceptionDetails', long))
  await exact(page)
  await select(page).click()
  await button(page, 'Exception').click()
  await button(page, 'Expand').click()
  const panel = page.getByRole('dialog', { name: 'Diagnostic reader' })
  const pane = panel.getByRole('region', { name: 'Synthetic exception' })
  await expect(panel).toContainText('Source view for long logs')
  await expect(panel.locator('strong').filter({ hasText: 'Insufficient stock.' })).toBeVisible()
  await expect(panel.locator('code', { hasText: '0x80040265' })).toBeVisible()
  const next = button(page, 'Next frame')
  await next.focus()
  for (const [number, line] of [[1, 2503], [2, 2505], [1, 2503]]) {
    await page.keyboard.press('Enter')
    await expect(next).toBeFocused()
    await expect(panel.locator('output')).toHaveText('Frame ' + number + ' of 2 · line ' + line)
    await expect(pane.locator('[data-active=true]')).toBeInViewport()
  }
  await button(page, 'Next issue').press('Space')
  await expect(panel.locator('output')).toHaveText('Issue 1 of 2 · line 2501')
  await expect(pane.locator('span')).toHaveCount(1)
  expect(await pane.textContent()).toBe(long)
  await panel.getByRole('searchbox').fill('StockPolicy')
  await expect(pane.locator('mark')).toHaveText('StockPolicy')
  await expect(panel.locator('output')).toHaveText('1 of 1')
})

test('T44 mislabeled masked values are withheld before display', async ({ page, baseURL }) => {
  await open(page, baseURL!, protectedSearch(), expansion(correlation),
    fieldResponse(hit, 'messageBlock', 'Info: [masked]\nnot-a-safe-template'))
  await exact(page)
  await select(page).click()
  await button(page, 'Trace messages').click()
  await expect(page.getByRole('region', { name: 'Protected details' })).toContainText('Could not safely load')
  await expect(page.locator('body')).not.toContainText('not-a-safe-template')
})

test('T44 changing environments dismisses expanded messages and the private search term', async ({ page, context, baseURL }) => {
  const { dialog, find } = await openReader(page, baseURL!)
  await button(page, 'Expand').click()
  await find.fill('Requested units')
  const other = await context.newPage()
  await other.goto('/')
  await button(other, 'Connect to Wingtip QA').click()
  await expect(other.getByRole('region', { name: 'Active connection' })).toContainText('Wingtip QA')
  await expect(dialog).toHaveCount(0)
  await expect(find).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('Requested units')
  await expect(page.getByTestId('investigation')).toHaveCount(0)
})
