import { test, expect, type Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { summarize, type Sample } from './performance.ts'
import { open, hit, result, fault, type Step } from './traceHarness'

const id = (n: number) => '82000000-1111-4111-8111-' + n.toString().padStart(12, '0')
const start = Date.parse('2026-12-29T09:15:00Z')
const rows = Array.from({ length: 1000 }, (_, n) => {
  const group = Math.floor(n / 5)
  return { ...hit, traceLogId: id(n), typeName: 'Fulfillment.Step' + ((n ? 1 + n % 25 : 0)), requestId: id(1000 + group),
    createdOn: new Date(start + 2100 - n).toISOString(), depth: 1 + group % 4,
    executionStart: new Date(start + n).toISOString(), executionDurationMs: 4 + n % 32,
    hasException: null }
})
function sequence(index: number): Step[] {
  // 250 search hits across correlations. One expands to four summary pages,
  // then four exception update pages, positives first, as in TraceLedger.
  const hits = rows.slice(0, 250).map((row, i) => ({ ...row, typeName: 'Fulfillment.Step0', traceLogId: i ? id(3000 + i) : row.traceLogId,
    requestId: i ? id(4000 + i) : row.requestId, hasException: i % 20 === 0,
    correlationId: i ? id(2000 + i) : row.correlationId }))
  const updates = rows.map((r, i) => ({ traceLogId: r.traceLogId, hasException: i % 20 === 0 }))
  const positive = updates.filter(x => x.hasException), negative = updates.filter(x => !x.hasException)
  const pages = Array.from({ length: 8 }, (_, i) => result(i < 4 ? rows.slice(i * 250, (i + 1) * 250) : [], {
    readRef: 'fixture_graph_ref_' + index, retrievedCount: Math.min(1000, 250 * (i + 1)),
    exceptionUpdates: i < 4 ? [] : [...positive, ...negative].slice((i - 4) * 250, (i - 3) * 250),
    nextCursor: i < 7 ? 'fixture_next_cursor_' + index + '_' + i : null,
    retrievalState: i < 3 ? 'loading' : 'complete', exceptionState: i < 7 ? 'pending' : 'complete'
  }, true))
  const readRef = 'fixture_search_ref_' + index
  return [
    result(hits.map(row => ({ ...row, hasException: null })), {
      readRef, nextCursor: 'fixture_search_cursor_' + index, exceptionState: 'pending'
    }),
    result([], { readRef, retrievedCount: hits.length,
      exceptionUpdates: hits.map(({ traceLogId, hasException }) => ({ traceLogId, hasException })) }),
    ...pages
  ]
}

type Action = Sample['task'] | 'view'
async function measure(page: Page, action: Action, index: number): Promise<Sample> {
  return page.evaluate(async ({ action, index }) => {
    const run = index === 0 ? 'cold' as const : 'warm' as const
    const task = action === 'view' ? 'selection' : action
    const entries: PerformanceEntry[] = []
    const observer = new PerformanceObserver(list => entries.push(...list.getEntries()))
    observer.observe({ type: 'measure' })
    const find = (selector: string) => document.querySelector<HTMLElement>(selector)
    const target = action === 'search' ? find('.te-form button[type=submit]') :
      action === 'graph' ? find('.tr-list .tr-row') : action === 'view' ? find('.iv-tools .iv-modes button:last-child') :
        document.querySelectorAll<HTMLButtonElement>('.wf-row')[1 + index % 3]
    if (!target) throw new Error('Expected a rendered target')
    const old = find('.tr-list .tr-row')
    const nextId = target.dataset.traceId
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const start = performance.now()
    target.click()
    let outcome: Sample['outcome'] = 'failed'
    while (performance.now() - start < 15_000) {
      await frame()
      const status = find('.te-status')?.textContent ?? ''
      if (status.includes('throttling')) { outcome = 'throttled'; break }
      if (status.includes('Partial')) break
      const ready = action === 'search' ? !old?.isConnected && status.includes('Search · Complete') &&
        document.querySelectorAll('.tr-list .tr-row').length === 250 :
        action === 'graph' ? status.includes('Investigation · Complete') &&
          find('.iv-timing')?.textContent?.includes('1000 of 1000') &&
          document.querySelectorAll('.wf-row').length === 1000 && find('.tr-inspector')?.textContent?.includes('Fulfillment.Step0') :
        action === 'selection' ? !!nextId && target.getAttribute('aria-pressed') === 'true' &&
          find('.tr-inspector')?.textContent?.includes(nextId) :
          find('.ov-pages')?.textContent?.includes('of 1000') && document.querySelectorAll('.ov-table tbody tr').length === 50 && !!find('.ov-table [aria-pressed=true]')
      if (ready) { outcome = 'ok'; break }
    }
    await frame()
    const end = performance.now()
    entries.push(...observer.takeRecords())
    observer.disconnect()
    const total = (name: string) => entries.filter(e => e.name === name).reduce((s, e) => s + e.duration, 0)
    const done = entries.filter(e => e.name === (action === 'graph' ? 'studio.analysis' : 'studio.normalize')).at(-1)
    const renderStart = done ? done.startTime + done.duration : start
    return { task, run, outcome, elapsedMs: end - start, networkMs: total('studio.read'),
      normalizationMs: total('studio.normalize'), correlationMs: total('studio.analysis'),
      renderingMs: end - renderStart }
  }, { action, index })
}

if (process.env.STUDIO_PERF === '1') test('H10 synthetic hosted performance', async ({ page, baseURL, browser }) => {
  test.setTimeout(900_000)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const count = process.env.STUDIO_PERF_SMOKE === '1' ? 3 : 100
  const steps = Array.from({ length: count + 1 }, (_, i) => sequence(i)).flat()
  const calls = await open(page, baseURL!, ...steps, fault(503, 'service_unavailable'), fault(429, 'throttled'))
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.locator('input[name=classPrefix]').fill('Fulfillment.Step0')
  const samples: Sample[] = [], views: Sample[] = [], controls: Sample[] = []
  function save() {
    const report = { chromium: browser.version(), viewport: page.viewportSize(), warmRuns: count,
      summary: { ...summarize(samples), view: summarize(views).selection },
      controls, samples, views }
    writeFileSync('test-results/qualification.json', JSON.stringify(report, null, 2) + '\n')
    return report
  }
  try {
    for (let i = 0; i <= count; i++) {
      for (const action of ['search', 'graph', 'selection', 'view'] as const) {
        const before = calls.length
        const sample = await measure(page, action, i)
        const collection = action === 'view' ? views : samples
        collection.push(sample)
        expect(sample.outcome, action + ' run ' + i).toBe('ok')
        expect(calls.length - before).toBe(action === 'graph' ? 8 : action === 'search' ? 2 : 0)
        if (action === 'graph') expect(sample.correlationMs).toBeGreaterThan(0)
        if (action === 'search' || action === 'graph') expect(sample.networkMs).toBeGreaterThan(0)
      }
      if (i % 10 === 0) console.log('Warm iterations', i, save().summary.graph.warm)
    }
    controls.push(await measure(page, 'search', count + 1), await measure(page, 'search', count + 2))
    expect(controls.map(x => x.outcome)).toEqual(['failed', 'throttled'])
    if (count >= 100) {
      for (const report of Object.values(save().summary)) expect(report.status).toBe('pass')
    }
  } finally {
    console.log('H10 distributions', JSON.stringify(save().summary))
  }
})

// Exercise the same data and real worker in the ordinary browser suite.
test('H10 local execution pages preserve the full sort, active row and inspector', async ({ page, baseURL }) => {
  const calls = await open(page, baseURL!, ...sequence(0))
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.locator('input[name=classPrefix]').fill('Fulfillment.Step0')
  await page.locator('.te-form button[type=submit]').click()
  await expect(page.locator('.te-status')).toContainText('Search · Complete')
  await page.locator('.tr-list .tr-row').first().click()
  await page.waitForFunction(() => document.querySelector('.te-status')?.textContent?.includes('Investigation · Complete')
    && document.querySelector('.iv-timing')?.textContent?.includes('1000 of 1000'))
  await expect(page.locator('.wf-row')).toHaveCount(1000)
  await page.getByRole('button', { name: 'Executions', exact: true }).click()
  const pages = page.getByRole('navigation', { name: 'Execution pages' })
  await expect(pages).toContainText('1–50 of 1000')
  await pages.getByRole('button', { name: 'Next' }).press('Enter')
  await expect(pages).toContainText('51–100 of 1000')
  await expect(page.locator('.tr-inspector')).toContainText(id(0))
  await pages.getByRole('button', { name: 'Show selection' }).press('Enter')
  await expect(page.locator('.ov-table [aria-pressed=true]')).toBeFocused()
  await page.locator('.ov-table tbody button').last().click()
  await pages.getByRole('button', { name: 'Next' }).press('Enter')
  await pages.getByRole('button', { name: 'Show selection' }).press('Enter')
  const restored = page.locator('.ov-table [aria-pressed=true]')
  await expect(restored).toBeFocused()
  expect(await restored.evaluate(node => {
    const area = node.closest('.iv-scroll')!.getBoundingClientRect()
    const rect = node.getBoundingClientRect()
    return rect.top >= area.top && rect.bottom <= area.bottom + 1
  })).toBe(true)
  await page.getByRole('button', { name: 'Sort by Start' }).press('Enter')
  await expect(pages).toContainText('951–1000 of 1000')
  await page.locator('.ov-table tbody button').first().click()
  await expect(page.locator('.tr-inspector')).toContainText(id(49))
  await page.getByRole('button', { name: 'Waterfall', exact: true }).click()
  await expect(page.locator('.wf-row[aria-pressed=true]')).toHaveAttribute('data-trace-id', id(49))
  expect(calls).toHaveLength(10)
})
