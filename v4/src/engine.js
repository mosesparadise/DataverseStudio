/* Shared by the offline demo and the connected viewer. Never edit a source row. */
(function (root) {
  'use strict';

  const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  function guid(value) {
    if (typeof value !== 'string') return null;
    const id = value.trim().toLowerCase().replace(/^\{(.+)\}$/, '$1');
    return GUID.test(id) && id !== '00000000-0000-0000-0000-000000000000' ? id : null;
  }

  // The caller supplies the trusted tenant / organization scope, never a filter from a link.
  function group(rows, scope) {
    const result = new Map(), seen = new Set();
    const scopeKey = encodeURIComponent(JSON.stringify(scope));
    for (const row of rows) {
      const trace = guid(row.plugintracelogid);
      const partition = scopeKey + ':' + (guid(row.organizationid) || '');
      const rowKey = partition + ':' + trace;
      if (!trace || seen.has(rowKey)) continue;
      seen.add(rowKey);
      const id = guid(row.correlationid);
      const key = partition + (id ? ':correlation:' + id : ':row:' + trace);
      if (!result.has(key)) result.set(key, {key, id, rows: []});
      result.get(key).rows.push(row);
    }
    return [...result.values()];
  }

  // Require an explicit time zone. Preserve the source text and its precision on the row.
  function instant(value) {
    if (typeof value !== 'string' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(value)) return null;
    const time = Date.parse(value);
    // Date.parse rolls some impossible calendar dates forward to the next month.
    if (!Number.isFinite(time) || value.slice(11, 13) === '24') return null;
    if (+value.slice(8, 10) > 28 && new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)) return null;
    return time;
  }

  const greater = (a, b) => a == null ? b : b == null ? a : Math.max(a, b);
  const lesser = (a, b) => a == null ? b : b == null ? a : Math.min(a, b);
  const compare = (a, b) => a === b ? 0 : a == null ? 1 : b == null ? -1 : a - b;
  const validDepth = n => Number.isInteger(n) && n > 0;
  const validDuration = n => Number.isFinite(n) && n >= 0;

  function prepare(row, uncertaintyMs) {
    const start = instant(row.performanceexecutionstarttime);
    const duration = validDuration(row.performanceexecutionduration) ? row.performanceexecutionduration : null;
    const end = start != null && duration != null ? start + duration : null;
    const precise = /\.\d{3,}(Z|[+-]\d\d:\d\d)$/i.test(row.performanceexecutionstarttime);
    // A candidate with unusable timing cannot safely be ruled out.
    const usable = precise && validDuration(uncertaintyMs) && start != null && duration > 0;
    const error = usable ? Math.max(1, uncertaintyMs) : Infinity;
    const exception = typeof row.hasexception === 'boolean' ? row.hasexception :
      row.exceptiondetails === undefined ? null : row.exceptiondetails !== null;
    return {
      row, start, duration, end, usable, error, exception, created: instant(row.createdon),
      depth: validDepth(row.depth) ? row.depth : null,
      left: usable ? start - error : -Infinity, right: usable ? end + error : Infinity
    };
  }

  function order(a, b) {
    return compare(a.start, b.start) || (a.start != null && compare(a.depth, b.depth)) ||
      compare(a.created, b.created) || a.row.plugintracelogid.localeCompare(b.row.plugintracelogid);
  }

  function summarize(entries) {
    const requests = new Set();
    let maxDepth = null, startMs = null, endMs = null, longestMs = null;
    let knownExceptions = 0, unknownExceptions = 0, timed = 0;
    for (const item of entries) {
      const request = guid(item.row.requestid);
      if (request) requests.add(request);
      maxDepth = greater(maxDepth, item.depth);
      longestMs = greater(longestMs, item.duration);
      if (item.end != null) {
        timed++;
        startMs = lesser(startMs, item.start);
        endMs = greater(endMs, item.end);
      }
      if (item.exception == null) unknownExceptions++;
      else if (item.exception) knownExceptions++;
    }
    return {
      count: entries.length, requests: requests.size, maxDepth, startMs, endMs,
      spanMs: timed ? endMs - startMs : null, timed, longestMs,
      exceptions: unknownExceptions ? null : knownExceptions, knownExceptions, unknownExceptions
    };
  }

  // One interval index per depth. Each subtree stores the latest possible end.
  // Prune if no candidate could contain the child, and stop after 20 alternatives.
  const limit = 20;
  function indexByDepth(entries) {
    const levels = new Map();
    for (const item of entries) {
      if (item.depth == null || item.row.mode === 1) continue;
      if (!levels.has(item.depth)) levels.set(item.depth, []);
      levels.get(item.depth).push(item);
    }
    function tree(items, lo, hi) {
      if (lo >= hi) return null;
      const mid = (lo + hi) >>> 1;
      const item = items[mid], before = tree(items, lo, mid), after = tree(items, mid + 1, hi);
      const maxEnd = Math.max(item.right, before?.maxEnd ?? -Infinity, after?.maxEnd ?? -Infinity);
      return {item, before, after, maxEnd};
    }
    for (const [depth, items] of levels) {
      items.sort((a, b) => compare(a.left, b.left));
      levels.set(depth, tree(items, 0, items.length));
    }
    return levels;
  }

  function possibleCallers(index, child) {
    const found = [];
    const latestStart = child.usable ? child.start + child.error : Infinity;
    const earliestEnd = child.usable ? child.end - child.error : -Infinity;
    function visit(node) {
      if (!node || node.maxEnd < earliestEnd || found.length > limit) return;
      visit(node.before);
      if (node.item.left > latestStart || found.length > limit) return;
      if (node.item.right >= earliestEnd) found.push(node.item);
      visit(node.after);
    }
    visit(index);
    return found;
  }

  function relation(item, levels, complete, uncertaintyMs) {
    const result = (kind, reason, alternatives = []) => {
      const candidates = alternatives.slice(0, limit).map(p => p.row.plugintracelogid);
      return {kind, reason, parentId: kind === 'inferred' ? candidates[0] : null, candidates};
    };
    if (!complete) return result('partial', 'The group is incomplete. More executions could change the caller analysis.');
    if (!guid(item.row.correlationid)) return result('uncorrelated', 'No valid correlation ID was recorded. This execution stands alone.');
    if (item.row.mode === 1) return result('async', 'Queued work shares a correlation, but its timing cannot identify a synchronous caller.');
    if (item.depth === 1) return result('top', 'Depth 1 is the outermost recorded level. Steps in the same request can be peers.');
    if (item.row.mode !== 0 || item.depth == null) return result('uncertain', 'A valid depth and synchronous mode are needed to assess a caller.');
    const index = levels.get(item.depth - 1);
    if (!index) return result('missing', 'No synchronous candidate was recorded at depth ' + (item.depth - 1) + '. Earlier work may be missing.');
    const choices = possibleCallers(index, item);
    if (!choices.length) return result('missing', 'No execution one level up could contain this interval, even allowing for timestamp precision.');
    if (choices.length > 1) {
      const count = choices.length > limit ? 'More than ' + limit : String(choices.length);
      return result('ambiguous', count + ' possible callers remain at depth ' + (item.depth - 1) +
        '. Timing cannot distinguish them. No caller was selected.', choices);
    }
    const p = choices[0];
    if (p.row.mode !== 0) return result('uncertain', 'The possible caller has an unknown execution mode.', choices);
    if (!validDuration(uncertaintyMs)) return result('uncertain', 'Clock precision has not been verified for this environment. Caller inference is disabled.', choices);
    if (!item.usable || !p.usable) return result('uncertain', 'Both executions need precise start times and positive durations to infer a caller.', choices);
    const tolerance = item.error + p.error;
    if (item.start - p.start <= tolerance || p.end - item.end <= tolerance) {
      return result('uncertain', 'At least one boundary is tied or within the combined ' + tolerance + ' ms timing uncertainty.', choices);
    }
    return result('inferred', 'One synchronous execution at depth ' + p.depth +
      ' encloses this interval by more than ' + tolerance + ' ms at both ends. The trace records no parent ID.', choices);
  }

  function analyze(rows, {complete = false, uncertaintyMs = null} = {}) {
    const groups = group(rows, '');
    if (groups.length > 1) throw new RangeError('Analyze one correlation or one uncorrelated execution at a time.');
    const entries = (groups[0]?.rows || []).map(r => prepare(r, uncertaintyMs)).sort(order);
    const canAssess = complete === true && rows.every(row => guid(row.plugintracelogid));
    const levels = indexByDepth(entries), relations = {};
    for (const entry of entries) relations[entry.row.plugintracelogid] = relation(entry, levels, canAssess, uncertaintyMs);
    return {rows: entries.map(entry => entry.row), relations, metrics: summarize(entries)};
  }

  // Fixed synthetic identities keep deep links stable across reloads. Only the dates move.
  function fixtureId(key) {
    let n = 2166136261;
    const hex = Array.from({length: 4}, (_, part) => {
      for (const c of key + part) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
      return (n >>> 0).toString(16).padStart(8, '0');
    }).join('');
    return hex.replace(/(.{8})(.{4}).(.{3}).(.{3})(.{12})/, '$1-$2-4$3-a$4-$5');
  }

  function demo(envKey, nowMs = Date.now()) {
    if (!['dev', 'uat', 'prod'].includes(envKey)) throw new RangeError('Unknown sample environment.');
    const rows = [], id = key => fixtureId(envKey + '/' + key);
    const org = id('organization');
    const prod = envKey === 'prod', dev = envKey === 'dev';
    const scale = prod ? 1.6 : dev ? 0.8 : 1;

    // Each scenario has its own clock origin and request namespace.
    function scenario(minutes, title, correlation = id('correlation/' + title)) {
      const base = Math.floor(nowMs / 1000) * 1000 - minutes * 60000;
      const date = offset => new Date(base + offset).toISOString();
      const prefix = title + '/';
      let seq = 0;
      return function add(type, operation, request, depth, offset, duration, lines, error = null, options = {}) {
        const [message, table] = operation.split(' ');
        const {stage = 20, async = false, workflow = false, rank = 1} = options;
        const begin = offset == null ? null : Math.round(offset * scale);
        const ms = duration == null ? null : Math.round(duration * scale);
        const finish = (begin ?? 0) + (ms ?? 0);
        const constructorMs = 1 + seq % 3;
        const mode = async ? 1 : 0;
        const step = id(['step', type, message, table, stage, mode, rank].join('/'));
        const text = ['Entering ' + type, message + ' on ' + table + ' at stage ' + stage,
          ...lines.split('|'), error ? 'Execution interrupted.' : 'Leaving ' + type].join('\n');
        rows.push({
          organizationid: org, plugintracelogid: id('row/' + prefix + ++seq),
          correlationid: correlation, requestid: request == null ? null : id('request/' + prefix + request),
          createdon: date(finish + 4 + seq % 3), typename: type, pluginstepid: step,
          mode, operationtype: workflow ? 2 : 1, messagename: message, primaryentity: table, depth,
          performanceexecutionstarttime: begin == null ? null : date(begin),
          performanceexecutionduration: ms,
          performanceconstructorstarttime: begin == null ? null : date(begin - constructorMs),
          performanceconstructorduration: begin == null ? null : constructorMs,
          messageblock: text, hasexception: error !== null,
          exceptiondetails: error == null ? null :
            'Microsoft.Xrm.Sdk.InvalidPluginExecutionException: ' + error +
            '\n   at ' + type + '.Execute(IServiceProvider serviceProvider)',
          demoTitle: title, stage, rank
        });
      };
    }

    if (envKey === 'uat') {
      const add = scenario(1, 'Stock reservation', 'c87dd1f8-2da3-4a71-a276-da5d1151a640');
      add('Sales.ValidateOrder', 'Create salesorder', 1, 1, 0, 20,
        'Reading order lines.|Validated item codes and quantities.', null, {stage: 10});
      add('Warehouse.ReserveStock', 'Create salesorder', 1, 1, 25, 200,
        'Starting stock reservation.|Calling Update on new_stock.|Reservation aborted during availability check.',
        'The stock reservation failed.');
      add('Warehouse.RecalculateAvailability', 'Update new_stock', 2, 2, 55, 140,
        'Reading outstanding reservations.|Calling Create on new_allocation.|Allocation rejected by validation.',
        'Could not create the allocation.');
      add('Warehouse.ValidateAllocation', 'Create new_allocation', 3, 3, 100, 30,
        'Checking requested quantity.|Requested units = 8|Available units = 5|Rejected allocation.',
        'Insufficient stock.', {stage: 10});
    } else if (prod) {
      const add = scenario(1, 'Invoice approval');
      add('Billing.ValidateInvoice', 'Update invoice', 1, 1, 0, 46, 'Validated currency and payment terms.', null, {stage: 10});
      add('Billing.PostInvoice', 'Update invoice', 1, 1, 78, 721, 'Preparing ledger entries.|Posting charge to journal.', 'Posting was rejected.');
      add('Finance.CheckPeriod', 'Create new_journalentry', 2, 2, 190, 148, 'Reading posting calendar.|Period closed at month end.', 'This accounting period is closed.');
    } else {
      const add = scenario(1, 'Lead qualification');
      add('Sales.QualifyLead', 'QualifyLead lead', 1, 1, 0, 419, 'Creating prospect account.|Linking the primary contact.', null, {stage: 40});
      add('Sales.AssignTerritory', 'Create account', 2, 2, 50, 115, 'Resolving the sales district.|Matched district W4.');
      add('Marketing.ApplyConsent', 'Create contact', 3, 2, 191, 132, 'No explicit consent found.|Selected the opt-out profile.');
    }

    const price = scenario(4, 'Order pricing', envKey === 'uat' ? '3b68ea57-2b48-40ff-a795-36ea170046e7' : undefined);
    price('Sales.PriceOrder', 'Update salesorder', 1, 1, 0, 180, 'Reading active price list.|Applied the current price list.');
    price('Sales.ApplyDiscount', 'Update salesorder', 2, 1, 0, 160, 'Reading promotion rules.|Applied volume discount.');
    price('Billing.CalculateTax', 'Update salesorderdetail', 3, 2, 40, 70, 'Loaded tax group.|Calculated tax on the line amount.');

    const notice = scenario(8, 'Queued notification', envKey === 'uat' ? '2b4dd0a6-c18b-42d2-9c3f-c348716d7fa7' : undefined);
    notice('Marketing.UpdateContact', 'Update contact', 1, 1, 0, 140, 'Validating preferences.|Stored contact channel.');
    notice('Marketing.SendNotice', 'Update contact', 2, 1, 1840, 160, 'Notification allowed.|Submitted notification.', null, {stage: 40, async: true});

    const credit = scenario(12, 'Credit verification', envKey === 'uat' ? '54987a3b-b23d-4471-94db-6a302d266a55' : undefined);
    credit('Finance.CheckCredit', 'Create new_creditcheck', 1, 3, null, 32, 'Checking credit threshold.|Limit exceeded.', 'Credit limit exceeded.');

    const bulk = scenario(17, 'Product catalog import');
    bulk('Catalog.ImportProducts', 'new_ImportCatalog new_catalog', 1, 1, 0, 2650,
      'Import started.|Received 24 products.|Applied product updates.|Catalog synchronized.', null, {stage: 40});
    for (let i = 0; i < 24; i++) {
      bulk('Catalog.NormalizeSku', 'Update product', i + 2, 2, 16 + i * 105, 12 + (i * 23) % 80,
        'Processing item ' + (i + 1) + ' of 24.|Checked the SKU prefix.|Normalized unit of measure.');
    }

    const route = scenario(21, 'Case routing');
    route('Service.AssignQueue', 'Create incident', 1, 1, 0, 309, 'Priority is high.|Choosing the escalation queue.', null, {stage: 40});
    route('Service.ValidateQueue', 'AddToQueue queue', 2, 2, 26, 93, 'Worker capacity available.|Destination queue accepted.');
    route('Service.WriteTimeline', 'Create annotation', 3, 2, 165, 74, 'Appending a routing note.');

    const retry = scenario(25, 'Fulfillment webhook');
    retry('Fulfillment.DispatchOrder', 'Update salesorder', 1, 1, 0, 78, 'Package marked ready.|Dispatch job scheduled.');
    retry('Fulfillment.SendShipment', 'Update salesorder', 2, 1, 560, 1350, 'Attempt 1.|Carrier responded with HTTP 503.', 'Carrier service unavailable.', {stage: 40, async: true});
    retry('Fulfillment.SendShipment', 'Update salesorder', 2, 1, 8240, 306, 'Attempt 2.|Received carrier acknowledgement.', null, {stage: 40, async: true});

    const merge = scenario(29, 'Duplicate account merge');
    merge('Sales.MergeAccounts', 'Merge account', 1, 1, 0, 502, 'Merging two accounts.|Updating child contacts.', null, {stage: 40});
    merge('Marketing.UpdateContact', 'Update contact', 2, 2, 91, 103, 'Refreshing preferences for the surviving account.');
    merge('Marketing.UpdateContact', 'Update contact', 3, 2, 247, 75, 'Retaining the current preferred channel.');

    const audit = scenario(32, 'Consent update');
    audit('Marketing.ApplyConsent', 'Update contact', 1, 1, 0, 205, 'Consent source validated.|Creating a consent record.');
    audit('Compliance.RecordConsent', 'Create new_consent', 2, 2, 0, 91, 'Stored the new preference.|Consent ledger updated.');

    const quote = scenario(36, 'Quote recalculation');
    quote('Sales.RepriceQuote', 'Update quote', 1, 1, 0, 394, 'Refreshing the quote total.|Requested two tax calculations.');
    quote('Billing.CalculateTax', 'Update quotedetail', 2, 2, 44, 78, 'Tax group resolved.|Applied the standard tax rate.');
    quote('Billing.CalculateTax', 'Update quotedetail', 3, 2, 198, 55, 'No tax due on the promotional line.');

    const incomplete = scenario(40, 'Account cleanup');
    incomplete('DataQuality.ValidateAddress', 'Update account', null, null, 0, 0, 'No address changes detected.', null, {stage: 10});
    incomplete('DataQuality.ApplyRegion', 'Update account', null, 1, 38, null, 'Matching postal prefix to a region.');
    incomplete('DataQuality.CheckRegion', 'Retrieve new_region', 2, 2, 69, 21, 'Loaded the matching region.');

    const payment = scenario(45, 'Payment reconciliation');
    payment('Finance.ReconcilePayment', 'Create new_payment', 1, 1, 0, 651, 'Matching payment reference.|Updating invoice balance.');
    payment('Billing.ValidateInvoice', 'Update invoice', 2, 2, 91, 46, 'Payment currency matches.', null, {stage: 10});
    payment('Billing.UpdateBalance', 'Update invoice', 2, 2, 153, 269, 'Remaining balance reached zero.|Creating receipt.');
    payment('Finance.WriteReceipt', 'Create new_receipt', 3, 3, 201, 97, 'Receipt number allocated.');

    const workflow = scenario(49, 'Renewal reminder');
    workflow('Service.RenewalReminder', 'Update contract', 1, 1, 0, 128,
      'The renewal date is within 30 days.|Reminder queued.', null, {stage: 40, async: true, workflow: true});

    const orphan = scenario(53, 'Postal code validation', null);
    orphan('DataQuality.ValidateAddress', 'Update account', null, 1, 0, 19, 'Postal prefix did not match the region.', 'Invalid postal code.', {stage: 10});

    const shipment = scenario(57, 'Shipment confirmation');
    shipment('Fulfillment.DispatchOrder', 'Update salesorder', 1, 1, 0, 116, 'Tracking information present.|Shipment ready for pickup.');
    shipment('Fulfillment.SendShipment', 'Update salesorder', 2, 1, 3680, 408, 'Attempt 1.|Pickup confirmed.', null, {stage: 40, async: true});

    return rows.sort((a, b) => b.createdon.localeCompare(a.createdon) || a.plugintracelogid.localeCompare(b.plugintracelogid));
  }

  const api = Object.freeze({demo, group, analyze});
  root.StudioEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
