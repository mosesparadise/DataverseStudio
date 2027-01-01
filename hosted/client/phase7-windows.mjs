// Run only against fictional data on an isolated Windows test runner.
// Keep browser automation outside the shipped applications.
import { chromium } from 'playwright'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { dirname, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { readFileSync } from 'node:fs'
import { walkthrough } from './phase7-reader.mjs'
import { compareSample } from './phase7-sample.mjs'

async function privatePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  return port
}

export async function launch(host, path, exercise, factor = 1) {
  const port = await privatePort()
  const flag = '--remote-debugging-port=' + port
  const args = host === 'electron' ? [flag, '--force-device-scale-factor=' + factor] : []
  const child = spawn(path, args, { cwd: dirname(path), stdio: 'ignore' })
  await once(child, 'spawn')
  const closed = once(child, 'close')
  let browser
  try {
    if (host !== 'electron') {
      execFileSync('powershell.exe', ['-NoProfile', '-File', 'desktop/ci/phase7-window.ps1', String(child.pid), host],
        { timeout: 210000, stdio: 'inherit' })
      return { walkthrough: 'Windows UI Automation' }
    }
    const end = Date.now() + 45000
    while (Date.now() < end) {
      if (child.exitCode !== null) throw Error(host + ' exited before opening the sample')
      const endpoint = 'http://127.0.0.1:' + port
      if (!browser) {
        const ready = await fetch(endpoint + '/json/version', { signal: AbortSignal.timeout(800) }).catch(() => null)
        if (ready?.ok) browser = await chromium.connectOverCDP(endpoint, { noDefaults: true, timeout: 10000 })
      }
      const page = browser?.contexts().flatMap(c => c.pages()).find(p => /^http:\/\/127\.0\.0\.1:\d+\/$/.test(p.url()))
      if (page) {
        page.setDefaultTimeout(12000)
        await page.getByRole('button', { name: 'Explore sample data' }).waitFor()
        if (await page.evaluate(() => window.devicePixelRatio) !== factor) throw Error('Unexpected renderer scale')
        const result = await exercise(page, child)
        await walkthrough(page)
        console.log('T32 electron', factor, 'x scale input, focus, selection, scroll and cancellation passed')
        return result
      }
      await sleep(150)
    }
    throw Error(host + (browser ? ' did not open the local page' : ' did not start its renderer'))
  } finally {
    try {
      await browser?.close()
      if (child.exitCode === null) {
        execFileSync('pwsh', ['-NoProfile', '-Command',
          '(Get-Process -Id ' + child.pid + ' -ErrorAction Stop).CloseMainWindow()'], { timeout: 8000 })
      }
      const [code] = await Promise.race([closed, sleep(10000, [], { ref: false })])
      if (code !== 0) {
        console.error(host, 'exit status', code ?? 'timeout')
        throw Error(host + ' failed to close cleanly')
      }
    } finally {
      if (child.exitCode === null) child.kill()
    }
  }
}

if (process.platform !== 'win32') throw Error('Run on an isolated Windows test device')
const { apps, revision, run } = JSON.parse(readFileSync(resolve(process.argv[2], 'matched.json')))
let failures = 0
for (const [host, path] of Object.entries(apps)) {
  console.log('Testing', host, revision, run)
  try {
    const result = await launch(host, path, compareSample)
    console.log('T29', host, JSON.stringify(result))
    if (host === 'electron') {
      const scaled = await launch(host, path, compareSample, 2)
      console.log('T32 electron 2x device scale', JSON.stringify(scaled))
    }
  } catch (error) {
    failures++
    console.error(host, error.stack)
  }
}
if (failures) throw Error(failures + ' desktop comparisons failed')
