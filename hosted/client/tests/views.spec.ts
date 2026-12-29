import { expect, test } from '@playwright/test'
import { button, csrf, generation, hit, matches, open, result } from './traceHarness'
import { enable } from './features'

const id = 'fixture_private_view_01'
const predicates = { stepId: hit.pluginStepId, minDepth: 2, maxDepth: 3, classPrefix: 'Warehouse.' }

test('H12 private relative view recalculates its dates and searches again after reauthentication', async ({ page, baseURL }) => {
  await enable(page, 'views')
  const requests: unknown[] = []
  let saved: { id: string, name: string } | undefined
  let query: unknown
  await page.route('**/api/v1/views', route => {
    const request = route.request()
    expect(request.method()).toBe('POST')
    expect(request.headers()['x-studio-generation']).toBe(generation(0))
    expect(request.headers()['x-csrf-token']).toBe(csrf)
    const cmd = request.postDataJSON()
    requests.push(cmd)
    if (cmd.action === 'open') return route.fulfill({ json: { query } })
    if (cmd.action === 'save') query = cmd.query
    if (cmd.action === 'rename' || cmd.action === 'save') saved = { id, name: cmd.name }
    if (cmd.action === 'delete') saved = undefined
    return route.fulfill({ json: { views: saved ? [saved] : [] } })
  })
  const calls = await open(page, baseURL!, result([hit]))
  await button(page, 'Filters').click()
  const field = (name: string) => page.getByLabel(name, { exact: true })
  await field('Registration step ID').fill(hit.pluginStepId!)
  await field('Minimum depth').fill('2')
  await field('Max depth').fill('1')
  await button(page, 'Search').click()
  await expect(page.getByRole('alert')).toContainText('Max depth')
  await field('Max depth').fill('3')
  await field('Class prefix').fill('Warehouse.')
  await field('Message').fill('Create')
  await page.getByRole('button', { name: /Remove Message/ }).click()
  await expect(field('Message')).toHaveValue('')
  await button(page, 'Saved views').click()
  await field('View name').fill('Recent')
  await button(page, 'Save view').click()
  await button(page, 'Rename Recent').click()
  await field('New view name').fill('Allocation')
  await button(page, 'Save changes').click()
  await expect(button(page, 'Open Allocation')).toBeVisible()
  expect(calls).toHaveLength(0)
  await page.reload()
  await page.clock.setFixedTime(new Date('2026-12-29T12:00:00Z'))
  await button(page, 'Trace Explorer').click()
  await button(page, 'Saved views').click()
  await button(page, 'Open Allocation').click()
  await expect(matches(page)).toContainText(hit.typeName)
  await expect(page.locator('.te-scope')).toContainText('Max depth = 3')
  expect(calls[0].body).toEqual({ kind: 'createdOn', from: '2026-12-29T11:00:00.000Z', to: '2026-12-29T12:00:00.000Z', predicates })
  await button(page, 'Saved views').click()
  await button(page, 'Delete Allocation').click()
  await button(page, 'Delete view').click()
  await expect(button(page, 'Open Allocation')).toHaveCount(0)
  expect(requests).toEqual([
    { action: 'list' }, { action: 'save', name: 'Recent', query: { kind: 'createdOn', minutes: 60, predicates } },
    { action: 'rename', id, name: 'Allocation' }, { action: 'list' }, { action: 'open', id }, { action: 'list' },
    { action: 'delete', id }
  ])
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
})

test('H12 narrow workspace restores absolute dates and offers explicit filter removal', async ({ page, baseURL }) => {
  await enable(page, 'views')
  await page.setViewportSize({ width: 375, height: 880 })
  const query = { kind: 'createdOn', from: '2026-12-29T08:00:00.000Z', to: '2026-12-29T09:00:00.000Z', predicates }
  await page.route('**/api/v1/views', route => route.fulfill({
    json: route.request().postDataJSON().action === 'list' ? { views: [{ id, name: 'Fixed' }] } : { query }
  }))
  const calls = await open(page, baseURL!, result([hit]))
  await button(page, 'Saved views').click()
  await button(page, 'Open Fixed').click()
  await expect(matches(page)).toContainText(hit.typeName)
  expect(calls[0].body).toEqual(query)
  await expect(page.locator('input[name=from]')).toHaveValue(/^2026-12-29T08:00/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await button(page, 'Filters').click()
  await button(page, 'Clear filters').click()
  await expect(page.getByRole('group', { name: 'Search filters' })).toHaveCount(0)
  await expect(page.locator('input[name=from]')).toHaveValue(/^2026-12-29T08:00/)
})

test('H12 an unadvertised feature has no controls and issues no requests', async ({ page, baseURL }) => {
  await open(page, baseURL!)
  await button(page, 'Filters').click()
  await expect(button(page, 'Saved views')).toHaveCount(0)
  await expect(page.getByLabel('Max depth')).toHaveCount(0)
  await expect(page.getByLabel('Registration step ID')).toHaveCount(0)
})

test('H12 revoked views never render an outstanding template or submit under another session', async ({ page, baseURL }) => {
  await enable(page, 'views')
  const calls = await open(page, baseURL!)
  const entered = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<void>()
  await page.route('**/api/v1/views', async route => {
    if (route.request().postDataJSON().action === 'list')
      return route.fulfill({ json: { views: [{ id, name: 'Old account' }] } })
    entered.resolve()
    await reply.promise
    return route.fulfill({ json: { query: { kind: 'createdOn', minutes: 60, predicates } } })
  })
  await button(page, 'Saved views').click()
  await button(page, 'Open Old account').click()
  await entered.promise
  await page.route('**/api/v1/session', route => route.fulfill({ status: 401 }))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('heading', { name: 'Session ended' })).toBeVisible()
  reply.resolve()
  await expect(page.getByText('Old account')).toHaveCount(0)
  expect(calls).toHaveLength(0)
})
