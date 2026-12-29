import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  button, correlation, csrf, cursor, exact, execution, expansion, fieldResponse, hit, investigation,
  matches, now, open, protectedSearch, select, selectedExecution, session, stock, summaryPane
} from './traceHarness'

// Do not use locator.press(), focus() or pointer activation in the keyboard walkthrough.
// An element can be programmatically focusable while unreachable in sequential navigation.
async function visibleFocus(target: Locator) {
  await expect(target).toBeFocused()
  await expect(target).toBeInViewport()
  await expect.poll(() => target.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    const css = getComputedStyle(element)
    return element.matches(':focus-visible') && element.contains(center) &&
      css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 1 && css.outlineColor !== 'transparent'
  }), { message: 'Visible keyboard focus on ' + target }).toBe(true)
}

async function tabTo(page: Page, target: Locator, reverse = false) {
  await expect(target).toBeVisible()
  for (let n = 0; n < 32; n++) {
    if (await target.evaluate(el => el === document.activeElement)) break
    await page.keyboard.press(reverse ? 'Shift+Tab' : 'Tab')
  }
  await visibleFocus(target)
}

test('T18 H08 use only the keyboard from environment selection through masked inspection and return',
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.clock.setFixedTime(new Date(now))
    const data = session(0)
    const steps = [protectedSearch(), expansion(correlation), fieldResponse(stock)]
    let connected = false
    await page.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== new URL(baseURL!).origin) return route.abort()
      if (url.pathname === '/api/v1/session') {
        const account = connected ? { ...data, capabilities: { ...data.capabilities, inspectMaskedText: true } }
          : { ...data, generation: 'synthetic_before_connect', activeScope: null,
              capabilities: { ...data.capabilities, investigate: false } }
        return route.fulfill({ json: account, headers: { 'x-csrf-token': csrf } })
      }
      if (url.pathname === '/api/v1/connections') {
        expect(request.postDataJSON()).toEqual({ profileKey: 'sales-uat' })
        return route.fulfill({ status: 202, json: { continuePath: '/auth/continue', expiresAt: data.expiresAt } })
      }
      if (url.pathname === '/auth/continue') {
        connected = true
        return route.fulfill({ status: 303, headers: { location: '/' } })
      }
      if (!url.pathname.startsWith('/api/')) return route.continue()
      const operation = ['details', 'investigations', 'searches'][steps.length - 1]
      expect(url.pathname).toBe('/api/v1/' + operation)
      if (operation === 'searches') expect(request.postDataJSON()).toEqual({ kind: 'traceLogId', id: hit.traceLogId })
      if (operation === 'details') expect(request.postDataJSON().traceLogId).toBe(stock.traceLogId)
      return route.fulfill({ json: { ...steps.shift()!.body, generation: data.generation,
        requestRevision: Number(request.headers()['x-request-revision']) } })
    })
    await page.goto('/')
    const activate = async (target: Locator, reverse = false) => {
      await tabTo(page, target, reverse)
      await page.keyboard.press('Enter')
    }
    await activate(page.getByRole('link', { name: 'Skip to workspace' }))
    await expect(page.getByRole('main')).toBeFocused()
    await activate(button(page, 'Connect to Contoso UAT'))
    await expect(page.getByRole('region', { name: 'Active connection' })).toContainText(data.operatorLabel)
    await activate(button(page, 'Trace Explorer'))
    await expect(page.getByRole('main')).toBeFocused()
    await tabTo(page, page.getByRole('combobox', { name: 'Search by', exact: true }))
    await page.keyboard.press('End')
    await tabTo(page, page.getByLabel('Identifier', { exact: true }))
    await page.keyboard.type(hit.traceLogId)
    await activate(button(page, 'Search'))
    await activate(select(page))
    await expect(investigation(page)).toBeFocused()
    await expect(investigation(page)).toContainText('Observed span 225 ms')
    await selectedExecution(page, hit)
    for (const row of correlation) {
      const bar = execution(page, row)
      const offset = Date.parse(row.executionStart!) - Date.parse(correlation.at(-1)!.executionStart!)
      await expect(bar.locator('.wf-bar')).toBeVisible()
      for (const fact of [row.typeName, 'Depth ' + row.depth, 'Synchronous', 'Start +' + offset + ' ms',
        'Duration ' + row.executionDurationMs + ' ms', 'Exception ' + (row.hasException ? 'yes' : 'no')])
        await expect(bar).toHaveAccessibleName(new RegExp(fact.replace('+', '\\+')))
    }
    await activate(button(page, 'Focus'))
    await activate(execution(page, stock))
    await selectedExecution(page, stock)
    await activate(button(page, 'Operation tree'), true)
    await selectedExecution(page, stock)
    await activate(button(page, 'Executions'))
    await selectedExecution(page, stock)
    await activate(button(page, 'Trace messages'))
    await expect(page.getByRole('region', { name: 'Masked trace messages' })).toContainText('Info: [masked]')
    await tabTo(page, page.getByRole('searchbox', { name: 'Find in masked text' }))
    await page.keyboard.type('masked')
    await expect(investigation(page).locator('mark')).toHaveText('masked')
    await activate(button(page, 'Hide details'), true)
    await visibleFocus(button(page, 'Trace messages'))
    await page.keyboard.press('Escape')
    await expect(button(page, 'Focus')).toBeVisible()
    await selectedExecution(page, stock)
    await page.keyboard.press('Escape')
    await expect(investigation(page)).toHaveCount(0)
    await visibleFocus(select(page))
    expect(steps).toHaveLength(0)
  })

for (const [width, height, scale] of [[720, 500, 2], [320, 640, 1]]) {
  test.describe('T18 H08 reflow at ' + width + ' CSS pixels', () => {
    // Half the CSS viewport and double the device scale model a 1440x1000
    // display at 200% browser zoom. Device scale alone would not test reflow.
    test.use({ viewport: { width, height }, deviceScaleFactor: scale })
    test('retains the selected execution, masked text and actionable controls in each view',
      async ({ page, baseURL }) => {
        const calls = await open(page, baseURL!, protectedSearch(), expansion(correlation), fieldResponse())
        expect(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])).toEqual([width, height, scale])
        await exact(page)
        await select(page).click()
        await expect(investigation(page)).toContainText('Observed span 225 ms')
        await button(page, 'Trace messages').click()
        const text = page.getByRole('region', { name: 'Masked trace messages' })
        await expect(text).toContainText('Error: [masked]')
        for (const view of ['Operation tree', 'Executions', 'Waterfall']) {
          await button(page, view).click()
          await selectedExecution(page, hit)
          await expect(text).toBeVisible()
          await expect(button(page, view)).toHaveAttribute('aria-pressed', 'true')
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
          const area = page.getByRole('region', { name: view + ' view', exact: true })
          const graph = await area.boundingBox()
          expect((await summaryPane(page).boundingBox())!.y).toBeGreaterThanOrEqual(graph!.y + graph!.height)
          for (const control of [button(page, 'Trace messages'), button(page, 'Back to results'),
            button(page, 'Groups'), button(page, 'Focus'), button(page, 'Hide details')]) {
            const bounds = await control.boundingBox()
            expect(bounds!.x).toBeGreaterThanOrEqual(0)
            expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width)
          }
        }
        await button(page, 'Groups').click()
        await expect(matches(page)).toBeVisible()
        await button(page, 'Investigation').click()
        await selectedExecution(page, hit)
        await expect(text).toContainText('Error: [masked]')
        await button(page, 'Back to results').click()
        await expect(select(page)).toBeFocused()
        expect(calls).toHaveLength(3)
      })
  })
}

test('T18 H08 partial evidence, missing timing and unknown exception state are conveyed in text',
  async ({ page, baseURL }) => {
    const row = { ...hit, executionStart: null, hasException: null }
    await open(page, baseURL!, protectedSearch(),
      { body: { ...expansion([]).body, rows: [row], retrievedCount: 1,
        retrievalState: 'partial', exceptionState: 'partial', warnings: ['limit_reached', 'classification_incomplete'] } })
    await exact(page)
    await select(page).click()
    const progress = page.getByRole('region', { name: 'Investigation progress' }).getByRole('status')
    await expect(progress).toContainText('Partial')
    await expect(progress).toContainText('Read limit reached')
    await expect(progress).toContainText('Unconfirmed exceptions remain unknown')
    await expect(execution(page, row)).toHaveAccessibleName(/Exception unknown.*Start unknown.*Duration 30 ms/)
    await expect(execution(page, row).locator('.wf-bar')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Caller evidence' })).toContainText('group is incomplete')
    await expect(summaryPane(page)).toContainText('Exception unknown')
  })

test('T18 H08 finishing a resumed read keeps focus at the status, away from the document', async ({ page, baseURL }) => {
  await open(page, baseURL!, protectedSearch(),
    expansion([hit], { retrievalState: 'partial', nextCursor: cursor, warnings: ['limit_reached'] }),
    expansion([stock], { retrievedCount: 2 }))
  await exact(page)
  await select(page).click()
  await button(page, 'Resume').press('Enter')
  const progress = page.getByRole('region', { name: 'Investigation progress' })
  await expect(progress.getByRole('status')).toContainText('Investigation · Complete 2 distinct rows Exceptions complete')
  await visibleFocus(progress)
})
