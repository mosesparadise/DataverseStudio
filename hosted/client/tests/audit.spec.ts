import { expect, test, type Page } from '@playwright/test'
import type { AxeResults } from 'axe-core'
import { open, protectedSearch, expansion, correlation, fieldResponse, select, exact, button } from './traceHarness'

async function audit(page: Page, name: string) {
  const result = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(options: unknown): Promise<AxeResults> } }).axe
    window.scrollTo(0, 0)
    document.querySelector(".iv-scroll")?.scrollTo(0, 0)
    const report = await axe.run({
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations']
    })
    return {
      review: report.incomplete.map(v => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
      violations: report.violations.map(v => [v.id, v.nodes.slice(0, 5).map(n => [n.target, n.failureSummary])])
    }
  })
  console.log(name, JSON.stringify(result))
  expect.soft(result.violations, name).toEqual([])
}

test('T18 automatic WCAG checks for the workspace, inspector, three views and reflow', async ({ page, baseURL }) => {
  test.setTimeout(90_000)
  await open(page, baseURL!, protectedSearch(), expansion(correlation), fieldResponse())
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
  await button(page, 'Environments').click()
  await audit(page, 'profiles')
  await button(page, 'Trace Explorer').click()
  await button(page, 'Filters').click()
  await audit(page, 'criteria')
  await exact(page)
  await select(page).click()
  await button(page, 'Trace messages').click()
  await expect(page.getByRole('region', { name: 'Masked trace messages' })).toBeVisible()
  await expect(page.locator('.iv-timing')).toBeVisible()
  await audit(page, 'waterfall')
  await button(page, 'Operation tree').click()
  await audit(page, 'tree')
  await button(page, 'Executions').click()
  await audit(page, 'executions')
  await page.setViewportSize({ width: 320, height: 840 })
  await audit(page, 'reflow')
})

test('contrast of waterfall strokes, field boundaries and labels on their opaque surfaces', async ({ page, baseURL }) => {
  await open(page, baseURL!, protectedSearch(), expansion(correlation), fieldResponse())
  await exact(page)
  await select(page).click()
  await button(page, 'Trace messages').click()
  await expect(page.locator('.wf-bar')).toHaveCount(correlation.length)
  const ratios = await page.evaluate(() => {
    function luminance(rgb: string) {
      const [r, g, b] = rgb.match(/[0-9]+/g)!.map(part => {
        const channel = Number(part) / 255
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return r * 0.2126 + g * 0.7152 + b * 0.0722
    }
    function measure(selector: string, property: 'color' | 'borderTopColor', surface: string) {
      return Math.min(...Array.from(document.querySelectorAll(selector), node => {
        const bg = getComputedStyle(node.closest(surface)!).backgroundColor
        if (!bg.startsWith('rgb(')) throw new Error('Expected opaque background on ' + surface)
        const a = luminance(getComputedStyle(node)[property])
        const b = luminance(bg)
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      }))
    }
    return {
      bars: measure('.wf-bar', 'borderTopColor', '.wf-row'),
      inputs: measure('.te-form select, .te-form input', 'borderTopColor', '.te-form'),
      names: measure('.wf-label strong, .wf-meta, .wf-row .wf-duration', 'color', '.wf-row'),
      scope: measure('.te-scope', 'color', '.ds-workspace')
    }
  })
  console.log('Minimum contrast', JSON.stringify(ratios))
  for (const [key, value] of Object.entries(ratios)) {
    expect(Number.isFinite(value), key).toBe(true)
    expect(value, key).toBeGreaterThanOrEqual(['bars', 'inputs'].includes(key) ? 3 : 4.5)
  }
})

test('H08 in forced colors the selected bar keeps its label, state and visible stroke', async ({ page, baseURL }) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await open(page, baseURL!, protectedSearch(), expansion(correlation))
  await exact(page)
  await select(page).click()
  const row = page.locator('.wf-row[aria-pressed="true"]')
  await expect(row).toHaveAccessibleName(/Warehouse.ValidateAllocation.*Exception yes.*Duration 30 ms/)
  const bar = row.locator('.wf-bar')
  await expect(bar).toBeVisible()
  expect(await bar.evaluate(el => getComputedStyle(el).borderTopColor !==
    getComputedStyle(el.closest('.wf-row')!).backgroundColor)).toBe(true)
})
