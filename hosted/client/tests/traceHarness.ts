import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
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
    expect(url.pathname).toMatch(/^\/api\/v1\/(resolve|searches|pages|investigations|details)$/)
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
  // The benchmark needs the native high-resolution performance clock.
  if (process.env.STUDIO_PERF === '1') await page.addInitScript(time => { Date.now = () => time }, Date.parse(now))
  else await page.clock.setFixedTime(new Date(now))
  await page.goto('/')
  await button(page, 'Trace Explorer').click()
  return calls
}

async function exact(page: Page, kind: 'requestId' | 'traceLogId' | 'correlationId' = 'traceLogId', row = hit) {
  await page.getByRole('combobox', { name: 'Search by', exact: true }).selectOption(kind)
  await page.getByLabel('Identifier', { exact: true }).fill(row[kind]!)
  await button(page, 'Search').click()
}

const execution = (page: Page, row: Summary) =>
  items(page).and(page.locator('[data-trace-id="' + row.traceLogId + '"]'))
const summaryPane = (page: Page) => page.getByRole('region', { name: 'Execution summary' })

async function selectedExecution(page: Page, row: Summary) {
  await expect(execution(page, row)).toHaveAttribute('aria-pressed', 'true')
  await expect(items(page).and(page.locator('[aria-pressed="true"]'))).toHaveCount(1)
  await expect(summaryPane(page)).toContainText(row.traceLogId)
  await expect(summaryPane(page)).toContainText(row.typeName)
}

const protectedSearch = () => ({ ...result([hit]), allowDetails: true })
function fieldResponse(row = hit, field = 'messageBlock', text: string | null = 'Info: [masked]\nError: [masked]'): Step {
  return { body: {
    investigationRef: 'opaque_synthetic_investigation_001', traceLogId: row.traceLogId, field,
    value: { state: text === null ? 'absent' : 'masked', text, truncated: false },
    constructorStart: '2026-12-29T08:59:59.847Z', constructorDurationMs: 3, diagnosticRef: 'synthetic_diagnostic_001'
  } }
}

export {
  type Step, type Summary, order, stock, availability, hit, boundary, notice, empty, missing, ticket,
  correlation, cursor, readRef, accounts, csrf, session, generation, now, result, expansion, fault, button, matches, select,
  investigation, items, open, exact, execution, summaryPane, selectedExecution, protectedSearch, fieldResponse
}
