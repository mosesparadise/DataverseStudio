

const STORAGE_KEY='dataverse-studio-prototype.v4';
const LEGACY_STORAGE_KEY='dataverse-studio-prototype.v4-legacy';
const defaultSettings={theme:'light',infer:true,compact:false,access:'full',previewAccess:'full'};
let stored={};
try{stored=JSON.parse(localStorage.getItem(STORAGE_KEY)||localStorage.getItem(LEGACY_STORAGE_KEY)||'{}')||{};if(typeof stored!=='object')stored={};}catch{}
const settings={...defaultSettings};
if(stored.settings?.theme==='dark')settings.theme='dark';
if(stored.settings?.infer===false)settings.infer=false;
if(stored.settings?.compact===true)settings.compact=true;
if(stored.settings?.previewAccess==='metadata')settings.previewAccess='metadata';
let allData=studioSamples();
const authProfiles=sanitiseStoredAuth(stored.authProfiles);
const profiles=sanitiseStoredProfiles(stored.profiles,authProfiles);
const environmentEntries=sanitiseEnvironmentEntries(stored.environmentEntries,Array.isArray(stored.profiles)?profiles:null);
let environmentAccounts={};
let initialProfile=null,initialEnv=environmentEntries[0]?.id||'';
// A brand-new demo starts with known fixture selections; existing workspaces never guess between accounts.
if(!Array.isArray(stored.profiles))for(const e of environmentEntries){const p=profiles.find(p=>p.envId===e.id);if(p)environmentAccounts[e.id]=p.id;}
try{const remembered=JSON.parse(sessionStorage.getItem(STORAGE_KEY+'.environmentAccounts')||'null');if(remembered&&typeof remembered==='object'&&!Array.isArray(remembered))environmentAccounts=remembered;
 const id=sessionStorage.getItem(STORAGE_KEY+'.active')||sessionStorage.getItem(LEGACY_STORAGE_KEY+'.active');const p=profiles.find(p=>p.id===id&&environmentEntries.some(e=>e.id===p.envId));
 if(p){initialProfile=p.id;initialEnv=p.envId;environmentAccounts[p.envId]=p.id;}else{const env=sessionStorage.getItem(STORAGE_KEY+'.environment');if(environmentEntries.some(e=>e.id===env))initialEnv=env;}
}catch{}
if(!initialProfile)initialProfile=rememberedEnvironmentAccount(initialEnv,profiles,environmentAccounts)?.id||null;
const seededSaved=allData.filter(g=>g.featured&&['validation','slow','retry'].includes(g.flavour)).map((g,i)=>({id:'starter-'+i,title:({validation:'Investigate address validation propagation',slow:'Review pricing gateway latency',retry:'Confirm carrier retry evidence'})[g.flavour],note:({validation:'Synthetic triage note: inspect ValidateAddress first, then follow the propagated exception through contact enrichment. Do not infer transaction commit from trace existence.',slow:'Synthetic triage note: compare observed pricing dependency times with another quote. Check recorded versions before suggesting a regression.',retry:'Synthetic triage note: the first carrier attempt is throttled. The later captured async retry completes. Preserve both outcomes in the investigation.'})[g.flavour],groupId:g.id,envId:g.envId,profileId:'conn-contoso-prod',correlationId:g.correlationId,updatedAt:new Date(DEMO_NOW-i*3600000).toISOString()}));
const saved=(Array.isArray(stored.saved)?stored.saved:seededSaved).filter(x=>x&&typeof x.id==='string'&&typeof x.groupId==='string'&&typeof x.envId==='string').slice(0,200).map(x=>({id:x.id,groupId:x.groupId,envId:x.envId,profileId:typeof x.profileId==='string'?x.profileId:null,correlationId:typeof x.correlationId==='string'?x.correlationId:null,title:String(x.title||'Investigation').slice(0,120),note:String(x.note||'').slice(0,3000),updatedAt:Number.isFinite(Date.parse(x.updatedAt))?x.updatedAt:new Date().toISOString()}));
const savedViews=(Array.isArray(stored.savedViews)?stored.savedViews:[]).filter(v=>v&&typeof v.id==='string'&&typeof v.name==='string'&&v.filters&&typeof v.filters==='object').slice(0,30).map(v=>({id:v.id,name:v.name.slice(0,80),filters:{query:String(v.filters.query||'').slice(0,500),window:['1','24','168','336','all'].includes(v.filters.window)?v.filters.window:'all',status:['all','exception','completed','unknown'].includes(v.filters.status)?v.filters.status:'all',mode:['all','sync','async'].includes(v.filters.mode)?v.filters.mode:'all',message:String(v.filters.message||'all'),source:['all','native','enhanced'].includes(v.filters.source)?v.filters.source:'all',entity:String(v.filters.entity||'all'),coverage:String(v.filters.coverage||'all'),version:String(v.filters.version||'all'),minDepth:String(v.filters.minDepth||''),minDuration:String(v.filters.minDuration||'')},sort:['recent','duration','depth'].includes(v.sort)?v.sort:'recent'}));
const audit=(Array.isArray(stored.audit)?stored.audit:[]).filter(a=>a&&typeof a.at==='string').slice(0,200).map(a=>({at:a.at,action:String(a.action||'').slice(0,100),profileName:String(a.profileName||'').slice(0,100),result:String(a.result||'').slice(0,300)}));
const state={route:'explorer',groups:[],environments:DEMO_ENVIRONMENTS.map(x=>({...x})),envId:initialEnv,environmentEntries,environmentAccounts,settings,saved,savedViews,audit,profiles,authProfiles,activeProfileId:initialProfile,activeProfile:null,activeAuth:null,canExplore:false,loadingConnection:false,connectionEpoch:0,connectionTab:'environments',connectionQuery:'',connectionTenant:'all',scenarioScope:'all',scenarioQuery:'',batch:0,hasImport:false,inventory:datasetInventory(allData),scenarios:[],allGroupSummaries:[],filters:{query:'',window:'24',status:'all',mode:'all',message:'all',source:'all',entity:'all',coverage:'all',version:'all',minDepth:'',minDuration:''},showFilters:false,sort:'recent',page:0,filtered:[],selectedGroup:null,current:null,graph:null,selectedNode:null,currentNode:null,view:'waterfall',detailTab:'logs',zoom:1,collapsed:new Set(),modal:null,logQuery:'',commandQuery:'',exportScope:'selected',mobileNav:false,anchorMs:DEMO_NOW,importError:null,storageAvailable:true};
function refreshSummaries(){state.inventory=datasetInventory(allData.filter(g=>g.envId!=='local-import'));state.allGroupSummaries=allData.map(g=>({id:g.id,envId:g.envId,title:g.title,scenario:g.scenario,flavour:g.flavour,description:g.description,correlationId:g.correlationId,maxDepth:g.maxDepth,durationMs:g.durationMs,startMs:g.startMs,featured:g.featured,businessReference:g.businessReference,customer:g.customer,executions:g.executions.map(e=>({id:e.id}))}));state.scenarios=state.allGroupSummaries.filter(g=>g.featured);state.hasImport=allData.some(g=>g.envId==='local-import');}
refreshSummaries();
const app=document.getElementById('app');
let liveToastTimers=[],previousFocus=null;
function persist(){if(state.live)return true;try{localStorage.setItem(STORAGE_KEY,JSON.stringify({settings:state.settings,saved:state.saved,savedViews:state.savedViews,profiles:state.profiles,authProfiles:state.authProfiles,environmentEntries:state.environmentEntries,audit:state.audit}));state.storageAvailable=true;return true;}catch{state.storageAvailable=false;return false;}}
function recordActivity(action,profile=null,result='Completed locally'){state.audit.unshift({at:new Date().toISOString(),action,profileName:profile?.name||'Workspace',result});state.audit=state.audit.slice(0,200);persist();}
function syncProjection(){
 if(state.live){state.canExplore=true;state.groups=state.live.groups;return;}
 state.activeProfile=state.profiles.find(p=>p.id===state.activeProfileId&&state.environmentEntries.some(e=>e.id===p.envId))||null;
 state.activeAuth=state.authProfiles.find(a=>a.id===state.activeProfile?.authId)||null;
 if(state.envId==='local-import'){
  state.canExplore=state.hasImport;state.settings.access=state.settings.previewAccess;state.groups=state.loadingConnection?[]:projectGroups(allData,'local-import',state.settings.access);return;
 }
 if(state.activeProfile)state.envId=state.activeProfile.envId;
 state.canExplore=state.activeProfile?.status==='connected'&&!!state.activeAuth;
 state.settings.access=effectiveAccess(state.activeProfile,state.authProfiles,state.settings.previewAccess);
 state.groups=state.canExplore&&!state.loadingConnection?projectGroups(allData,state.envId,state.settings.access):[];
}
function clearInvestigation(){state.selectedGroup=null;state.selectedNode=null;state.current=null;state.currentNode=null;state.graph=null;state.groups=[];state.filtered=[];state.collapsed.clear();state.logQuery='';state.detailTab='logs';state.zoom=1;}
async function activateProfile(id,{route='explorer',groupId=null}={}){
 if(id==='local-import'){state.connectionEpoch++;state.activeProfileId=null;state.envId='local-import';state.loadingConnection=false;clearInvestigation();resetFilters();if(groupId){state.selectedGroup=groupId;state.filters.window='all';}navigate(route);return;}
 const profile=state.profiles.find(p=>p.id===id);if(!profile||!state.environmentEntries.some(e=>e.id===profile.envId)){toast('This environment/account is no longer available.','error');return;}
 const epoch=++state.connectionEpoch;state.activeProfileId=id;state.envId=profile.envId;rememberAccount(profile.envId,id);state.loadingConnection=true;state.modal=null;clearInvestigation();resetFilters();state.route=route;render({preserve:false});setHash();
 try{sessionStorage.setItem(STORAGE_KEY+'.active',id);}catch{}
 await new Promise(resolve=>setTimeout(resolve,180));
 if(state.connectionEpoch!==epoch||state.activeProfileId!==id)return;
 state.loadingConnection=false;if(groupId){state.selectedGroup=groupId;state.filters.window='all';}
 recordActivity('Open environment / account',profile,profile.status==='connected'?'Demo projection loaded':'Blocked: '+profile.status);render({preserve:false});setHash(true);
}
function recalculate(){
  syncProjection();
  // A removed environment never falls back to the first available identity.
  const envGroups=state.groups.filter(g=>g.envId===state.envId);
  if(!state.live)state.anchorMs=state.envId==='local-import'?Math.max(0,...envGroups.flatMap(g=>g.executions.map(e=>e.startMs||Date.parse(e.createdAt)||0))):Math.max(DEMO_NOW+state.batch*60000+15000,...envGroups.flatMap(g=>g.executions.map(e=>e.startMs||Date.parse(e.createdAt)||0)));
  filterResults(state);
  state.filtered.sort((a,b)=>state.sort==='duration'?(b.durationMs??-1)-(a.durationMs??-1):state.sort==='depth'?b.maxDepth-a.maxDepth:(b.startMs??(Date.parse(b.executions[0]?.createdAt)||0))-(a.startMs??(Date.parse(a.executions[0]?.createdAt)||0)));
  state.page=Math.max(0,Math.min(state.page,Math.ceil(state.filtered.length/12)-1));
  if(!state.filtered.some(g=>g.id===state.selectedGroup))state.selectedGroup=state.filtered[0]?.id||null;
  state.current=state.filtered.find(g=>g.id===state.selectedGroup)||null;
  if(state.live)expandForDisplay(state);
  state.graph=state.current?correlate(state.current,{infer:state.settings.infer}):null;
  pickNode(state);
  if(state.live && state.live.detail?.id!==state.selectedNode)discardDetail();
}
function render({focusId=null,preserve=true}={}){
  const active=document.activeElement;
  const oldRow=document.querySelector('.graph-row.is-selected')?.dataset.node;
  const oldTab=document.querySelector('.inspector-tabs .active')?.dataset.tab;
  const oldScroll=document.querySelector('#inspector-content')?.scrollTop||0;
  const focus=focusId||(preserve&&active?.id?active.id:null);
  let selection=null;
  if(preserve&&active instanceof HTMLInputElement&&['text','search'].includes(active.type))selection=[active.selectionStart,active.selectionEnd];
  const scrollY=window.scrollY,graphScroll=document.getElementById('graph-scroll');
  const graphTop=graphScroll?.scrollTop||0,graphLeft=graphScroll?.scrollLeft||0;
  const list=document.querySelector('.trace-list'),listTop=list?.scrollTop||0,listLeft=list?.scrollLeft||0;
  recalculate();
  document.documentElement.dataset.theme=state.settings.theme;
  document.body.classList.toggle('compact',state.settings.compact);
  document.body.classList.toggle('modal-open',!!state.modal);
  app.innerHTML=renderApp(state);if(typeof applyLayout==='function')applyLayout(state);
  const nextGraph=document.getElementById('graph-scroll');if(nextGraph){nextGraph.scrollTop=graphTop;nextGraph.scrollLeft=graphLeft;}
  if(oldRow===state.selectedNode&&oldTab===state.detailTab&&oldScroll){
   const tab=document.querySelector('#inspector-content');if(tab)tab.scrollTop=oldScroll;
  }
  if(nextGraph&&oldRow!==state.selectedNode&&state.hits.size&&state.hits.has(state.selectedNode)){
   const pick=nextGraph.querySelector('.graph-row.is-selected');
   if(pick)nextGraph.scrollTop+=pick.getBoundingClientRect().top-nextGraph.getBoundingClientRect().top-Math.max(46,nextGraph.clientHeight*.6);
  }
  const nextList=document.querySelector('.trace-list');if(nextList){nextList.scrollTop=listTop;nextList.scrollLeft=listLeft;}
  if(focus){const el=document.getElementById(focus);if(el){el.focus({preventScroll:true});if(selection&&el.setSelectionRange)try{el.setSelectionRange(...selection);}catch{}}}
  if(!focus)setFocusAfterRender(active);
  if(preserve)window.scrollTo({top:scrollY,behavior:'instant'});
}
function toast(message,type='success'){
  const region=document.getElementById('toast-region');if(!region)return;
  const el=document.createElement('div');el.className=`toast ${type}`;el.innerHTML=icon(type==='error'?'alert':'checkCircle',18)+`<span>${escapeHtml(message)}</span>`;region.append(el);
  liveToastTimers.push(setTimeout(()=>el.remove(),5500));
}
function setHash(push=false){
  if(state.live)return liveHash();
  const params=new URLSearchParams({env:state.envId});// Share only the target environment, never an account selection.
  if(state.route==='explorer'&&state.current&&state.envId!=='local-import'&&!state.current.generated){
    if(state.current.correlationId)params.set('correlation',state.current.correlationId);
    if(state.selectedNode)params.set('execution',state.selectedNode);
  }
  const hash=`#/${state.route}?${params}`;
  try{if(push)history.pushState(null,'',hash);else history.replaceState(null,'',hash);}catch{location.hash=hash;}
}
function readHash(){
  state.connectionEpoch++;state.loadingConnection=false;clearInvestigation();
  const [path,search='']=location.hash.replace(/^#\/?/,'').split('?');
  if(NAV_ITEMS.some(x=>x[0]===path))state.route=path;
  const params=new URLSearchParams(search),env=params.get('env'),corr=params.get('correlation');
  // Legacy profile parameters do not select a different account. Deep links carry no authority.
  if(env==='local-import'&&state.hasImport){state.activeProfileId=null;state.envId=env;}
  else if(env&&state.environmentEntries.some(e=>e.id===env)&&env!==state.envId){state.envId=env;state.activeProfileId=rememberedEnvironmentAccount(env,state.profiles,state.environmentAccounts)?.id||null;}
  syncProjection();
  if(corr||params.get('execution')){
    const group=state.groups.find(g=>(!env||g.envId===env)&&(corr?g.correlationId===corr:g.executions.some(e=>e.id===params.get('execution'))));
    if(group){resetFilters();state.selectedGroup=group.id;state.filters.window='all';}
    else if(state.canExplore){resetFilters();state.filters.query=corr||params.get('execution');}
  }
  if(params.get('execution'))state.selectedNode=params.get('execution');
}
function navigate(route){
 if(state.live&&route!=='explorer'){discardDetail();state.detailTab='context';}
 state.route=route;state.modal=null;state.mobileNav=false;render({preserve:false});setHash(true);window.scrollTo({top:0,behavior:'instant'});}
function resetFilters(){state.filters={query:'',window:state.live?'all':'24',status:'all',mode:'all',message:'all',source:'all',entity:'all',coverage:'all',version:'all',minDepth:'',minDuration:''};state.page=0;}
function openGroup(id){const group=(state.live?.groups||allData).find(g=>g.id===id);if(!group){toast('This dataset is not loaded. Re-import the original trace file.','error');return;}
  if(group.envId!==state.envId||!state.canExplore){if(group.envId==='local-import'){activateProfile('local-import',{groupId:id});return;}openModal('switch-for-group',{groupId:id});return;}
  resetFilters();state.filters.window='all';state.selectedGroup=id;state.selectedNode=null;state.collapsed.clear();state.zoom=1;state.view='waterfall';state.logQuery='';navigate('explorer');
}
function selectGroup(id){if(state.live)discardDetail();state.selectedGroup=id;state.selectedNode=null;state.collapsed.clear();state.logQuery='';state.zoom=1;render();setHash(true);const graph=document.getElementById('graph-scroll');if(graph){if(!state.hits.size)graph.scrollTop=0;graph.scrollLeft=0;}}
function openModal(type,extra={}){previousFocus=document.activeElement?.dataset?.action||null;state.modal={type,...extra};state.importError=null;if(type==='command')state.commandQuery='';render({preserve:false});const initial=type==='command'?'command-input':type==='save'?'save-title':null;requestAnimationFrame(()=>{if(initial)document.getElementById(initial)?.focus();else document.querySelector('.modal-header .icon-btn')?.focus();});}
function closeModal(){if(state.live?.locked){location.replace('/?demo=1');return}state.modal=null;render();if(previousFocus)document.querySelector(`[data-action="${previousFocus}"]`)?.focus({preventScroll:true});}
async function copyText(text){
  if(text===null||text===undefined||text===''){toast('No readable text is available to copy.','error');return;}
  try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(String(text));toast('Copied to clipboard.');return;}}catch{}
  const el=document.createElement('textarea');el.value=String(text);el.style.cssText='position:fixed;left:-9999px;top:0';document.body.append(el);el.select();
  let ok=false;try{ok=document.execCommand('copy');}catch{}el.remove();
  toast(ok?'Copied to clipboard.':'Clipboard access is unavailable in this browser. Use Export to save the data.',ok?'success':'error');
}
function download(name,content,mime){const blob=new Blob([content],{type:mime}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function getExportGroups(){return state.exportScope==='environment'?state.groups.filter(g=>g.envId===state.envId):state.exportScope==='filtered'?state.filtered:state.current?[state.current]:[];}
function exportFile(format){const groups=getExportGroups();if(!groups.length){toast('There are no records in the selected export scope.','error');return;}
  const suffix=new Date().toISOString().slice(0,10),filename=`dataverse-studio-${suffix}.${format}`;
  const content=format==='json'?JSON.stringify(exportEnvelope(groups,state.settings.access,state.settings.infer),null,2):'\uFEFF'+exportCsv(groups);
  download(filename,content,format==='json'?'application/json':'text/csv;charset=utf-8');recordActivity('Export '+format.toUpperCase(),state.activeProfile,`${groups.length} groups; ${state.settings.access} projection`);closeModal();toast(`${groups.length} correlation group${groups.length===1?'':'s'} exported as ${format.toUpperCase()}.`);
}
async function importFile(file){
  if(!file)return;
  try{
    if(file.size>5*1024*1024)throw new Error('This file exceeds the 5 MB prototype limit.');
    const result=parseImport(await file.text());
    allData=allData.filter(g=>g.envId!=='local-import').concat(result.groups);refreshSummaries();state.activeProfileId=null;state.connectionEpoch++;state.loadingConnection=false;
    if(!state.environments.some(e=>e.id==='local-import'))state.environments.push({id:'local-import',name:'Local dataset',subtitle:'Imported',url:'Local file · no network connection',region:'This browser only',kind:'local',logging:'Unknown',role:'Local file access',color:'blue'});
    state.envId='local-import';state.selectedGroup=null;state.selectedNode=null;resetFilters();state.filters.window='all';state.modal=null;state.route='explorer';state.collapsed.clear();state.logQuery='';render({preserve:false});setHash(true);
    const extra=result.warnings.length?` ${result.warnings.length} warning(s); coverage remains incomplete.`:'';
    toast(`Imported ${result.recordCount} executions in ${result.groups.length} groups.${result.duplicateCount?` Removed ${result.duplicateCount} duplicates.`:''}${extra}`);
  }catch(error){state.importError=error.message||'The file could not be read.';state.modal={type:'import'};render({preserve:false});}
}
function setEnvironment(envId){openEnvironment(envId);}
function focusError(){
 const errors=currentExceptions(state.current);
 if(!errors.length){toast('No exception was recorded in this group.');return;}
 const i=state.detailTab==='exception'?errors.findIndex(e=>e.id===state.selectedNode):-1;
 const ex=errors[(i+1)%errors.length];
 changeSelection(ex.id,'exception');
 if(state.live)requestBody();
}
function copyDetails(){
  const node=state.currentNode;if(!node)return;
  const ex=state.live?state.live.detail?.data:state.current.executions.find(e=>e.id===node.id);
  if(state.detailTab==='logs'&&ex)copyText(payloadText(ex,state.settings.access));
  else if(state.detailTab==='exception'&&ex)copyText(state.settings.access==='metadata'?null:ex.exception);
  else copyText(document.getElementById('inspector-content')?.innerText);
}
function saveInvestigation(){
  const title=document.getElementById('save-title')?.value.trim(),note=document.getElementById('save-note')?.value.trim()||'';
  if(!title){toast('Give this investigation a title.','error');document.getElementById('save-title')?.focus();return;}
  const g=state.current;if(!g)return;
  const existing=state.saved.find(x=>x.groupId===g.id);
  const item={profileId:state.activeProfileId,id:existing?.id||`saved-${Date.now()}-${Math.random().toString(16).slice(2,8)}`,title:title.slice(0,120),note:note.slice(0,3000),groupId:g.id,envId:g.envId,correlationId:g.correlationId,updatedAt:new Date().toISOString()};
  state.saved=state.saved.filter(x=>x.groupId!==g.id);state.saved.unshift(item);
  const ok=persist();closeModal();toast(state.live?'Saved in this tab until you leave or switch account.':ok?'Investigation and notes saved in this browser.':'Saved for this session only; browser storage is unavailable.',ok?'success':'error');
}
document.addEventListener('click',event=>{
  const target=event.target.closest('[data-action]');if(!target||target.disabled)return;
  const action=target.dataset.action;if(action==='backdrop-close'&&event.target!==target)return;
  event.preventDefault();
  if(action==='pivot'){reportPivot(target.dataset.key);return}
  if(action==='follow-node'){if(state.live)discardDetail();changeSelection(target.dataset.id,'evidence');return}
  if(action==='timing'){openModal('timing');return}
  if(action==='clear-pivot'){delete state.filters.pivot;state.page=0;state.selectedNode=null;render();return}
  if(connectionActions(action,target))return;
  if(handleWorkspaceAction(action,target))return;
  switch(action){
    case 'nav':navigate(target.dataset.route);break;
    case 'nav-explorer':navigate('explorer');break;
    case 'select-group':selectGroup(target.dataset.id);break;
    case 'open-group':openGroup(target.dataset.id);break;
    case 'switch-env':setEnvironment(target.dataset.env);break;
    case 'explain':changeSelection(target.dataset.id,'evidence');break;
    case 'next-match':{
      const ids=[...state.hits];if(!ids.length)break;
      changeSelection(ids[(ids.indexOf(state.selectedNode)+1)%ids.length],state.live?'context':'logs');break;
    }
    case 'select-node':{
      state.selectedNode=target.dataset.id;const row=state.graph.rows.find(x=>x.id===state.selectedNode);
      if(row?.kind!=='execution')state.detailTab='overview';
      else if(state.live)state.detailTab='context';
      else if(!['logs','events','exception','context','evidence'].includes(state.detailTab))state.detailTab='logs';
      state.logQuery='';render();setHash();break;
    }
    case 'collapse':state.collapsed.has(target.dataset.id)?state.collapsed.delete(target.dataset.id):state.collapsed.add(target.dataset.id);render();break;
    case 'expand-all':state.collapsed.clear();render();break;
    case 'graph-view':{
     state.view=target.dataset.view;
     if(state.view==='executions'&&state.currentNode?.kind!=='execution'){
       state.selectedNode=state.currentNode?.executionId||state.currentNode?.executions?.[0]?.id;
       state.detailTab=state.live?'context':'logs';
     }
     render();setHash();break;
    }
    case 'detail-tab':state.detailTab=target.dataset.tab;if(state.live&&['logs','exception'].includes(state.detailTab))requestBody();else {if(state.live)discardDetail();render();}break;
    case 'zoom-in':state.zoom=Math.min(4,state.zoom*2);render();break;
    case 'zoom-out':state.zoom=Math.max(1,state.zoom/2);render();break;
    case 'focus-error':focusError();break;
    case 'show-evidence':{const op=state.graph.operations.find(x=>x.evidence==='unresolved')||state.graph.operations.find(x=>x.evidence==='inferred');if(op)changeSelection(op.id,'evidence');break;}
    case 'evidence-help':openModal('evidence');break;
    case 'copy-correlation':copyText(state.current?.correlationId);break;
    case 'copy-link':setHash();copyText(location.href);break;
    case 'copy-detail':copyDetails();break;
    case 'toggle-filters':state.showFilters=!state.showFilters;render();break;
    case 'clear-search':state.filters.query='';state.selectedNode=null;state.page=0;render({focusId:'trace-search'});break;
    case 'clear-filters':resetFilters();state.selectedGroup=null;render();break;
    case 'next-page':state.page++;render();document.querySelector('.trace-list')?.scrollTo(0,0);break;
    case 'prev-page':state.page--;render();document.querySelector('.trace-list')?.scrollTo(0,0);break;
    case 'search-plugin':resetFilters();state.filters.window='all';state.filters.query=target.dataset.name;state.selectedGroup=null;navigate('explorer');break;
    case 'refresh':render();toast('Local results refreshed. No network request was made.');break;
    case 'save':if(state.current)openModal('save');break;
    case 'confirm-save':saveInvestigation();break;
    case 'delete-saved':{const old=state.saved.find(x=>x.id===target.dataset.id);state.saved=state.saved.filter(x=>x.id!==target.dataset.id);persist();render();toast(`Removed “${old?.title||'Investigation'}” from this workspace.`);break;}
    case 'open-saved':{const item=state.saved.find(x=>x.id===target.dataset.id);if(item)openGroup(item.groupId);break;}
    case 'export':state.exportScope=state.route==='explorer'?'selected':'environment';openModal('export');break;
    case 'download-json':exportFile('json');break;
    case 'download-csv':exportFile('csv');break;
    case 'import':openModal('import');break;
    case 'choose-file':document.getElementById('file-input')?.click();break;
    case 'help':openModal('help');break;
    case 'connection-guide':openModal('live-picker');break;
    case 'command':state.modal?.type==='command'?closeModal():openModal('command');break;
    case 'theme':state.settings.theme=state.settings.theme==='light'?'dark':'light';state.modal=null;persist();render();break;
    case 'mobile-nav':state.mobileNav=!state.mobileNav;render();break;
    case 'close-modal':case 'backdrop-close':closeModal();break;
    case 'reset-confirm':openModal('reset');break;
    case 'confirm-reset':try{localStorage.removeItem(STORAGE_KEY);localStorage.removeItem(LEGACY_STORAGE_KEY);sessionStorage.removeItem(STORAGE_KEY+'.active');sessionStorage.removeItem(STORAGE_KEY+'.environmentAccounts');sessionStorage.removeItem(STORAGE_KEY+'.environment');sessionStorage.removeItem(LEGACY_STORAGE_KEY+'.active');}catch{}state.settings={...defaultSettings};state.saved=seededSaved.map(x=>({...x}));state.savedViews=[];state.audit=[];state.profiles=DEMO_PROFILES.map(p=>({...p}));state.authProfiles=DEMO_AUTH_PROFILES.map(a=>({...a}));state.environmentEntries=defaultEnvironmentEntries();state.environmentAccounts=Object.fromEntries(state.environmentEntries.map(e=>[e.id,state.profiles.find(p=>p.envId===e.id)?.id||null]));state.connectionTab='environments';state.connectionQuery='';state.connectionTenant='all';allData=studioSamples();state.batch=0;refreshSummaries();state.environments=DEMO_ENVIRONMENTS.map(x=>({...x}));state.activeProfileId='conn-contoso-prod';state.envId='contoso-prod';state.loadingConnection=false;state.connectionEpoch++;clearInvestigation();resetFilters();state.modal=null;persistTabContext();persist();navigate('explorer');toast('Demo workspace restored, including environments, accounts and starter investigations.');break;
    case 'activity-bucket':{const i=Number(target.dataset.index),from=state.anchorMs-(20-i)*600000,to=from+600000,groups=state.groups.filter(g=>g.envId===state.envId&&g.startMs>=from&&g.startMs<to);openModal('bucket',{groups,label:`${timeLabel(new Date(from).toISOString(),false)}–${timeLabel(new Date(to).toISOString(),false)}`});break;}
  }
});
document.addEventListener('input',event=>{
  const el=event.target;
  if(handleWorkspaceInput(el)||liveInput(el))return;
  if(el.id==='trace-search'){state.filters.query=el.value;state.page=0;state.selectedNode=null;state.collapsed.clear();render();}
  if(el.id==='log-search'){state.logQuery=el.value;render();}
  if(el.id==='command-input'){state.commandQuery=el.value;render();}
  if(el.id==='depth-filter'||el.id==='duration-filter'){state.filters[el.id==='depth-filter'?'minDepth':'minDuration']=el.value;state.page=0;state.selectedNode=null;state.collapsed.clear();render();}
});
document.addEventListener('change',event=>{
  const el=event.target;
  if(el.id==='report-sort'){state.reportSort=el.value;render();return}
  if(liveChange(el)||handleWorkspaceChange(el))return;
  const filterMap={'time-filter':'window','status-filter':'status','mode-filter':'mode','message-filter':'message','source-filter':'source','entity-filter':'entity','coverage-filter':'coverage','version-filter':'version'};
  if(filterMap[el.id]){state.filters[filterMap[el.id]]=el.value;state.page=0;state.selectedNode=null;state.collapsed.clear();render();return;}
  switch(el.id){
    case 'environment-select':setEnvironment(el.value);break;
    case 'sort-select':state.sort=el.value;state.page=0;state.selectedNode=null;state.collapsed.clear();render();break;
    case 'file-input':importFile(el.files?.[0]);break;
    case 'export-scope':state.exportScope=el.value;break;
    case 'theme-select':state.settings.theme=el.value;persist();render();break;
    case 'inference-setting':state.settings.infer=el.checked;persist();render();break;
    case 'compact-setting':state.settings.compact=el.checked;persist();render();break;
    case 'access-select':state.settings.previewAccess=el.value;clearInvestigation();persist();render();break;
  }
});
document.addEventListener('keydown',event=>{
  if(state.live&&event.key==='Enter'&&event.target.id==='trace-search'){event.preventDefault();submitLiveQuery();return;}
  const editable=['INPUT','TEXTAREA','SELECT'].includes(event.target.tagName)||event.target.isContentEditable;
  if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();state.modal?.type==='command'?closeModal():openModal('command');return;}
  if(event.key==='Escape'){if(state.modal)closeModal();else if(state.mobileNav){state.mobileNav=false;render();}return;}
  if(event.key==='/'&&!editable&&!state.modal){event.preventDefault();if(state.route!=='explorer')navigate('explorer');document.getElementById('trace-search')?.focus();return;}
  if(event.key==='Enter'&&state.modal?.type==='command'&&event.target.id==='command-input'){event.preventDefault();document.querySelector('.command-item')?.click();return;}
  if(event.key==='Tab'&&state.modal){
    const controls=[...document.querySelectorAll('.modal button:not(:disabled), .modal input:not([hidden]), .modal select, .modal textarea, .modal a[href]')].filter(x=>x.offsetParent!==null);
    if(!controls.length)return;const first=controls[0],last=controls.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  }
});
window.addEventListener('popstate',()=>{if(state.live)return;state.modal=null;readHash();render({preserve:false});});
window.addEventListener('hashchange',()=>{if(state.live)return;state.modal=null;readHash();render({preserve:false});});
bootStudio();

function editorError(error){if(state.modal){state.modal.error=error.message||String(error);render();}}
async function testProfile(id){
 const profile=state.profiles.find(p=>p.id===id);if(!profile)return;
 openModal('profile-test',{profileId:id,pending:true});const revision=profile.revision;
 await new Promise(resolve=>setTimeout(resolve,200));
 const current=state.profiles.find(p=>p.id===id);if(!current||current.revision!==revision)return;
 current.lastTestedAt=new Date().toISOString();const results=profileCapabilities(current,state.authProfiles);
 if(current.status!=='connected')results.unshift({name:'Simulated connection state',ok:false,detail:current.status==='offline'?'Environment is deliberately unavailable. Sign in to change the demo state.':current.status==='target-mismatch'?'Target mismatch: access blocked until explicit sign-in.':'No connected account session. Sign in explicitly; configuration alone does not grant access.'});
 recordActivity('Test connection',current,results.every(r=>r.ok)?'Demo capability checks passed':'Demo capability check reported an issue');
 if(state.modal?.type==='profile-test'&&state.modal.profileId===id){state.modal.pending=false;state.modal.results=results;render();}
}
function handleWorkspaceAction(action,target){
 if(handleEnvironmentAction(action,target))return true;
 const id=target.dataset.id,profile=state.profiles.find(p=>p.id===id);
 switch(action){
  case 'open-scenario':openGroup(id);return true;
  case 'saved-views':if(state.filters.pivot){toast('Remove the report filter to save a reusable search.','error');return true;}openModal('saved-views');return true;
  case 'save-view':{
   const name=document.getElementById('view-name')?.value.trim();if(!name){editorError(new Error('Enter a name for this view.'));return true;}
   if(state.savedViews.length>=30){editorError(new Error('You can save up to 30 search views.'));return true;}
   state.savedViews.unshift({id:newProfileId('view'),name:name.slice(0,80),filters:{...state.filters},sort:state.sort});persist();render();toast('Search view saved.');return true;
  }
  case 'apply-view':{const v=state.savedViews.find(v=>v.id===id);if(v){state.filters={...v.filters};state.sort=v.sort;state.selectedNode=null;state.collapsed.clear();state.page=0;state.selectedGroup=null;state.modal=null;navigate('explorer');toast('Saved filters applied to the current environment and account.');}return true;}
  case 'delete-view':state.savedViews=state.savedViews.filter(v=>v.id!==id);persist();render();return true;
  case 'compare':if(state.current)openModal('compare');return true;
  case 'simulation':if(!state.canExplore||state.envId==='local-import'){toast('Open a sample environment with a signed-in account to generate activity.','error');return true;}openModal('simulation');return true;
  case 'confirm-simulation':{
   if(!state.canExplore||state.envId==='local-import'){closeModal();return true;}
   state.batch++;const batch=createSimulationBatch(state.batch,state.envId).map(g=>({...g,generated:true}));allData=allData.concat(batch).sort((a,b)=>(b.startMs||0)-(a.startMs||0));refreshSummaries();resetFilters();state.selectedGroup=batch[0]?.id;state.selectedNode=null;state.modal=null;recordActivity('Generate sample activity',state.activeProfile,`${batch.length} synthetic correlation groups added`);navigate('explorer');toast('Five new synthetic groups added. This is not live Dataverse traffic.');return true;
  }
  case 'export-audit':download('studio-local-activity.json',JSON.stringify({notice:'Local demo audit, not a production security log.',events:state.audit},null,2),'application/json');return true;
  default:return false;
 }
}
function handleWorkspaceInput(el){
 if(handleEnvironmentInput(el))return true;
 if(el.id==='connection-search'){state.connectionQuery=el.value;render();return true;}
 if(el.id==='scenario-search'){state.scenarioQuery=el.value;render();return true;}
 return false;
}
function handleWorkspaceChange(el){
 if(handleEnvironmentChange(el))return true;
 switch(el.id){
  case 'connection-tenant':state.connectionTenant=el.value;render();return true;
  case 'scenario-scope':state.scenarioScope=el.value;render();return true;
  case 'compare-group':state.modal.compareId=el.value;render();return true;
  default:return false;
 }
}
// Cross-tab configuration edits may invalidate this tab, but never change its active profile choice.
window.addEventListener('storage',event=>{
 if(state.live||event.key!==STORAGE_KEY||!event.newValue)return;
 try{const incoming=JSON.parse(event.newValue);const auth=sanitiseStoredAuth(incoming.authProfiles),profiles=sanitiseStoredProfiles(incoming.profiles,auth);const previous=state.activeProfile,entries=sanitiseEnvironmentEntries(incoming.environmentEntries,profiles),now=profiles.find(p=>p.id===state.activeProfileId&&entries.some(e=>e.id===p.envId));state.authProfiles=auth;state.profiles=profiles;state.environmentEntries=entries;
 if(previous&&(!now||now.revision!==previous.revision||now.status!==previous.status)){state.connectionEpoch++;state.loadingConnection=false;clearInvestigation();if(!now)state.activeProfileId=null;}
 render();}catch{}
});

// Environment-first workspace controller. Profiles remain internal identity bindings.
function rememberAccount(envId,profileId){state.environmentAccounts[envId]=profileId;persistTabContext();}
function persistTabContext(){try{sessionStorage.setItem(STORAGE_KEY+'.environmentAccounts',JSON.stringify(state.environmentAccounts));if(state.activeProfileId)sessionStorage.setItem(STORAGE_KEY+'.active',state.activeProfileId);else sessionStorage.removeItem(STORAGE_KEY+'.active');sessionStorage.setItem(STORAGE_KEY+'.environment',state.envId||'');}catch{}}
function environmentEntry(id){return state.environmentEntries.find(e=>e.id===id);}
function environmentAccount(envId){return rememberedEnvironmentAccount(envId,state.profiles,state.environmentAccounts,state.activeProfileId);}
function beginEnvironmentEditor(envId=null,imported=null,groupId=null){
 const old=environmentEntry(envId),env=DEMO_ENVIRONMENTS.find(e=>e.id===(imported?.id||envId))||DEMO_ENVIRONMENTS.find(e=>!environmentEntry(e.id))||DEMO_ENVIRONMENTS[0];
 openModal('environment-editor',{envId:env.id,editId:old&&!imported?old.id:null,groupId,draft:imported||{id:env.id,name:old?.name||`${env.name} ${env.subtitle}`,url:`https://${env.url}`,favorite:!!old?.favorite}});
}
function readEnvironmentDraft(){const d=state.modal?.draft;if(!d)return;for(const [id,key] of [['env-name','name'],['env-url','url'],['env-target','id'],['signin-account','authId'],['signin-name','displayName'],['signin-email','email'],['signin-access','access'],['signin-outcome','outcome']]){const el=document.getElementById(id);if(el)d[key]=el.value;}const favorite=document.getElementById('env-favorite');if(favorite)d.favorite=favorite.checked;}
function openEnvironmentAccounts(envId,groupId=null){if(!environmentEntry(envId)){beginEnvironmentEditor(envId,null,groupId);return;}openModal('environment-accounts',{envId,groupId});}
function beginEnvironmentSignin(envId,authId='',groupId=null){if(!environmentEntry(envId)){beginEnvironmentEditor(envId,null,groupId);return;}openModal('environment-signin',{envId,groupId,draft:{authId,displayName:'',email:'',access:'full',outcome:'connected'}});}
function clearAccountContext(){state.connectionEpoch++;state.loadingConnection=false;clearInvestigation();}
async function openEnvironment(envId,{route='explorer',groupId=null}={}){
 if(envId==='local-import'){await activateProfile('local-import',{route,groupId});persistTabContext();return;}
 if(!environmentEntry(envId)){beginEnvironmentEditor(envId,null,groupId);return;}
 const p=environmentAccount(envId);
 if(p){await activateProfile(p.id,{route,groupId});return;}
 clearAccountContext();state.activeProfileId=null;state.envId=envId;state.modal=null;resetFilters();state.route=route;persistTabContext();render({preserve:false});setHash();openEnvironmentAccounts(envId,groupId);
}
function saveEnvironment(){
 try{readEnvironmentDraft();const m=state.modal,d=m.draft,clean=validateEnvironmentEntry(d),existing=environmentEntry(clean.id);
  if(m.editId&&m.editId!==clean.id)throw new Error('An existing environment cannot be retargeted. Add a different environment instead.');
  if(m.editId){state.environmentEntries=state.environmentEntries.map(e=>e.id===clean.id?clean:e);recordActivity('Edit environment',{name:clean.name},'Display settings updated; accounts unchanged');state.modal=null;navigate('environments');toast('Environment updated. Account sessions are unchanged.');return;}
  if(!existing){state.environmentEntries.push(clean);state.environmentAccounts[clean.id]=null;recordActivity('Add environment',{name:clean.name},'Configuration only; explicit sign-in required');persistTabContext();}
  else recordActivity('Open saved environment',{name:existing.name},'Existing entry reused; settings and accounts unchanged');
  openEnvironmentAccounts(clean.id,m.groupId);toast(existing?'Environment already saved. Choose an account to continue.':'Environment saved. Choose an account to sign in.');
 }catch(e){editorError(e);}
}
function confirmEnvironmentSignin(){
 try{readEnvironmentDraft();const m=state.modal,d=m.draft,entry=environmentEntry(m.envId),env=DEMO_ENVIRONMENTS.find(e=>e.id===m.envId);if(!entry||!env)throw new Error('This environment is no longer saved. Add it again first.');
  let a=state.authProfiles.find(a=>a.id===d.authId);
  if(d.authId==='new'){
   const clean=validateAuthProfile({name:d.displayName||d.email,account:d.email,tenantId:env.tenantId,access:d.access||'full'});
   a=state.authProfiles.find(a=>a.tenantId===env.tenantId&&a.account.toLowerCase()===clean.account.toLowerCase());
   if(!a){if(state.authProfiles.length>=50)throw new Error('The demo supports up to 50 fictional accounts.');a={...clean,id:newProfileId('auth'),displayName:String(d.displayName||clean.displayName).trim().slice(0,80)};state.authProfiles.push(a);}
  }
  if(!a)throw new Error('Choose a demo account or enter a fictional .example account.');
  if(a.tenantId!==env.tenantId)throw new Error('Choose an account belonging to this sample tenant.');
  const outcome=['connected','interaction-required','consent-required','offline','target-mismatch'].includes(d.outcome)?d.outcome:'connected';
  let p=state.profiles.find(p=>p.envId===env.id&&p.authId===a.id);
  if(!p){p={id:newProfileId(),envId:env.id,authId:a.id,name:entry.name,favorite:false,revision:0,lastTestedAt:null};state.profiles.push(p);}
  p.revision++;p.status=outcome;p.bindingId=outcome==='connected'?`demo-binding-${p.id}-${p.revision}`:null;
  recordActivity('Sign in to environment',{name:`${entry.name} · ${a.account}`},`Simulated ${outcome}; explicit account selection`);
  rememberAccount(env.id,p.id);activateProfile(p.id,{groupId:outcome==='connected'?m.groupId:null});
 }catch(e){editorError(e);}
}
function handleEnvironmentAction(action,target){
 const envId=target.dataset.env||state.modal?.envId||state.envId,id=target.dataset.id,groupId=target.dataset.group||null,p=state.profiles.find(p=>p.id===id),entry=environmentEntry(envId);
 switch(action){
  case 'add-environment':{const env=DEMO_ENVIRONMENTS.find(e=>e.id===target.dataset.env)||DEMO_ENVIRONMENTS.find(e=>!environmentEntry(e.id))||DEMO_ENVIRONMENTS[0];openModal('environment-editor',{envId:env.id,editId:null,groupId,draft:{id:env.id,name:`${env.name} ${env.subtitle}`,url:`https://${env.url}`,favorite:false}});return true;}
  case 'edit-environment':beginEnvironmentEditor(envId);return true;
  case 'save-environment':saveEnvironment();return true;
  case 'favorite-environment':if(entry){entry.favorite=!entry.favorite;persist();render();}return true;
  case 'open-environment':openEnvironment(envId);return true;
  case 'environment-accounts':openEnvironmentAccounts(envId,groupId);return true;
  case 'add-environment-account':beginEnvironmentSignin(envId,'',groupId);return true;
  case 'sign-in-account':if(p)beginEnvironmentSignin(p.envId,p.authId,groupId);return true;
  case 'confirm-environment-signin':confirmEnvironmentSignin();return true;
  case 'use-environment-account':if(p){if(p.status==='connected')activateProfile(p.id,{groupId});else beginEnvironmentSignin(p.envId,p.authId,groupId);}return true;
  case 'sign-out-account':if(p){p.status='disconnected';p.bindingId=null;p.revision++;if(p.id===state.activeProfileId)clearAccountContext();recordActivity('Sign out of environment',p,'Only this environment/account link disconnected; no fallback identity');render();toast('Signed out here. Other environments and accounts are unchanged.');}return true;
  case 'forget-account':if(p)openModal('forget-environment-account',{envId:p.envId,profileId:p.id});return true;
  case 'confirm-forget-account':{const m=state.modal,p=state.profiles.find(p=>p.id===m.profileId);if(!p)return true;
   const wasSelected=environmentAccount(p.envId)?.id===p.id;state.profiles=state.profiles.filter(x=>x.id!==p.id);if(wasSelected)rememberAccount(p.envId,null);if(state.activeProfileId===p.id){clearAccountContext();state.activeProfileId=null;persistTabContext();}recordActivity('Forget environment account',p,'Removed here only; account selection is now explicit');openEnvironmentAccounts(p.envId);return true;}
  case 'test-environment':{const p=environmentAccount(envId);if(p)testProfile(p.id);else{openEnvironmentAccounts(envId);toast('Choose an account before testing environment access.','error');}return true;}
  case 'remove-environment':if(entry)openModal('remove-environment',{envId});return true;
  case 'confirm-remove-environment':{const id=state.modal.envId,entry=environmentEntry(id);if(!entry)return true;state.environmentEntries=state.environmentEntries.filter(e=>e.id!==id);state.profiles=state.profiles.filter(p=>p.envId!==id);delete state.environmentAccounts[id];
   if(state.envId===id){clearAccountContext();state.activeProfileId=null;state.envId='';}persistTabContext();recordActivity('Remove environment from Studio',{name:entry.name},'Local entry and account links removed; no Dataverse deletion');state.modal=null;navigate('environments');toast('Removed from Studio only. No Dataverse environment was deleted.');return true;}
  case 'export-environment':if(entry){download(`studio-environment-${entry.id}.json`,JSON.stringify(environmentTemplate(entry),null,2),'application/json');recordActivity('Export environment configuration',{name:entry.name},'No accounts, permissions, sessions or credentials included');toast('Environment configuration exported without accounts or sessions.');}return true;
  case 'import-environment':document.getElementById('profile-file-input')?.click();return true;
  case 'environment-tab':state.connectionTab=target.dataset.tab;render();return true;
  default:return false;
 }
}
function handleEnvironmentInput(el){
 const fields={'env-name':'name','env-url':'url','signin-name':'displayName','signin-email':'email'};
 if(fields[el.id]&&state.modal?.draft){state.modal.draft[fields[el.id]]=el.value;return true;}return false;
}
function handleEnvironmentChange(el){
 switch(el.id){
  case 'environment-select':openEnvironment(el.value,{route:state.route});return true;
  case 'env-target':{readEnvironmentDraft();const e=DEMO_ENVIRONMENTS.find(e=>e.id===el.value);if(e){Object.assign(state.modal.draft,{id:e.id,name:`${e.name} ${e.subtitle}`,url:`https://${e.url}`});state.modal.error=null;render();}return true;}
  case 'env-url':{readEnvironmentDraft();try{const e=validateEnvironmentUrl(el.value);if(!state.modal.editId){const d=state.modal.draft;Object.assign(d,{id:e.id,name:`${e.name} ${e.subtitle}`,url:`https://${e.url}`});}state.modal.error=null;render();}catch(e){editorError(e);}return true;}
  case 'env-favorite':state.modal.draft.favorite=el.checked;return true;
  case 'signin-account':readEnvironmentDraft();state.modal.draft.authId=el.value;state.modal.error=null;render();return true;
  case 'signin-access':state.modal.draft.access=el.value;return true;
  case 'signin-outcome':state.modal.draft.outcome=el.value;return true;
  case 'profile-file-input':{const file=el.files?.[0];if(!file)return true;(async()=>{try{if(file.size>65536)throw new Error('The environment template exceeds 64 KB.');const d=parseEnvironmentTemplate(await file.text());beginEnvironmentEditor(d.id,d);}catch(e){toast(e.message,'error');}})();return true;}
  default:return false;
 }
}

