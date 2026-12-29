// Shared presentation rules for synthetic, imported and connected traces.
function studioSamples(){
 const samples=createDemoData();
 for(const [source,env,offset] of [['uat','contoso-uat',0],['dev','fabrikam-dev',0],['prod','contoso-prod',65]]){
  // Preserve v3's default investigation while retaining the original engine examples.
  const rows=StudioEngine.demo(source,DEMO_NOW-offset*60000);
  const items=rows.map((r,i)=>({...nativeRecord(r,env,i),stage:r.stage,rank:r.rank,stageSource:'instrumentation',sampleTitle:r.demoTitle}));
  for(const g of groupExecutions(items)){
   const title=g.executions[0].sampleTitle;
   Object.assign(g,{title,scenario:title==='Stock reservation'?'Nested stock allocation':'Diagnostic sample',uncertaintyMs:1});
   if(title==='Stock reservation')g.defaultExecution=g.executions.find(e=>e.depth===3).id;
   samples.push(g);
  }
 }
 return samples.sort((a,b)=>(b.startMs??Date.parse(b.executions[0]?.createdAt)??0)-(a.startMs??Date.parse(a.executions[0]?.createdAt)??0));
}
function p95(xs,complete=true){
 const valid=xs.filter(x=>Number.isFinite(x)&&x>=0);
 return complete&&valid.length>=20?percentile(valid,.95):null;
}
function timeSeries(groups,from,to,bucketCount=16){
 const bins=Array.from({length:bucketCount},()=>({groups:new Set(),failures:new Set(),count:0,values:[]}));
 for(const g of groups)for(const e of g.executions){
  const stamp=Number.isFinite(e.startMs)?e.startMs:Date.parse(e.createdAt);
  if(!Number.isFinite(stamp)||stamp<from||stamp>to)continue;
  const bin=bins[Math.min(bins.length-1,Math.floor((stamp-from)/Math.max(1,to-from)*bins.length))];
  if(g.correlationId)bin.groups.add(g.id);
  if(g.correlationId&&e.status==='exception')bin.failures.add(g.id);
  if(Number.isFinite(e.durationMs))bin.values.push(e.durationMs);
  bin.count++;
 }
 return bins;
}
function trendSeries(series,color,description){
 const max=Math.max(1,...series.filter(Number.isFinite));
 const marks=series.map((v,i)=>{
  if(!Number.isFinite(v))return '';
  const x=2+i*80/Math.max(1,series.length-1),y=27-v/max*22;
  const prev=series[i-1],prevY=27-prev/max*22;
  return `${Number.isFinite(prev)?`<line x1="${x-80/(series.length-1)}" y1="${prevY}" x2="${x}" y2="${y}" />`:''}<circle cx="${x}" cy="${y}" r="${v===0?0.55:1.25}" fill="currentColor" stroke="none"/>`;
 }).join('');
 if(!marks)return '';
 const label=description+' · '+series.map(v=>v==null?'—':Math.round(v)).join(', ');
 return `<svg viewBox="0 0 84 30" class="sparkline ${color}" role="img" aria-label="${h(label)}"><title>${h(label)}</title><g stroke="currentColor" stroke-width="1.7" stroke-linecap="round">${marks}</g></svg>`;
}
function metrics(s,groups=s.filtered){
 const records=groups.flatMap(g=>g.executions),durations=records.map(e=>e.durationMs).filter(Number.isFinite);
 const valid=groups.filter(g=>g.correlationId),errors=valid.filter(g=>g.exceptionCount).length;
 const times=records.map(e=>e.startMs??Date.parse(e.createdAt)).filter(Number.isFinite);
 const all=(groups!==s.filtered&&groups!==s.matched)||s.filters.window==='all'||isGuid(s.filters.query.trim())||s.live;
 const until=s.live&&!s.live.exact?s.anchorMs:all&&times.length?Math.max(...times):s.anchorMs;
 const from=s.live&&!s.live.exact?until-Number(s.live.minutes)*60000:all?(times.length?Math.min(...times):until-3600000):until-Number(s.filters.window)*3600000;
 const bins=timeSeries(groups,from,until);
 const hint=`16 equal UTC intervals from ${new Date(from).toISOString().slice(0,16)} to ${new Date(until).toISOString().slice(0,16)}`;
 const complete=measuredScope(groups);
 const unknown=records.filter(e=>e.evidenceUnknown).length;
 const pc=p95(durations,complete);
 const measures=[
  ['Correlation groups',valid.length,groups.length-valid.length?`${groups.length-valid.length} isolated row${groups.length-valid.length===1?'':'s'}`:'Distinct correlation IDs','layers',bins.map(x=>x.groups.size),'teal'],
  ['Observed executions',records.length.toLocaleString('en-US'),s.route==='explorer'?'Matching trace rows':'Within the current scope','bolt',bins.map(x=>x.count),'teal'],
  ['Groups with exceptions',errors,unknown?`${unknown} rows unclassified`:'Recorded exception details','error',bins.map(x=>x.failures.size),'red'],
  ['P95 execution duration',pc==null?'—':formatDuration(pc),!complete?'Partial result set':pc==null?'Needs 20 timed rows':`${durations.length.toLocaleString('en-US')} timed executions`,'clock',bins.map(x=>p95(x.values,complete)),'violet']
 ];
 return `<div class="metrics-grid">${measures.map(([label,value,foot,symbol,series,color])=>`<div class="metric ${color==='red'?'metric-error':''}"><div class="metric-top"><span>${label}</span>${icon(symbol,16)}</div><div class="metric-main"><strong>${value}</strong>${trendSeries(series,color,hint+' · '+label+(color==='violet'?' in milliseconds, gaps indicate fewer than 20 durations':''))}</div><div class="metric-foot">${foot}</div></div>`).join('')}</div>`;
}

function currentMatches(s,group){
 if(!group)return [];
 const settings={...s.filters,envId:s.envId,access:s.settings.access};
 if(s.live||isGuid(settings.query.trim()))settings.window='all';
 let matches=matchingExecutions(group,settings,s.anchorMs);
 if(settings.pivot)matches=matches.filter(e=>performanceKey(e)===settings.pivot);
 if(s.live&&group===s.live.expanded){
  const source=s.live.groups.find(g=>g.id===group.id);
  const ids=new Set(source?.executions.map(e=>e.id));
  matches=matches.filter(e=>ids.has(e.id));
 }
 return matches;
}
function filterResults(s){
 const matched=[],subset=[];
 for(const g of s.groups){
  if(g.envId!==s.envId)continue;
  const hits=currentMatches(s,g);
  if(!hits.length)continue;
  matched.push(g);
  subset.push({...g,executions:hits,exceptionCount:hits.filter(e=>e.status==='exception').length});
 }
 s.filtered=matched;s.matched=subset;
}
function currentExceptions(group){
 return group?.executions.filter(e=>e.status==='exception').sort((a,b)=>(b.depth||0)-(a.depth||0)||(a.startMs??Infinity)-(b.startMs??Infinity))||[];
}
function pickNode(s){
 const group=s.current;
 const matches=currentMatches(s,group);
 s.hits=new Set(matches.length&&(matches.length<group?.executions.length||s.filters.pivot||s.live?.exact&&!s.live.exact.correlationid)?matches.map(e=>e.id):[]);
 if(!s.graph){s.selectedNode=null;s.currentNode=null;return}
 if(!s.graph.rows.some(row=>row.id===s.selectedNode)){
  const selected=s.hits.size?matches[0]?.id:null;
  s.selectedNode=selected||group.defaultExecution||currentExceptions(group)[0]?.id||group.executions[0]?.id;
  s.detailTab=s.live?'context':'logs';
 }
 s.currentNode=s.graph.rows.find(r=>r.id===s.selectedNode)||null;
}
const evidenceLabels={ambiguous:'Ambiguous',missing:'Missing parent',async:'Async',partial:'Partial',uncertain:'Uncertain',uncorrelated:'Isolated',conflict:'Conflict',cycle:'Rejected cycle',explicit:'Explicit',inferred:'Inferred',top:'Top level'};
function graphTag(s,row){
 if(row.kind==='execution'&&s.hits.has(row.id))return '<span class="edge-tag hit">Match</span>';
 if(row.kind!=='operation'||row.evidence==='root')return '';
 const kind=row.reasonKind||row.evidence;
 return `<button class="edge-tag ${h(row.evidence)}" data-action="explain" data-id="${h(row.id)}" aria-label="Show ${h(kind)} relationship for ${h(row.message+' '+row.entity)}" title="${h(row.reason||kind)}">${h(evidenceLabels[kind]||'Unresolved')}</button>`;
}
function evidenceLinks(s,row,op){
 if(!op)return '';
 const ids=op.parentId||row.kind==='dependency'?[]:op.candidates||[];
 const parents=ids.map(id=>s.current.executions.find(e=>e.id===id)).filter(Boolean);
 return parents.length?`<div class="candidate-links">${parents.map(p=>button(h(p.name)+' · '+formatDuration(p.durationMs),'follow-node','arrow','secondary',`data-id="${h(p.id)}"`)).join('')}</div>`:'';
}
function changeSelection(id,tab,reveal=true){
 state.collapsed.clear();state.selectedNode=id;state.detailTab=tab;state.logQuery='';
 render();setHash();
 const row=[...document.querySelectorAll('[data-node]')].find(x=>x.dataset.node===id);
 const graph=document.getElementById('graph-scroll');
 if(row&&graph)graph.scrollTop+=row.getBoundingClientRect().top-graph.getBoundingClientRect().top-55;
 if(reveal)revealInspector();
}
function revealInspector(){
 const inspector=document.querySelector('.execution-inspector');
 if(!inspector)return;
 inspector.scrollIntoView({block:'nearest'});
 inspector.querySelector('[role=tab][aria-selected=true]')?.focus({preventScroll:true});
}
function setFocusAfterRender(old){
 if(!old?.dataset?.action||document.activeElement!==document.body)return;
 const keys=['action','id','view','tab','route','env','key'];
 const next=[...document.querySelectorAll('[data-action]')].find(el=>keys.every(k=>el.dataset[k]===old.dataset[k])&&el.className===old.className)
   ||[...document.querySelectorAll('[data-action]')].find(el=>keys.every(k=>el.dataset[k]===old.dataset[k]));
 if(next)next.focus({preventScroll:true});
}
function activateTabKey(event){
 const tab=event.target.closest?.('[role=tab]');
 if(!tab||!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return;
 const list=[...tab.closest('[role=tablist]').querySelectorAll('[role=tab]')];
 const i=event.key==='Home'?0:event.key==='End'?list.length-1:(list.indexOf(tab)+(event.key==='ArrowRight'?1:list.length-1))%list.length;
 event.preventDefault();list[i].focus();list[i].click();
}
document.addEventListener('keydown',activateTabKey);
function scopeNotice(s){
 const n=s.matched.reduce((total,g)=>total+g.executions.length,0);
 return `<span>${icon('info',13)} ${n.toLocaleString('en-US')} matching row${n===1?'':'s'} · Opening a group shows all available operations.</span><span>${s.live?h(s.live.scope):isGuid(s.filters.query.trim())?'Exact ID · all available dates':s.envId==='local-import'?'Imported file · in memory':'Synthetic archive · 15–29 Dec 2026'}</span>`;
}

function renderTiming(s){
 const group=s.current,m=s.graph.metrics;
 const durations=group.executions.map(e=>e.durationMs).filter(Number.isFinite);
 const unknown=group.executions.filter(e=>e.evidenceUnknown).length;
 const label=unknown?m.knownExceptions+' confirmed · '+unknown+' unclassified':String(m.knownExceptions);
 const sum=durations.length?formatDuration(durations.reduce((a,b)=>a+b,0)):'Unknown';
 const duration=group.durationMs;
 const observed=intervalUnion(group.executions.filter(e=>Number.isFinite(e.startMs)&&Number.isFinite(e.durationMs)).map(e=>[e.startMs,e.startMs+e.durationMs]));
 const full=s.graph.complete?'Read finished':'Partial read';
 return customDialog('Timing and coverage',`<p class="modal-description">${h(group.title)} · ${h(shortId(group.correlationId))}</p>
 <dl class="context-grid">
 ${kv('Observed window',formatDuration(m.spanMs))}${kv('Longest execution',formatDuration(m.longestMs))}
 ${kv('Cumulative duration',sum)}${kv('Time covered by executions',m.timed?formatDuration(observed):'Unknown')}
 ${kv('Uncovered time',m.timed?formatDuration(Math.max(0,duration-observed)):'Unknown')}${kv('Rows with start and duration',m.timed+' of '+m.count)}
 ${kv('Executions with exceptions',label)}${kv('Request IDs',m.requests)}
 ${kv('Retrieval',full)}${kv('Capture',group.coverage)}
 ${kv('Timing uncertainty',s.graph.uncertaintyMs==null?'Unverified · no timing inference':s.graph.uncertaintyMs+' ms per execution')}
 ${kv('Asynchronous work',group.hasAsync?'Observed':'None observed')}
 </dl><p class="inline-notice">The window runs from the earliest known start to the latest known end. The cumulative total sums recorded durations, so nested work can be counted twice. Gaps may include queue time or uncaptured work. Neither measure gives exact user latency.</p>
 <p class="field-hint">Retrieving all available rows does not establish complete capture. Short retention, logging settings and asynchronous processing can leave gaps.</p>`,button('Done','close-modal','','primary'));
}
function measuredScope(groups){
 return (!state.live||state.live.complete)&&groups.every(g=>g.complete!==false);
}
function performanceKey(row){return JSON.stringify([row.typeName,row.stepId??null,row.mode,row.message,row.entity])}
function pluginStats(groups){
 const buckets=new Map();
 for(const group of groups)for(const e of group.executions){
  const k=performanceKey(e);
  if(!buckets.has(k))buckets.set(k,{key:k,name:e.name,typeName:e.typeName,mode:e.mode,stepId:e.stepId,op:e.message+' '+e.entity,count:0,exceptions:0,missing:0,total:0,durations:[]});
  const entry=buckets.get(k);entry.count++;
  if(e.status==='exception')entry.exceptions++;
  if(e.evidenceUnknown)entry.missing++;
  if(Number.isFinite(e.durationMs)){entry.total+=e.durationMs;entry.durations.push(e.durationMs)}
 }
 const complete=measuredScope(groups);
 const stats=[...buckets.values()];
 for(const p of stats){
  p.median=complete?percentile(p.durations,.5):null;p.p95=p95(p.durations,complete);
  p.max=p.durations.length?Math.max(...p.durations):null;
 }
 const sort=state.route==='analytics'?state.reportSort||'total':'total';
 return stats.sort((a,b)=>(b[sort]??-1)-(a[sort]??-1)||b.count-a.count);
}
function sortPerformance(){
 const options=[['total','Cumulative duration'],['max','Longest execution'],['count','Most executions'],['median','Highest median'],['exceptions','Most exceptions']];
 return selectControl('report-sort',state.reportSort||'total',options,'Rank plug-ins by');
}
function pluginTable(plugins){
 const max=Math.max(1,...plugins.map(p=>p.total));
 return `<div class="data-table-wrap"><table class="data-table performance"><thead><tr><th>PLUG-IN / STEP</th><th>OPERATION</th><th>ROWS</th><th>EXCEPTIONS</th><th>MEDIAN</th><th>P95</th><th>LONGEST</th><th>CUMULATIVE</th><th></th></tr></thead><tbody>${plugins.map(p=>`<tr>
 <td><button class="plugin-link" data-action="pivot" data-key="${h(p.key)}" title="${h(p.typeName)} · ${h(p.stepId||'Unrecorded step')}"><span class="plugin-icon">${icon('code',15)}</span><span><strong>${h(p.name)}</strong><small>${h(p.typeName)}</small><small>${p.stepId?'Step '+h(shortId(p.stepId)):'Step unavailable'}</small></span></button></td>
 <td>${h(p.op)}<small>${h(p.mode)}</small></td>
 <td>${p.count}${p.count!==p.durations.length?`<small>${p.durations.length} timed</small>`:''}</td>
 <td><span class="${p.exceptions?'error-count':'muted'}">${p.exceptions}${p.missing?' known':''}</span>${p.missing?`<small>${p.missing} unclassified</small>`:''}</td>
 <td>${p.median==null?'—':formatDuration(p.median)}</td><td>${p.p95==null?'—':formatDuration(p.p95)}</td><td>${formatDuration(p.max)}</td>
 <td><div class="duration-cell"><span class="duration-meter"><i style="width:${p.total/max*100}%"></i></span><span class="mono">${p.durations.length?formatDuration(p.total):'—'}</span></div></td>
 <td>${iconButton('arrow','pivot','Find related executions',`data-key="${h(p.key)}"`)}</td></tr>`).join('')}</tbody></table></div>`;
}
function reportPivot(key){
 const ref=state.groups.flatMap(g=>g.executions).find(e=>performanceKey(e)===key);
 if(!ref)return;
 resetFilters();state.filters.window='all';state.filters.pivot=key;
 state.selectedNode=null;state.selectedGroup=null;state.collapsed.clear();
 if(state.live)state.live.kind='text';
 navigate('explorer');
}
function pivotNotice(s){
 if(!s.filters.pivot)return '';
 const [typeName,stepId,mode,message,entity]=JSON.parse(s.filters.pivot);
 return `<div class="report-pivot">${icon('chart',15)}<strong>${h(typeName)}</strong><span>${h(message+' '+entity+' · '+mode+' · '+shortId(stepId))}</span>${button('Back to analytics','nav','arrow','text-btn','data-route="analytics"') }${iconButton('close','clear-pivot','Remove report filter')}</div>`;
}


// A chain exists only for accepted edges. Ambiguous callers are rendered separately as choices.
function renderCallPath(s,row,op){
 const operations=new Map(),executions=new Map();
 for(const step of s.graph.operations)for(const e of step.executions){
  operations.set(e.id,step);executions.set(e.id,e);
 }
 const pieces=[],seen=new Set();
 function prepend(id,evidence){
  const parent=executions.get(id);if(!parent||seen.has(id))return false;
  seen.add(id);
  pieces.unshift(`<button data-action="follow-node" data-id="${h(id)}" title="${h(parent.typeName)}">D${parent.depth||'?'} · ${h(parent.name)}</button><span class="${h(evidence)}">${h(evidenceLabels[evidence]||evidence)} ${icon('arrow',12)}</span>`);
  return true;
 }
 if(row.kind==='dependency')prepend(row.executionId,'explicit');
 let cursor=op;
 while(cursor?.parentId&&prepend(cursor.parentId,cursor.evidence))cursor=operations.get(cursor.parentId);
 if(!pieces.length)return '';
 const name=row.kind==='operation'?row.message+' '+row.entity:row.name;
 return `<div class="call-path" aria-label="Observed and inferred call path">${pieces.join('')}<strong>${h(name)}</strong></div>`;
}

