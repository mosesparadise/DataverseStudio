'use strict'

// POSIX-only synthetic launch. Run on Linux under a display or with xvfb-run.
const { spawn } = require('node:child_process')
const { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync,
  readFileSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { once } = require('node:events')
const { setTimeout: sleep } = require('node:timers/promises')
const assert = require('node:assert/strict')

async function smoke() {
  if (process.platform === 'win32') throw new Error('Run the executable mock fixture on Linux or macOS.')
  const app = mkdtempSync(join(tmpdir(), 'studio-shell-'))
  const engine = join(app, 'engine')
  const events = join(engine, 'events')
  let child
  try {
    mkdirSync(engine)
    for (const file of ['main.cjs', 'policy.cjs', 'package.json']) {
      copyFileSync(join(__dirname, '..', file), join(app, file))
    }
    const executable = join(engine, 'Studio.Engine')
    copyFileSync(join(__dirname, 'mock-engine.cjs'), executable)
    chmodSync(executable, 0o700)
    child = spawn(require('electron'), [app], { stdio: 'ignore' })
    const closed = once(child, 'close')
    for (let i = 0; i < 150 && child.exitCode === null; i++) {
      if (existsSync(events) && readFileSync(events, 'utf8').includes('/done')) break
      await sleep(100)
    }
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
    const [code] = await closed
    clearTimeout(timer)
    assert.equal(code, 0)
    assert.equal(readFileSync(events, 'utf8'), 'first-page\nworker\n/internal\n/done\nstdin-closed\n')
    console.log('Passed: sandboxed Electron, local-only navigation/redirect, worker, POST, denial and shutdown.')
  } finally {
    if (child && child.exitCode === null) child.kill('SIGKILL')
    rmSync(app, { recursive: true, force: true })
  }
}
smoke().catch(error => { console.error(error); process.exitCode = 1 })
