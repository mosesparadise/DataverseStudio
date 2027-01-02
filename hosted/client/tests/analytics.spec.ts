import { readFileSync } from 'node:fs'
import type { AxeResults } from 'axe-core'
import { expect, test, type Page } from '@playwright/test'
import { enable } from './features'
import { button, cursor, expansion, hit, investigation, items, matches, open, order, result, select } from './traceHarness'

const { catalog } = JSON.parse(readFileSync(new URL('../../../specs/001-trace-explorer/fixtures/contract.json',
  import.meta.url), 'utf8'))
const rows = (catalog.durationsMs as number[]).map((executionDurationMs, i) => ({
  ...hit, typeName: 'Catalog.NormalizeSku', executionDurationMs, hasException: false,
  traceLogId: 'eeeeeeee-0000-4900-8000-' + String(i + 1).padStart(12, '0'),
  message: 'Update', primaryTable: 'product', depth: 2, createdOn: '2026-12-29T09:25:02.000Z',
  executionStart: new Date(Date.parse('2026-12-29T09:25:00.000Z') + i * 100).toISOString()
}))
const parent = { ...order, typeName: 'Catalog.ImportProducts', executionDurationMs: 2650 }
const analytics = (page: Page) => page.getByRole('region', { name: 'Search analytics' })
const statistics = (page: Page) => page.getByRole('table', { name: 'Plug-in performance' })
const pivot = (page: Page) => page.getByRole('button', { name: /^Open matches Catalog\.NormalizeSku/ })
const trend = (page: Page) => page.getByRole('combobox', { name: 'Trend measure' })
const bucketButtons = (page: Page) => analytics(page).getByRole('button', { name: /^Interval \d+/ })

async function run(page: Page) {
  await button(page, 'Filters').click()
  await page.getByLabel('Class prefix', { exact: true }).fill('Catalog.NormalizeSku')
  await button(page, 'Search').click()
  await button(page, 'Analytics').click()
  await expect(analytics(page)).toBeVisible()
}

test('H15 pivot and return keep 24 highlighted matches among 25 and P95 at 82 ms', async ({ page, baseURL }) => {
  await enable(page, 'views,links,bookmarks,analytics')
  const calls = await open(page, baseURL!, result(rows), expansion([parent, ...rows]))
  await run(page)
  for (const label of ['Contoso UAT', 'Last refreshed', 'Class prefix = Catalog.NormalizeSku', 'UTC'])
    await expect(analytics(page)).toContainText(label)
  for (const label of ['47 ms', '82 ms', '83 ms', /1,?116 ms/]) await expect(statistics(page)).toContainText(label)
  await trend(page).selectOption('correlations')
  await expect(bucketButtons(page)).toHaveCount(16)
  await bucketButtons(page).nth(6).click()
  await page.keyboard.press('ArrowRight')
  await expect(bucketButtons(page).nth(7)).toHaveAttribute('aria-pressed', 'true')
  await analytics(page).getByText('Trend table', { exact: true }).click()
  await expect(page.getByRole('table', { name: 'Trend intervals' }).locator('tbody tr')).toHaveCount(16)
  await pivot(page).click()
  await expect(items(page)).toHaveCount(25)
  await expect(items(page).filter({ hasText: 'Original match' })).toHaveCount(24)
  await expect(items(page).filter({ hasText: 'Context' })).toHaveCount(1)
  await expect(matches(page).locator('.tr-row')).toHaveCount(24)
  await expect(page.getByRole('group', { name: 'Search population' })).toContainText('24 executions')
  await button(page, 'Back to Analytics').click()
  await expect(pivot(page)).toBeFocused()
  await expect(investigation(page)).toHaveCount(0)
  await expect(trend(page)).toHaveValue('correlations')
  await expect(bucketButtons(page).nth(7)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('table', { name: 'Trend intervals' })).toBeVisible()
  await expect(statistics(page)).toContainText('82 ms')
  await expect(statistics(page)).not.toContainText(parent.typeName)
  await button(page, 'Back to results').click()
  await expect(matches(page).locator('.tr-row')).toHaveCount(24)
  expect(calls.map(call => call.route)).toEqual(['searches', 'investigations'])
  expect(calls[0].body).toMatchObject({ predicates: { classPrefix: catalog.typeName } })
})

test('H15 multiple correlations require a choice and the next search discards the report pivot',
  async ({ page, baseURL }) => {
    const another = { ...rows[1], correlationId: '11111111-44ff-4100-9200-000000001100' }
    await enable(page, 'analytics')
    const calls = await open(page, baseURL!, result([rows[0], another, order]), result([hit]))
    await run(page)
    await pivot(page).click()
    await expect(matches(page).locator('.tr-row')).toHaveCount(2)
    expect(calls).toHaveLength(1)
    await expect(investigation(page)).toHaveCount(0)
    await button(page, 'Back to Analytics').click()
    await button(page, 'Filters').click()
    await page.getByLabel('Class prefix', { exact: true }).fill('Warehouse.')
    await expect(analytics(page)).toContainText('Class prefix = Catalog.NormalizeSku')
    await button(page, 'Search').click()
    await expect(select(page)).toBeVisible()
    await expect(analytics(page)).toHaveCount(0)
    await button(page, 'Analytics').click()
    await expect(analytics(page)).toContainText('Class prefix = Warehouse.')
    await expect(statistics(page)).not.toContainText('Catalog.NormalizeSku')
    expect(calls).toHaveLength(2)
  })

test('H15 partial retrieval withholds percentiles until a fresh completed population is available',
  async ({ page, baseURL }) => {
    await enable(page, 'analytics')
    const calls = await open(page, baseURL!, result(rows, {
      retrievalState: 'partial', warnings: ['limit_reached'], nextCursor: cursor
    }), result([], { retrievedCount: 24 }))
    await run(page)
    await expect(analytics(page)).toContainText('Partial read')
    await expect(statistics(page)).not.toContainText(/(47|82) ms/)
    await expect(statistics(page)).toContainText('Unavailable')
    await button(page, 'Resume').click()
    await button(page, 'Analytics').click()
    await expect(statistics(page)).toContainText('82 ms')
    expect(calls.map(call => call.route)).toEqual(['searches', 'pages'])
  })

test('H15 nineteen timed rows suppress P95, unknown exception evidence remains visible, narrow reflow passes axe',
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await enable(page, 'analytics,views,links,bookmarks')
    await open(page, baseURL!, result(rows.slice(0, 19).map(row => ({ ...row, hasException: null })),
      { exceptionState: 'unavailable', warnings: ['classification_incomplete'] }))
    await run(page)
    await expect(analytics(page)).toContainText('Total exception count unknown')
    await expect(statistics(page)).not.toContainText('82 ms')
    await expect(statistics(page)).toContainText('Unavailable')
    await expect(page.getByRole('group', { name: 'Search population' })).toContainText('19 unknown')
    await expect(bucketButtons(page)).toHaveCount(16)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
    const issues = await page.evaluate(async () => {
      const axe = (window as unknown as { axe: { run(options: unknown): Promise<AxeResults> } }).axe
      const result = await axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })
      return result.violations.map(v => [v.id, v.nodes.slice(0, 2).map(n => [n.target, n.failureSummary])])
    })
    expect(issues).toEqual([])
  })

test('H15 analytics stays off for deployments without the feature', async ({ page, baseURL }) => {
  await open(page, baseURL!, result(rows))
  await button(page, 'Search').click()
  await expect(matches(page)).toBeVisible()
  await expect(button(page, 'Analytics')).toHaveCount(0)
})

test('T45 returning from a drill-down restores the original scrolled match, never the pivot hit',
  async ({ page, baseURL }) => {
    await enable(page, 'analytics')
    const calls = await open(page, baseURL!, result(rows), expansion([parent, ...rows]), expansion([parent, ...rows]))
    await button(page, 'Search').click()
    const list = matches(page)
    const chosen = list.getByRole('button').filter({ hasText: rows[20].traceLogId })
    await chosen.scrollIntoViewIfNeeded()
    await chosen.click()
    await expect(items(page)).toHaveCount(25)
    await button(page, 'Back to results').click()
    await expect(chosen).toBeFocused()
    const offset = await list.evaluate(node => node.scrollTop)
    expect(offset).toBeGreaterThan(0)
    await button(page, 'Analytics').click()
    await pivot(page).click()
    await expect(items(page)).toHaveCount(25)
    await button(page, 'Back to Analytics').click()
    await button(page, 'Back to results').click()
    await expect(chosen).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => list.evaluate(node => node.scrollTop)).toBe(offset)
    await expect(investigation(page)).toHaveCount(0)
    expect(calls.map(call => call.route)).toEqual(['searches', 'investigations', 'investigations'])
  })
