// MODULE: core.js
/** Domain, normalisation, deterministic correlation, and safe exports.
 * No browser dependencies. Native timing/depth is evidence, not a parent ID.
 */
const SCHEMA_VERSION = 1;
const GRAPH_VERSION = 'evidence-graph/4.0';
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_RECORDS = 5000;
const guidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function traceGuid(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim().toLowerCase().replace(/^\{(.+)\}$/, '$1');
  return guidPattern.test(id) && id !== '00000000-0000-0000-0000-000000000000' ? id : null;
}
function isGuid(value) { return traceGuid(value) !== null; }
function stableId(text) {
  let n = 2166136261;
  for (const c of String(text)) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return (n >>> 0).toString(16).padStart(8, '0');
}
function escapeHtml(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function shortId(value) { return value ? String(value).slice(0, 8) + '…' : 'Not captured'; }
function formatDuration(ms) {
  if (!Number.isFinite(ms)) return 'Unknown';
  return ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)} s` : `${Math.round(ms)} ms`;
}
function timeLabel(value, seconds = true) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Unknown time';
  return new Date(value).toLocaleTimeString('en-GB', {timeZone:'UTC', hour:'2-digit', minute:'2-digit', ...(seconds ? {second:'2-digit'} : {})});
}
function utcLabel(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not captured';
  return new Date(value).toISOString().replace('T', ' ').replace('Z', ' UTC');
}
function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a-b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length-1, Math.max(0, Math.ceil(p*sorted.length)-1))];
}
function intervalUnion(intervals) {
  const items = intervals.filter(([s,e]) => Number.isFinite(s) && Number.isFinite(e) && e>=s).sort((a,b)=>a[0]-b[0]);
  let total=0, start=null, end=null;
  for (const [s,e] of items) {
    if (start===null) { start=s; end=e; }
    else if (s<=end) end=Math.max(end,e);
    else { total+=end-start; start=s; end=e; }
  }
  return start===null ? 0 : total+end-start;
}
function observedInterval(executions) {
  const valid = executions.filter(x=>Number.isFinite(x.startMs) && Number.isFinite(x.durationMs) && x.durationMs >= 0);
  if (!valid.length) return {startMs:null,endMs:null,durationMs:null};
  const startMs=Math.min(...valid.map(x=>x.startMs));
  const endMs=Math.max(...valid.map(x=>x.startMs+x.durationMs));
  return {startMs,endMs,durationMs:endMs-startMs};
}
function payloadText(execution, access='full') {
  return access === 'metadata' || execution.payloadState === 'restricted' ? null : execution.messageBlock;
}
// In particular, do not let Date.parse coerce local times or impossible dates.
function nativeInstant(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || value.slice(11,13) === '24') return null;
  if (new Date(value.slice(0,10)).toISOString().slice(0,10) !== value.slice(0,10)) return null;
  return time;
}
function nativeRecord(raw, envId, index=0) {
  const label='Record '+(index+1);
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) throw new Error(label+' is not an object.');
  const typeName = typeof raw.typename === 'string' && raw.typename.trim() || null;
  const id = traceGuid(raw.plugintracelogid);
  if (!typeName && !id) throw new Error(label+' has no plug-in type or valid trace-log ID.');
  const startMs = nativeInstant(raw.performanceexecutionstarttime);
  const duration = raw.performanceexecutionduration;
  const durationMs = Number.isFinite(duration) && duration >= 0 ? duration : null;
  const exception = typeof raw.exceptiondetails === 'string' ? raw.exceptiondetails.slice(0,100000) : null;
  const hasException = exception !== null ? true : typeof raw.hasexception === 'boolean'
    ? raw.hasexception : raw.hasexception === null || raw.exceptiondetails === undefined ? null : false;
  const messageBlock = typeof raw.messageblock==='string' ? raw.messageblock.slice(0,100000) : null;
  const warnings = [];
  if (!id) warnings.push('Missing or invalid trace ID. This row has a local identifier only.');
  if (startMs===null) warnings.push('Missing or invalid execution start time');
  if (durationMs===null) warnings.push('Missing or invalid duration');
  if (messageBlock?.length>=10000) warnings.push('Trace text may be truncated');
  return {
    // Index distinguishes identical, keyless records. Never interpolate an untrusted ID into DOM selectors.
    id:id || 'import-'+index+'-'+stableId([typeName,startMs,durationMs].join('|')), localId:!id, envId,
    organizationId:traceGuid(raw.organizationid), correlationId:traceGuid(raw.correlationid),
    requestId:traceGuid(raw.requestid), stepId:traceGuid(raw.pluginstepid),
    name:typeName?.split('.').at(-1) || 'Unknown plug-in', typeName:typeName || 'Unknown plug-in',
    message:typeof raw.messagename==='string' && raw.messagename || 'Unknown',
    entity:typeof raw.primaryentity==='string' && raw.primaryentity || 'Unknown',
    depth:Number.isInteger(raw.depth) && raw.depth>=1 ? raw.depth : null,
    mode:raw.mode===1 ? 'async' : raw.mode===0 ? 'sync' : 'unknown',
    operationType:raw.operationtype===2 ? 'Workflow activity' : raw.operationtype===1 ? 'Plug-in' : 'Unknown',
    stage:null, stageSource:'not-captured', version:null, rank:null,
    startMs, durationMs, startedAt:startMs===null ? null : new Date(startMs).toISOString(),
    // The engine needs the original fractional digits, even when the display is normalized to UTC.
    sourceStart:startMs===null ? null : raw.performanceexecutionstarttime,
    createdAt:nativeInstant(raw.createdon)===null ? null : raw.createdon,
    status:hasException===true ? 'exception' : 'unknown', exception, hasException, evidenceUnknown:hasException===null,
    messageBlock, payloadState:messageBlock===null ? 'unavailable' : 'available',
    parentExecutionId:null, parentEvidence:null, spans:[], events:[], source:'native',
    synthetic:false, warnings
  };
}

function traceOrder(a,b) {
  return (a.startMs??Infinity)-(b.startMs??Infinity) ||
    (a.startMs!=null && (a.depth??Infinity)-(b.depth??Infinity)) ||
    (nativeInstant(a.createdAt)??Infinity)-(nativeInstant(b.createdAt)??Infinity) ||
    a.id.localeCompare(b.id);
}
function executionStatus(items) {
  return items.some(x=>x.status==='exception') ? 'exception' :
    items.every(x=>x.status==='completed') ? 'completed' : 'unknown';
}
function traceIdentity(value, synthetic) {
  // Only bundled fixtures may use short human-readable IDs such as "R1".
  return traceGuid(value) || (synthetic && typeof value==='string' &&
    /^[a-z0-9_-]{1,80}$/i.test(value) && !guidPattern.test(value) ? value : null);
}
function groupExecutions(executions, options={}) {
  const groups=new Map(), seen=new Set();
  for (const ex of executions) {
    const synthetic = !options.live && (options.synthetic ??
      (ex.synthetic!==false && DEMO_ENVIRONMENTS.some(env=>env.id===ex.envId)));
    const org=traceGuid(ex.organizationId);
    const scope=ex.envId+(org ? ':'+org : '');
    const sourceKey=scope+':'+(traceGuid(ex.id)||ex.id);
    if (seen.has(sourceKey)) continue;
    seen.add(sourceKey);
    const correlationId=traceIdentity(ex.correlationId,synthetic);
    const key=scope+':'+(correlationId || 'unresolved-'+ex.id);
    if (!groups.has(key)) groups.set(key, {
      id:key, envId:ex.envId, organizationId:org, correlationId, executions:[],
      coverage:options.coverage||'unknown', live:options.live===true, synthetic,
      complete:options.complete ?? (options.coverage!=='partial'),
      uncertaintyMs:options.uncertaintyMs, title:null, scenario:null
    });
    const group=groups.get(key);
    group.synthetic=group.synthetic && synthetic;
    if (ex.localId) group.complete=false;
    group.executions.push(ex);
  }
  for (const group of groups.values()) {
    const items=group.executions.sort(traceOrder);
    Object.assign(group, observedInterval(items));
    const root=items.find(x=>x.depth===1) || items[0];
    group.title=root.message+' '+root.entity;
    group.status=executionStatus(items);
    group.maxDepth=Math.max(0,...items.map(x=>x.depth||0));
    group.hasAsync=items.some(x=>x.mode==='async');
    group.exceptionCount=items.filter(x=>x.status==='exception').length;
    group.unknownExceptionCount=items.filter(x=>x.hasException===null).length;
    group.source=items.some(x=>x.source==='enhanced') ? 'enhanced' : 'native';
  }
  return [...groups.values()].sort((a,b)=>(b.startMs??0)-(a.startMs??0)||a.id.localeCompare(b.id));
}

// Project the original StudioEngine analysis into the v3 request / execution tree.
// Temporary GUIDs are private to this invocation, never displayed, searched or exported.
function analyzeNativeCalls(group, executions, options) {
  const synthetic = !group.live && !group.imported && (group.synthetic ??
    (DEMO_ENVIRONMENTS.some(env=>env.id===group.envId) && executions.every(ex=>ex.synthetic!==false)));
  const complete = options.complete!==false && (group.complete ?? group.coverage!=='partial') &&
    !executions.some(ex=>ex.localId);
  const calibration = options.uncertaintyMs !== undefined ? options.uncertaintyMs : group.uncertaintyMs;
  const uncertaintyMs = options.infer===false || group.imported ? null :
    calibration !== undefined ? calibration : synthetic ? 1 : null;
  const correlation = traceIdentity(group.correlationId,synthetic);
  const aliases = new Map(), reverse = new Map();
  function alias(value) {
    if (value == null) return null;
    if (!aliases.has(value)) {
      const temp='00000000-0000-4000-8000-'+String(aliases.size+1).padStart(12,'0');
      aliases.set(value,temp);
      reverse.set(temp,value);
    }
    return aliases.get(value);
  }
  const rows=executions.map(ex=>{
    if ((ex.envId && group.envId && ex.envId!==group.envId) ||
        (traceGuid(ex.organizationId)!==traceGuid(group.organizationId)) ||
        (ex.correlationId!==undefined && traceIdentity(ex.correlationId,synthetic)!==correlation)) {
      throw new Error('An investigation cannot cross organizations or correlation IDs.');
    }
    const preciseStart=Number.isFinite(ex.startMs) ? new Date(ex.startMs).toISOString() : null;
    return {
      plugintracelogid:alias(ex.id), correlationid:alias(correlation),
      requestid:alias(traceIdentity(ex.requestId,synthetic)), depth:ex.depth,
      mode:ex.mode==='sync'?0:ex.mode==='async'?1:null, createdon:ex.createdAt,
      performanceexecutionstarttime:ex.sourceStart===undefined ? preciseStart : ex.sourceStart,
      performanceexecutionduration:ex.durationMs,
      hasexception:ex.hasException!==undefined ? ex.hasException : ex.status==='exception' ? true : ex.status==='completed' ? false : null
    };
  });
  const {relations,metrics}=globalThis.StudioEngine.analyze(rows,{complete,uncertaintyMs});
  const byExecution=new Map();
  for (const [id,link] of Object.entries(relations)) {
    byExecution.set(reverse.get(id), {
      kind:link.kind, reason:link.reason, parentId:reverse.get(link.parentId)??null,
      candidates:link.candidates.map(temp=>reverse.get(temp))
    });
  }
  return {byExecution,metrics,synthetic,complete,uncertaintyMs};
}

function unresolvedOperation(op,kind,reason,candidates=[]) {
  Object.assign(op,{parentId:null,evidence:'unresolved',reasonKind:kind,reason,candidates:candidates.slice(0,20)});
}
function assignCaller(op,analysis,byId,opFor,options) {
  const members=op.executions;
  const claims=[...new Set(members.filter(e=>e.parentExecutionId &&
    (e.source==='enhanced' || e.source==='instrumentation' || e.parentEvidence==='explicit'))
    .map(e=>traceGuid(e.parentExecutionId)||e.parentExecutionId))];
  if (op.conflict) return unresolvedOperation(op,'conflict','The request ID has incompatible operation contexts.');
  if (claims.length>1) return unresolvedOperation(op,'conflict','The reported parent IDs disagree.',claims.filter(id=>byId.has(id)));
  if (claims.length===1) {
    const parent=byId.get(claims[0]);
    if (!parent) return unresolvedOperation(op,'missing','The reported parent is outside the available correlation.');
    if (opFor.get(parent.id)===op) return unresolvedOperation(op,'cycle','A request cannot be its own caller.');
    Object.assign(op,{parentId:parent.id,evidence:'explicit',reasonKind:'explicit',
      reason:'Instrumentation reports this parent execution ID in the same correlation.'});
    return;
  }
  // A single good interval must never override a sibling with missing or conflicting evidence.
  const links=members.map(e=>analysis.byExecution.get(e.id));
  const first=links[0];
  const candidates=[...new Set(links.flatMap(link=>link.candidates))];
  if (links.every(link=>link.kind==='top')) {
    Object.assign(op,{evidence:'root',reasonKind:'top',reason:first.reason});
  } else if (links.every(link=>link.kind==='inferred' && link.parentId===first.parentId)) {
    Object.assign(op,{parentId:first.parentId,evidence:'inferred',reasonKind:'inferred',
      reason:members.length===1 ? first.reason :
        'All '+members.length+' executions support the same possible caller. '+first.reason,candidates});
  } else if (options.infer===false && candidates.length) {
    unresolvedOperation(op,'uncertain','Timing-based caller inference is disabled in preferences.');
  } else if (links.every(link=>link.kind===first.kind) && first.kind!=='inferred') {
    unresolvedOperation(op,first.kind,first.reason,candidates);
  } else if (candidates.length>1) {
    unresolvedOperation(op,'ambiguous','The executions do not identify one compatible caller for the entire request.',candidates);
  } else {
    unresolvedOperation(op,'uncertain','At least one execution lacks enough evidence to infer a caller for this request.',candidates);
  }
}

function rejectCyclicCalls(operations,opFor) {
  // A request has at most one caller. Reject every edge in a loop, preserving unrelated branches.
  const checked=new Set();
  for (const start of operations) {
    if (checked.has(start)) continue;
    const path=[],positions=new Map();
    let current=start;
    while(current && !checked.has(current)) {
      if (positions.has(current)) {
        for (const member of path.slice(positions.get(current))) {
          unresolvedOperation(member,'cycle','The reported relationships form a cycle. This caller was rejected.');
        }
        break;
      }
      positions.set(current,path.length);
      path.push(current);
      current=opFor.get(current.parentId);
    }
    for(const op of path) checked.add(op);
  }
}

function graphRows(operations) {
  const roots=[],children=new Map();
  for(const op of operations) {
    if (!op.parentId) roots.push(op);
    else {
      if(!children.has(op.parentId)) children.set(op.parentId,[]);
      children.get(op.parentId).push(op);
    }
  }
  // Iterative depth-first traversal also works for deeply nested imported data.
  const rows=[],pending=roots.reverse().map(op=>({value:op,kind:'operation',level:0}));
  while(pending.length) {
    const {value,kind,level,owner}=pending.pop();
    if(kind==='operation') {
      rows.push({...value,kind,level});
      for(let i=value.executions.length-1;i>=0;i--) {
        pending.push({value:value.executions[i],kind:'execution',level:level+1,owner:value});
      }
    } else if(kind==='execution') {
      rows.push({...value,kind,level,evidence:owner.evidence,reasonKind:owner.reasonKind,operationId:owner.id});
      const nested=(children.get(value.id)||[]).map(op=>({value:op,kind:'operation',level:level+1}));
      for(const span of value.spans||[]) nested.push({value:span,kind:'dependency',level:level+1,owner:value});
      nested.sort((a,b)=>(a.value.startMs??Infinity)-(b.value.startMs??Infinity));
      for(let i=nested.length-1;i>=0;i--) pending.push(nested[i]);
    } else rows.push({...value,kind,level,executionId:owner.id,evidence:'explicit'});
  }
  return rows;
}

function correlate(group, options={}) {
  const byId=new Map();
  for (const ex of group.executions) {
    const key=traceGuid(ex.id)||ex.id;
    if (!byId.has(key)) byId.set(key,ex);
  }
  const executions=[...byId.values()].sort(traceOrder);
  const analysis=analyzeNativeCalls(group,executions,options);
  const requests=new Map(),operations=[],opFor=new Map();
  for (const ex of executions) {
    const requestId=traceIdentity(ex.requestId,analysis.synthetic);
    const key=requestId || 'unresolved-'+ex.id;
    const context=JSON.stringify([ex.message,ex.entity,ex.mode,ex.depth]);
    if(!requests.has(key)) requests.set(key,new Map());
    const contexts=requests.get(key);
    if(!contexts.has(context)) {
      const op={id:'op:'+key+(contexts.size?':'+(contexts.size+1):''),requestId,
        message:ex.message,entity:ex.entity,mode:ex.mode,depth:ex.depth,executions:[],
        parentId:null,candidates:[],conflict:false};
      contexts.set(context,op);
      operations.push(op);
    }
    const op=contexts.get(context);
    op.executions.push(ex);
    opFor.set(ex.id,op);
  }
  for (const contexts of requests.values()) {
    for (const op of contexts.values()) {
      op.conflict=contexts.size>1;
      Object.assign(op,observedInterval(op.executions));
      op.status=executionStatus(op.executions);
      assignCaller(op,analysis,byId,opFor,options);
    }
  }
  rejectCyclicCalls(operations,opFor);
  const rows=graphRows(operations);
  const edges=operations.filter(op=>op.parentId).map(op=>({
    from:op.parentId,to:op.id,type:op.mode==='async'?'spawned_async':'calls',evidence:op.evidence,reason:op.reason
  }));
  return {version:GRAPH_VERSION,operations,rows,edges,metrics:analysis.metrics,complete:analysis.complete,
    uncertaintyMs:analysis.uncertaintyMs,unresolved:operations.filter(x=>x.evidence==='unresolved').length,
    inferred:operations.filter(x=>x.evidence==='inferred').length};
}


/** Every execution-level predicate must hold on the same source row.
 * Returning originals lets the UI highlight matches without rebuilding a narrower graph.
 */
function matchingExecutions(group, filters={}, anchorMs) {
  if(filters.envId && group.envId!==filters.envId) return [];
  if(filters.coverage && filters.coverage!=='all' && group.coverage!==filters.coverage) return [];
  const query=String(filters.query||'').toLowerCase().trim();
  const typedId=traceGuid(query);
  const terms=query ? query.split(/\s+/) : [];
  const rowFields=['status','mode','message','source','entity','version','stepId','typeName']
    .filter(field=>filters[field] && filters[field]!=='all');
  const hours=Number(filters.window);
  const bound=!typedId && Number.isFinite(hours) && hours>0 && Number.isFinite(anchorMs);
  const minDepth=Number(filters.minDepth)||0, minDuration=Number(filters.minDuration)||0;
  const metadata=filters.access==='metadata';
  // Avoid matching an operation name from the root while matching another row's attributes.
  const customTitle=query && !group.executions.some(e=>group.title===e.message+' '+e.entity) ? group.title : null;
  const shared=terms.length ? [group.correlationId,customTitle,group.scenario,group.workload,
    metadata?null:group.customer,metadata?null:group.businessReference].join(' ').toLowerCase() : '';
  const remaining=terms.filter(term=>!shared.includes(term));
  return group.executions.filter(ex=>{
    if(rowFields.some(field=>ex[field]!==filters[field])) return false;
    if(minDepth>0 && !(ex.depth>=minDepth)) return false;
    if(minDuration>0 && !(ex.durationMs>=minDuration)) return false;
    if(bound) {
      const stamp=ex.startMs??nativeInstant(ex.createdAt);
      if(!Number.isFinite(stamp) || stamp<anchorMs-hours*3600000 || stamp>anchorMs) return false;
    }
    const restricted=metadata || ex.payloadState==='restricted';
    const fields=[ex.name,ex.typeName,ex.requestId,ex.id,ex.stepId,ex.message,ex.entity,ex.version];
    if(!restricted) fields.push(ex.recordId,ex.initiatingUser,ex.initiatingUserId,ex.exception);
    if(typedId) return traceGuid(group.correlationId)===typedId || fields.some(item=>traceGuid(item)===typedId);
    if(!remaining.length) return true;
    const haystack=fields.join(' ').toLowerCase();
    return remaining.every(term=>haystack.includes(term));
  });
}
function matchesGroup(group, filters, anchorMs) {
  return matchingExecutions(group,filters,anchorMs).length>0;
}

function parseImport(text,envId='local-import') {
  if(typeof text!=='string' || new TextEncoder().encode(text).length>MAX_IMPORT_BYTES) {
    throw new Error('The file exceeds the 5 MB prototype limit. Export a smaller time range.');
  }
  let data;
  try { data=JSON.parse(text.replace(/^\uFEFF/,'')); }
  catch { throw new Error('This file is not valid JSON. Choose a Dataverse OData response or Studio export.'); }
  if(data===null||typeof data!=='object') throw new Error('Expected a record array, an OData response, or a Studio export.');
  const rows=Array.isArray(data)?data:Array.isArray(data.value)?data.value:Array.isArray(data.records)?data.records:null;
  if(!rows) throw new Error('Expected an array, an OData { value: [...] } response, or a Studio { records: [...] } export.');
  if(!rows.length) throw new Error('The file contains no trace records.');
  if(rows.length>MAX_IMPORT_RECORDS) throw new Error('The file contains more than 5,000 records. Import a smaller batch.');
  const warnings=[],normalised=[];
  rows.forEach((row,i)=>{
    try {
      // Ignore imported graphs, relationship claims, HTML and configuration fields.
      const item=nativeRecord(row,envId,i);
      if(item.localId) warnings.push('Record '+(i+1)+' has no valid trace-log ID. Retained separately with a local ID.');
      normalised.push(item);
    } catch(error) { warnings.push(error.message); }
  });
  if(!normalised.length) throw new Error(warnings[0]||'No valid trace records were found.');
  if(data['@odata.nextLink'] || data.complete===false) warnings.push('The source reports an incomplete read. Additional pages may be missing.');
  const groups=groupExecutions(normalised,{coverage:warnings.length?'partial':'unknown',complete:!warnings.length});
  for(const group of groups) {
    group.imported=true;
    if(warnings.length) group.importWarnings=warnings;
  }
  const recordCount=groups.reduce((n,g)=>n+g.executions.length,0);
  return {groups,recordCount,warnings,duplicateCount:normalised.length-recordCount};
}
function safeNativeExport(ex,access='full') {
  const restricted=access==='metadata' || ex.payloadState==='restricted';
  return {
    plugintracelogid:ex.localId?null:ex.id, correlationid:ex.correlationId, requestid:ex.requestId,
    organizationid:ex.organizationId??null, typename:ex.typeName, messagename:ex.message, primaryentity:ex.entity,
    depth:ex.depth, mode:ex.mode==='sync'?0:ex.mode==='async'?1:null,
    operationtype:ex.operationType==='Workflow activity'?2:ex.operationType==='Plug-in'?1:null,
    pluginstepid:ex.stepId, performanceexecutionstarttime:ex.sourceStart??ex.startedAt,
    performanceexecutionduration:ex.durationMs, createdon:ex.createdAt,
    hasexception:ex.hasException!==undefined ? ex.hasException : ex.status==='exception',
    messageblock:payloadText(ex,access), exceptiondetails:restricted?null:ex.exception
  };
}
function exportEnvelope(groups,access='full',infer=true) {
  return {
    schemaVersion:SCHEMA_VERSION, application:'Dataverse Studio prototype', exportedAt:new Date().toISOString(),
    notice:'Local diagnostic export. No secure configuration or business inputs are included. Protect trace text as potentially sensitive data.',
    access, complete:groups.every(g=>g.complete!==false),
    records:groups.flatMap(g=>g.executions.map(x=>safeNativeExport(x,access))),
    investigations:groups.map(g=>{
      const graph=correlate(g,{infer});
      const operations=graph.operations.map(op=>({
        id:op.id, requestId:op.requestId, message:op.message, entity:op.entity, depth:op.depth,
        mode:op.mode, parentId:op.parentId, evidence:op.evidence, reasonKind:op.reasonKind,
        reason:op.reason, candidates:op.candidates, startMs:op.startMs, durationMs:op.durationMs,
        executionIds:op.executions.map(e=>e.id)
      }));
      return {environmentId:g.envId,correlationId:g.correlationId,coverage:g.coverage,
        graph:{version:graph.version,operations,edges:graph.edges,unresolved:graph.unresolved,inferred:graph.inferred}};
    })
  };
}
function csvCell(value) {
  let text=String(value??'');
  if(/^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(text))text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
function exportCsv(groups) {
  const header=['Environment','Correlation ID','Trace log ID','Request ID','Plugin','Message','Entity','Depth','Mode','Started UTC','Duration ms','Observed outcome'];
  return [header,...groups.flatMap(g=>g.executions.map(e=>[e.envId,e.correlationId,e.id,e.requestId,e.typeName,e.message,e.entity,e.depth,e.mode,e.startedAt,e.durationMs,e.status]))].map(row=>row.map(csvCell).join(',')).join('\r\n');
}

// MODULE: data.js

const DEMO_NOW = Date.parse('2026-12-29T10:42:00.000Z');
const DEMO_ENVIRONMENTS = [
  {id:'contoso-prod', name:'Contoso', subtitle:'Production', url:'contoso.crm4.dynamics.com', region:'Europe', kind:'production', logging:'All', role:'Demo administrator', color:'teal',tenantId:'contoso',tenantName:'Contoso Retail',retention:'14-day synthetic archive'},
  {id:'contoso-sandbox', name:'Contoso', subtitle:'Sandbox', url:'contoso-sandbox.crm4.dynamics.com', region:'Europe', kind:'sandbox', logging:'Exceptions', role:'Demo administrator', color:'violet',tenantId:'contoso',tenantName:'Contoso Retail',retention:'14-day synthetic archive'},
  {id:'contoso-uat', name:'Contoso', subtitle:'UAT', url:'contoso-uat.crm4.dynamics.com', region:'Europe', kind:'sandbox', logging:'All', role:'Demo developer', color:'blue',tenantId:'contoso',tenantName:'Contoso Retail',retention:'14-day synthetic archive'},
  {id:'fabrikam-prod', name:'Fabrikam', subtitle:'Production', url:'fabrikam.crm.dynamics.com', region:'United States', kind:'production', logging:'All', role:'Demo administrator', color:'violet',tenantId:'fabrikam',tenantName:'Fabrikam Manufacturing',retention:'14-day synthetic archive'},
  {id:'fabrikam-dev', name:'Fabrikam', subtitle:'Development', url:'fabrikam-dev.crm.dynamics.com', region:'United States', kind:'development', logging:'All', role:'Demo developer', color:'blue',tenantId:'fabrikam',tenantName:'Fabrikam Manufacturing',retention:'14-day synthetic archive'},
  {id:'northwind-prod', name:'Northwind', subtitle:'Service operations', url:'northwind.crm11.dynamics.com', region:'United Kingdom', kind:'production', logging:'All', role:'Demo analyst', color:'teal',tenantId:'northwind',tenantName:'Northwind Services',retention:'14-day synthetic archive'},
  {id:'adventureworks-int', name:'Adventure Works', subtitle:'Integration', url:'adventureworks-int.crm4.dynamics.com', region:'Europe', kind:'sandbox', logging:'All', role:'Demo developer', color:'blue',tenantId:'adventureworks',tenantName:'Adventure Works',retention:'14-day synthetic archive'}
];
