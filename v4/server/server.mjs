import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Problem } from './dataverse.mjs';
import { ORIGIN, begin, finish, randomId, validateConfig } from './auth.mjs';

const HOST = new URL(ORIGIN).host;
const COOKIE = '__Host-dvstudio';
const LIFETIME = 3600; // absolute session lifetime in seconds
const WEB_FILE = new URL('../Dataverse-Studio-v4.html', import.meta.url);

function policy(html) {
  const hashes = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi),
    match => "'sha256-" + createHash('sha256').update(match[1].replace(/\r\n?/g, '\n')).digest('base64') + "'");
  return [
    "default-src 'none'", "script-src " + hashes.join(' '), "style-src 'unsafe-inline'",
    "connect-src 'self'", "img-src 'self' data:", "base-uri 'none'", "frame-ancestors 'none'",
    "form-action 'self' https://login.microsoftonline.com"
  ].join('; ');
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}
function redirect(res, location) {
  res.writeHead(303, { Location: location });
  res.end();
}

async function readForm(req) {
  if (req.headers.origin !== ORIGIN ||
      req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded')
    throw new Problem(403, 'Start this action from Studio.');
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 4096) throw new Problem(413, 'Form too large.');
  }
  return new URLSearchParams(text);
}

function sessionId(req) {
  const cookie = (req.headers.cookie || '').split(/;\s*/).find(item => item.startsWith(COOKIE + '='));
  return cookie?.slice(COOKIE.length + 1);
}

export function studioServer({ config, html = readFileSync(WEB_FILE, 'utf8'), clientFactory, fetchImpl }) {
  const sessions = new Map();
  const csp = policy(html);
  function drop(id) {
    sessions.get(id)?.controller.abort();
    sessions.delete(id);
  }
  const sweep = setInterval(() => {
    for (const [id, session] of sessions) {
      if (Date.now() >= session.expires) drop(id);
      else if (session.login && Date.now() >= session.login.expires) delete session.login;
    }
  }, 60000).unref();

  function rotate(res, oldId, active = null) {
    drop(oldId);
    if (sessions.size >= 100) throw new Problem(429, 'Too many local sessions. Restart Studio.');
    const id = randomId();
    const session = {
      active, csrf: randomId(), expires: Date.now() + LIFETIME * 1000,
      controller: new AbortController(), reads: 0
    };
    sessions.set(id, session);
    res.setHeader('Set-Cookie', COOKIE + '=' + id + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + LIFETIME);
    return session;
  }

  async function handle(req, res) {
    if (req.headers.host !== HOST || !req.url.startsWith('/') || req.url.startsWith('//'))
      throw new Problem(400, 'Use the configured localhost origin.');
    const url = new URL(req.url, ORIGIN);
    if (url.origin !== ORIGIN) throw new Problem(400, 'Invalid origin.');
    const { pathname: path, searchParams: params } = url;
    const get = req.method === 'GET';
    if (get && (path === '/' || path === '/Dataverse-Studio-v4.html' || path === '/Dataverse-Studio.html')) {
      // Browser form POSTs need an Origin header for anti-forgery validation.
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'same-origin' });
      return res.end(html);
    }
    const id = sessionId(req);
    let session = sessions.get(id);
    if (session && Date.now() >= session.expires) { drop(id); session = null; }
    if (get && path === '/auth/callback') {
      const pending = session?.login;
      if (!pending || params.get('state') !== pending.common.state)
        return redirect(res, '/?error=Sign-in%20expired.%20Please%20reconnect.');
      delete session.login; // Consume the state even if the exchange fails.
      try {
        const signal = AbortSignal.any([session.controller.signal, AbortSignal.timeout(30000)]);
        const result = await finish(config, pending, params, fetchImpl, signal);
        signal.throwIfAborted();
        rotate(res, id, result);
        return redirect(res, '/');
      } catch (error) {
        const message = error instanceof Problem ? error.message : 'Sign-in failed. Check the app registration and consent.';
        return redirect(res, '/?error=' + encodeURIComponent(message));
      }
    }
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
      throw new Problem(403, 'Use the Studio interface.');
    if (get && path === '/api/environments') {
      if (!session) session = rotate(res, id);
      const active = session.active;
      return json(res, 200, {
        environments: config.environments.map(({ key, name, type, url, tenantName }) => ({ key, name, type, url, tenantName })),
        activeKey: active?.key ?? null, user: active?.user ?? null, csrf: session.csrf,
        setting: active?.setting ?? null
      });
    }
    if (req.method === 'POST' && (path === '/auth/connect' || path === '/auth/logout')) {
      const form = await readForm(req);
      if (!session || sessions.get(id) !== session || Date.now() >= session.expires ||
          form.getAll('csrf').length !== 1 || form.get('csrf') !== session.csrf)
        throw new Problem(403, 'Reload Studio to refresh your session.');
      if (path === '/auth/logout') {
        if (!session.active) throw new Problem(401, 'No active sign-in.');
        drop(id);
        res.setHeader('Set-Cookie', COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
        return redirect(res, '/');
      }
      const profile = config.environments.find(env => env.key === form.get('key'));
      if (!profile || form.getAll('key').length !== 1) throw new Problem(400, 'Unknown environment.');
      // Switching invalidates old reads and the previous account before going to Entra.
      session = rotate(res, id);
      try {
        session.login = await begin(config, profile, clientFactory);
        return redirect(res, session.login.target);
      } catch {
        return redirect(res, '/?error=Could%20not%20start%20Microsoft%20sign-in.');
      }
    }
    const route = /^\/api\/([a-z0-9-]+)\/traces(?:\/([^/]+))?$/.exec(path);
    if (!get || !route) throw new Problem(404, 'Unknown Studio endpoint.');
    if (!session?.active) throw new Problem(401, 'Connect to Dataverse first.');
    // A second tab can change the shared cookie after the first tab renders.
    // An outdated reader must not clear the new account or display its data.
    const generation = req.headers['x-studio-session'];
    if (generation !== undefined && generation !== session.csrf)
      throw new Problem(401, 'The active account changed in another tab. Reload Studio.');
    if (route[1] !== session.active.key) throw new Problem(403, 'Reconnect to the selected environment.');
    if (route[2] && params.size) throw new Problem(400, 'Detail reads accept only a trace ID.');
    if (session.reads >= 2) throw new Problem(429, 'Wait for the current Dataverse reads to complete.');
    const cancel = new AbortController();
    res.once('close', () => cancel.abort());
    const signal = AbortSignal.any([cancel.signal, session.controller.signal, AbortSignal.timeout(45000)]);
    session.reads++;
    try {
      const reader = session.active.reader;
      const result = route[2] ? await reader.detail(route[2], signal) : await reader.search(params, signal);
      signal.throwIfAborted();
      return json(res, 200, result);
    } catch (error) {
      if ([401,403].includes(error.status)) {
        // End this user's delegated access and any in-flight reads. Keep the
        // anonymous session and CSRF token available for a new sign-in.
        session.active = null;
        session.controller.abort();
      }
      if (signal.aborted && !error.status) throw new Problem(504, 'Dataverse read timed out or was cancelled.');
      throw error;
    } finally { session.reads--; }
  }

  const server = createServer({ requestTimeout: 15000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    handle(req, res).catch(error => {
      if (res.headersSent || res.destroyed) return;
      if (error instanceof Problem) return json(res, error.status, { error: error.message });
      json(res, 500, { error: 'Studio could not complete this request.' });
    });
  });
  server.once('close', () => { clearInterval(sweep); for (const id of sessions.keys()) drop(id); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = new URL('./environments.local.json', import.meta.url);
  try {
    const config = validateConfig(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null,
      process.env);
    const app = studioServer({ config });
    app.on('error', error => { console.error('Local Studio could not start:', error.code); process.exitCode = 1; });
    app.listen(4317, '127.0.0.1', () => {
      console.log('Studio is available at ' + ORIGIN + '/');
      console.log(config.environments.length ? 'Live connections configured.' : 'Demo only. See server/README.md to connect.');
    });
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid environments.local.json.' : error.message);
    process.exitCode = 1;
  }
}
