import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import type { Session } from '../src/types'

// Exercise the shipped client against the same two fictional organizations as the hosted API.
type Raw = {
  plugintracelogid: string, typename: string, createdon: string, pluginstepid: string | null,
  messagename: string, primaryentity: string, exceptiondetails: string | null,
  depth: number, mode: number, operationtype: number, performanceexecutionduration: number | null,
  correlationid: string | null, requestid: string | null, performanceexecutionstarttime: string | null
}
function fixture(name: string) {
  const file = new URL('../../Studio.Web.Tests/Fixtures/' + name + '.json', import.meta.url)
  const records: Raw[] = JSON.parse(readFileSync(file, 'utf8'))
  return records.map(row => ({
    traceLogId: row.plugintracelogid, typeName: row.typename,
    correlationId: row.correlationid === '00000000-0000-0000-0000-000000000000' ? null : row.correlationid,
    requestId: row.requestid, createdOn: row.createdon, depth: row.depth,
    mode: row.mode === 0 ? 'synchronous' : 'asynchronous',
    operationType: row.operationtype === 1 ? 'plugin' : 'workflowActivity',
    pluginStepId: row.pluginstepid, message: row.messagename, primaryTable: row.primaryentity,
    executionStart: row.performanceexecutionstarttime, executionDurationMs: row.performanceexecutionduration,
    hasException: row.exceptiondetails !== null,
  }))
}

const [order, stock, availability, hit, boundary, , , notice, empty, missing] = fixture('contoso')
const [, ticket] = fixture('wingtip')
const correlation = [hit, stock, availability, order]
const cursor = 'opaque_synthetic_continue_001'
const csrf = 'csrf_0123456789abcdefghijklmnopq'
const readRef = 'opaque_synthetic_search_001'
const accounts = ['Alice Example', 'Bob Example']
const generation = (index: number) => 'synthetic_session_generation_00' + index
const now = '2026-12-29T10:00:00.000Z'
const expiresAt = '2026-12-29T10:10:00.000Z'

function session(index: number): Session {
  const profiles = [
    { profileKey: 'sales-uat', label: 'Contoso UAT', tenantLabel: 'Northwind', environmentType: 'Sandbox' },
    { profileKey: 'service-qa', label: 'Wingtip QA', tenantLabel: 'Northwind', environmentType: 'Sandbox' },
  ] as const
  return {
    profiles: [...profiles], operatorLabel: accounts[index], generation: generation(index), expiresAt,
    activeScope: {
      profileKey: profiles[index].profileKey, accountLabel: accounts[index],
      organizationId: index ? '44444444-4444-4444-8444-444444444444' : '33333333-3333-4333-8333-333333333333',
      loggingSetting: 'all', settingObservedAt: now, captureCoverage: 'unknown',
    },
    capabilities: { investigate: true, inspectMaskedText: false, revealOriginal: false, readRegistration: false, exportDiagnostics: false },
  }
}

type Step = { allowDetails?: boolean, body: Record<string, unknown>, status?: number, wait?: Promise<void> }
type Summary = Omit<typeof hit, 'hasException'> & { hasException: boolean | null }
function result(rows: Summary[], options: Record<string, unknown> = {}, expanded = false): Step {
  return { body: {
    readRef: expanded ? 'opaque_synthetic_investigation_001' : readRef,
    readKind: expanded ? 'investigation' : 'search', observedAt: now,
    rows, exceptionUpdates: [], retrievedCount: rows.length, retrievalState: 'complete',
    exceptionState: 'complete', captureCoverage: 'unknown', nextCursor: null, warnings: [], ...options,
  } }
}
const expansion = (rows: typeof correlation, options = {}) => result(rows, options, true)
const fault = (status: number, code: string): Step => ({ status, body: {
  code, diagnosticRef: 'diagnostic_synthetic_001', ...(status === 429 && { retryAfterSeconds: 120 }),
} })

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const matches = (page: Page) => page.getByTestId('search-results')
const select = (page: Page, row = hit) => matches(page).getByRole('button', { name: row.typeName })
const investigation = (page: Page) => page.getByTestId('investigation')
const items = (page: Page) => investigation(page).getByTestId('investigation-row')

async function open(page: Page, baseURL: string, ...steps: Step[]) {
  const calls: { route: string, revision: number, body: Record<string, unknown> }[] = []
  const allowDetails = steps[0]?.allowDetails === true
  let account = 0
  const origin = new URL(baseURL).origin
  await page.context().route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort()
    const headers = { 'cache-control': 'no-store' }
    if (url.pathname === '/api/v1/session') {
      const data = session(account)
      data.capabilities.inspectMaskedText = allowDetails && account === 0
      return route.fulfill({ headers: { ...headers, 'x-csrf-token': csrf }, json: data })
    }
    if (url.pathname === '/api/v1/connections') {
      expect(request.postDataJSON()).toEqual({ profileKey: 'service-qa' })
      return route.fulfill({ status: 202, headers, json: { continuePath: '/auth/continue', expiresAt } })
    }
    if (url.pathname === '/auth/continue') {
      account = 1
      return route.fulfill({ status: 303, headers: { ...headers, location: '/' } })
    }
    if (!url.pathname.startsWith('/api/')) return route.continue()
    expect(url.pathname).toMatch(/^\/api\/v1\/(searches|pages|investigations|details)$/)
    expect(url.search).toBe('')
    expect(request.method()).toBe('POST')
    const sent = await request.allHeaders()
    const revision = Number(sent['x-request-revision'])
    expect(sent.origin).toBe(origin)
    expect(sent['x-csrf-token']).toBe(csrf)
    expect(sent['x-studio-generation']).toBe(generation(account))
    expect(Number.isInteger(revision) && revision > 0).toBe(true)
    calls.push({ route: url.pathname.split('/').at(-1)!, revision, body: request.postDataJSON() })
    const step = steps.shift()
    if (!step) throw new Error('Unexpected extra trace request')
    const json = step.status ? step.body : { generation: generation(account), requestRevision: revision, ...step.body }
    if (step.wait) await step.wait
    return route.fulfill({ status: step.status ?? 200, json,
      headers: step.status === 429 ? { ...headers, 'retry-after': '120' } : headers })
  })
  await page.clock.setFixedTime(new Date(now))
  await page.goto('/')
  await button(page, 'Trace Explorer').click()
  return calls
}

async function exact(page: Page, kind: 'requestId' | 'traceLogId' | 'correlationId' = 'traceLogId') {
  await page.getByRole('combobox', { name: 'Search by', exact: true }).selectOption(kind)
  await page.getByLabel('Identifier', { exact: true }).fill(hit[kind]!)
  await button(page, 'Search').click()
}

test('C01 one depth-three hit expands to the complete stock reservation with the hit retained',
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 980 })
    const calls = await open(page, baseURL!, result([hit]), expansion(correlation))
    await expect(page.getByRole('combobox', { name: 'Search by', exact: true })).toHaveValue('createdOn')
    await button(page, 'Filters').click()
    for (const [label, value] of [
      ['Class prefix', hit.typeName], ['Minimum depth', '3'], ['Message', 'Create'],
      ['Primary table', 'new_allocation'], ['Minimum duration (ms)', '20'],
    ]) await page.getByLabel(label, { exact: true }).fill(value)
    await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('synchronous')
    await page.getByRole('combobox', { name: 'Exception', exact: true }).selectOption('present')
    await button(page, 'Search').click()
    await select(page).click()
    expect(calls[0].body).toMatchObject({ kind: 'createdOn', predicates: {
      classPrefix: hit.typeName, minDepth: 3, message: 'Create', primaryTable: 'new_allocation',
      minDurationMs: 20, mode: 'synchronous', exceptionPresence: 'present',
    } })
    expect(calls[0].body.from).toBe('2026-12-29T09:00:00.000Z')
    expect(calls[0].body.to).toBe(now)
    await expect(items(page)).toHaveCount(4)
    await expect(items(page).filter({ hasText: hit.typeName })).toContainText('Original match')
    for (const row of [order, stock, availability])
      await expect(items(page).filter({ hasText: row.typeName })).toContainText('Context')
    expect(calls[1].body).toEqual({ searchRef: readRef, hitId: hit.traceLogId })
    await expect(investigation(page)).toContainText('Observed span 225 ms')
    await expect(investigation(page)).toContainText('Covered 220 ms')
    await expect(investigation(page)).toContainText('Uncovered 5 ms')
    await expect(investigation(page)).toContainText('Summed durations 390 ms')
    await page.screenshot({ path: 'test-results/trace-explorer.png', fullPage: true })
    await button(page, 'Back to results').click()
    await expect(select(page)).toBeFocused()
    await expect(select(page, stock)).toHaveCount(0)
    expect(calls).toHaveLength(2)
  })

test('H05 exact request keeps both correlations and restores the previous result position',
  async ({ page, baseURL }) => {
    const other = Array.from({ length: 24 }, (_, n) => ({
      ...notice, traceLogId: '11000000-0000-4000-8000-' + String(n + 1).padStart(12, '0'),
      createdOn: '2026-12-29T09:10:00Z', typeName: 'Warehouse.CheckLocation' + n,
    }))
    const calls = await open(page, baseURL!, result([...other, hit, notice]), expansion(correlation))
    await exact(page, 'requestId')
    await expect(select(page, notice)).toHaveCount(1)
    await select(page).scrollIntoViewIfNeeded()
    const before = await matches(page).evaluate(node => node.scrollTop)
    expect(before).toBeGreaterThan(0)
    await select(page).click()
    await expect(items(page)).toHaveCount(4)
    await expect(investigation(page)).not.toContainText(notice.typeName)
    await expect(investigation(page)).toContainText(stock.typeName)
    await button(page, 'Back to results').click()
    await expect(select(page, notice)).toHaveCount(1)
    await expect.poll(() => matches(page).evaluate(node => node.scrollTop)).toBe(before)
    expect(calls.map(call => call.body)).toEqual([
      { kind: 'requestId', id: hit.requestId }, { searchRef: readRef, hitId: hit.traceLogId },
    ])
  })

test('H06 cancel a delayed expansion, then resume the same cursor without duplicating the pinned hit',
  async ({ page, baseURL }) => {
    const gate = Promise.withResolvers<void>()
    const calls = await open(page, baseURL!, result([hit]),
      expansion([hit], { retrievalState: 'loading', nextCursor: cursor }),
      { ...expansion(correlation), wait: gate.promise }, expansion(correlation))
    await exact(page)
    await select(page).click()
    try {
      await expect.poll(() => calls.length).toBe(3)
      await button(page, 'Cancel').click()
      await expect(page.locator('body')).toContainText(/partial/i)
      await expect(items(page).filter({ hasText: hit.typeName })).toHaveCount(1)
    } finally {
      gate.resolve()
    }
    await button(page, 'Resume').click()
    await expect(items(page)).toHaveCount(4)
    await expect(items(page).filter({ hasText: hit.typeName })).toHaveCount(1)
    expect(calls.slice(2)).toEqual([0, 1].map(() =>
      ({ route: 'pages', revision: calls[1].revision, body: { cursor } })))
  })

test('partial search requires Resume, then 410 requires an explicit restart with a fresh revision',
  async ({ page, baseURL }) => {
    const calls = await open(page, baseURL!, result([hit], {
      retrievalState: 'partial', warnings: ['limit_reached'], nextCursor: cursor,
    }), fault(410, 'cursor_expired'), result(correlation))
    await exact(page, 'correlationId')
    await expect(select(page)).toBeVisible()
    await button(page, 'Resume').click()
    await expect(page.locator('body')).toContainText('Cursor expired')
    await expect(button(page, 'Resume')).toHaveCount(0)
    expect(calls[1]).toEqual({ route: 'pages', revision: calls[0].revision, body: { cursor } })
    await button(page, 'Restart').click()
    await expect(select(page, order)).toBeVisible()
    expect(calls[2].body).toEqual({ kind: 'correlationId', id: hit.correlationId })
    expect(calls[2].revision).toBeGreaterThan(calls[0].revision)
  })

test('404 cannot silently replace a missing hit with another execution',
  async ({ page, baseURL }) => {
    const calls = await open(page, baseURL!, result([hit, notice]), fault(404, 'selection_unavailable'))
    await exact(page, 'requestId')
    await select(page).click()
    await expect(page.locator('body')).toContainText('Selected trace unavailable')
    await expect(items(page).filter({ hasText: notice.typeName })).toHaveCount(0)
    expect(calls).toHaveLength(2)
  })

test('throttling shows the full service delay and allows cancellation without retrying',
  async ({ page, baseURL }) => {
    const calls = await open(page, baseURL!, fault(429, 'throttled'))
    await exact(page)
    await expect(page.locator('body')).toContainText('Try again in 120 s')
    await button(page, 'Cancel').click()
    await expect(button(page, 'Cancel')).toHaveCount(0)
    expect(calls).toHaveLength(1)
  })

test('C02 switching environments clears a stalled investigation before reused IDs appear in the new scope',
  async ({ page, context, baseURL }) => {
    const gate = Promise.withResolvers<void>()
    const calls = await open(page, baseURL!, result([hit]), { ...expansion(correlation), wait: gate.promise }, result([ticket]))
    await exact(page)
    await select(page).click()
    try {
      await expect.poll(() => calls.length).toBe(2)
      const other = await context.newPage()
      await other.goto('/')
      await button(other, 'Connect to Wingtip QA').click()
      await expect(other.getByRole('region', { name: 'Active connection' })).toContainText(accounts[1])
      await expect(page.locator('body')).not.toContainText(accounts[0])
      await expect(page.locator('body')).not.toContainText(hit.typeName)
      await button(page, 'Refresh').click()
      await button(page, 'Trace Explorer').click()
      await exact(page)
      await expect(select(page, ticket)).toBeVisible()
    } finally {
      gate.resolve()
    }
    expect(ticket.traceLogId).toBe(hit.traceLogId)
    expect(ticket.correlationId).toBe(hit.correlationId)
    await expect(page.locator('body')).not.toContainText(stock.typeName)
    await expect(investigation(page)).toHaveCount(0)
  })

test('A04 a denied continuation removes previously visible search results and account',
  async ({ page, baseURL }) => {
    const gate = Promise.withResolvers<void>()
    await open(page, baseURL!, result([hit], { retrievalState: 'loading', nextCursor: cursor }),
      { ...fault(403, 'trace_access_revoked'), wait: gate.promise })
    try {
      await exact(page, 'correlationId')
      await expect(select(page)).toBeVisible()
    } finally {
      gate.resolve()
    }
    await expect(page.locator('body')).toContainText('cannot read plug-in traces')
    await expect(page.locator('body')).not.toContainText(accounts[0])
    await expect(matches(page)).toHaveCount(0)
    await expect(button(page, 'Refresh')).toBeVisible()
  })

test('narrow layout keeps rows with missing associations separate and reachable',
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await open(page, baseURL!, result([missing, empty]))
    await button(page, 'Search').click()
    await expect(select(page, missing)).toBeVisible()
    await expect(select(page, empty)).toBeVisible()
    await expect(matches(page).getByText(/Isolated trace/)).toHaveCount(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: 'test-results/trace-mobile.png', fullPage: true })
  })

test('deployment with reads disabled keeps connection controls but cannot submit a trace query',
  async ({ page, baseURL }) => {
    await page.route('**/api/v1/session', route => route.fulfill({
      headers: { 'x-studio-trace-reads': 'disabled', 'x-csrf-token': csrf }, json: session(0),
    }))
    const calls = await open(page, baseURL!)
    await expect(page.locator('body')).toContainText('Trace reads are disabled')
    await expect(button(page, 'Search')).toBeDisabled()
    await expect(button(page, 'Environments')).toBeEnabled()
    await expect(button(page, 'Disconnect')).toBeEnabled()
    expect(calls).toHaveLength(0)
  })

test('pending classification shows unknown until the follow-up ID projection completes',
  async ({ page, baseURL }) => {
    const gate = Promise.withResolvers<void>()
    const calls = await open(page, baseURL!,
      result([{ ...hit, hasException: null }], { exceptionState: 'pending', nextCursor: cursor }),
      { ...result([], { retrievedCount: 1, exceptionUpdates: [{ traceLogId: hit.traceLogId, hasException: true }] }),
        wait: gate.promise })
    try {
      await exact(page)
      await expect(select(page)).toContainText('Exception unknown')
      await expect(page.locator('body')).toContainText('Checking exceptions')
    } finally {
      gate.resolve()
    }
    await expect(select(page)).toContainText('Exception yes')
    expect(calls[1]).toEqual({ route: 'pages', revision: calls[0].revision, body: { cursor } })
  })

test('H04 clearing predicates preserves the custom UTC window and partial matches cannot combine across rows',
  async ({ page, baseURL }) => {
    const calls = await open(page, baseURL!, result([], { retrievalState: 'empty' }),
      result([boundary], { readRef: 'opaque_synthetic_search_002' }))
    const range = page.getByRole('combobox', { name: /Time range/ })
    const from = page.getByLabel('From UTC')
    const to = page.getByLabel('To UTC')
    const prefix = page.getByLabel('Class prefix')
    const depth = page.getByLabel('Minimum depth')
    await range.selectOption('custom')
    await from.fill('2026-12-29T09:00')
    await to.fill('2026-12-29T10:00')
    await button(page, 'Filters').click()
    await prefix.fill('discard')
    await depth.fill('9')
    await page.getByRole('combobox', { name: 'Mode' }).selectOption('asynchronous')
    await button(page, 'Clear filters').click()
    await expect(range).toHaveValue('custom')
    await expect(from).toHaveValue('2026-12-29T09:00')
    await expect(to).toHaveValue('2026-12-29T10:00')
    await expect(prefix).toHaveValue('')
    await expect(depth).toHaveValue('')
    await expect(page.getByRole('combobox', { name: 'Mode' })).toHaveValue('')

    await prefix.fill('Boundary.Match')
    await depth.fill('3')
    await button(page, 'Search').click()
    await expect(matches(page)).toContainText('No matching traces')
    const window = { kind: 'createdOn', from: '2026-12-29T09:00:00.000Z', to: now }
    expect(calls[0].body).toEqual({ ...window, predicates: { classPrefix: 'Boundary.Match', minDepth: 3 } })
    await button(page, 'Filters').click()
    await depth.fill('')
    await button(page, 'Search').click()
    await expect(select(page, boundary)).toHaveCount(1)
    expect(calls[1].body).toEqual({ ...window, predicates: { classPrefix: 'Boundary.Match' } })
    expect(calls[1].revision).toBeGreaterThan(calls[0].revision)
  })

test('invalid exact IDs stay local and a valid ID bypasses the time window and previous predicates',
  async ({ page, baseURL }) => {
    const calls = await open(page, baseURL!, result([order]))
    await button(page, 'Filters').click()
    await page.getByLabel('Class prefix').fill('Boundary.Match')
    await page.getByRole('combobox', { name: 'Search by', exact: true }).selectOption('traceLogId')
    const input = page.getByLabel('Identifier', { exact: true })
    for (const invalid of ['invalid-guid', '00000000-0000-0000-0000-000000000000']) {
      await input.fill(invalid)
      await button(page, 'Search').click()
      await expect(page.getByRole('alert')).toContainText('nonzero GUID')
      expect(calls).toHaveLength(0)
    }
    await input.fill(order.traceLogId.toUpperCase())
    await button(page, 'Search').click()
    await expect(select(page, order)).toBeVisible()
    expect(calls.map(call => call.body)).toEqual([{ kind: 'traceLogId', id: order.traceLogId }])
  })

test('C08 interrupted exception classification keeps three confirmations and one unknown',
  async ({ page, baseURL }) => {
    const nextCursor = 'opaque_classification_002'
    const calls = await open(page, baseURL!,
      result(correlation.map(row => ({ ...row, hasException: null })), {
        exceptionState: 'pending', nextCursor: cursor,
      }),
      result([], {
        retrievedCount: 4, exceptionState: 'pending', nextCursor,
        exceptionUpdates: [hit, stock, availability].map(({ traceLogId }) => ({ traceLogId, hasException: true })),
      }),
      result([], { retrievedCount: 4, exceptionState: 'partial', warnings: ['classification_incomplete'] }))
    await exact(page, 'correlationId')
    const progress = page.getByRole('region', { name: 'Search progress' })
    await expect(progress).toContainText('Search · Partial')
    await expect(progress).toContainText('4 distinct rows')
    await expect(progress).toContainText('Unconfirmed exceptions remain unknown')
    for (const row of [hit, stock, availability]) await expect(select(page, row)).toContainText('Exception yes')
    await expect(select(page, order)).toContainText('Exception unknown')
    await expect(matches(page)).not.toContainText('Exception no')
    expect(calls.slice(1)).toEqual([cursor, nextCursor].map(value =>
      ({ route: 'pages', revision: calls[0].revision, body: { cursor: value } })))
    await page.screenshot({ path: 'test-results/trace-partial.png', fullPage: true })
  })

test('H05 a late context row appears only on a fresh expansion and never changes the two request hits',
  async ({ page, baseURL }) => {
    const late = {
      ...availability, traceLogId: '60000000-0000-4000-8000-000000000005',
      requestId: '60000000-0000-4000-8000-000000000006', typeName: 'Warehouse.NotifyPlanner',
      createdOn: '2026-12-29T10:00:20Z', executionStart: '2026-12-29T10:00:19Z',
      mode: 'asynchronous', hasException: false,
    }
    const observedAt = '2026-12-29T10:01:00Z'
    const calls = await open(page, baseURL!, result([hit, notice]), expansion(correlation),
      expansion([late, ...correlation], { readRef: 'opaque_synthetic_investigation_002', observedAt }))
    await exact(page, 'requestId')
    await select(page).click()
    await expect(items(page)).toHaveCount(4)
    await page.clock.setFixedTime(new Date(observedAt))
    await expect(investigation(page)).not.toContainText(late.typeName)
    expect(calls).toHaveLength(2)
    await button(page, 'Back to results').click()
    await select(page).click()
    await expect(items(page)).toHaveCount(5)
    const arrival = items(page).filter({ hasText: late.typeName })
    await expect(arrival).toContainText('Context')
    await arrival.click()
    await expect(page.getByRole('region', { name: 'Execution summary' })).toContainText(late.traceLogId)
    await expect(items(page).filter({ hasText: 'Original match' })).toHaveCount(1)
    await expect(items(page).filter({ hasText: hit.typeName })).toContainText('Original match')
    await button(page, 'Back to results').click()
    await expect(matches(page).getByRole('button')).toHaveCount(2)
    for (const row of [hit, notice]) await expect(matches(page).getByRole('button', { name: row.traceLogId })).toHaveCount(1)
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations', 'investigations'])
    expect(calls[2].body).toEqual(calls[1].body)
    expect(calls[2].revision).toBeGreaterThan(calls[1].revision)
  })

test('H06 a 120 second throttle then a missing hit requires explicit restart and never substitutes a sibling',
  async ({ page, baseURL }) => {
    await page.clock.install({ time: new Date(now) })
    const calls = await open(page, baseURL!, result([hit, notice]),
      expansion([stock], { retrievalState: 'loading', nextCursor: cursor }),
      fault(429, 'throttled'), fault(404, 'selection_unavailable'),
      expansion(correlation, { readRef: 'opaque_synthetic_investigation_002', observedAt: '2026-12-29T10:02:00Z' }))
    await exact(page, 'requestId')
    await select(page).click()
    const progress = page.getByRole('region', { name: 'Investigation progress' })
    await expect(progress).toContainText('Try again in 120 s')
    await expect(items(page).filter({ hasText: stock.typeName })).toContainText('Context')
    // open() pins Date to the fixture window. Advance Date and dispatch the due interval together.
    await page.clock.setFixedTime(new Date(Date.parse(now) + 119_000))
    await page.clock.fastForward(119_000)
    await expect(progress).toContainText('Try again in 1 s')
    await expect(button(page, 'Search')).toBeDisabled()
    await expect(button(page, 'Resume')).toHaveCount(0)
    expect(calls).toHaveLength(3)
    await page.clock.setFixedTime(new Date(Date.parse(now) + 120_000))
    await page.clock.fastForward(1000)
    await button(page, 'Resume').click()
    await expect(progress).toContainText('Selected trace unavailable')
    await expect(items(page)).toHaveCount(1)
    await expect(items(page)).toContainText('Pinned')
    await expect(items(page)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('region', { name: 'Execution summary' })).toContainText(hit.traceLogId)
    expect(calls[3]).toEqual({ route: 'pages', body: { cursor }, revision: calls[1].revision })
    expect(calls[3]).toEqual(calls[2])
    await button(page, 'Restart').click()
    await expect(progress).toContainText('Investigation · Complete')
    await expect(items(page)).toHaveCount(4)
    await expect(items(page).filter({ hasText: hit.typeName })).not.toContainText('Pinned')
    await expect(investigation(page)).not.toContainText(notice.typeName)
    expect(calls[4].body).toEqual({ searchRef: readRef, hitId: hit.traceLogId })
    expect(calls[4].revision).toBeGreaterThan(calls[1].revision)
    expect(calls).toHaveLength(5)
  })

const execution = (page: Page, row: Summary) =>
  items(page).and(page.locator('[data-trace-id="' + row.traceLogId + '"]'))
const summaryPane = (page: Page) => page.getByRole('region', { name: 'Execution summary' })

async function selectedExecution(page: Page, row: Summary) {
  await expect(execution(page, row)).toHaveAttribute('aria-pressed', 'true')
  await expect(items(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(1)
  await expect(summaryPane(page)).toContainText(row.traceLogId)
  await expect(summaryPane(page)).toContainText(row.typeName)
}

async function openStock(page: Page, baseURL: string) {
  const calls = await open(page, baseURL, result([hit]), expansion(correlation))
  await exact(page)
  await select(page).press('Enter')
  await expect(investigation(page)).toContainText('Observed span 225 ms')
  await selectedExecution(page, hit)
  return calls
}

test('H08 keyboard separators, zoom and focus preserve the selected execution and the single hit',
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1600, height: 1100 })
    const calls = await openStock(page, baseURL!)
    const stockBar = execution(page, stock).locator('.wf-bar')
    await expect(execution(page, stock)).toHaveAccessibleName(/ReserveStock.*Depth 1.*Duration 200 ms/)
    await stockBar.click()
    await selectedExecution(page, stock)
    await expect(summaryPane(page)).toHaveAttribute('aria-live', 'polite')
    await expect(execution(page, hit)).toContainText('Original match')
    await expect(execution(page, stock)).toContainText('Context')
    await page.screenshot({ path: 'test-results/waterfall-desktop.png', fullPage: true })

    for (const name of ['Results width', 'Operation labels', 'Graph height']) {
      const separator = page.getByRole('separator', { name, exact: true })
      const height = name === 'Graph height'
      await expect(separator).toBeVisible()
      await expect(separator).toHaveAttribute('aria-orientation', height ? 'horizontal' : 'vertical')
      await expect(separator).toHaveAttribute('tabindex', '0')
      const min = Number(await separator.getAttribute('aria-valuemin'))
      const max = Number(await separator.getAttribute('aria-valuemax'))
      expect(max).toBeGreaterThan(min)
      const value = async () => Number(await separator.getAttribute('aria-valuenow'))
      await separator.press('Home')
      await expect.poll(value).toBe(min)
      await separator.press(height ? 'ArrowDown' : 'ArrowRight')
      await expect.poll(value).toBeGreaterThan(min)
      await separator.press(height ? 'ArrowUp' : 'ArrowLeft')
      await expect.poll(value).toBe(min)
      await separator.press('End')
      await expect.poll(value).toBe(max)
      await expect(separator).toBeFocused()
      await separator.press('Home')
      await separator.press(height ? 'ArrowDown' : 'ArrowRight')
    }

    const zoom = page.getByLabel('Timeline zoom', { exact: true })
    await button(page, 'Fit').click()
    await expect(zoom).toHaveText('100%')
    const width = () => stockBar.evaluate(element => element.getBoundingClientRect().width)
    const baselineWidth = await width()
    expect(baselineWidth).toBeGreaterThan(0)
    await button(page, 'Zoom in').click()
    await expect(zoom).toHaveText('200%')
    await expect.poll(width).toBeGreaterThan(baselineWidth)
    await button(page, 'Zoom out').click()
    await expect(zoom).toHaveText('100%')
    await button(page, 'Zoom in').click()
    await button(page, 'Fit').click()
    await expect(zoom).toHaveText('100%')
    await expect.poll(width).toBeCloseTo(baselineWidth, 0)
    await button(page, 'Hide metrics').click()
    await expect(investigation(page).getByText(/Observed span/)).toBeHidden()
    await button(page, 'Show metrics').click()
    await expect(investigation(page)).toContainText('Covered 220 ms')
    await button(page, 'Focus').press('Enter')
    await expect(button(page, 'Exit focus')).toBeVisible()
    await expect(matches(page)).toBeHidden()
    await selectedExecution(page, stock)
    await page.keyboard.press('Escape')
    await expect(button(page, 'Focus')).toBeVisible()
    await expect(matches(page)).toBeVisible()
    await selectedExecution(page, stock)
    await button(page, 'Back to results').click()
    await expect(select(page)).toBeFocused()
    await expect(matches(page).getByRole('button')).toHaveCount(1)
    expect(calls.map(c => c.route)).toEqual(['searches', 'investigations'])
  })

test('H08 operation tree, sortable executions and local filters retain evidence and match navigation',
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 980 })
    const calls = await openStock(page, baseURL!)
    await button(page, 'Next exception').press('Enter')
    await selectedExecution(page, availability)
    await button(page, 'Operation tree').click()
    await selectedExecution(page, availability)
    await expect(execution(page, availability)).toContainText('Context')
    await expect(execution(page, hit)).toContainText('Original match')
    await expect(investigation(page)).toContainText(/ambiguous/i)
    await page.screenshot({ path: 'test-results/operation-tree.png', fullPage: true })

    const local = page.getByLabel('Filter executions', { exact: true })
    await local.fill(availability.typeName)
    await expect(items(page)).toHaveCount(1)
    await expect(investigation(page)).toContainText(/ambiguous/i)
    await expect(investigation(page)).toContainText('Observed span 225 ms')
    await selectedExecution(page, availability)
    const evidence = page.getByRole('region', { name: 'Caller evidence' })
    await expect(evidence).toContainText('Caller unresolved')
    await expect(evidence).toContainText(order.typeName)
    await expect(evidence).toContainText(stock.typeName)
    await evidence.getByRole('button', { name: /ReserveStock/ }).click()
    await selectedExecution(page, stock)
    await button(page, 'Return to selection').click()
    await selectedExecution(page, availability)
    await expect(local).toHaveValue('')
    await expect(items(page)).toHaveCount(4)
    await button(page, 'Executions').click()
    await selectedExecution(page, availability)
    const header = page.getByRole('columnheader', { name: /Duration/ })
    const rowIds = () => items(page).evaluateAll(elements => elements.map(el => el.getAttribute('data-trace-id')))
    await button(page, 'Sort by Duration').press('Enter')
    await expect(header).toHaveAttribute('aria-sort', 'ascending')
    const byDuration = [order, hit, availability, stock].map(row => row.traceLogId)
    await expect.poll(rowIds).toEqual(byDuration)
    await button(page, 'Sort by Duration').click()
    await expect(header).toHaveAttribute('aria-sort', 'descending')
    await expect.poll(rowIds).toEqual([...byDuration].reverse())
    await selectedExecution(page, availability)
    await expect(items(page).filter({ hasText: 'Original match' })).toHaveCount(1)
    await expect(execution(page, hit)).toContainText('Original match')
    await page.screenshot({ path: 'test-results/executions.png', fullPage: true })
    await button(page, 'Next match').click()
    await selectedExecution(page, hit)
    await button(page, 'Waterfall').click()
    await selectedExecution(page, hit)
    await expect(page.locator('body')).toContainText(accounts[0])
    expect(calls).toHaveLength(2)
  })

test('H08 narrow workspace switches Groups and Investigation without fetching or losing selection',
  async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const calls = await openStock(page, baseURL!)
    await expect(matches(page)).toBeHidden()
    await execution(page, stock).press('Enter')
    await selectedExecution(page, stock)
    await button(page, 'Groups').click()
    await expect(matches(page)).toBeVisible()
    await expect(investigation(page)).toBeHidden()
    await expect(select(page)).toHaveAttribute('aria-pressed', 'true')
    await button(page, 'Investigation').click()
    await expect(matches(page)).toBeHidden()
    await selectedExecution(page, stock)
    await expect(execution(page, hit)).toContainText('Original match')
    await expect(page.locator('body')).toContainText(accounts[0])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: 'test-results/investigation-mobile.png', fullPage: true })
    expect(calls).toHaveLength(2)
  })

const protectedSearch = () => ({ ...result([hit]), allowDetails: true })
function fieldResponse(row = hit, field = 'messageBlock', text: string | null = 'Info: [masked]\nError: [masked]'): Step {
  return { body: {
    investigationRef: 'opaque_synthetic_investigation_001', traceLogId: row.traceLogId, field,
    value: { state: text === null ? 'absent' : 'masked', text, truncated: false },
    constructorStart: '2026-12-29T08:59:59.847Z', constructorDurationMs: 3, diagnosticRef: 'synthetic_diagnostic_001'
  } }
}

test('H09 loads one masked field on demand and keeps constructor timing separate from execution', async ({ page, baseURL }) => {
  const calls = await open(page, baseURL!, protectedSearch(), expansion(correlation), fieldResponse(),
    fieldResponse(hit, 'exceptionDetails', 'Error: [masked]'))
  await exact(page)
  await select(page).click()
  const details = page.getByRole('region', { name: 'Protected details' })
  await expect(details).toBeVisible()
  expect(calls.map(c => c.route)).toEqual(['searches', 'investigations'])
  await button(page, 'Trace messages').click()
  const messages = page.getByRole('region', { name: 'Masked trace messages' })
  await expect(messages).toHaveText('Info: [masked]\nError: [masked]')
  await expect(details).toContainText('Constructor duration 3 ms')
  await expect(page.getByRole('region', { name: 'Execution summary' })).toContainText('30 ms')
  await button(page, 'Exception').click()
  await expect(messages).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Masked exception' })).toHaveText('Error: [masked]')
  await button(page, 'Hide details').click()
  await expect(details).not.toContainText('[masked]')
  expect(calls.slice(2)).toEqual(['messageBlock', 'exceptionDetails'].map((field, i) => ({
    route: 'details', revision: i + 1, body: { investigationRef: 'opaque_synthetic_investigation_001',
      field, traceLogId: hit.traceLogId }
  })))
})
