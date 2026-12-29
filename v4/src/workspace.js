function icon(name,size=18,cls='') {return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" class="icon ${cls}" aria-hidden="true">${paths[name]||paths.grid}</svg>`;}

// MODULE: profiles.js
/** Connection-domain simulation. Contains no credentials, OAuth implementation or remote calls. */

const PROFILE_SCHEMA_VERSION=2;
const DEMO_AUTH_PROFILES=[
 {id:'auth-contoso-admin',name:'Contoso · administrator',tenantId:'contoso',account:'alex.morgan@contoso.example',displayName:'Alex Morgan',access:'full',method:'demo-delegated',description:'Synthetic full diagnostic access'},
 {id:'auth-contoso-support',name:'Contoso · support reader',tenantId:'contoso',account:'support@contoso.example',displayName:'Support analyst',access:'metadata',method:'demo-delegated',description:'Synthetic metadata-only access'},
 {id:'auth-fabrikam',name:'Fabrikam · engineering',tenantId:'fabrikam',account:'jordan.lee@fabrikam.example',displayName:'Jordan Lee',access:'full',method:'demo-delegated',description:'Synthetic engineering account'},
 {id:'auth-northwind',name:'Northwind · operations',tenantId:'northwind',account:'sam.taylor@northwind.example',displayName:'Sam Taylor',access:'full',method:'demo-delegated',description:'Synthetic service operations account'},
 {id:'auth-adventureworks',name:'Adventure Works · integrations',tenantId:'adventureworks',account:'riley.chen@adventureworks.example',displayName:'Riley Chen',access:'full',method:'demo-delegated',description:'Synthetic integration account'}
];
const DEMO_PROFILES=[
 {id:'conn-contoso-prod',name:'Contoso Production',envId:'contoso-prod',authId:'auth-contoso-admin',status:'connected',favorite:true},
 {id:'conn-contoso-support',name:'Contoso Production · Support',envId:'contoso-prod',authId:'auth-contoso-support',status:'connected',favorite:true},
 {id:'conn-contoso-sandbox',name:'Contoso Sandbox',envId:'contoso-sandbox',authId:'auth-contoso-admin',status:'connected',favorite:false},
 {id:'conn-contoso-uat',name:'Contoso UAT',envId:'contoso-uat',authId:'auth-contoso-admin',status:'connected',favorite:false},
 {id:'conn-fabrikam-prod',name:'Fabrikam Production',envId:'fabrikam-prod',authId:'auth-fabrikam',status:'connected',favorite:true},
 {id:'conn-fabrikam-dev',name:'Fabrikam Development',envId:'fabrikam-dev',authId:'auth-fabrikam',status:'connected',favorite:false},
 {id:'conn-northwind',name:'Northwind Operations',envId:'northwind-prod',authId:'auth-northwind',status:'connected',favorite:false},
 {id:'conn-adventureworks',name:'Adventure Works Integration',envId:'adventureworks-int',authId:'auth-adventureworks',status:'interaction-required',favorite:false}
].map(p=>({...p,revision:1,bindingId:p.status==='connected'?`demo-binding-${p.id}`:null,lastTestedAt:null}));
function newProfileId(prefix='conn'){return `${prefix}-${globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10)}`;}
function validateEnvironmentUrl(value){
 let url;try{url=new URL(value.includes('://')?value:`https://${value}`);}catch{throw new Error('Enter a valid HTTPS environment URL.');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||!['','/'].includes(url.pathname))throw new Error('Use an HTTPS environment origin without credentials, port, path, query or fragment.');
 const env=DEMO_ENVIRONMENTS.find(e=>e.url.toLowerCase()===url.hostname.toLowerCase());
 if(!env)throw new Error('This offline demo only connects to the seven bundled environment URLs. No remote connection will be attempted.');
 return env;
}
function validateProfile(input,authProfiles=DEMO_AUTH_PROFILES){
 const name=String(input.name||'').trim();if(!name||name.length>80)throw new Error('Enter a profile name between 1 and 80 characters.');
 const env=DEMO_ENVIRONMENTS.find(e=>e.id===input.envId);if(!env)throw new Error('Choose a bundled Dataverse environment.');
 if(input.url&&validateEnvironmentUrl(input.url).id!==env.id)throw new Error('The environment URL does not match the selected environment.');
 const auth=authProfiles.find(a=>a.id===input.authId);if(!auth)throw new Error('Choose an authentication profile.');
 if(auth.tenantId!==env.tenantId)throw new Error('The authentication account and target environment must belong to the same demo tenant.');
 return {name,envId:env.id,authId:auth.id,favorite:!!input.favorite};
}
function validateAuthProfile(input){
 const name=String(input.name||'').trim(),account=String(input.account||'').trim();
 if(!name||name.length>80)throw new Error('Enter an authentication profile name (1–80 characters).');
 if(!DEMO_ENVIRONMENTS.some(e=>e.tenantId===input.tenantId))throw new Error('Choose a demo tenant.');
 if(!/^[^\s@]+@[^\s@]+\.example$/.test(account)||account.length>120)throw new Error('Use a fictional account ending in .example, such as alex@contoso.example. Do not enter real credentials.');
 if(!['full','metadata'].includes(input.access))throw new Error('Choose a valid simulated diagnostic capability.');
 return {name,account,displayName:account.split('@')[0],tenantId:input.tenantId,access:input.access,method:'demo-delegated',description:'User-created fictional demo identity'};
}
function profileTemplate(profile,authProfiles=DEMO_AUTH_PROFILES){
 const env=DEMO_ENVIRONMENTS.find(e=>e.id===profile.envId),auth=authProfiles.find(a=>a.id===profile.authId);
 if(!env||!auth)throw new Error('This connection cannot be exported.');
 return {schemaVersion:PROFILE_SCHEMA_VERSION,kind:'dataverse-studio-demo-connection',name:profile.name,environmentUrl:`https://${env.url}`,tenantId:env.tenantId,authentication:{method:'demo-delegated',access:auth.access},notice:'Configuration only. No account session, credentials, tokens or bindings. Choose a demo account before connecting.'};
}
function parseProfileTemplate(text){
 let input;try{input=JSON.parse(text);}catch{throw new Error('The connection template is not valid JSON.');}
 if(input?.kind!=='dataverse-studio-demo-connection'||input.schemaVersion!==PROFILE_SCHEMA_VERSION)throw new Error('Choose a Studio v2 demo connection template.');
 const env=validateEnvironmentUrl(String(input.environmentUrl||''));
 const name=String(input.name||'Imported connection').trim().slice(0,80);
 // Allowlist selected fields only; imported sessions, keys, account identities and unknown fields are ignored.
 return {name,envId:env.id,url:`https://${env.url}`,authId:'',favorite:false,imported:true};
}
function sanitiseStoredProfiles(value,authProfiles){
 if(!Array.isArray(value))return DEMO_PROFILES.map(p=>({...p}));
 const out=[],seen=new Set();
 for(const p of value.slice(0,100)){try{if(typeof p.id!=='string'||seen.has(p.id))continue;const v=validateProfile(p,authProfiles);seen.add(p.id);const status=['connected','disconnected','interaction-required','consent-required','offline','target-mismatch'].includes(p.status)?p.status:'disconnected';out.push({...v,id:p.id,status,revision:Number.isSafeInteger(p.revision)?Math.max(1,p.revision):1,bindingId:status==='connected'?`demo-binding-${p.id}`:null,lastTestedAt:typeof p.lastTestedAt==='string'?p.lastTestedAt:null});}catch{}}
 return out;
}
function sanitiseStoredAuth(value){
 if(!Array.isArray(value))return DEMO_AUTH_PROFILES.map(a=>({...a}));
 const seen=new Set(),out=[];for(const a of value.slice(0,50)){try{if(typeof a.id!=='string'||seen.has(a.id))continue;out.push({...validateAuthProfile(a),id:a.id,displayName:String(a.displayName||a.account.split('@')[0]).trim().slice(0,80)});seen.add(a.id);}catch{}}return out;
}
function effectiveAccess(profile,authProfiles,preview='full'){
 const auth=authProfiles.find(a=>a.id===profile?.authId);
 return preview==='metadata'||auth?.access==='metadata'?'metadata':'full';
}
function projectGroups(groups,envId,access='full'){
 const scoped=groups.filter(g=>g.envId===envId);
 if(access==='full')return scoped;
 return scoped.map(g=>({...g,source:'native',coverage:g.coverage==='exceptions-only'?'exceptions-only':'metadata-only',description:'Trace text and instrumentation-only context are hidden for this demo identity.',customer:null,businessReference:null,executions:g.executions.map(e=>({...e,messageBlock:null,exception:null,events:[],spans:[],parentExecutionId:null,parentEvidence:null,payloadState:'restricted',source:'native',stage:null,stageSource:'not-captured',version:null,businessReference:null,recordId:null,initiatingUserId:null,initiatingUser:null,transactionObserved:null,businessUnit:null,systemJobId:null,retryAttempt:null,rank:null,status:e.status==='exception'?'exception':'unknown',errorMessage:null})),status:g.status==='exception'?'exception':'unknown'}));
}
function profileCapabilities(profile,authProfiles){
 const env=DEMO_ENVIRONMENTS.find(e=>e.id===profile.envId),auth=authProfiles.find(a=>a.id===profile.authId);
 return [{name:'Target organisation',ok:!!env&&auth?.tenantId===env.tenantId,detail:env?`${env.name} · ${env.subtitle} (${env.tenantName})`:'Unknown target'},
 {name:'Demo identity binding',ok:!!auth,detail:auth?auth.account:'Select an authentication profile'},
 {name:'Trace metadata',ok:!!env&&!!auth,detail:'Synthetic plug-in trace records available'},
 {name:'Trace payloads',ok:true,detail:auth?.access==='metadata'?'Restricted · metadata-only identity':'Readable · synthetic diagnostic text'},
 {name:'Capture coverage',ok:true,detail:`${env?.logging||'Unknown'} capture · synthetic retained history`},
 {name:'Network / credentials',ok:true,detail:'No network request or real authentication performed'}];
}

// MODULE: environments.js
/** Environment-first domain. Identity bindings stay separate and are never exported. */


const ENVIRONMENT_SCHEMA_VERSION = 3;
function defaultEnvironmentEntries() {
  return DEMO_ENVIRONMENTS.map(e => ({id:e.id, name:`${e.name} ${e.subtitle}`, favorite:['contoso-prod','fabrikam-prod'].includes(e.id)}));
}
function validateEnvironmentEntry(input) {
  const environment = DEMO_ENVIRONMENTS.find(e => e.id === input.id);
  if (!environment) throw new Error('Select one of the seven bundled sample environments.');
  if (input.url && validateEnvironmentUrl(input.url).id !== environment.id) throw new Error('The URL does not match this environment.');
  const name = String(input.name || '').trim();
  if (!name || name.length > 80) throw new Error('Enter a display name between 1 and 80 characters.');
  return {id:environment.id, name, favorite:!!input.favorite};
}
function sanitiseEnvironmentEntries(value, legacyProfiles = null) {
  if (!Array.isArray(value)) {
    const defaults = defaultEnvironmentEntries();
    if (!Array.isArray(legacyProfiles)) return defaults;
    return defaults.filter(e => legacyProfiles.some(p => p.envId === e.id)).map(e => {
      const links = legacyProfiles.filter(p => p.envId === e.id);
      return {...e, name:links[0]?.name || e.name, favorite:links.some(p => p.favorite)};
    });
  }
  const seen = new Set(), entries = [];
  for (const input of value.slice(0,100)) {
    try { const entry=validateEnvironmentEntry(input); if (!seen.has(entry.id)) {entries.push(entry);seen.add(entry.id);} } catch {}
  }
  return entries;
}
function environmentAccountLinks(envId, profiles, authProfiles) {
  const seen=new Set();
  return profiles.filter(p => {
    const a=authProfiles.find(a=>a.id===p.authId), env=DEMO_ENVIRONMENTS.find(e=>e.id===envId);
    if(p.envId!==envId || !a || a.tenantId!==env?.tenantId || seen.has(a.id)) return false;
    seen.add(a.id); return true;
  });
}
/** A remembered, disconnected identity must not be replaced by a more privileged one. */
function rememberedEnvironmentAccount(envId, profiles, remembered, activeProfileId=null) {
  if (Object.hasOwn(remembered,envId)) return profiles.find(p=>p.envId===envId && p.id===remembered[envId]) || null;
  const current=profiles.find(p=>p.envId===envId && p.id===activeProfileId);
  if(current) return current;
  const candidates=profiles.filter(p=>p.envId===envId);
  return candidates.length===1 ? candidates[0] : null;
}
function environmentTemplate(entry) {
  const clean=validateEnvironmentEntry(entry), env=DEMO_ENVIRONMENTS.find(e=>e.id===clean.id);
  return {schemaVersion:ENVIRONMENT_SCHEMA_VERSION, kind:'dataverse-studio-environment', name:clean.name, environmentUrl:`https://${env.url}`, tenantId:env.tenantId, notice:'Environment configuration only. Accounts, sessions, permissions and credentials are not included. Sign in separately.'};
}
function parseEnvironmentTemplate(text) {
  let input;try{input=JSON.parse(text);}catch{throw new Error('The environment template is not valid JSON.');}
  const isCurrent=input?.kind==='dataverse-studio-environment' && input.schemaVersion===3;
  const isLegacy=input?.kind==='dataverse-studio-demo-connection' && input.schemaVersion===2;
  if(!isCurrent&&!isLegacy) throw new Error('Choose a Studio environment template, or a legacy v2 connection template.');
  const env=validateEnvironmentUrl(String(input.environmentUrl||''));
  if(input.tenantId && input.tenantId!==env.tenantId) throw new Error('The template tenant does not match the environment.');
  // Explicit allowlist: never import account IDs, access claims, session bindings, or secrets.
  return {id:env.id,name:String(input.name||`${env.name} ${env.subtitle}`).trim().slice(0,80),favorite:false,url:`https://${env.url}`,imported:true};
}

// MODULE: ui.js




const h=escapeHtml;
const NAV_ITEMS=[['overview','grid','Overview'],['explorer','activity','Trace Explorer'],['analytics','chart','Analytics'],['investigations','bookmark','Investigations'],['scenarios','spark','Scenario library'],['environments','database','Environments'],['settings','settings','Settings']];
