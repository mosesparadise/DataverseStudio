'use strict'

const { app, BrowserWindow, Menu, dialog, session } = require('electron')
const { spawn } = require('node:child_process')
const { mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { parseHandshake, isLocal, installPolicy } = require('./policy.cjs')

const title = 'Dataverse Studio · Desktop'
const data = mkdtempSync(join(app.getPath('temp'), 'dvstudio-'))
app.setPath('userData', data)
app.setPath('sessionData', data)
app.enableSandbox()

let window
let engine
let stopping = false

function failed() {
  if (stopping) return
  stopping = true
  window?.hide()
  dialog.showErrorBox(title, 'Studio could not run its local service. Close this window and restart from the complete application folder.')
  app.quit()
}

function launchEngine() {
  const dir = join(app.isPackaged ? process.resourcesPath : __dirname, 'engine')
  const executable = process.platform === 'win32' ? 'Studio.Engine.exe' : 'Studio.Engine'
  engine = spawn(join(dir, executable), [], {
    cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  })
  engine.once('close', () => {
    engine = undefined
    if (stopping) app.quit()
    else failed()
  })

  return new Promise((resolve, reject) => {
    const timer = setTimeout(reject, 45000)
    let pending = ''
    engine.once('error', reject)
    engine.stdin.on('error', () => { if (!stopping) failed() })
    engine.stdout.setEncoding('utf8')
    engine.stdout.on('data', function read(chunk) {
      pending += chunk
      if (pending.length < 1024 && !pending.includes('\n')) return
      clearTimeout(timer)
      this.off('data', read)
      if (pending.length >= 1024) return reject()
      try { resolve(parseHandshake(pending.split('\n', 1)[0])) }
      catch { reject() }
    })
  })
}

app.on('window-all-closed', () => app.quit())
app.on('before-quit', event => {
  if (!engine) return
  event.preventDefault()
  if (!stopping || !engine.stdin.writableEnded) {
    stopping = true
    // Closing stdin lets the engine invalidate its session and stop Kestrel.
    engine.stdin.end()
    setTimeout(() => { engine?.kill() }, 3500).unref()
  }
})
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.quit())
process.once('exit', () => {
  engine?.stdin.end()
  try { rmSync(data, { recursive: true, force: true, maxRetries: 3 }) }
  catch { /* A locked temporary Chromium profile must not block shutdown. */ }
})

app.whenReady().then(async () => {
  const startup = await launchEngine()
  if (stopping) return
  Menu.setApplicationMenu(null)
  // No "persist:" prefix. Cookies, DOM storage and caches stay ephemeral.
  const isolated = session.fromPartition('dataverse-studio', { cache: false })
  installPolicy(isolated, startup)
  await isolated.setProxy({ mode: 'direct' })
  if (stopping) return
  window = new BrowserWindow({
    title, width: 1440, height: 960, minWidth: 780, minHeight: 580,
    backgroundColor: '#f5f8fa', show: false,
    webPreferences: {
      session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, devTools: false, webviewTag: false, spellcheck: false,
      disableDialogs: true, navigateOnDragDrop: false
    }
  })
  window.on('closed', () => { window = undefined })
  window.on('page-title-updated', event => event.preventDefault())
  const page = window.webContents
  page.setWindowOpenHandler(() => ({ action: 'deny' }))
  page.on('will-attach-webview', event => event.preventDefault())
  page.on('will-frame-navigate', event => {
    if (!event.isMainFrame || !isLocal(event.url, startup.origin)) event.preventDefault()
  })
  page.on('will-redirect', event => {
    if (!isLocal(event.url, startup.origin)) event.preventDefault()
  })
  page.on('render-process-gone', failed)
  window.once('ready-to-show', () => { if (!stopping) window?.show() })
  await window.loadURL(startup.origin + '/')
}).catch(failed)
