// The standalone demo never sends requests. Only our local adapter can enable connected mode.
const service={enabled:location.origin==='http://localhost:4317',catalog:null,error:'',channel:null};
const liveKinds=[['text','Filter results'],['correlationid','Correlation ID'],['requestid','Request ID'],['plugintracelogid','Trace log ID']];
const liveRanges=[['15','Last 15 min'],['60','Last hour'],['360','Last 6 hours'],['1440','Last 24 hours']];
function captureSetting(){return ['Off','Exceptions','All'][service.catalog?.setting]||'Unknown'}
async function api(path,signal){
 if(!service.enabled)throw Error('Start the localhost connector to sign in.');
 const headers={'Accept':'application/json'};
 if(path!=='/api/environments')headers['X-Studio-Session']=service.catalog.csrf;
 const r=await fetch(path,{headers,mode:'same-origin',redirect:'error',credentials:'same-origin',cache:'no-store',signal});
 const data=await r.json();
 if(!r.ok)throw Object.assign(Error(data.error||'Dataverse read failed.'),{status:r.status});
 return data;
}
function bootStudio(){
 if(service.enabled){startService();return}
 readHash();render({preserve:false});setHash();
}
async function startService(){
 app.innerHTML='<main class="empty-state" role="status">Opening Dataverse Studio…</main>';
 if('BroadcastChannel' in window){
  service.channel=new BroadcastChannel('studio-v4-session');
  service.channel.onmessage=()=>{if(state.live)lockSession('The account changed in another tab. Reload Studio to continue.',true);else service.catalog=null;};
 }
 window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
 window.addEventListener('pagehide',()=>{if(state.live){stopReads();app.replaceChildren()}});
 const params=new URLSearchParams(location.search);
 service.error=params.get('error')||'';
 if(location.search)history.replaceState(null,'',location.pathname+location.hash);
 try{service.catalog=await api('/api/environments')}catch(e){service.error=e.message;}
 const catalog=service.catalog,profile=catalog?.environments.find(x=>x.key===catalog.activeKey);
 if(!profile){
  readHash();
  if(params.get('demo')==='1'||catalog&&!catalog.environments.length&&!service.error)render({preserve:false});else openModal('live-picker');
  return;
 }
 const envId='live:'+profile.key;
 Object.assign(state,{route:'explorer',envId,environments:[{...profile,id:envId}],canExplore:true,activeProfile:null,activeAuth:null,activeProfileId:null,
   settings:{...state.settings,infer:true,access:'full'},saved:[],savedViews:[],audit:[],allGroupSummaries:[],scenarios:[],modal:null,
   live:{profile,groups:[],kind:'text',draft:'',minutes:'60',exact:null,scope:'Last hour',complete:true,warning:'',error:'',loading:false,detail:null}});
 resetFilters();
 const [route,fragment]=location.hash.split('?'),p=new URLSearchParams(fragment);
 if(route==='#/live'){
  const correlationid=traceGuid(p.get('correlation')),id=traceGuid(p.get('execution'));
  if(p.get('env')!==profile.key||(!correlationid&&!id)){
   state.live.error='This link needs a valid trace ID and the matching environment. Check the environment before continuing.';render();return;
  }
  runQuery(correlationid?{correlationid}:{plugintracelogid:id},id);return;
 }
 runQuery();
}
function liveHash(){
 const g=state.current,l=state.live;
 if(!g||!l||l.locked||l.expanding)return;
 const p=new URLSearchParams({env:l.profile.key});
 if(g.correlationId)p.set('correlation',g.correlationId);
 const id=traceGuid(state.selectedNode)||(!g.correlationId&&traceGuid(g.executions[0]?.id));
 if(id)p.set('execution',id);
 if(id||g.correlationId)history.replaceState(null,'','#/live?'+p);
}
function discardDetail(){
 const l=state.live;if(!l)return;
 l.detailRead?.abort();l.detailRead=null;l.detail=null;
}
function stopReads(){
 const l=state.live;if(!l)return;
 l.queryRead?.abort();l.expandRead?.abort();l.expanding=null;l.expanded=null;
 l.groups=[];l.loading=false;discardDetail();clearInvestigation();state.matched=[];state.hits=new Set();
}
async function lockSession(reason,external=false){
 const l=state.live;if(!l||l.locked)return;
 l.locked=true;stopReads();state.saved=[];state.savedViews=[];state.modal={type:'live-picker'};
 service.error=reason+' Reconnect to continue.';service.catalog=null;
 history.replaceState(null,'',location.pathname);
 render();
 if(external)return;
 try{service.catalog=await api('/api/environments')}catch{service.catalog=null}
 if(!service.catalog?.activeKey)render();
}
function accessLost(e){
 if(![401,403].includes(e.status))return false;
 lockSession(e.message);return true;
}
function postConnection(action,key){
 if(!service.enabled||!service.catalog?.csrf)return;
 const form=document.createElement('form');form.method='POST';form.action='/auth/'+action;
 const fields={csrf:service.catalog.csrf};if(key)fields.key=key;
 for(const [name,value] of Object.entries(fields)){
  const input=document.createElement('input');input.type='hidden';input.name=name;input.value=value;form.append(input);
 }
 stopReads();state.modal=null;
 service.channel?.postMessage('reset');
 history.replaceState(null,'',location.pathname);
 app.innerHTML='<main class="empty-state" role="status">Updating your connection…</main>';
 document.body.append(form);form.submit();
}
function readGroups(result){
 const records=result.rows.map((row,i)=>nativeRecord(row,state.envId,i));
 return groupExecutions(records,{live:true,complete:result.complete===true,coverage:result.complete?'unknown':'partial'});
}
function endpoint(){return '/api/'+encodeURIComponent(state.live.profile.key)+'/traces'}
async function runQuery(exact=null,restoreId=null){
 const l=state.live;if(!l||l.locked)return;
 stopReads();state.page=0;state.route='explorer';state.modal=null;state.mobileNav=false;state.anchorMs=Date.now();
 if(exact){
  const [k]=Object.keys(exact);
  l.kind=k;l.draft=exact[k];l.scope='Exact ID · '+liveKinds.find(([v])=>v===k)[1];
 }else{
  l.kind='text';l.draft='';l.scope=liveRanges.find(x=>x[0]===l.minutes)[1];
 }
 l.exact=exact;l.complete=false;l.warning='';l.error='';l.expansionError='';l.loading=true;
 const q=exact||{from:new Date(state.anchorMs-Number(l.minutes)*60000).toISOString(),to:new Date(state.anchorMs).toISOString()};
 const request=l.queryRead=new AbortController();
 history.replaceState(null,'',location.pathname);render();
 try{
  const response=await api(endpoint()+'?'+new URLSearchParams(q),request.signal);
  if(request.signal.aborted)return;
  l.groups=readGroups(response);l.complete=response.complete===true;l.warning=response.warning||(!l.complete?'Partial read. Narrow the time range.':'');
  if(restoreId){
   const found=l.groups.find(g=>g.executions.some(e=>e.id===restoreId));
   if(found){state.selectedGroup=found.id;state.selectedNode=restoreId;state.detailTab='context';}
   else l.warning+=' The linked execution could not be found. It may have expired.';
  }
 }catch(e){
  if(request.signal.aborted||accessLost(e))return;
  l.error=e.message;
 }
 if(request.signal.aborted)return;
 l.loading=false;render();setHash();
}
function expandForDisplay(s){
 const l=s.live,g=s.current;
 if(l.expanding&&l.expanding!==g?.id){l.expandRead?.abort();l.expanding=null;}
 if(!g||s.route!=='explorer')return;
 if(l.expanded?.id===g.id){s.current=l.expanded;return}
 if(!g.correlationId||l.exact?.correlationid===g.correlationId)return;
 // Preserve the bounded list and its metrics. Resolve the selected correlation independently.
 if(l.expanding!==g.id)expandCorrelation(g);
}
async function expandCorrelation(g){
 const l=state.live,request=l.expandRead=new AbortController();
 l.expanding=g.id;l.expanded=null;l.expansionError='';l.expansionWarning='';
 try{
  const result=await api(endpoint()+'?correlationid='+g.correlationId,request.signal);
  if(request.signal.aborted||state.selectedGroup!==g.id)return;
  let complete=readGroups(result).find(x=>x.id===g.id);
  if(!result.complete){
   const ids=new Set(complete?.executions.map(e=>e.id));
   const missing=g.executions.filter(e=>!ids.has(e.id));
   if(missing.length){
    complete=groupExecutions([...(complete?.executions||[]),...missing],{live:true,complete:false,coverage:'partial'})[0];
    result.warning=(result.warning||'Partial read.')+' Kept '+missing.length+' original search row(s) outside this page.';
   }
  }
  if(!complete)throw Error('The correlation is no longer available. Refresh the search to check retention.');
  if(!complete.complete)l.expansionWarning=result.warning||'Only part of this correlation was returned.';
  else if(result.warning)l.expansionWarning=result.warning;
  if(g.executions.some(e=>!complete.executions.some(r=>r.id===e.id)))l.expansionWarning+=' Some original rows are missing from the second read.';
  l.expanded=complete;
 }catch(e){
  if(request.signal.aborted||accessLost(e))return;
  l.expanded={...g,complete:false,coverage:'partial'};
  l.expansionError=e.message+' Showing the search rows only.';
 }
 l.expanding=null;render();setHash();
}
async function requestBody(){
 const l=state.live,id=traceGuid(state.selectedNode);
 if(!id||!l||l.locked)return;
 discardDetail();
 const request=l.detailRead=new AbortController();
 l.detail={id,loading:true};render();
 try{
  const data=await api(endpoint()+'/'+id,request.signal);
  if(request.signal.aborted||id!==state.selectedNode)return;
  const row=nativeRecord(data,state.envId);
  if(row.id!==id||row.correlationId!==state.current?.correlationId)throw Error('The selected record changed. Refresh this investigation.');
  l.detail={id,data:row};
 }catch(e){
  if(request.signal.aborted||accessLost(e))return;
  l.detail={id,error:e.status===404?'The selected trace may have expired. Refresh the list.':e.message};
 }
 render();
}
function liveBodyMessage(s){
 const d=s.live.detail;
 return `<div class="inline-notice" role="status">${d?.loading?'Reading the selected record…':h(d?.error||'Open this tab again to request the selected record.')} ${d?.error?button('Retry','live-body','','text-btn'):''}</div>`;
}
function liveInput(el){
 const l=state.live;if(!l||el.id!=='trace-search'||l.kind==='text')return false;
 l.draft=el.value;return true;
}
function liveChange(el){
 const l=state.live;if(!l)return false;
 if(el.id==='live-kind'){
  l.kind=el.value;l.draft='';state.filters.query='';render({focusId:'trace-search'});return true;
 }
 if(el.id==='live-range'){
  if(el.value==='exact')return true;
  l.minutes=el.value;resetFilters();runQuery();return true;
 }
 return false;
}
function submitLiveQuery(){
 const l=state.live;
 if(l.kind==='text'){const id=traceGuid(state.filters.query);if(id){resetFilters();runQuery({correlationid:id});}return;}
 const id=traceGuid(l.draft.trim());if(!id){toast('Enter a complete, nonzero GUID.','error');return}
 resetFilters();runQuery({[l.kind]:id});
}
function connectionActions(action,t){
 const l=state.live;
 if(action==='live-picker'||action==='live-account'){if(service.enabled&&!service.catalog){location.reload();return true;}state.mobileNav=false;openModal('live-picker');return true}
 if(action==='live-select'){state.modal={type:'live-picker',key:t.dataset.key};render();return true}
 if(action==='live-confirm'&&state.modal?.key){postConnection('connect',state.modal.key);return true}
 if(action==='live-reload'){location.reload();return true}
 if(!l)return false;
 if(l.locked){
  if(['close-modal','backdrop-close'].includes(action))location.replace('/?demo=1');
  return true;
 }
 switch(action){
  case 'live-logout':postConnection('logout');return true;
  case 'live-submit':submitLiveQuery();return true;
  case 'live-refresh':runQuery(l.exact);return true;
  case 'live-recent':case 'clear-filters':resetFilters();runQuery();return true;
  case 'live-retry':l.expanded=null;render();return true;
  case 'live-body':requestBody();return true;
  case 'live-cancel':{
   if(l.loading){stopReads();l.error='The search was cancelled.';}
   else if(l.expanding){l.expandRead?.abort();l.expanding=null;l.expanded={...state.current,complete:false,coverage:'partial'};l.expansionError='Expansion cancelled. Showing search rows only.';}
   render();return true;
  }
  case 'search-plugin':l.kind='text';l.draft='';return false;
  case 'open-saved':{
   const item=state.saved.find(e=>e.id===t.dataset.id);
   if(item){resetFilters();runQuery(item.correlationId?{correlationid:item.correlationId}:{plugintracelogid:item.execution},item.execution);}
   return true;
  }
  case 'confirm-save':{
   const id=traceGuid(state.selectedNode)||state.current?.executions[0]?.id;
   saveInvestigation();if(!state.modal&&state.saved.length)state.saved[0].execution=id;return true;
  }
 }
 return false;
}

function connectionPicker(s){
 const c=service.catalog,chosen=c?.environments.find(x=>x.key===s.modal?.key),locked=!!s.live?.locked;
 const heading=locked?'Reconnect to continue':s.live?'Switch environment or account':'Connect to Dataverse';
 if(!service.enabled||c&&!c.environments.length)return customDialog(heading,`<div class="modal-hero">${brand()}<div><h3>Use the local connector</h3><p>The standalone file works with sample data and local JSON. The source package includes a read-only Dataverse connector.</p></div></div>
 <ol class="connection-steps"><li>Follow <code>server/README.md</code> to register your Microsoft Entra web app and grant delegated Dataverse access.</li><li>Configure approved environments in <code>server/environments.local.json</code>. Store secrets outside the file.</li><li>In the <code>server</code> folder run <code>npm ci</code> and <code>npm start</code>. Visit <code>http://localhost:4317</code>, select a profile and sign in with Microsoft.</li></ol>
 <p class="inline-notice">Start with a trusted sandbox. Live trace messages and exception details may contain unmasked information.</p>`,button('Back to workspace','close-modal','','primary'));
 const error=service.error?`<div role="alert" class="error-message">${h(service.error)}</div>`:'';
 if(!c||locked&&c.activeKey)return customDialog(heading,error+'<p class="inline-notice">Reload to check the current session.</p>',button('Reload Studio','live-reload','refresh','primary'));
 const footer=(c.activeKey?button('Disconnect','live-logout','','danger-outline'):button('Use offline demo','close-modal','','secondary'))+
    button('Sign in with Microsoft','live-confirm','shield','primary',chosen?'':'disabled');
 return customDialog(heading,`${error}<p class="modal-description">Select an approved environment. Microsoft will ask which account to use. Signing in closes the previous Studio session.</p>
 ${c.activeKey?`<div class="inline-notice">Signed in as <strong>${h(c.user)}</strong> · Trace logging at sign-in <strong>${captureSetting()}</strong></div>`:''}
 <div class="live-profiles">${c.environments.map(p=>`<button class="live-profile" data-action="live-select" data-key="${h(p.key)}" aria-pressed="${chosen===p}">${icon('database',18)}<span><strong>${h(p.name)}</strong><small>${h(p.tenantName||'Microsoft Entra')} · ${h(p.url)}</small></span><span class="badge ${p.type==='Production'?'status-exception':'status-completed'}">${h(p.type)}</span></button>`).join('')}</div>
 <div class="inline-notice">${chosen?.type==='Production'?'<strong>Production selected.</strong> ':''}Read-only access. Trace messages and exceptions are fetched on demand and may contain sensitive, unmasked data.</div>`,footer);
}
function liveActions(s){
 const l=s.live;
 return (l.exact?button('Recent traces','live-recent','clock','secondary'):'')+
 (l.loading||l.expanding?button('Cancel','live-cancel','close','secondary'):button('Refresh','live-refresh','refresh','primary'));
}
function liveToolbar(s){
 const l=s.live,typed=l.kind!=='text';
 return `<div class="query-toolbar live-toolbar">${selectControl('live-kind',l.kind,liveKinds,'Search type')}<div class="search-field">${icon('search',17)}<input id="trace-search" aria-label="Search traces" autocomplete="off" value="${h(typed?l.draft:s.filters.query)}" placeholder="${typed?'Paste a GUID and press Enter':'Filter by plug-in, table, message or ID…'}">${typed?iconButton('arrow','live-submit','Find exact ID'):s.filters.query?iconButton('close','clear-search','Clear search'):'<kbd>/</kbd>'}</div>
 ${selectControl('live-range',l.exact?'exact':l.minutes,l.exact?[['exact','Exact ID'],...liveRanges]:liveRanges,'Dataverse query range')}
 ${selectControl('status-filter',s.filters.status,[['all','All outcomes'],['exception','With exceptions'],['unknown','Unknown outcome']],'Outcome')}
 ${button('Filters','toggle-filters','filter','secondary '+(s.showFilters?'is-active':''))}<span class="timezone-label">UTC</span></div>`;
}
function liveNotice(s){
 const l=s.live;
 const warning=[l.error,l.warning,l.expanded?.id===s.current?.id?l.expansionError||l.expansionWarning:''].filter(Boolean).join(' ');
 const retry=l.error?'live-refresh':l.expansionError?'live-retry':null;
 return warning?`<div class="finding-banner warning-finding live-notice" role="status">${icon('alert',16)}<div>${h(warning)}</div>${retry?button('Retry',retry,'refresh','text-btn'):''}</div>`:'';
}
function liveEmpty(s,list=false){
 const l=s.live;
 if(l.loading||l.expanding&&!list)return emptyState(l.loading?'Reading Dataverse…':'Loading correlation…',l.loading?'Retrieving trace metadata.':'Looking for all requests with this correlation ID.','live-cancel','Cancel','clock');
 if(l.error)return emptyState('Read unavailable',l.error,'live-refresh','Retry','alert');
 if(!l.groups.length)return emptyState('No observed traces',`Logging at sign-in · ${captureSetting()}. Check the ID, query window and retention.`,'live-recent','Read recent traces','database');
 return emptyState('No matching traces','Clear filters to see the original search results.','clear-filters','Reset search');
}
function liveCommands(s){
 const items=[...NAV_ITEMS.slice(0,4).map(([route,icon,label])=>({label,description:'Go to page',icon,action:'nav',extra:`data-route="${route}"`})),
  {label:'Switch environment or account',description:'Dataverse',action:'live-account',icon:'database',extra:''},
  {label:'Switch colour theme',description:'Light / dark',action:'theme',icon:'moon',extra:''},
  ...s.groups.map(g=>({label:g.title,description:g.correlationId||'Isolated row',action:'open-group',icon:'activity',extra:`data-id="${h(g.id)}"`}))];
 return items.filter(x=>(x.label+' '+x.description).toLowerCase().includes(s.commandQuery.toLowerCase())).slice(0,15);
}
function sessionNote(s){
 const old=s.saved.find(x=>x.groupId===s.current?.id);
 return customDialog('Save investigation',`<p class="modal-description">Live bookmarks and notes stay in this tab until a reload, sign-out or account change. Opening one runs a new read. Keep sensitive details out of notes.</p>
 ${field('save-title','Title',old?.title||s.current.title,'maxlength="120"')}<label class="form-label" for="save-note">Notes</label><textarea id="save-note" class="form-input" maxlength="3000">${h(old?.note||'')}</textarea>`,button('Cancel','close-modal','','secondary')+button('Save in tab','confirm-save','bookmark','primary'));
}
function liveReport(s){
 const l=s.live,stats=pluginStats(s.groups),summary=s.route==='overview';
 if(s.route==='investigations')return `${pageHeading('WORKSPACE','Saved investigations','Kept in memory until you leave this session.',button('Explore traces','nav-explorer','activity','primary'))}
 <section class="surface">${s.saved.map(x=>`<div class="setting-row"><div><h3>${h(x.title)}</h3><code>${h(x.correlationId||x.execution)}</code><p>${h(x.note)}</p></div><div>${button('Open','open-saved','arrow','secondary',`data-id="${h(x.id)}"`)}${iconButton('trash','delete-saved','Delete bookmark',`data-id="${h(x.id)}"`)}</div></div>`).join('')||emptyState('No investigations yet','Bookmark a group in Trace Explorer to keep it in this tab.','nav-explorer','Explore traces','bookmark')}</section>`;
 const gs=s.groups.filter(g=>g.exceptionCount);
 return `${pageHeading('OBSERVABILITY',summary?'Overview':'Execution analytics',h(l.scope)+' · '+h(l.profile.name),button('Explore traces','nav-explorer','activity','primary'))}
 ${liveNotice(s)}${metrics(s,s.groups)}
 <div class="coverage-banner">${icon('info',17)}<div><strong>Trace logging at sign-in · ${captureSetting()}</strong><span>Based on the last Dataverse search. A logging setting cannot establish complete coverage. Exception text is omitted from analytics.</span></div></div>
 ${summary?`<section class="surface"><div class="section-title"><h2>Groups with recorded exceptions</h2></div>${gs.slice(0,8).map(g=>`<button class="bucket-item" data-action="open-group" data-id="${h(g.id)}"><div><strong>${h(g.title)}</strong><code>${h(shortId(g.correlationId))}</code></div>${statusBadge(g.status,true)}<span>${formatDuration(g.durationMs)}</span>${icon('arrow',15)}</button>`).join('')||'<p class="inline-notice">No exceptions observed in this search.</p>'}</section>`:''}
 <section class="surface"><div class="section-title"><div><h2>${summary?'Top plug-ins by duration':'Plug-in performance'}</h2><p>P95 requires 20 timed rows and a complete read. Cumulative duration includes overlapping executions.</p></div>${summary?'':sortPerformance()}</div>${pluginTable(summary?stats.slice(0,5):stats)}</section>`;
}
function liveApp(s){
 const l=s.live;
 if(l.locked)return connectionPicker(s);
 const user=service.catalog.user,profile=l.profile;
 return `<aside class="sidebar ${s.mobileNav?'open':''}" aria-label="Main navigation"><a class="brand" href="#" data-action="nav" data-route="explorer">${brand()}<span>Dataverse<span class="brand-sub">STUDIO</span></span><span class="brand-beta">v4</span></a>
 <button class="workspace-switch" data-action="live-account"><span class="workspace-avatar">${icon('shield',18)}</span><span>Dataverse<small>${service.catalog.environments.length} environments</small></span>${icon('down',14)}</button>
 <div class="nav-caption">OBSERVABILITY</div><nav>${NAV_ITEMS.slice(0,3).map(item=>navItem(s,...item)).join('')}</nav>
 <div class="nav-caption workspace-caption">WORKSPACE</div><nav>${navItem(s,...NAV_ITEMS[3])}<button class="nav-item" data-action="live-account" aria-label="Environments">${icon('database',17)}<span>Environments</span></button></nav>
 <div class="sidebar-bottom"><div class="local-notice"><strong>Read-only session</strong><p>Logging at sign-in · ${captureSetting()}<br>Raw details on demand</p><button data-action="live-account">Manage session ${icon('arrow',12)}</button></div>
 <button class="profile" data-action="live-account"><span class="avatar">${icon('shield',17)}</span><span>Microsoft Entra<small>${h(profile.tenantName||profile.type)}</small></span>${icon('settings',16)}</button></div></aside>
 <div class="app-shell"><header class="topbar live-top">${iconButton('menu','mobile-nav','Toggle navigation')}<div class="breadcrumb"><strong>${NAV_ITEMS.find(x=>x[0]===s.route)?.[2]||'Trace Explorer'}</strong></div>
 <div class="topbar-actions"><button class="command-trigger" data-action="command" aria-label="Open command palette">${icon('search',15)} Quick find <kbd>Ctrl K</kbd></button>
 <button class="account-switch live-context" data-action="live-account" title="${h(profile.url)} · ${h(user)}"><span class="account-avatar">${icon('shield',17)}</span><span><small>${h(profile.type.toUpperCase())} · READ ONLY</small><strong>${h(profile.name)}</strong><span class="account-subtitle">${h(user)}</span></span>${icon('down',13)}</button>
 <span class="demo-chip"><span class="dot"></span>LIVE</span>${iconButton(s.settings.theme==='dark'?'sun':'moon','theme','Toggle colour theme')}</div></header>
 <main id="main-content" class="main-content">${s.route==='explorer'?renderExplorer(s):liveReport(s)}</main>
 <footer class="app-footer"><span>Read only · ${h(profile.url)}</span><span>Dataverse Studio / v4.0</span></footer></div>
 ${s.modal?renderModal(s):''}<div id="toast-region" class="toast-region" aria-live="polite"></div>`;
}
