'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const engine = require('../src/engine.js');

// Evaluate the same classic scripts the standalone build uses, without a DOM.
const sandbox = vm.createContext({StudioEngine:engine, TextEncoder});
for (const file of ['core.js','data.js']) {
  vm.runInContext(readFileSync(join(__dirname,'../src',file),'utf8'), sandbox, {filename:file});
}
const {demoExecution, nativeRecord, groupExecutions, correlate, parseImport, exportEnvelope,
  exportCsv, csvCell, escapeHtml, matchingExecutions, matchesGroup, createDemoData} = sandbox;

const now = Date.parse('2026-12-29T10:42:00.000Z');
const zero = '00000000-0000-0000-0000-000000000000';
const stockRows = engine.demo('uat', now).filter(r=>r.demoTitle==='Stock reservation');
const normalized = () => stockRows.map((r,i)=>nativeRecord(r,'sandbox',i));
const group = (items, options) => groupExecutions(items,options)[0];
const byDepth = (graph,n) => graph.operations.find(op=>op.depth===n);
const active = (items, filters={}) => matchingExecutions(group(items),filters,now);
const sample = (seed,fields={}) => demoExecution(seed,now-1000+seed*10,{
  id:'step-'+seed, requestId:'req-'+seed, correlationId:'case-one',
  durationMs:250-seed*20, depth:seed, source:'native', ...fields
});

test('the original engine analyzes every execution and exposes only the original identities', () => {
  const executions=[sample(1),sample(2),sample(3)];
  const g=group(executions);
  let calls=0;
  sandbox.StudioEngine={analyze(rows,options){
    calls++;
    assert.equal(rows.length,3);
    assert.ok(rows.every(r=>sandbox.isGuid(r.plugintracelogid)));
    assert.equal(options.uncertaintyMs,1);
    return engine.analyze(rows,options);
  }};
  let graph;
  try { graph=correlate(g); }
  finally { sandbox.StudioEngine=engine; }
  assert.equal(calls,1);
  assert.equal(graph.inferred,2);
  assert.equal(byDepth(graph,2).parentId,'step-1');
  assert.equal(byDepth(graph,3).parentId,'step-2');
  assert.equal(byDepth(graph,3).reasonKind,'inferred');
  assert.equal(graph.rows.at(-1).id,'step-3');
  assert.equal(graph.rows.at(-1).level,5);
  assert.equal(graph.metrics.requests,3);
  assert.equal(correlate(g,{infer:false}).inferred,0);
});

test('stock case uses distinct request and trace identities, with a 225 ms observed window', () => {
  const g=group(normalized(),{synthetic:true});
  const graph=correlate(g);
  assert.equal(g.durationMs,225);
  assert.equal(g.exceptionCount,3);
  assert.equal(graph.metrics.longestMs,200);
  assert.equal(graph.operations.length,3);
  assert.equal(graph.operations[0].executions.length,2);
  assert.equal(graph.edges.length,2);
  const work=graph.rows.filter(row=>row.kind==='execution');
  assert.equal(work.length,4);
  assert.equal(work.at(-1).name,'ValidateAllocation');
  assert.equal(work.at(-1).reasonKind,'inferred');
  assert.equal(byDepth(graph,2).parentId,work[1].id);
  assert.equal(byDepth(graph,3).parentId,work[2].id);
  assert.deepEqual(correlate({...g,executions:[...g.executions].reverse()}).edges,graph.edges);
});

test('caller inference is off for live reads, imported files and incomplete pages', () => {
  const live=group(normalized(),{live:true,complete:true});
  assert.equal(correlate(live).inferred,0);
  assert.equal(correlate({...live,uncertaintyMs:1}).inferred,2);
  const partial=correlate({...live,uncertaintyMs:1,complete:false});
  assert.ok(partial.operations.every(op=>op.reasonKind==='partial' && !op.parentId));
  const imported=parseImport(JSON.stringify({value:stockRows})).groups[0];
  assert.equal(correlate(imported,{uncertaintyMs:1}).inferred,0);
  const later=parseImport(JSON.stringify({'@odata.nextLink':'https://example.invalid/next',value:stockRows}));
  assert.equal(later.groups[0].complete,false);
  assert.equal(later.groups[0].coverage,'partial');
  assert.equal(correlate(later.groups[0]).operations[0].reasonKind,'partial');
});

test('all child executions must support the same caller and conflicts cannot add edges', () => {
  const parent=sample(1), first=sample(2), second=sample(3,{requestId:'req-2',depth:2});
  const one=correlate(group([parent,first,second]));
  assert.equal(one.inferred,1);
  assert.equal(byDepth(one,2).executions.length,2);
  for(const change of [{durationMs:null},{startMs:null},{durationMs:0},{startMs:parent.startMs+2}]) {
    const op=byDepth(correlate(group([parent,first,{...second,...change}])),2);
    assert.equal(op.parentId,null);
    assert.equal(op.reasonKind,'uncertain');
  }
  const other=sample(6,{depth:1,startMs:parent.startMs+2,durationMs:300});
  const ambiguous=byDepth(correlate(group([parent,first,other])),2);
  assert.equal(ambiguous.reasonKind,'ambiguous');
  assert.equal(ambiguous.candidates.length,2);
  assert.equal(ambiguous.parentId,null);
  const conflict=correlate(group([parent,first,{...second,message:'Create'}]));
  assert.equal(conflict.operations.length,3);
  assert.equal(conflict.metrics.requests,2);
  assert.equal(conflict.operations.filter(op=>op.reasonKind==='conflict').length,2);
  assert.equal(conflict.edges.length,0);
});

test('explicit async edges and child dependency spans survive the timing preference', () => {
  const a=sample(1,{source:'enhanced',spans:[{id:'d',startMs:now-975,durationMs:8}]}),
    b=sample(2,{source:'enhanced',parentExecutionId:a.id,mode:'async',startMs:now});
  const graph=correlate(group([a,b]),{infer:false});
  assert.equal(graph.edges.length,1);
  assert.equal(graph.edges[0].type,'spawned_async');
  assert.equal(graph.edges[0].evidence,'explicit');
  assert.equal(graph.rows.find(r=>r.kind==='dependency').executionId,a.id);
  assert.equal(byDepth(correlate(group([a,{...b,parentExecutionId:null}])),2).reasonKind,'async');
  assert.equal(byDepth(correlate(group([b])),2).reasonKind,'missing');
});

test('reject every edge participating in self-links, cycles or conflicting reported identities', () => {
  const claim=(seed,parent)=>sample(seed,{source:'enhanced',parentExecutionId:'step-'+parent});
  const cycle=correlate(group([claim(1,2),claim(2,3),claim(3,1),claim(4,1)]));
  assert.equal(cycle.operations.filter(op=>op.reasonKind==='cycle').length,3);
  assert.equal(cycle.rows.filter(r=>r.kind==='execution').length,4);
  assert.equal(cycle.edges.length,1);
  assert.equal(cycle.edges[0].from,'step-1');
  assert.equal(correlate(group([claim(1,1)])).operations[0].reasonKind,'cycle');
  const conflict=correlate(group([claim(2,1),{...claim(3,4),depth:2,requestId:'req-2'}]));
  assert.equal(conflict.operations[0].reasonKind,'conflict');
  assert.equal(conflict.edges.length,0);
});

test('missing timing stays unknown, zero stays a point and precision is not invented', () => {
  const raw=stockRows[0];
  const zeroDuration=nativeRecord({...raw,performanceexecutionduration:0},'sandbox');
  assert.equal(group([zeroDuration]).durationMs,0);
  const missing=nativeRecord({...raw,performanceexecutionstarttime:null},'sandbox');
  assert.equal(missing.startMs,null);
  assert.equal(group([missing]).durationMs,null);
  assert.equal(correlate(group([missing])).metrics.longestMs,raw.performanceexecutionduration);
  for(const bad of ['2026-02-30T00:00:00Z','2026-01-01T10:00:00','not a time']) {
    assert.equal(nativeRecord({...raw,performanceexecutionstarttime:bad},'sandbox').startMs,null);
  }
  assert.equal(nativeRecord({...raw,performanceexecutionduration:-1},'sandbox').durationMs,null);
  const coarse=stockRows.map((r,i)=>nativeRecord({...r,
    performanceexecutionstarttime:r.performanceexecutionstarttime.replace(/\.\d+Z$/,'Z')},'sandbox',i));
  assert.equal(correlate(group(coarse,{uncertaintyMs:1})).inferred,0);
});

test('live exception presence does not require loading a body or imply transaction success', () => {
  const {exceptiondetails, messageblock, ...summary}=stockRows[0];
  const present=nativeRecord({...summary,hasexception:true},'sandbox');
  assert.equal(present.status,'exception');
  assert.equal(present.exception,null);
  assert.equal(present.messageBlock,null);
  assert.equal(nativeRecord({...summary,hasexception:null,exceptiondetails:''},'sandbox').status,'exception');
  const unknown=nativeRecord({...summary,hasexception:null},'sandbox');
  assert.equal(unknown.evidenceUnknown,true);
  assert.equal(correlate(group([unknown])).metrics.exceptions,null);
  const absent=nativeRecord({...summary,hasexception:false},'sandbox');
  assert.equal(absent.status,'unknown');
  assert.equal(absent.evidenceUnknown,false);
  assert.equal(correlate(group([absent])).metrics.exceptions,0);
});

test('same-row matching keeps the full group intact and hides restricted exception text', () => {
  const items=normalized();
  const single=active(items,{query:'ValidateAllocation',entity:'new_allocation',status:'exception',minDepth:'3'});
  assert.equal(single.length,1);
  assert.equal(single[0],items.find(e=>e.depth===3));
  assert.equal(active(items,{minDepth:3,minDuration:100}).length,0);
  assert.equal(active(items,{query:'ValidateAllocation RecalculateAvailability'}).length,0);
  assert.equal(active(items,{query:'ValidateAllocation',message:'Update'}).length,0);
  assert.equal(active(items,{query:'Insufficient stock',access:'metadata'}).length,0);
  assert.equal(active(items,{query:'Insufficient stock'}).length,1);
  assert.equal(active(items,{query:'{'+items[0].id.toUpperCase()+'}'}).length,1);
  assert.equal(active(items,{query:items[0].correlationId}).length,4);
  assert.equal(active(items,{envId:'another'}).length,0);
  assert.equal(matchesGroup(group(items),{query:'ValidateAllocation'},now),true);
  assert.equal(group(items).executions.length,4);
});

test('time, mode, version, status and duration must hold on one row', () => {
  const old=sample(1,{startMs:now-86400000,durationMs:100,version:'old'});
  const fresh=sample(2,{mode:'async',durationMs:10,version:'new',status:'exception'});
  const items=[old,fresh];
  assert.equal(active(items,{window:1,version:'old'}).length,0);
  assert.equal(active(items,{window:1,version:'new',status:'exception'}).length,1);
  assert.equal(active(items,{mode:'async',minDuration:'50'}).length,0);
  assert.equal(active(items,{window:1,query:'step-1'}).length,0);
  assert.equal(active(items,{window:'all',query:'step-1'}).length,1);
});

test('import deduplication is scoped by organization and isolates malformed identities', () => {
  const raw=stockRows[0];
  const payload=[raw,{...raw,plugintracelogid:'{'+raw.plugintracelogid.toUpperCase()+'}'},
    {...raw,organizationid:stockRows[1].plugintracelogid}];
  const result=parseImport('\uFEFF'+JSON.stringify({value:payload}));
  assert.equal(result.groups.length,2);
  assert.equal(result.recordCount,2);
  assert.equal(result.duplicateCount,1);
  for (const value of [null,zero,'malformed']) {
    const data=parseImport(JSON.stringify(stockRows.map(r=>({...r,correlationid:value,requestid:value}))));
    assert.equal(data.groups.length,4);
    assert.ok(data.groups.every(g=>!g.correlationId && !g.executions[0].requestId));
    assert.equal(correlate(data.groups[0]).operations[0].reasonKind,'uncorrelated');
  }
  const badId={...raw,plugintracelogid:'x"] [data-node="malformed'};
  const unknown=parseImport(JSON.stringify([badId,badId,{},null]));
  assert.equal(unknown.recordCount,2);
  assert.ok(unknown.groups[0].executions.every(e=>/^import-\d+-[a-f0-9]+$/.test(e.id)));
  assert.equal(unknown.groups[0].complete,false);
  assert.throws(()=>parseImport('{'),/valid JSON/);
  assert.throws(()=>parseImport('[]'),/no trace records/);
  assert.throws(()=>parseImport(JSON.stringify(Array(5001).fill({}))),/5,000/);
});

test('untrusted exports preserve literal text, never honor imported graph claims, and respect redaction', () => {
  const text='<img src=x onerror="alert(1)"> & other text';
  const output=parseImport(JSON.stringify({
    records:stockRows.map(r=>({...r,messageblock:text,exceptiondetails:'sensitive exception',
      parentExecutionId:stockRows[0].plugintracelogid,source:'enhanced',secureconfiguration:'never include'})),
    investigations:[{graph:{edges:[{from:'bogus'}]}}]
  }));
  assert.equal(correlate(output.groups[0]).edges.length,0);
  assert.equal(escapeHtml(text),'&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; other text');
  const full=exportEnvelope(output.groups);
  assert.equal(full.records[0].messageblock,text);
  assert.ok(!JSON.stringify(full).includes('never include'));
  const masked=JSON.stringify(exportEnvelope(output.groups,'metadata'));
  assert.ok(!masked.includes(text) && !masked.includes('sensitive exception'));
  assert.equal(parseImport(masked).groups[0].exceptionCount,4);
  for(const formula of ['=1+1',' +1','@SUM(1)','\tvalue','-1']) assert.ok(csvCell(formula).startsWith('"\''));
  assert.ok(!exportCsv(output.groups).includes('sensitive exception'));
});

test('the supplied v3 workload retains instrumented, native, ambiguous and orphan examples', () => {
  const groups=createDemoData().filter(g=>g.featured);
  const graphFor=flavour=>correlate(groups.find(g=>g.flavour===flavour));
  assert.equal(graphFor('validation').edges.filter(e=>e.evidence==='explicit').length,2);
  assert.equal(graphFor('native').inferred,1);
  assert.equal(graphFor('ambiguous').operations.at(-1).reasonKind,'ambiguous');
  assert.equal(graphFor('orphan').operations.at(-1).reasonKind,'missing');
  assert.equal(graphFor('nplusone').rows.filter(r=>r.kind==='dependency').length,24);
  assert.equal(graphFor('recursion').metrics.maxDepth,6);
});
