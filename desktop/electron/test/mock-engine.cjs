#!/usr/bin/env node
// A disposable loopback-only substitute used by the Electron host smoke test.
const { createServer } = require('node:http')
const { randomBytes } = require('node:crypto')
const { appendFileSync } = require('node:fs')
const secret = randomBytes(32).toString('base64url')
const record = event => appendFileSync('events', event + '\n')
const trap = createServer((_req, res) => { record('unexpected-egress'); res.end() })
trap.listen(0, '127.0.0.1', () => studio.listen(0, '127.0.0.1', () => {
  const origin = 'http://127.0.0.1:' + studio.address().port
  console.log(JSON.stringify({ origin, secret }))
}))
const studio = createServer((req, res) => {
  if (req.headers['x-studio-desktop'] !== secret) {
    record('missing-header')
    res.writeHead(401).end()
    return
  }
  const other = 'http://127.0.0.1:' + trap.address().port
  if (req.url === '/') {
    record('first-page')
    res.writeHead(200, { 'Content-Type': 'text/html' }).end(`
      <script type="module">
        if (typeof require === 'undefined' && typeof process === 'undefined'
            && window.open('${other}/popup') === null) {
          try { await fetch('${other}/blocked', { mode: 'no-cors' }) }
          catch {
            const worker = new Worker('/worker.js')
            worker.onmessage = async () => {
              const headers = { 'x-studio-desktop': 'should be replaced' }
              await fetch('/internal', { method: 'POST', headers })
              location.replace('/next')
            }
          }
        }
      </script>`)
  } else if (req.url === '/worker.js') {
    record('worker')
    res.writeHead(200, { 'Content-Type': 'application/javascript' }).end('postMessage("ok")')
  } else if (req.url === '/next') {
    res.writeHead(302, { Location: '/redirected' }).end()
  } else if (req.url === '/redirected') {
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<script>fetch("/done")</script>')
  } else {
    if (req.url === '/internal' || req.url === '/done') record(req.url)
    res.end()
  }
})
process.stdin.on('end', () => {
  record('stdin-closed')
  trap.close()
  studio.close()
})
process.stdin.resume()
