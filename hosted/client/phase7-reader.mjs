// Shared renderer evidence at equivalent CSS viewports, not native DPI or assistive technology tests.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, expect } from '@playwright/test'

const windows = process.platform === 'win32'

export async function walkthrough(page) {
  const button = name => page.getByRole('button', { name, exact: true })
  const region = name => page.getByRole('region', { name, exact: true })
  const rows = page.getByTestId('investigation-row')
  const selected = rows.and(page.locator('[aria-pressed="true"]'))
  const dialog = page.getByRole('dialog', { name: 'Diagnostic reader' })
  const press = key => page.keyboard.press(key)

  async function connect(name) {
    await button('Connect to ' + name).press('Enter')
    await expect(region('Active connection')).toContainText(name)
  }
  async function inspect(plugin, count) {
    await button('Trace Explorer').click()
    await button('Run sample trace').click()
    await page.getByTestId('search-results').getByRole('button', { name: plugin }).click()
    await expect(rows).toHaveCount(count)
    await expect(selected).toContainText(plugin)
  }

  await button('Explore sample data').click()
  await expect(page.getByText('Sample data', { exact: true })).toBeVisible()
  await connect('Sales UAT')
  await inspect(/Warehouse\.ValidateAllocation/, 4)
  await expect(selected).toContainText('Depth 3')
  await button('Operation tree').click()
  await rows.filter({ hasText: 'Warehouse.RecalculateAvailability' }).click()
  await expect(selected).toContainText('Warehouse.RecalculateAvailability')
  await rows.filter({ hasText: 'Warehouse.ValidateAllocation' }).press('Enter')
  await button('Waterfall').click()
  await expect(selected).toContainText('Depth 3')

  await button('Trace messages').click()
  const trace = region('Synthetic trace messages')
  await expect(trace).toContainText('Requested units = 8')
  const top = () => trace.evaluate(el => el.scrollTop)
  await button('Bottom').click()
  await expect.poll(top).toBeGreaterThan(0)
  await button('Top').click()
  await expect.poll(top).toBe(0)
  await button('Expand').press('Enter')
  await expect(dialog).toBeVisible()
  await expect(button('Collapse')).toBeFocused()
  await press('Tab')
  await expect(button('Hide details')).toBeFocused()
  await press('Shift+Tab')
  await press('Shift+Tab')
  await expect(button('Exception')).toBeFocused()
  await press('Space')
  await expect(dialog).toContainText('0x80040265')
  const frames = dialog.locator('[data-kind="frame"]')
  await expect(frames).toHaveCount(6)
  const find = dialog.getByRole('searchbox', { name: 'Find in text' })
  await find.fill('CheckAvailability')
  await expect(dialog).toContainText('1 of 2')
  await find.press('Enter')
  await expect(dialog).toContainText('2 of 2')
  const match = frames.nth(3).locator('mark')
  await expect(match).toHaveText('CheckAvailability')
  await match.dblclick()
  assert(await page.evaluate(() => getSelection()?.toString().trim() === 'CheckAvailability'))
  await button('Next frame').click()
  await expect(frames.first()).toHaveAttribute('data-active', 'true')
  await press('Space')
  await expect(frames.nth(1)).toHaveAttribute('data-active', 'true')
  const wrap = dialog.getByRole('checkbox', { name: 'Wrap lines' })
  await wrap.uncheck()
  const exception = region('Synthetic exception')
  await expect(exception).toHaveAttribute('data-wrap', 'false')
  await expect(frames.nth(1)).toContainText('StockPolicy.cs:line 26')
  if (await page.evaluate(() => innerWidth <= 720)) {
    await exception.press('ArrowRight')
    await expect.poll(() => exception.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  }
  await wrap.check()
  await expect(exception).toHaveAttribute('data-wrap', 'true')
  await expect.poll(() => exception.evaluate(el => el.scrollLeft)).toBe(0)
  await press('Escape')
  await expect(dialog).toBeHidden()
  await expect(button('Expand')).toBeFocused()
  await expect(selected).toContainText('Depth 3')

  // Hold one real sample response until the connection changes. Observe the
  // client's abort signal, then deliberately deliver the stale success anyway.
  await page.evaluate(() => {
    const original = window.fetch
    window.fetch = async (url, options) => {
      if (url !== '/api/v1/details') return original(url, options)
      window.fetch = original
      const response = await original(url, options)
      if (!response.ok) throw Error('Expected sample details')
      const gate = Promise.withResolvers()
      window.lateDetail = { signal: options.signal, release: gate.resolve }
      await gate.promise
      return response
    }
  })
  await button('Trace messages').click()
  await page.waitForFunction(() => !!window.lateDetail)
  await expect(page.getByText(/Loading synthetic trace messages/)).toBeVisible()
  await button('Environments').click()
  // Navigation restores focus in the next animation frame. Let it finish before sending Enter.
  await expect(page.locator('main#environments')).toBeFocused()
  await connect('Service QA')
  assert(await page.evaluate(() => {
    const { signal, release } = window.lateDetail
    release()
    delete window.lateDetail
    return signal.aborted
  }))
  await inspect(/Wingtip\.IssueTicket/, 2)
  await expect(rows.filter({ hasText: 'Wingtip.' })).toHaveCount(2)
  await expect(page.locator('body')).not.toContainText(/Warehouse\.ValidateAllocation|Requested units/)
  await expect(dialog).toBeHidden()
  await button('Disconnect').click()
  await expect(button('Explore sample data')).toBeVisible()
}

async function verify(browser, directory, scale) {
  const context = await browser.newContext({
    viewport: { width: 1440 / scale, height: 960 / scale }, deviceScaleFactor: scale, serviceWorkers: 'block'
  })
  context.setDefaultTimeout(10000)
  const child = spawn(resolve(directory, windows ? 'Studio.Engine.exe' : 'Studio.Engine'), [], {
    cwd: directory, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  })
  const timeout = setTimeout(() => child.kill(), 60000)
  const closed = once(child, 'close')
  try {
    const line = once(createInterface({ input: child.stdout }), 'line')
    const [message] = await Promise.race([line, closed.then(() => { throw Error('No engine handshake') })])
    let data
    try { data = JSON.parse(message) } catch { throw Error('Malformed engine handshake') }
    const { origin, secret } = data
    assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && /^[\w-]{43}$/.test(secret))
    let blocked = false
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      try {
        assert(url.origin === origin && !url.username && !url.password)
        if (url.pathname === '/desktop/start') assert(request.postDataJSON().mode === 'sample')
        // Never forward the engine header through an automatic redirect.
        const response = await route.fetch({
          headers: { ...request.headers(), 'X-Studio-Desktop': secret }, maxRedirects: 0, timeout: 8000
        })
        assert(response.status() < 300 || response.status() >= 400)
        await route.fulfill({ response })
      } catch {
        blocked = true
        await route.abort().catch(() => {})
      }
    })
    const page = await context.newPage()
    await page.goto(origin + '/')
    await walkthrough(page)
    assert(!blocked, 'Unexpected route or transport failure')
  } finally {
    await context.close()
    child.stdin.end()
    const [code] = await closed
    clearTimeout(timeout)
    assert.equal(code, 0)
  }
}

if (import.meta.main) {
  const root = resolve(process.argv[2])
  const apps = windows ? JSON.parse(readFileSync(resolve(root, 'matched.json'))).apps : { local: root }
  if (windows) assert.deepEqual(Object.keys(apps).sort(), ['avalonia', 'electron', 'wpf'])
  const browser = await chromium.launch(windows ? {} : { executablePath: '/usr/bin/chromium' })
  try {
    for (const [edition, path] of Object.entries(apps)) {
      const directory = windows ? resolve(dirname(path), edition === 'electron' ? 'resources/engine' : 'engine') : path
      for (const scale of [1, 2]) {
        await verify(browser, directory, scale)
        console.log('T32 shared Chromium UI', edition, scale * 100 + '% equivalent viewport passed')
      }
    }
  } finally {
    await browser.close()
  }
}
