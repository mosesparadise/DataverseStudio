import { expect, test, type Page } from '@playwright/test'
import { enable } from './features'
import {
  accounts, button, correlation, exact, execution, expansion, fault, hit, investigation, items,
  matches, missing, notice, open, result, select, selectedExecution, stock, summaryPane, ticket
} from './traceHarness'

const panel = (page: Page) => page.getByRole('region', { name: 'Session bookmarks' })
const comparison = (page: Page) => page.getByRole('region', { name: 'Investigation comparison' })
const check = (page: Page, row: typeof hit) =>
  panel(page).getByRole('checkbox', { name: 'Select ' + row.typeName })
const note = (page: Page) => page.getByRole('textbox', { name: 'Private note' })
const secret = 'SyntheticPrivateNote581'
const lookup = (row: typeof hit) => ({ kind: 'traceLogId', id: row.traceLogId })
const expand = (row: typeof hit, searchRef: string) => ({ searchRef, hitId: row.traceLogId })

async function bookmark(page: Page, text = '') {
  await button(page, 'Bookmark').click()
  if (text) await note(page).fill(text)
  await button(page, 'Save bookmark').click()
  await expect(button(page, 'Edit bookmark')).toBeVisible()
}

async function searchAndSave(page: Page, row = hit, text = '') {
  await exact(page, 'traceLogId', row)
  await select(page, row).click()
  await selectedExecution(page, row)
  await bookmark(page, text)
}

async function expectEmpty(page: Page) {
  await button(page, 'Bookmarks').click()
  await expect(panel(page)).toBeVisible()
  await expect(panel(page).getByRole('checkbox')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(secret)
  await expect(comparison(page)).toHaveCount(0)
}

test('H14 a private note follows the context execution through edit, fresh reopen and deletion',
  async ({ page, baseURL }) => {
    await enable(page, 'bookmarks')
    const ref = 'fresh_bookmark_search_001'
    const calls = await open(page, baseURL!, result([hit]), expansion(correlation),
      result([stock], { readRef: ref }), expansion(correlation))
    const sent: string[] = []
    page.on('request', req => sent.push(JSON.stringify([req.url(), req.headers(), req.postData()])))
    await exact(page)
    await select(page).click()
    await execution(page, stock).click()
    await selectedExecution(page, stock)
    await expect(button(page, 'Copy link')).toHaveCount(0)
    await bookmark(page, secret)
    await button(page, 'Bookmarks').click()
    await expect(panel(page)).toContainText(/this tab.*reload/i)
    await expect(panel(page)).toContainText(stock.traceLogId)
    await button(page, 'Edit ' + stock.typeName).click()
    await expect(note(page)).toHaveValue(secret)
    await note(page).fill(secret + 'Edited')
    await button(page, 'Save bookmark').click()
    await expect(panel(page)).toContainText(secret + 'Edited')
    expect(calls).toHaveLength(2)
    await button(page, 'Reopen ' + stock.typeName).click()
    await expect(execution(page, stock)).toContainText('Original match')
    await selectedExecution(page, stock)
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations', 'searches', 'investigations'])
    expect(calls.slice(2).map(c => c.body)).toEqual([lookup(stock), expand(stock, ref)])
    expect(calls[2].revision).toBeGreaterThan(calls[0].revision)
    expect(sent.join('')).not.toContain(secret)
    expect(await page.evaluate(() => JSON.stringify([
      location.href, history.state, localStorage, sessionStorage, document.cookie
    ]))).not.toContain(secret)
    await button(page, 'Bookmarks').click()
    await button(page, 'Delete ' + stock.typeName).click()
    await button(page, 'Delete bookmark').click()
    await expect(check(page, stock)).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(secret)
    await expect(button(page, 'Bookmark')).toBeVisible()
    expect(calls).toHaveLength(4)
  })

test('H14 H17 an isolated bookmark restores one row and a reload forgets both bookmark and note',
  async ({ page, baseURL }) => {
    await enable(page, 'bookmarks')
    const calls = await open(page, baseURL!, result([missing]), expansion([missing]),
      result([missing]), expansion([missing]))
    await searchAndSave(page, missing, secret)
    await button(page, 'Back to results').click()
    await button(page, 'Bookmarks').click()
    await button(page, 'Reopen ' + missing.typeName).click()
    await selectedExecution(page, missing)
    await expect(items(page)).toHaveCount(1)
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations', 'searches', 'investigations'])
    expect(calls[2].body).toEqual(lookup(missing))
    await page.reload()
    await button(page, 'Trace Explorer').click()
    await expectEmpty(page)
    expect(calls).toHaveLength(4)
  })

test('H14 comparison reads two distinct groups in selection order, and switching clears both sides',
  async ({ page, context, baseURL }) => {
    await enable(page, 'bookmarks')
    const left = 'fresh_comparison_search_left'
    const right = 'fresh_comparison_search_right'
    const untimed = { ...notice, executionDurationMs: null }
    const gate = Promise.withResolvers<void>()
    const calls = await open(page, baseURL!,
      result([hit]), expansion(correlation), result([notice]), expansion([notice]),
      result([hit], { readRef: left }), expansion(correlation),
      result([untimed], { readRef: right }),
      { ...expansion([untimed], { retrievalState: 'partial', warnings: ['limit_reached'] }), wait: gate.promise },
      result([ticket]), expansion([ticket]))
    await searchAndSave(page, hit, secret)
    await execution(page, stock).click()
    await selectedExecution(page, stock)
    await bookmark(page)
    await button(page, 'Back to results').click()
    await searchAndSave(page, notice)
    await button(page, 'Bookmarks').click()
    await check(page, hit).check()
    await expect(check(page, stock)).toBeDisabled()
    await expect(button(page, 'Compare')).toBeDisabled()
    await check(page, notice).check()
    try {
      await button(page, 'Compare').click()
      await expect.poll(() => calls.length).toBe(8)
      await expect(summaryPane(page)).toHaveCount(0)
      await expect(matches(page)).toHaveCount(0)
      await expect(comparison(page)).toHaveCount(0)
    } finally {
      gate.resolve()
    }
    expect(calls.slice(4).map(c => c.route)).toEqual(['searches', 'investigations', 'searches', 'investigations'])
    expect(calls.slice(4).map(c => c.body)).toEqual([lookup(hit), expand(hit, left), lookup(notice), expand(notice, right)])
    for (const text of [hit.correlationId!, notice.correlationId!, 'Partial', 'Unavailable']) {
      await expect(comparison(page)).toContainText(text)
    }
    await expect(button(page, 'Close comparison')).toBeVisible()
    await expect(investigation(page)).toHaveCount(0)
    const other = await context.newPage()
    await other.goto('/')
    await button(other, 'Connect to Wingtip QA').click()
    await expect(other.getByRole('region', { name: 'Active connection' })).toContainText(accounts[1])
    await expect(button(page, 'Refresh')).toBeVisible()
    await expect(comparison(page)).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(secret)
    await enable(page, 'bookmarks', 1)
    await button(page, 'Refresh').click()
    await button(page, 'Trace Explorer').click()
    await expectEmpty(page)
    await button(page, 'Bookmarks').click()
    expect(ticket.traceLogId).toBe(hit.traceLogId)
    await exact(page, 'traceLogId', ticket)
    await select(page, ticket).click()
    await selectedExecution(page, ticket)
    await expect(button(page, 'Bookmark')).toBeVisible()
    await expect(button(page, 'Edit bookmark')).toHaveCount(0)
  })

for (const [reason, step] of [
  ['removed', result([], { retrievalState: 'empty' })],
  ['moved to another group', result([{ ...hit, correlationId: notice.correlationId }])]
] as const) {
  test('H14 a bookmark ' + reason + ' clears detail and offers a new search', async ({ page, baseURL }) => {
    await enable(page, 'bookmarks')
    const calls = await open(page, baseURL!, result([hit]), expansion(correlation), step)
    await searchAndSave(page)
    await button(page, 'Bookmarks').click()
    await button(page, 'Reopen ' + hit.typeName).click()
    await expect(page.getByRole('alert')).toContainText(/unavailable/i)
    await expect(matches(page)).toHaveCount(0)
    await expect(investigation(page)).toHaveCount(0)
    await button(page, 'New search').click()
    await expect(button(page, 'Search')).toBeEnabled()
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations', 'searches'])
  })
}

test('H14 revoked access while reopening clears private notes and the old execution',
  async ({ page, baseURL }) => {
    await enable(page, 'bookmarks')
    const calls = await open(page, baseURL!, result([hit]), expansion(correlation),
      result([hit]), fault(403, 'trace_access_revoked'))
    await searchAndSave(page, hit, secret)
    await button(page, 'Bookmarks').click()
    await button(page, 'Reopen ' + hit.typeName).click()
    await expect(page.getByRole('heading', { name: 'Session ended' })).toBeVisible()
    await expect(page.locator('body')).not.toContainText(secret)
    await expect(button(page, 'Bookmarks')).toHaveCount(0)
    await expect(investigation(page)).toHaveCount(0)
    await button(page, 'Refresh').click()
    await button(page, 'Trace Explorer').click()
    await expectEmpty(page)
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations', 'searches', 'investigations'])
  })

test('H14 disconnect removes an open bookmark list and its notes', async ({ page, baseURL }) => {
  await enable(page, 'bookmarks')
  await page.route('**/api/v1/disconnect', route => route.fulfill({ status: 204 }))
  await open(page, baseURL!, result([hit]), expansion(correlation))
  await searchAndSave(page, hit, secret)
  await button(page, 'Bookmarks').click()
  await expect(panel(page)).toContainText(secret)
  await button(page, 'Disconnect').click()
  await expect(page.getByRole('link', { name: 'Sign in with Microsoft' })).toBeVisible()
  await expect(panel(page)).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(secret)
})

test('H14 disabling bookmarks removes saving and comparison controls', async ({ page, baseURL }) => {
  await open(page, baseURL!, result([hit]), expansion(correlation))
  await exact(page)
  await select(page).click()
  await selectedExecution(page, hit)
  for (const label of ['Bookmark', 'Bookmarks', 'Compare']) await expect(button(page, label)).toHaveCount(0)
  await expect(note(page)).toHaveCount(0)
})

test('H14 a complete comparison subtracts cumulative work in click order and returns focus on close',
  async ({ page, baseURL }) => {
    await enable(page, 'bookmarks')
    const second = { ...notice, typeName: stock.typeName, executionDurationMs: 85 }
    await open(page, baseURL!,
      result([hit]), expansion(correlation), result([second]), expansion([second]),
      result([second]), expansion([second]), result([hit]), expansion(correlation))
    await searchAndSave(page)
    await button(page, 'Back to results').click()
    await searchAndSave(page, second)
    await button(page, 'Bookmarks').click()
    await check(page, second).check()
    await check(page, hit).check()
    await button(page, 'Compare').click()
    await expect(comparison(page)).toContainText('-115 ms')
    await expect(comparison(page)).toContainText('4 executions')
    await expect(comparison(page)).toContainText('Capture coverage unknown')
    await button(page, 'Close comparison').click()
    await expect(comparison(page)).toHaveCount(0)
    await expect(button(page, 'Bookmarks')).toBeFocused()
    await expect(investigation(page)).toHaveCount(0)
  })

test('H14 deleting a bookmark also discards its open inspector draft on a narrow screen',
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await enable(page, 'bookmarks,links,views')
    await open(page, baseURL!, result([hit]), expansion(correlation))
    await searchAndSave(page, hit, secret)
    await button(page, 'Edit bookmark').click()
    await expect(note(page)).toHaveValue(secret)
    await button(page, 'Bookmarks').click()
    await button(page, 'Delete ' + hit.typeName).click()
    await button(page, 'Delete bookmark').click()
    await expect(button(page, 'Bookmarks')).toBeFocused()
    await expect(note(page)).toHaveCount(0)
    await expect(button(page, 'Save bookmark')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(secret)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
