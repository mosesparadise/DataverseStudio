'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const vm = require('node:vm');

const fixture = require('./contract.json');
const {value: rows} = require('./rows.json');
const anchor = Date.parse(fixture.anchor);
const environment = 'contoso-uat';
const v4 = vm.createContext({
  TextEncoder,
  // insights.js registers one keyboard listener. These tests never render a DOM.
  document: {addEventListener() {}},
  state: {route: 'analytics'}
});
for (const file of ['engine', 'core', 'data', 'insights']) {
  const filename = resolve(__dirname, '../../../v4/src', file + '.js');
  vm.runInContext(readFileSync(filename, 'utf8'), v4, {filename});
}
const sample = v4.StudioEngine.demo(fixture.sample, anchor);
const byAlias = Object.fromEntries(Object.entries(fixture.aliases).map(
  ([alias, type]) => [alias, rows.find(row => row.typename === type)]
));
const labels = new Map(Object.entries(byAlias).map(([alias, row]) => [row.plugintracelogid, alias]));
function label(id) {
  assert.ok(labels.has(id), 'Unexpected row ' + id);
  return labels.get(id);
}
const members = list => Array.from(list, row => label(row.id)).sort().join('');
const raw = (keys, edits) => Array.from(keys, key => ({...byAlias[key], ...edits?.[key]}));
const native = (row, index) => v4.nativeRecord(row, environment, index);
const sorted = tuples => tuples.sort(([a],[b]) => a.localeCompare(b, 'en'));

test('T01 v4 inventory and all 10 source records match the synthetic baseline', () => {
  assert.equal(fixture.version, 1);
  assert.equal(labels.size, rows.length);
  const inventory = v4.datasetInventory(v4.studioSamples());
  for (const [key, expected] of Object.entries(fixture.inventory)) assert.equal(inventory[key], expected, key);
  for (const row of rows) {
    const actual = sample.find(r => r.plugintracelogid === row.plugintracelogid);
    assert.ok(actual);
    for (const [key, value] of Object.entries(row)) assert.equal(actual[key], value, key);
  }
});

function analyze(input, spec) {
  const live = spec.source === 'live';
  const complete = spec.complete ?? true;
  const groups = spec.source === 'import'
    ? v4.parseImport(JSON.stringify({value: input})).groups
    : v4.groupExecutions(input.map(native), {live, complete, uncertaintyMs:live ? null : fixture.uncertaintyMs});
  assert.equal(groups.length, 1);
  const group = groups[0];
  // Only the synthetic trusted-instrumentation branch may supply claims.
  if (spec.claims) {
    assert.equal(spec.source, undefined);
    for (const execution of group.executions) {
      const caller = spec.claims[label(execution.id)];
      if (caller) Object.assign(execution, {source:'enhanced', parentExecutionId:byAlias[caller].plugintracelogid});
    }
  }
  const graph = v4.correlate(group);
  assert.equal(graph.complete, complete);
  assert.equal(members(graph.rows.filter(r => r.kind === 'execution')), [...spec.rows].sort().join(''));
  const operations = Array.from(graph.operations, op => {
    const key = members(op.executions);
    const possible = spec.alternatives?.[key];
    if (possible) assert.equal(Array.from(op.candidates, label).sort().join(''), possible);
    return [key, op.reasonKind, op.parentId === null ? null : label(op.parentId)];
  });
  assert.deepEqual(sorted(operations), sorted([...spec.operations]));
  const targets = new Map(Array.from(graph.operations, op => [op.id, members(op.executions)]));
  const actualEdges = Array.from(graph.edges, e => [targets.get(e.to), e.evidence, label(e.from), e.type]);
  const expectedEdges = spec.operations.filter(([, , p]) => p).map(op => [...op, spec.edgeType || 'calls']);
  assert.deepEqual(sorted(actualEdges), sorted(expectedEdges));
  for (const [key, value] of Object.entries(spec.metrics || {})) assert.equal(graph.metrics[key], value, key);
}

for (const spec of fixture.cases) test(spec.id, () => {
  const input = raw(spec.rows, spec.edit);
  analyze(input, spec);
  analyze([...input].reverse(), spec);
  analyze([...input, {...input[0]}], spec);
});

test('C01 C06 C07 original selection and timing stay attached to the matched record', () => {
  const expected = fixture.search;
  const current = v4.groupExecutions(raw(expected.expanded).map(native), {uncertaintyMs:fixture.uncertaintyMs})[0];
  const view = {current, envId:environment, groups:[current], filters:expected.filters, settings:{}, anchorMs:anchor,
    graph:v4.correlate(current)};
  v4.filterResults(view);
  v4.pickNode(view);
  assert.equal(members(view.matched[0].executions), expected.expectedMatch);
  assert.equal(members(view.filtered[0].executions), expected.expanded);
  assert.equal(label(view.selectedNode), expected.expectedMatch);
  const detail = sample.find(r => r.plugintracelogid === view.selectedNode);
  assert.match(detail.messageblock, /Requested units = 8\nAvailable units = 5/);
  assert.match(detail.exceptiondetails, /Insufficient stock\./);
  assert.equal(v4.matchingExecutions(current, {minDepth:3, minDuration:100}, anchor).length, 0);
  const covered = v4.intervalUnion(current.executions.map(e => [e.startMs, e.startMs + e.durationMs]));
  assert.equal(covered, expected.coveredMs);
  assert.equal(view.graph.metrics.spanMs - covered, expected.gapMs);
  assert.equal(current.executions.reduce((sum, e) => sum + e.durationMs, 0), expected.sumMs);
});

test('C02 same GUIDs remain distinct across organizations, local duplicates collapse', () => {
  const [first] = raw('A');
  const other = {...first, organizationid:'12345678-1234-4123-8123-123456789abc'};
  const duplicate = {...first, plugintracelogid:first.plugintracelogid.toUpperCase()};
  const groups = v4.groupExecutions([first, other, duplicate].map(native));
  assert.equal(groups.length, 2);
  assert.equal(new Set(groups.map(g => g.organizationId)).size, 2);
  for (const g of groups) assert.equal(members(g.executions), 'A');
});

test('TRC-01 invalid, absent and zero correlation IDs never join', () => {
  const invalid = [null, 'invalid', '00000000-0000-0000-0000-000000000000', null];
  const input = raw('ABCD').map((r,i) => ({...r, correlationid:invalid[i]}));
  const groups = v4.groupExecutions(input.map(native));
  assert.equal(groups.length, 4);
  for (const g of groups) {
    assert.equal(g.executions.length, 1);
    assert.equal(g.correlationId, null);
    assert.equal(v4.correlate(g).operations[0].reasonKind, 'uncorrelated');
  }
});

test('C09 H15 catalog report preserves scope and suppresses unsupported percentiles', () => {
  const expected = fixture.catalog;
  const rows = sample.filter(r => r.demoTitle === 'Product catalog import');
  const [group] = v4.groupExecutions(rows.map(native));
  const report = g => v4.pluginStats([g]).find(p => p.typeName === expected.typeName);
  const value = report(group);
  assert.deepEqual(Array.from(value.durations), expected.durationsMs);
  assert.equal(value.count, expected.matches);
  assert.equal(value.median, expected.medianMs);
  assert.equal(value.p95, expected.p95Ms);
  const filtered = v4.currentMatches({envId:environment, settings:{}, filters:{query:'', pivot:value.key}}, group);
  assert.equal(filtered.length, expected.matches);
  assert.equal(group.executions.length, expected.expanded);
  assert.equal(v4.p95(value.durations.slice(0,expected.p95Minimum-1)), null);
  assert.equal(v4.p95(value.durations.slice(0,expected.p95Minimum)), 82);
  const partial = report({...group, complete:false});
  assert.equal(partial.p95, null);
  assert.equal(partial.median, null);
});

test('H01 duplicate import stays partial and preserves literal text without exporting configuration', () => {
  const [first] = raw('A');
  const row = {...first, messageblock:'<b>fixture only</b>', configuration:'EXCLUDED'};
  const local = v4.parseImport(JSON.stringify({value:[row, row], '@odata.nextLink':'https://example.invalid/next'}));
  assert.equal(local.recordCount, 1);
  assert.equal(local.duplicateCount, 1);
  assert.equal(local.groups[0].complete, false);
  assert.equal(v4.escapeHtml(local.groups[0].executions[0].messageBlock), '&lt;b&gt;fixture only&lt;/b&gt;');
  assert.ok(!v4.exportCsv(local.groups).includes('fixture only'));
  assert.ok(!JSON.stringify(v4.exportEnvelope(local.groups)).includes('EXCLUDED'));
});
