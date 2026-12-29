import { setTimeout as sleep } from 'node:timers/promises';

const API = '/api/data/v9.2/';
const TABLE = 'plugintracelogs';
const PAGE_SIZE = 250;
const ROW_LIMIT = 2000;
const SUMMARY = [
  'plugintracelogid', 'correlationid', 'requestid', 'createdon', 'depth', 'mode',
  'operationtype', 'typename', 'pluginstepid', 'messagename', 'primaryentity',
  'performanceexecutionstarttime', 'performanceexecutionduration'
];
const DETAIL = [...SUMMARY, 'messageblock', 'exceptiondetails',
  'performanceconstructorstarttime', 'performanceconstructorduration'];
const ID_FIELDS = new Set(['plugintracelogid', 'correlationid', 'requestid', 'pluginstepid']);

export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function validId(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) &&
    value !== '00000000-0000-0000-0000-000000000000';
}

function asId(id) {
  if (!validId(id)) throw new Problem(400, 'Expected a nonempty GUID.');
  return id.toLowerCase();
}

function instant(text) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(text))
    throw new Problem(400, 'Use ISO 8601 UTC timestamps ending in Z.');
  const ms = Date.parse(text);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,19) !== text.slice(0,19))
    throw new Problem(400, 'Invalid timestamp.');
  return ms;
}

export function queryFilter(params) {
  for (const key of ['correlationid', 'requestid', 'plugintracelogid']) {
    if (params.size === 1 && params.has(key)) return key + ' eq ' + asId(params.get(key));
  }
  if (params.size !== 2 || !params.has('from') || !params.has('to'))
    throw new Problem(400, 'Specify a UTC time range or one trace, request or correlation GUID.');
  const start = instant(params.get('from')), end = instant(params.get('to'));
  if (end <= start || end - start > 86400000)
    throw new Problem(400, 'Choose a positive time range of up to 24 hours.');
  return 'createdon ge ' + new Date(start).toISOString() + ' and createdon lt ' + new Date(end).toISOString();
}

function invalidResponse() {
  return new Problem(502, 'Unexpected Dataverse response. Verify the configured environment and try again.');
}

// Enforce a limit on the decoded body, even when an upstream response is compressed.
async function readBody(response) {
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    if ((total += chunk.length) > 4 * 1024 * 1024) throw invalidResponse();
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw invalidResponse(); }
}

function projected(row, fields) {
  if (!validId(row?.plugintracelogid)) throw invalidResponse();
  return Object.fromEntries(fields.map(field => {
    const value = row[field] ?? null;
    if (value !== null && !['number','string','boolean'].includes(typeof value)) throw invalidResponse();
    // A continuation or detail response may use a different GUID casing.
    return [field, ID_FIELDS.has(field) && validId(value) ? value.toLowerCase() : value];
  }));
}

const messages = {
  400: 'Dataverse rejected this query. Check the table and selected columns.',
  401: 'Dataverse sign-in expired. Please reconnect.',
  403: 'Dataverse denied this read. Check Plug-in Trace Log read access.',
  404: 'Dataverse could not find this record or endpoint. The trace may have expired.',
  429: 'Dataverse is rate limiting requests. Wait before retrying.'
};

export function createReader(profile, token, fetchImpl = fetch) {
  const base = profile.url + API;

  async function get(url, signal) {
    let refreshed = false, refreshNow = false;
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      let response;
      try {
        const accessToken = await token(refreshNow);
        refreshNow = false;
        response = await fetchImpl(url, {
          method: 'GET', redirect: 'error', signal,
          headers: {
            Authorization: 'Bearer ' + accessToken, Accept: 'application/json',
            'OData-Version': '4.0', 'OData-MaxVersion': '4.0',
            'If-None-Match': 'null',
            ...(new URL(url).pathname === API + TABLE && !new URL(url).searchParams.has('$top')
              ? { Prefer: 'odata.maxpagesize=' + PAGE_SIZE } : {})
          }
        });
        if (response.ok) return await readBody(response);
        await response.body?.cancel();
      } catch (error) {
        if (error instanceof Problem) throw error;
        throw new Problem(502, 'Dataverse read failed or timed out. Check connectivity and retry.');
      }
      const status = response.status;
      if (status === 401 && !refreshed) {
        refreshNow = refreshed = true;
        continue;
      }
      if ([429, 502, 503, 504].includes(status) && attempt < 2) {
        const after = response.headers.get('retry-after');
        const delay = after === null ? (300 * 2 ** attempt + Math.random() * 120)
          : /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
        if (Number.isFinite(delay) && delay <= 3000) {
          await sleep(Math.max(0, delay), undefined, { signal });
          continue;
        }
        if (status === 429 && Number.isFinite(delay)) {
          throw new Problem(429, 'Dataverse is busy. Retry after ' + Math.ceil(delay / 1000) + ' seconds.');
        }
      }
      throw new Problem(messages[status] ? status : 502,
        messages[status] ?? 'Dataverse could not complete this read. Try again later.');
    }
  }

  async function verify(signal) {
    const identity = await get(base + 'WhoAmI', signal);
    if (!validId(identity?.OrganizationId) || !validId(identity.UserId) ||
        identity.OrganizationId.toLowerCase() !== profile.organizationId)
      throw new Problem(403, 'The environment did not match the expected Dataverse organization.');
    const probe = await get(base + TABLE + '?$select=plugintracelogid&$top=1', signal);
    if (!Array.isArray(probe?.value)) throw invalidResponse();
    let setting = null;
    try {
      const org = await get(base + 'organizations(' + profile.organizationId + ')?$select=plugintracelogsetting', signal);
      if ([0,1,2].includes(org.plugintracelogsetting)) setting = org.plugintracelogsetting;
    } catch (error) {
      // Reading organization settings is optional and may require additional privileges.
      if (error.status === 401 || signal.aborted) throw error;
    }
    return { userId: identity.UserId, setting };
  }

  async function pages(params, exceptionsOnly, signal) {
    const fields = exceptionsOnly ? ['plugintracelogid'] : SUMMARY;
    const filter = queryFilter(params) + (exceptionsOnly ? ' and exceptiondetails ne null' : '');
    const query = new URLSearchParams({
      '$select': fields.join(','), '$filter': filter,
      '$orderby': 'createdon desc,plugintracelogid asc'
    });
    let url = base + TABLE + '?' + query.toString().replaceAll('+', '%20');
    const rows = new Map();
    let count = 0;
    // Count pages as well as rows to bound fragmented or looping continuations.
    for (let page = 0; page < 24; page++) {
      const result = await get(url, signal);
      if (!Array.isArray(result?.value)) throw invalidResponse();
      for (const item of result.value) {
        if (++count > ROW_LIMIT) return { rows, complete: false };
        const r = projected(item, fields);
        if (!exceptionsOnly) {
          for (const key of ['correlationid', 'requestid', 'plugintracelogid']) {
            if (params.has(key) && String(r[key]).toLowerCase() !== params.get(key).toLowerCase())
              throw invalidResponse();
          }
        }
        rows.set(r.plugintracelogid.toLowerCase(), r);
      }
      const next = result['@odata.nextLink'];
      if (!next) return { rows, complete: true };
      if (count >= ROW_LIMIT) break;
      if (typeof next !== 'string' || next.length > 32768 || !URL.canParse(next)) throw invalidResponse();
      const parsed = new URL(next);
      if (parsed.origin !== profile.url || parsed.pathname !== API + TABLE ||
          parsed.username || parsed.password || parsed.hash) throw invalidResponse();
      url = next; // Preserve Dataverse’s encoded continuation verbatim.
    }
    return { rows, complete: false };
  }

  async function search(params, signal) {
    const result = await pages(params, false, signal);
    const warnings = [];
    if (!result.complete) warnings.push('Partial results. The read reached its 2,000-row or 24-page limit.');
    let exceptions;
    if (result.rows.size) {
      try {
        exceptions = await pages(params, true, signal);
        if (!exceptions.complete || [...exceptions.rows.keys()].some(id => !result.rows.has(id))) {
          exceptions.complete = false;
          warnings.push('Exception results are partial or changed. Refresh to check for new data.');
        }
      } catch (error) {
        if ([401, 403].includes(error.status) || signal.aborted) throw error;
        warnings.push('Exception status is unavailable. Open a trace to check its details.');
      }
    }
    const rows = Array.from(result.rows, ([id, row]) => ({
      ...row,
      hasexception: exceptions?.rows.has(id) ? true : exceptions?.complete ? false : null
    }));
    return { rows, complete: result.complete, ...(warnings.length && {warning: warnings.join(' ')}) };
  }

  async function detail(id, signal) {
    id = asId(id);
    const row = await get(base + TABLE + '(' + id + ')?$select=' + DETAIL.join(','), signal);
    const safe = projected(row, DETAIL);
    if (safe.plugintracelogid.toLowerCase() !== id) throw invalidResponse();
    return { ...safe, hasexception: safe.exceptiondetails !== null };
  }
  return { verify, search, detail };
}
