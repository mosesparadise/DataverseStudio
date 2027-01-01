// Negative integration tests. Only the pinned offline engines and a local
// disposable page participate. Never put launch messages into test output.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'

async function launch(directory, test) {
  const executable = process.platform === 'win32' ? 'Studio.Engine.exe' : 'Studio.Engine'
  const child = spawn(resolve(directory, executable), [], {
    cwd: directory, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  })
  const timeout = setTimeout(() => child.kill(), 45000)
  const closed = once(child, 'close')
  let origin
  try {
    const line = once(createInterface({ input: child.stdout }), 'line')
    const [message] = await Promise.race([line, closed.then(() => { throw Error('No engine handshake') })])
    let data
    try { data = JSON.parse(message) } catch { throw Error('Malformed engine handshake') }
    origin = data.origin
    assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && /^[\w-]{43}$/.test(data.secret))
    await test(data)
  } finally {
    child.stdin.end()
    const [code] = await closed
    clearTimeout(timeout)
    assert.equal(code, 0)
  }
  await assert.rejects(fetch(origin + '/', { signal: AbortSignal.timeout(4000) }),
    error => error.cause?.code === 'ECONNREFUSED')
}

async function verify(directory, page) {
  let previous
  for (const attempt of [1, 2]) {
    await launch(directory, async ({ origin, secret }) => {
      const header = 'X-Studio-Desktop'
      const native = { [header]: secret }
      const call = (path, headers, method = 'GET') => fetch(origin + path, {
        headers, method, redirect: 'error', signal: AbortSignal.timeout(5000),
        body: method === 'POST' ? JSON.stringify({ mode: 'sample' }) : undefined
      })
      const post = { ...native, Origin: origin, 'Content-Type': 'application/json' }
      const started = await call('/desktop/start', post, 'POST')
      assert.equal(started.status, 204)
      const session = '/api/v1/session'
      const current = await call(session, native)
      assert.equal(current.status, 200)
      assert.equal(current.headers.get('cache-control'), 'no-store')
      const content = await current.text()
      assert(!content.includes(secret) && JSON.parse(content).profiles.length === 2)
      const home = await call('/', native)
      assert.equal(home.status, 200)
      assert.equal(home.headers.get('x-frame-options'), 'DENY')
      assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/)
      assert(!(await home.text()).includes(secret))
      async function deny(response) {
        assert.equal(response.status, 403)
        assert.equal(response.headers.get('access-control-allow-origin'), null)
        assert.equal(response.headers.get('x-csrf-token'), null)
        assert.equal((await response.arrayBuffer()).byteLength, 0)
      }
      const external = new URL(page.url()).origin
      for (const path of ['/', session, '/desktop/options']) {
        for (const headers of [{}, { [header]: 'invalid' }, { ...native, Origin: external },
          { ...native, Origin: 'null' }, { ...native, 'Sec-Fetch-Site': 'same-site' },
          { ...native, 'Sec-Fetch-Site': 'cross-site' }, { ...native, Forwarded: 'host=invalid.test' }]) {
          await deny(await call(path, headers))
        }
        if (attempt === 2) await deny(await call(path, { [header]: previous }))
      }
      await deny(await call(session, { Origin: external, 'Access-Control-Request-Method': 'GET' }, 'OPTIONS'))
      await deny(await call('/desktop/start', native, 'POST'))
      await deny(await call('/desktop/start', { ...post, Origin: external }, 'POST'))
      // A real browser at a different loopback origin gets no native credentials.
      const denied = await page.evaluate(async url => {
        if ((await (await fetch('/control')).text()) !== 'ready') return false
        try { await fetch(url, { credentials: 'include' }); return false }
        catch (error) { return error.name === 'TypeError' }
      }, origin + session)
      assert(denied)
      assert.equal((await call(session, native)).status, 200)
      previous = secret
    })
  }
}

const windows = process.platform === 'win32'
const root = resolve(process.argv[2])
const apps = windows ? JSON.parse(readFileSync(resolve(root, 'matched.json'))).apps : { local: root }
const browser = await chromium.launch(windows ? {} : { executablePath: '/usr/bin/chromium' })
const outside = createServer((req, res) => {
  res.setHeader('content-type', 'text/html')
  res.end(req.url === '/control' ? 'ready' : '<title>Isolated origin</title>')
})
try {
  outside.listen(0, '127.0.0.1')
  await once(outside, 'listening')
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:' + outside.address().port)
  for (const [edition, path] of Object.entries(apps)) {
    const directory = windows ? resolve(dirname(path), edition === 'electron' ? 'resources/engine' : 'engine') : path
    await verify(directory, page)
    console.log('T31', edition, 'two launches, active session controls, separate browser, origin, stale key and shutdown passed')
  }
} finally {
  outside.close()
  await browser.close()
}
