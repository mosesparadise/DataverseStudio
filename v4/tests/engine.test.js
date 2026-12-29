'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {demo, group, analyze} = require('../src/engine.js');

const now = Date.parse('2026-04-15T14:33:08.000Z');
const sample = demo('uat', now);
const all = group(sample, 'uat');
const stock = all[0].rows;
const verified = {complete: true, uncertaintyMs: 1};
const analyzeDemo = rows => analyze(rows, verified);
const example = name => all.find(g => g.rows[0].demoTitle === name).rows;
const [validate, reserve, adjust, allocate] = analyzeDemo(stock).rows;

test('the offline and Node APIs agree, with fresh data and stable IDs per environment', () => {
  assert.equal(globalThis.StudioEngine.group, group);
  const orgs = new Set();
  for (const key of ['dev', 'uat', 'prod']) {
    const rows = demo(key, now);
    const fresh = demo(key, now + 1000);
    assert.deepEqual(rows.map(r => r.plugintracelogid), fresh.map(r => r.plugintracelogid));
    assert.notEqual(rows[0].createdon, fresh[0].createdon);
    assert.equal(new Set(rows.map(r => r.plugintracelogid)).size, rows.length);
    assert.ok(rows.every(r => Date.parse(r.createdon) < now && Date.parse(r.createdon) > now - 3600000));
    assert.equal(group(rows, key).length, 15);
    assert.equal(group(rows.filter(r => Date.parse(r.createdon) >= now - 900000), key).length, 4);
    orgs.add(rows[0].organizationid);
  }
  assert.equal(orgs.size, 3);
  assert.throws(() => demo('unknown'), RangeError);
});

test('one relevant match expands to the full stock investigation without double-counting time', () => {
  const hits = sample.filter(r => r.typename.includes('ValidateAllocation'));
  assert.equal(hits.length, 1);
  assert.equal(hits[0].correlationid, 'c87dd1f8-2da3-4a71-a276-da5d1151a640');
  const {rows, metrics, relations} = analyzeDemo(sample.filter(r => r.correlationid === hits[0].correlationid));
  assert.equal(allocate, hits[0]);
  assert.deepEqual(rows.map(r => r.typename.split('.').pop()),
    ['ValidateOrder', 'ReserveStock', 'RecalculateAvailability', 'ValidateAllocation']);
  assert.deepEqual(metrics, {
    count: 4, requests: 3, maxDepth: 3, timed: 4, spanMs: 225, longestMs: 200,
    startMs: now - 60000, endMs: now - 60000 + 225, exceptions: 3,
    knownExceptions: 3, unknownExceptions: 0
  });
  assert.equal(rows.reduce((n, r) => n + r.performanceexecutionduration, 0), 390);
  assert.equal(relations[validate.plugintracelogid].kind, 'top');
  assert.equal(relations[reserve.plugintracelogid].kind, 'top');
  assert.equal(relations[adjust.plugintracelogid].parentId, reserve.plugintracelogid);
  assert.equal(relations[allocate.plugintracelogid].parentId, adjust.plugintracelogid);
  assert.match(allocate.exceptiondetails, /Insufficient stock/);
});

test('input pages can be frozen, repeated and reordered without affecting the analysis', () => {
  const before = Object.freeze(stock.map(row => Object.freeze({...row})));
  const after = analyzeDemo([...before].reverse().concat(before));
  assert.deepEqual(after, analyzeDemo(before));
  assert.equal(after.rows[0], before.find(r => r.typename === validate.typename));
  const retry = analyzeDemo(example('Fulfillment webhook')).rows.filter(r => r.mode === 1);
  assert.equal(retry.length, 2);
  assert.equal(retry[0].requestid, retry[1].requestid);
  assert.equal(retry[0].pluginstepid, retry[1].pluginstepid);
  assert.notEqual(retry[0].plugintracelogid, retry[1].plugintracelogid);
});

test('normalize IDs only for identity and keep reused IDs in different scopes separate', () => {
  const copy = {...reserve, correlationid: '{' + reserve.correlationid.toUpperCase() + '}',
    requestid: reserve.requestid.toUpperCase()};
  const groups = group([validate, copy, {...validate, plugintracelogid: validate.plugintracelogid.toUpperCase()}], 'a');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].rows.length, 2);
  assert.equal(groups[0].rows[1], copy);
  assert.equal(analyzeDemo(groups[0].rows).metrics.requests, 1);
  assert.notEqual(groups[0].key, group([copy], 'b')[0].key);
  const foreign = {...reserve, organizationid: demo('prod', now)[0].organizationid};
  assert.equal(group([reserve, foreign], 'a').length, 2);
  assert.throws(() => analyzeDemo([foreign, reserve]), RangeError);
});

test('missing, malformed and all-zero correlations never form a shared investigation', () => {
  const ids = [null, null, 'bad-guid', '00000000-0000-0000-0000-000000000000'];
  const singletons = group(stock.map((r, i) => ({...r, correlationid: ids[i]})), 'uat');
  assert.equal(singletons.length, 4);
  for (const g of singletons) {
    assert.equal(g.id, null);
    const relation = analyzeDemo(g.rows).relations[g.rows[0].plugintracelogid];
    assert.equal(relation.kind, 'uncorrelated');
    assert.equal(relation.parentId, null);
  }
});

test('ambiguous callers and unseen parents remain unresolved', () => {
  const list = analyzeDemo(example('Order pricing'));
  const child = list.rows.at(-1);
  const link = list.relations[child.plugintracelogid];
  assert.equal(link.kind, 'ambiguous');
  assert.equal(link.parentId, null);
  assert.deepEqual(new Set(link.candidates), new Set(list.rows.slice(0, -1).map(r => r.plugintracelogid)));
  const missing = analyzeDemo(example('Credit verification'));
  assert.equal(missing.metrics.maxDepth, 3);
  assert.equal(missing.metrics.longestMs, 32);
  assert.equal(missing.metrics.spanMs, null);
  assert.equal(Object.values(missing.relations)[0].kind, 'missing');
  assert.equal(analyzeDemo([validate, adjust]).relations[adjust.plugintracelogid].kind, 'missing');
});

test('partial reads and unknown clock resolution block all inferred edges', () => {
  for (const options of [{}, {complete: false, uncertaintyMs: 1}, {complete: true, uncertaintyMs: null}]) {
    const {relations} = analyze(stock, options);
    assert.ok(Object.values(relations).every(r => !r.parentId));
    assert.equal(relations[allocate.plugintracelogid].kind, options.complete ? 'uncertain' : 'partial');
  }
  const badKey = analyzeDemo([...stock, {...validate, plugintracelogid: null}]);
  assert.equal(badKey.metrics.count, 4);
  assert.equal(badKey.relations[allocate.plugintracelogid].kind, 'partial');
});

test('strict containment requires both gaps to exceed combined uncertainty', () => {
  const child = (offset, duration) => ({...adjust,
    performanceexecutionstarttime: new Date(now - 60000 + offset).toISOString(),
    performanceexecutionduration: duration});
  const result = row => analyzeDemo([reserve, row]).relations[row.plugintracelogid];
  assert.equal(result(child(25, 50)).kind, 'uncertain');
  assert.equal(result(child(27, 50)).kind, 'uncertain');
  assert.equal(result(child(28, 50)).kind, 'inferred');
  assert.equal(result(child(125, 98)).kind, 'uncertain');
  assert.equal(result(child(125, 97)).kind, 'inferred');
  assert.equal(result(child(125, 103)).kind, 'missing');
  assert.equal(result(child(125, 0)).kind, 'uncertain');
  assert.equal(result({...adjust, performanceexecutionstarttime: '2026-04-15T14:32:08Z'}).kind, 'uncertain');
  assert.equal(analyze([reserve, adjust], {complete: true, uncertaintyMs: 15}).relations[adjust.plugintracelogid].kind, 'uncertain');
});

test('unknown timing or mode on a competitor blocks inference, async work never supplies a parent', () => {
  for (const extra of [{...validate, performanceexecutionstarttime: null},
    {...validate, performanceexecutionduration: null}, {...reserve, plugintracelogid: validate.plugintracelogid, mode: 17}]) {
    const {relations} = analyzeDemo([reserve, adjust, extra]);
    assert.equal(relations[adjust.plugintracelogid].kind, 'ambiguous');
  }
  const asyncParent = analyzeDemo([{...reserve, mode: 1}, adjust]);
  assert.equal(asyncParent.relations[adjust.plugintracelogid].kind, 'missing');
  assert.equal(asyncParent.relations[reserve.plugintracelogid].kind, 'async');
  const unknownMode = analyzeDemo([{...reserve, mode: null}, adjust]);
  assert.equal(unknownMode.relations[adjust.plugintracelogid].kind, 'uncertain');
  const queue = analyzeDemo(example('Queued notification'));
  assert.equal(queue.metrics.spanMs, 2000);
  assert.equal(queue.relations[queue.rows[1].plugintracelogid].kind, 'async');
});

test('a zero duration is a point, missing duration or invalid instants contribute no interval', () => {
  const cleanup = analyzeDemo(example('Account cleanup'));
  assert.equal(cleanup.metrics.requests, 1);
  assert.equal(cleanup.metrics.timed, 2);
  assert.equal(cleanup.metrics.spanMs, 90);
  const point = analyzeDemo([cleanup.rows[0]]);
  assert.equal(point.metrics.spanMs, 0);
  assert.equal(point.metrics.longestMs, 0);
  assert.equal(point.metrics.maxDepth, null);
  assert.equal(Object.values(point.relations)[0].kind, 'uncertain');
  for (const time of ['invalid', '2026-04-15T00:00:00.000', '2026-02-30T00:00:00.000Z', null]) {
    const result = analyzeDemo([{...validate, performanceexecutionstarttime: time}]);
    assert.equal(result.metrics.startMs, null);
    assert.equal(result.metrics.spanMs, null);
  }
  const negative = analyzeDemo([{...validate, performanceexecutionduration: -1}]);
  assert.equal(negative.metrics.longestMs, null);
  const zone = analyzeDemo([{...validate, performanceexecutionstarttime: '2026-04-15T16:32:08.000+02:00'}]);
  assert.equal(zone.metrics.startMs, now - 60000);
});

test('exception evidence handles summary-only, blank body, and incomplete projections', () => {
  const summaries = stock.map(({exceptiondetails, ...r}) => r);
  assert.equal(analyzeDemo(summaries).metrics.exceptions, 3);
  const raw = stock.map(({hasexception, ...r}) => r);
  assert.equal(analyzeDemo(raw).metrics.exceptions, 3);
  assert.equal(analyzeDemo([{...raw[0], exceptiondetails: ''}]).metrics.exceptions, 1);
  const mixed = analyzeDemo([{...summaries[0], hasexception: null}, ...summaries.slice(1)]);
  assert.equal(mixed.metrics.exceptions, null);
  assert.equal(mixed.metrics.unknownExceptions, 1);
  assert.equal(mixed.metrics.knownExceptions, 2);
});

test('large overlapping groups stay ambiguous and expose at most 20 alternatives', () => {
  const parents = Array.from({length: 1000}, (_, i) => ({...reserve,
    plugintracelogid: '92b4609d-2544-406e-a6f9-' + String(i).padStart(12, '0')}));
  const relation = analyzeDemo([...parents, adjust]).relations[adjust.plugintracelogid];
  assert.equal(relation.kind, 'ambiguous');
  assert.equal(relation.candidates.length, 20);
  assert.equal(relation.parentId, null);
  assert.match(relation.reason, /More than 20/);
});
