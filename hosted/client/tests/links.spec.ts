import { expect, test, type Page } from '@playwright/test'
import { enable } from './features'
import {
  accounts, button, correlation, exact, execution, expansion, fault, hit, investigation, items,
  matches, missing, notice, open, readRef, result, select, selectedExecution, session, stock, ticket
} from './traceHarness'

function target(row = hit, account = 0) {
  const { profileKey, organizationId } = session(account).activeScope!
  return { profileKey, organizationId, traceLogId: row.traceLogId, correlationId: row.correlationId }
}

function link(baseURL: string, data = target()) {
  const { profileKey, organizationId, traceLogId, correlationId } = data
  return new URL(baseURL).origin + '/#trace/' + profileKey + '/' + organizationId + '/' + traceLogId +
    (correlationId ? '/' + correlationId : '')
}

async function paste(page: Page, value: string) {
  await button(page, 'Open link').click()
  const input = page.getByRole('textbox', { name: 'Studio link' })
  await expect(input).toBeFocused()
  await input.fill(value)
  await button(page, 'Open trace').click()
  await expect(input).toHaveCount(0)
}

async function unavailable(page: Page) {
  await expect(page.getByRole('alert')).toContainText(/unavailable/i)
  await expect(button(page, 'New search')).toBeVisible()
  await expect(matches(page)).toHaveCount(0)
  await expect(investigation(page)).toHaveCount(0)
  await expect(button(page, 'Copy link')).toHaveCount(0)
}

test('H13 copying a context execution and pasting the link makes that execution the new original match',
  async ({ page, baseURL }) => {
    await enable(page, 'links')
    await page.addInitScript(() => {
      let text = ''
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async (value: string) => { text = value }, readText: async () => text
      } })
    })
    const calls = await open(page, baseURL!, result([hit]), expansion(correlation), result([stock]), expansion(correlation))
    await exact(page)
    await select(page).click()
    await execution(page, stock).click()
    await selectedExecution(page, stock)
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('')
    await button(page, 'Copy link').click()
    await expect(page.getByText('Link copied.', { exact: true })).toBeVisible()
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toBe(link(baseURL!, target(stock)))
    await paste(page, copied)
    await expect(execution(page, stock)).toContainText('Original match')
    await selectedExecution(page, stock)
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations', 'resolve', 'investigations'])
    expect(calls[2].body).toEqual(target(stock))
    expect(calls[3].body).toEqual({ searchRef: readRef, hitId: stock.traceLogId })
    expect(calls[2].revision).toBeGreaterThan(calls[0].revision)
    expect(page.url()).toBe(new URL('/', baseURL).href)
  })

test('H13 a fresh browser load removes the link from history and re-resolves the isolated execution once',
  async ({ page, baseURL }) => {
    await enable(page, 'links')
    const calls = await open(page, baseURL!, result([missing]), expansion([missing]))
    // Force a new document, since navigating from / to /#trace/... alone is a hash change.
    await page.goto('about:blank')
    await page.goto(link(baseURL!, target(missing)))
    await selectedExecution(page, missing)
    await expect(items(page)).toHaveCount(1)
    expect(page.url()).toBe(new URL('/', baseURL).href)
    expect(await page.evaluate(() => history.state)).toBeNull()
    expect(calls.map(c => c.route)).toEqual(['resolve', 'investigations'])
    expect(calls[0].body).toEqual(target(missing))
    expect(calls[1].body).toEqual({ searchRef: readRef, hitId: missing.traceLogId })
    await page.reload()
    await expect(button(page, 'Trace Explorer')).toBeVisible()
    await expect(investigation(page)).toHaveCount(0)
    expect(calls).toHaveLength(2)
  })

test('H13 manual copy on a narrow screen drops the old link as soon as selection changes',
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await enable(page, 'links')
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
    await open(page, baseURL!, result([hit]), expansion(correlation))
    await paste(page, link(baseURL!))
    await selectedExecution(page, hit)
    await button(page, 'Copy link').click()
    const manual = page.getByRole('textbox', { name: 'Trace link' })
    await expect(manual).toHaveValue(link(baseURL!))
    await expect(manual).toHaveJSProperty('readOnly', true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await execution(page, stock).click()
    await selectedExecution(page, stock)
    await expect(manual).toHaveCount(0)
  })

for (const [reason, response] of [
  ['missing', fault(404, 'selection_unavailable')],
  ['wrong correlation', result([{ ...hit, correlationId: notice.correlationId }])],
  ['wrong execution', result([stock])]
] as const) {
  test('H13 ' + reason + ' clears old results immediately and offers a new search', async ({ page, baseURL }) => {
    await enable(page, 'links')
    const gate = Promise.withResolvers<void>()
    const calls = await open(page, baseURL!, result([notice]), { ...response, wait: gate.promise })
    await exact(page, 'traceLogId', notice)
    await expect(select(page, notice)).toBeVisible()
    try {
      await paste(page, link(baseURL!))
      await expect.poll(() => calls.length).toBe(2)
      await expect(matches(page)).toHaveCount(0)
    } finally {
      gate.resolve()
    }
    await unavailable(page)
    await expect(page.locator('body')).not.toContainText(hit.typeName)
    expect(calls.map(c => c.route)).toEqual(['searches', 'resolve'])
    await button(page, 'New search').click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(button(page, 'Search')).toBeEnabled()
    expect(calls).toHaveLength(2)
  })
}

test('H13 an environment mismatch or foreign URL never switches profiles or reads a reused identifier',
  async ({ page, baseURL }) => {
    await enable(page, 'links')
    const calls = await open(page, baseURL!, result([hit]), expansion(correlation))
    await exact(page)
    await select(page).click()
    await selectedExecution(page, hit)
    const connections: string[] = []
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/api/v1/connections') connections.push(request.url())
    })
    const other = target(ticket, 1)
    expect(other.traceLogId).toBe(hit.traceLogId)
    for (const input of [
      link(baseURL!, other),
      link(baseURL!, { ...target(), organizationId: other.organizationId }),
      link(baseURL!, { ...target(), profileKey: other.profileKey }),
      link('https://elsewhere.example.test')
    ]) {
      await paste(page, input)
      await unavailable(page)
      await expect(page.locator('body')).not.toContainText(hit.typeName)
      await button(page, 'New search').click()
    }
    await button(page, 'Environments').click()
    await expect(page.getByRole('region', { name: 'Active connection' })).toContainText(accounts[0])
    expect(connections).toHaveLength(0)
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations'])
  })

for (const [status, code, message] of [
  [401, 'authentication_required', 'Sign-in could not be verified'],
  [403, 'trace_access_revoked', 'cannot read plug-in traces']
] as const) {
  test('H13 denied link resolution revokes the workspace on ' + status, async ({ page, baseURL }) => {
    await enable(page, 'links')
    const calls = await open(page, baseURL!, result([notice]), fault(status, code))
    await exact(page, 'traceLogId', notice)
    await expect(select(page, notice)).toBeVisible()
    await paste(page, link(baseURL!))
    await expect(page.locator('body')).toContainText(message)
    await expect(page.locator('body')).not.toContainText(accounts[0])
    await expect(matches(page)).toHaveCount(0)
    await expect(button(page, 'Open link')).toHaveCount(0)
    expect(calls.map(c => c.route)).toEqual(['searches', 'resolve'])
  })
}

test('H13 disabling links removes both actions and scrubs incoming fragments without resolving them',
  async ({ page, baseURL }) => {
    const calls = await open(page, baseURL!, result([hit]), expansion(correlation))
    await expect(button(page, 'Open link')).toHaveCount(0)
    await exact(page)
    await select(page).click()
    await selectedExecution(page, hit)
    await expect(button(page, 'Copy link')).toHaveCount(0)
    await page.goto('about:blank')
    await page.goto(link(baseURL!))
    await expect(button(page, 'Trace Explorer')).toBeVisible()
    expect(page.url()).toBe(new URL('/', baseURL).href)
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations'])
  })

test('H13 same-tab navigation consumes the fragment and checks membership after classification',
  async ({ page, baseURL }) => {
    await enable(page, 'links')
    const calls = await open(page, baseURL!,
      result([{ ...hit, hasException: null }], { exceptionState: 'pending', nextCursor: 'classify_trace_link_001' }),
      result([], { retrievedCount: 1, exceptionUpdates: [{ traceLogId: hit.traceLogId, hasException: true }] }),
      expansion([stock]))
    await page.evaluate(url => { location.href = url }, link(baseURL!))
    await unavailable(page)
    expect(calls.map(c => c.route)).toEqual(['resolve', 'pages', 'investigations'])
    expect(page.url()).toBe(new URL('/', baseURL).href)
  })

test('H13 cancelling a pending expansion never publishes the exact match or a late group',
  async ({ page, baseURL }) => {
    await enable(page, 'links')
    const gate = Promise.withResolvers<void>()
    const calls = await open(page, baseURL!, result([hit]), { ...expansion(correlation), wait: gate.promise },
      result([notice]))
    try {
      await paste(page, link(baseURL!))
      await expect.poll(() => calls.length).toBe(2)
      await expect(matches(page)).toHaveCount(0)
      await button(page, 'Cancel').click()
    } finally {
      gate.resolve()
    }
    await exact(page, 'traceLogId', notice)
    await expect(select(page, notice)).toBeVisible()
    await expect(investigation(page)).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(hit.typeName)
  })
