'use strict'

// Only the native process sees the bootstrap line. Never relay its contents
// (including parse errors) to the renderer, logs, arguments or disk.
function parseHandshake(line) {
  try {
    const { origin, secret } = JSON.parse(line)
    const address = new URL(origin)
    if (typeof origin === 'string' && address.origin === origin &&
        address.protocol === 'http:' && address.hostname === '127.0.0.1' &&
        Number(address.port) > 0 && typeof secret === 'string' &&
        /^[A-Za-z0-9_-]{43}$/.test(secret)) return { origin, secret }
  } catch { /* fail closed */ }
  throw new Error('Invalid desktop service handshake.')
}

function isLocal(url, origin) {
  // The exact slash boundary also excludes user info, alternate ports and
  // opaque URLs whose parsed origin can match the creator (e.g. blob URLs).
  return typeof url === 'string' && url.startsWith(origin + '/')
}

function installPolicy(session, { origin, secret }) {
  session.setPermissionCheckHandler(() => false)
  session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  session.on('will-download', event => event.preventDefault())
  session.webRequest.onBeforeRequest(({ url }, reply) => {
    reply({ cancel: !isLocal(url, origin) })
  })
  // Include the main page, redirects, static assets and worker traffic. No
  // preload or arbitrary IPC surface is exposed to JavaScript in the page.
  session.webRequest.onBeforeSendHeaders(({ url, requestHeaders }, reply) => {
    if (!isLocal(url, origin)) return reply({ cancel: true })
    for (const name of Object.keys(requestHeaders)) {
      if (name.toLowerCase() === 'x-studio-desktop') delete requestHeaders[name]
    }
    requestHeaders['X-Studio-Desktop'] = secret
    reply({ requestHeaders })
  })
}

module.exports = { parseHandshake, isLocal, installPolicy }
