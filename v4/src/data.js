function demoGuid(seed) {
  const s=Number(seed)>>>0;
  const part=n=>(Math.imul(s+n,2654435761)>>>0).toString(16).padStart(8,'0');
  return `${part(0)}-${part(1).slice(0,4)}-4${part(2).slice(1,4)}-a${part(3).slice(1,4)}-${part(4)}${part(5).slice(0,4)}`;
}
function demoExecution(seed,base,fields={}) {
  const name=fields.name || 'ValidateAccount';
  const ex={id:demoGuid(seed),envId:'contoso-prod',correlationId:demoGuid(900),requestId:demoGuid(901),name,typeName:`Contoso.Plugins.${name}`,message:'Update',entity:'account',depth:1,mode:'sync',operationType:'Plug-in',stepId:demoGuid(seed+10000),stage:40,stageSource:'instrumentation',version:'2.4.1',rank:1,startMs:base,durationMs:38,startedAt:new Date(base).toISOString(),createdAt:new Date(base+1200).toISOString(),status:'completed',exception:null,messageBlock:null,payloadState:'available',parentExecutionId:null,parentEvidence:null,source:'enhanced',spans:[],events:[],warnings:[],...fields};
  ex.startedAt=new Date(ex.startMs).toISOString();
  ex.createdAt=new Date(ex.startMs+ex.durationMs+10).toISOString();
  ex.typeName=fields.typeName||`${(fields.envId||'contoso').split('-')[0].replace(/^./, c=>c.toUpperCase())}.Plugins.${ex.name}`;
  if(ex.messageBlock===null)ex.messageBlock=`[${ex.name}] Enter ${ex.message} of ${ex.entity}\nExecution context: depth=${ex.depth}, mode=${ex.mode}\nValidating approved input fields. Payload values are not captured.\n${ex.status==='exception'?'Execution stopped: '+(ex.errorMessage||'A business rule rejected the operation.'):'Execution scope completed.'}`;
  if(ex.status==='exception' && !ex.exception)ex.exception=`Microsoft.Xrm.Sdk.InvalidPluginExecutionException: ${ex.errorMessage||'The operation could not be completed.'}\n   at ${ex.typeName}.Execute(IServiceProvider serviceProvider)\n   at Microsoft.Crm.Sandbox.SandboxWorker.ExecutePlugin()`;
  if(ex.source==='native'){ex.stageSource='current-registration';ex.versionSource='current-registration';ex.status=ex.status==='exception'?'exception':'unknown';}
  return ex;
}
function createSeedData() {
  const all=[], annotations=new Map();
  const base=DEMO_NOW-74000, c=demoGuid(900), r1=demoGuid(901), r2=demoGuid(902), r3=demoGuid(903);
  const root=demoGuid(102), enrich=demoGuid(105), leaf=demoGuid(106);
  const err='Postal code is required for country GB.';
  const records=[
    demoExecution(101,base,{name:'ValidateAccount',durationMs:18,stage:20,requestId:r1}),
    demoExecution(102,base+26,{name:'SynchroniseContacts',durationMs:894,requestId:r1,status:'exception',errorMessage:'Contact synchronisation failed. See the inner validation exception.',rank:2}),
    demoExecution(103,base+83,{name:'NormaliseContact',durationMs:44,depth:2,entity:'contact',requestId:r2,parentExecutionId:root,stage:20}),
    demoExecution(104,base+131,{name:'AuditContactChange',durationMs:8,depth:2,entity:'contact',requestId:r2,parentExecutionId:root,stage:40,rank:1}),
    demoExecution(105,base+140,{name:'EnrichContact',durationMs:749,depth:2,entity:'contact',requestId:r2,parentExecutionId:root,status:'exception',errorMessage:'Address validation failed.',rank:2}),
    demoExecution(106,base+218,{name:'ValidateAddress',durationMs:653,depth:3,entity:'customeraddress',message:'Create',requestId:r3,parentExecutionId:enrich,status:'exception',errorMessage:err,stage:20,
      messageBlock:'[ValidateAddress] Enter Create of customeraddress\nExecution context: depth=3, stage=20, mode=sync\nReading address validation policy: GB\nCalling configured address validation service\nDependency returned HTTP 422 (Unprocessable Entity)\nValidation rejected: postal code is required for country GB\nThrowing InvalidPluginExecutionException. No business payload captured.',
      events:[{offset:0,level:'info',text:'ValidateAddress execution started'},{offset:2,level:'debug',text:'Context resolved · depth 3 · PreOperation'},{offset:28,level:'info',text:'Address validation dependency started'},{offset:614,level:'error',text:'Dependency returned HTTP 422 · postal code missing'},{offset:653,level:'error',text:err}],
      spans:[{id:'dep-address',name:'POST /address/validate',target:'Address validation API',startMs:base+246,durationMs:586,status:'exception',mode:'sync',code:422,source:'instrumentation',requestId:null,depth:3}]
    })
  ];
  all.push(...records);
  annotations.set(c,{title:'Update account',scenario:'Nested validation failure',coverage:'instrumented',description:'A nested address-validation exception propagates through contact enrichment and account synchronisation.',defaultExecution:leaf});

  const b2=DEMO_NOW-210000,c2=demoGuid(910),pr=demoGuid(201);
  all.push(
    demoExecution(201,b2,{correlationId:c2,requestId:demoGuid(911),name:'QualifyLead',message:'QualifyLead',entity:'lead',durationMs:182}),
    demoExecution(202,b2+23,{correlationId:c2,requestId:demoGuid(912),name:'CreateOpportunity',message:'Create',entity:'opportunity',durationMs:127,depth:2,parentExecutionId:pr}),
    demoExecution(203,b2+1780,{correlationId:c2,requestId:demoGuid(913),name:'SendWelcomeNotification',message:'Create',entity:'opportunity',durationMs:235,mode:'async',depth:1,parentExecutionId:demoGuid(202),spans:[{id:'dep-mail',name:'POST /notifications',target:'Notification service',startMs:b2+1815,durationMs:151,status:'completed',mode:'async',code:202,source:'instrumentation'}]})
  );
  annotations.set(c2,{title:'Qualify lead',scenario:'Asynchronous continuation',coverage:'instrumented',description:'An explicitly linked asynchronous notification starts after the synchronous request completes.'});

  const b3=DEMO_NOW-420000,c3=demoGuid(920),np=demoGuid(301);
  all.push(
    demoExecution(301,b3,{correlationId:c3,requestId:demoGuid(921),name:'CalculateOrderTotals',message:'Update',entity:'salesorder',durationMs:384,source:'native'}),
    demoExecution(302,b3+58,{correlationId:c3,requestId:demoGuid(922),name:'ValidateOrderLine',message:'Update',entity:'salesorderdetail',depth:2,durationMs:91,source:'native'}),
    demoExecution(303,b3+161,{correlationId:c3,requestId:demoGuid(922),name:'ApplyLineDiscount',message:'Update',entity:'salesorderdetail',depth:2,durationMs:87,source:'native'})
  );
  annotations.set(c3,{title:'Update sales order',scenario:'Native correlation',coverage:'unknown',description:'The nested request has one timing/depth candidate. Its parent remains inferred, not proven.'});

  const b4=DEMO_NOW-680000,c4=demoGuid(930);
  all.push(
    demoExecution(401,b4,{correlationId:c4,requestId:demoGuid(931),name:'ApplyPricingPolicy',entity:'opportunity',durationMs:412,source:'native'}),
    demoExecution(402,b4+5,{correlationId:c4,requestId:demoGuid(932),name:'RecalculateForecast',entity:'opportunity',durationMs:401,source:'native'}),
    demoExecution(403,b4+65,{correlationId:c4,requestId:demoGuid(933),name:'UpdateForecastDetail',entity:'opportunityproduct',depth:2,durationMs:105,source:'native'})
  );
  annotations.set(c4,{title:'Update opportunity',scenario:'Ambiguous parent',coverage:'partial',description:'Two overlapping parent candidates satisfy the native evidence. The child operation is deliberately left unresolved.'});

  const patterns=[
    ['Create','contact',['ValidateContact','SetContactDefaults','AssignContactOwner']],
    ['Update','account',['ValidateAccount','UpdateAccountScore']],
    ['Create','incident',['ValidateCase','RouteCase','SetCasePriority']],
    ['Update','salesorder',['CalculateOrderTotals','ApplyTax']],
    ['Create','opportunity',['ValidateOpportunity','SetSalesTeam']],
    ['Delete','annotation',['ValidateDelete']],
    ['Update','contact',['NormaliseContact','SyncContactPreferences']],
    ['Create','task',['ValidateTask','NotifyTaskOwner']]
  ];
  for(let i=0;i<46;i++) {
    const envId=i<26?'contoso-prod':i<38?'contoso-sandbox':'fabrikam-dev';
    const [message,entity,names]=patterns[i%patterns.length];
    const corr=demoGuid(1000+i),requestId=demoGuid(2000+i);
    const groupBase=DEMO_NOW-(i+8)*175000-(i%3)*12300;
    const failed=i%7===2 || envId==='contoso-sandbox';
    const native=i%3===1 || envId==='contoso-sandbox';
    const slow=i%9===4;
    let offset=0;
    names.forEach((name,j)=>{
      if(envId==='contoso-sandbox' && j!==names.length-1)return;
      const duration=slow&&j===names.length-1?1430+i*7:18+(i*17+j*31)%134;
      const status=failed&&j===names.length-1?'exception':'completed';
      all.push(demoExecution(10000+i*10+j,groupBase+offset,{envId,correlationId:corr,requestId,name,message,entity,durationMs:duration,status,source:native?'native':'enhanced',stage:j===0?20:40,rank:j+1,mode:i%11===5?'async':'sync',errorMessage:i%2?'The owner does not have the required business-unit access.':'A required reference is missing.',payloadState:i===9?'restricted':'available'}));
      offset+=duration+8;
    });
    annotations.set(corr,{coverage:envId==='contoso-sandbox'?'exceptions-only':native?'unknown':'instrumented',scenario:envId==='contoso-sandbox'?'Exception-only capture':slow?'Slow execution':native?'Native trace':'Instrumented execution'});
  }
  const groups=groupExecutions(all);
  for(const group of groups)Object.assign(group,annotations.get(group.correlationId)||{});
  return groups;
}

/** Fictional workload catalogue. All names, identifiers and business records are synthetic. */
const WORKLOADS = [
 {key:'order',label:'Order fulfilment',message:'Create',entity:'salesorder',child:'salesorderdetail',names:['ValidateOrder','CalculateOrderTotals','ReserveInventory','PublishOrderEvent'],error:'Insufficient available stock for SKU AW-1042 in warehouse LON-01.',dependency:['POST /inventory/reservations','Inventory API'],customer:'Alpine Ski House'},
 {key:'case',label:'Customer service',message:'Create',entity:'incident',child:'task',names:['ValidateCase','EvaluateSlaPolicy','RouteCase','NotifyCaseOwner'],error:'No active routing rule matches product group Enterprise Support.',dependency:['POST /notifications','Notification service'],customer:'Fourth Coffee'},
 {key:'quote',label:'Quote pricing',message:'new_CalculateQuote',entity:'quote',child:'quotedetail',names:['ValidateQuoteRequest','LoadPricingRules','ApplyVolumeDiscount','CalculateQuoteTax'],error:'The external pricing service did not respond within the configured timeout.',dependency:['POST /pricing/calculate','Pricing gateway'],customer:'Litware'},
 {key:'lead',label:'Lead qualification',message:'QualifyLead',entity:'lead',child:'opportunity',names:['ValidateQualification','ResolveAccount','CreateOpportunity','AssignSalesTeam'],error:'An active opportunity already exists for this lead and product family.',dependency:['GET /enrichment/company','Company enrichment'],customer:'Blue Yonder Airlines'},
 {key:'invoice',label:'Invoice posting',message:'new_PostInvoice',entity:'invoice',child:'invoicedetail',names:['ValidateInvoice','ResolveLedgerMapping','PostLedgerEntry','UpdateInvoiceStatus'],error:'Finance integration returned 503 Service Unavailable; posting was not confirmed.',dependency:['POST /ledger/entries','Finance integration'],customer:'Coho Winery'},
 {key:'contact',label:'Customer synchronisation',message:'Update',entity:'contact',child:'customeraddress',names:['NormaliseContact','ValidateContactPreferences','SynchroniseAddress','PublishCustomerUpdate'],error:'A record with this alternate key already exists. Duplicate email key rejected.',dependency:['PATCH /customers/profile','Customer data platform'],customer:'Tailspin Toys'},
 {key:'asset',label:'Field service',message:'Update',entity:'msdyn_workorder',child:'msdyn_workorderservice',names:['ValidateWorkOrder','CalculateTravelWindow','AssignTechnician','NotifyDispatch'],error:'The selected technician is not available in the requested service window.',dependency:['POST /dispatch/schedule','Dispatch API'],customer:'A. Datum Corporation'},
 {key:'credit',label:'Credit approval',message:'new_ApproveCredit',entity:'account',child:'new_creditassessment',names:['ValidateCreditRequest','ReadCreditPolicy','AssessCreditExposure','RecordCreditDecision'],error:'The caller does not have the required privilege for credit-approval operations.',dependency:['GET /risk/score','Credit risk service'],customer:'City Power & Light'},
 {key:'consent',label:'Consent management',message:'Update',entity:'contact',child:'new_consent',names:['ValidateConsentChange','ResolveConsentPolicy','UpdateChannelPreferences','AuditConsentChange'],error:'Consent policy version has changed. Reload the record before resubmitting.',dependency:['POST /consent/events','Consent event sink'],customer:'Proseware'},
 {key:'shipment',label:'Shipment booking',message:'new_BookShipment',entity:'new_shipment',child:'new_shipmentitem',names:['ValidateShipment','ResolveCarrierService','BookCarrierCollection','SaveTrackingReference'],error:'Carrier booking returned HTTP 429. Retry-After: 30 seconds.',dependency:['POST /shipments/book','Carrier gateway'],customer:'Consolidated Messenger'},
 {key:'renewal',label:'Contract renewal',message:'Update',entity:'contract',child:'contractdetail',names:['ValidateRenewal','CalculateRenewalPrice','ApplyContractEntitlements','QueueRenewalNotice'],error:'The contract end date must be later than the current service period.',dependency:['POST /documents/renewal','Document service'],customer:'Trey Research'},
 {key:'delete',label:'Retention cleanup',message:'Delete',entity:'annotation',child:'new_retentionaudit',names:['ValidateRetentionPolicy','VerifyLegalHold','RemoveDocumentReference','WriteRetentionAudit'],error:'Deletion is blocked because the record is subject to a legal hold.',dependency:['DELETE /documents/reference','Document repository'],customer:'Woodgrove Bank'}
];
function seededRandom(seed) {let x=seed>>>0;return ()=>{x=(Math.imul(1664525,x)+1013904223)>>>0;return x/4294967296;};}
function richLog(ex,work,reference) {
  const lines=[`[${ex.name}] Enter ${ex.message}(${ex.entity})`,
    `CorrelationId=${ex.correlationId}; RequestId=${ex.requestId}`,
    `Context: depth=${ex.depth}; stage=${ex.stage}; mode=${ex.mode}; isolation=Sandbox`,
    `Business reference=${reference}; test tenant=${ex.envId}; all values synthetic`,
    `Assembly=${ex.typeName.split('.').slice(0,2).join('.')}; version=${ex.version}`,
    'Filtering attributes matched; pre-image and target schema validated.',
    `Policy evaluation: ${work.label}; policy version 2026.12; region EU/US configured per tenant.`,
    'Input attributes and secure configuration deliberately excluded from trace output.'];
  if(ex.spans.length)for(const span of ex.spans)lines.push(`Dependency ${span.name}: target=${span.target}; status=${span.code}; elapsed=${span.durationMs} ms`);
  lines.push(ex.status==='exception'?`ERROR: ${ex.errorMessage||work.error}`:`Business rule evaluation completed; elapsed=${ex.durationMs} ms.`,
    ex.status==='exception'?'Throwing InvalidPluginExecutionException. Business transaction outcome must be checked separately.':'Execution scope completed. This trace does not establish transaction commit.');
  return lines.join('\n');
}
function generatedWorkload(index,{envId,base,work,flavour='standard',featured=false}={}) {
  const random=seededRandom(761+index*41),env=DEMO_ENVIRONMENTS.find(e=>e.id===envId)||DEMO_ENVIRONMENTS[index%DEMO_ENVIRONMENTS.length];
  work=work||WORKLOADS[index%WORKLOADS.length];
  base=base??DEMO_NOW-1000000-Math.floor(random()*14*86400000);
  const corr=demoGuid(300000+index),r0=demoGuid(600000+index*8),r1=demoGuid(600001+index*8),r2=demoGuid(600002+index*8);
  const key=1000000+index*20,ref=`${work.key.toUpperCase()}-${String(20260000+index)}`;
  const native=flavour==='ambiguous'||flavour==='orphan'||env.logging==='Exceptions'||(index%5===0&&!featured);
  const slow=flavour==='slow'||flavour==='nplusone'||index%19===0;
  const fail=['validation','retry','access','rollback','duplicate','truncated','recursion','timeout'].includes(flavour)||index%13===0||env.logging==='Exceptions';
  const total=slow?4800+Math.floor(random()*2200):flavour==='timeout'?30000:480+Math.floor(random()*1400);
  const stageVersion=Math.floor(index/12)%4===0?'3.8.0':'3.7.2',source=native?'native':'enhanced';
  const recordId=demoGuid(1500000+index),userId=demoGuid(1600000+index%23);
  const common={envId:env.id,correlationId:corr,requestId:r0,message:work.message,entity:work.entity,source,version:stageVersion,businessReference:ref,recordId,initiatingUserId:userId,initiatingUser:['Avery Morgan','Riley Chen','Jordan Patel','Sam Taylor'][index%4],businessUnit:['Commercial Sales','Customer Operations','Finance','Field Services'][index%4],transactionObserved:flavour==='rollback'?'rollback recorded by synthetic fixture':'not established'};
  const rec=[];
  function add(offset,extra) {const ex=demoExecution(key+rec.length,base+offset,{...common,...extra});ex.stepId=demoGuid(2400000+WORKLOADS.indexOf(work)*1000+ex.stage*10+(ex.mode==='async'?1:0)+rec.length);ex.messageBlock=richLog(ex,work,ref);if(native){ex.recordId=null;ex.initiatingUserId=null;ex.initiatingUser=null;ex.businessUnit=null;ex.businessReference=null;}ex.events=native?[]:[{offset:0,level:'info',text:`${ex.name} started`},{offset:Math.round(ex.durationMs*.25),level:'debug',text:'Execution context and policy resolved'},{offset:ex.durationMs,level:ex.status==='exception'?'error':'info',text:ex.status==='exception'?(ex.errorMessage||work.error):'Execution scope completed'}];rec.push(ex);return ex;}
  add(0,{name:work.names[0],stage:10,durationMs:14+index%32});
  const parent=add(55,{name:work.names[1],stage:40,durationMs:total,status:fail?'exception':'completed',errorMessage:work.error,rank:2});
  const parentIdentity=native?null:parent.id;
  add(100,{name:work.names[2],stage:20,entity:work.child,message:'Create',requestId:r1,depth:2,durationMs:Math.round(total*.22),parentExecutionId:parentIdentity});
  const depDuration=slow?Math.round(total*.62):Math.round(total*.36);
  const leaf=add(110+Math.round(total*.23),{name:work.names[3],stage:40,entity:work.child,message:'Create',requestId:r1,depth:2,durationMs:Math.round(total*.65),parentExecutionId:parentIdentity,status:fail?'exception':'completed',errorMessage:work.error,
    spans:!native&&index%3!==1?[{id:`dependency-${key}`,name:work.dependency[0],target:work.dependency[1],startMs:base+150+Math.round(total*.23),durationMs:depDuration,status:fail?'exception':'completed',mode:'sync',code:fail?(flavour==='retry'?429:flavour==='timeout'?504:({invoice:503,credit:403,contact:409}[work.key]||422)):200,source:'instrumentation',depth:2}]:[]});
  if(index%3===0||featured)add(total+95,{name:'WriteOperationAudit',durationMs:17+index%47,stage:40,rank:3});
  if(index%7===0||flavour==='async'||flavour==='retry'){
    const async=add(total+1300,{name:flavour==='retry'?'RetryIntegrationDelivery':'DeliverIntegrationEvent',requestId:r2,mode:'async',depth:1,parentExecutionId:native?null:leaf.id,durationMs:120+index%500,status:'completed',systemJobId:demoGuid(1800000+index),retryAttempt:flavour==='retry'?2:1});
    async.messageBlock+=flavour==='retry'?'\nExplicit synthetic retry relationship: attempt 2 completed. The first attempt remains an observed exception.':'\nAsynchronous scope started after the synchronous operation; queue latency is not included in plug-in duration.';
  }
  if(flavour==='nplusone'&&!native){leaf.spans=Array.from({length:24},(_,i)=>({id:`nplus-${key}-${i}`,name:`RetrieveMultiple pricing rule (${i+1}/24)`,target:'Dataverse organisation service',startMs:leaf.startMs+i*100,durationMs:90,status:'completed',mode:'sync',code:200,source:'instrumentation',depth:2}));leaf.messageBlock=richLog(leaf,work,ref);}
  if(flavour==='missing'){leaf.messageBlock=null;leaf.payloadState='unavailable';leaf.durationMs=null;leaf.warnings=['Duration not captured','Trace payload was not exported'];}
  if(flavour==='truncated'){leaf.messageBlock='[Beginning of original trace missing]\n'+Array.from({length:72},(_,i)=>`Diagnostic item ${String(i+120).padStart(3,'0')}: input attribute omitted; policy evaluation continued for synthetic record ${ref}.`).join('\n')+'\nERROR: '+work.error;leaf.warnings=['Trace text may be truncated; oldest lines were not captured'];leaf.payloadState='truncated';}
  if(flavour==='orphan'){for(const e of rec){e.depth+=2;e.parentExecutionId=null;e.source='native';e.status=e.exception?'exception':'unknown';}rec.splice(0,2);}
  if(flavour==='recursion'){
    let prev=leaf;for(let d=3;d<=6;d++){const next=add(leaf.startMs-base+10*(d-2),{name:'RecalculateParentRollup',entity:'account',message:'Update',requestId:demoGuid(1900000+index*10+d),depth:d,parentExecutionId:prev.id,durationMs:Math.max(12,leaf.durationMs-25*(d-2)),status:'exception',errorMessage:'Repeated parent rollup update detected by the application recursion guard.'});prev=next;}
  }
  const used=env.logging==='Exceptions'?rec.filter(e=>e.status==='exception'):rec;
  const groups=groupExecutions(used);
  for(const group of groups)Object.assign(group,{coverage:env.logging==='Exceptions'?'exceptions-only':['missing','orphan','truncated'].includes(flavour)?'partial':native?'unknown':'instrumented',scenario:featured?flavour.replace(/\b\w/g,c=>c.toUpperCase()):slow?'Slow execution':fail?'Business rule exception':index%7===0?'Async integration':native?'Native trace':'Instrumented execution',workload:work.label,businessReference:ref,customer:work.customer,description:`${work.label} for fictional customer ${work.customer}. ${fail?'A downstream rule or dependency reported an exception.':'Review the execution chain and dependency timings.'}`,featured,flavour,defaultExecution:leaf.id,archive:true});
  return groups;
}
const SCENARIO_GUIDES = {
 validation:{title:'A failure that travels up the stack',lesson:'Follow the nested validation exception to its earliest observed execution; distinguish propagation from a separate failure.',tag:'Nested exception'},
 async:{title:'The work that happens afterwards',lesson:'Follow the explicitly captured async link. The observed interval includes queue separation and is not user-request latency.',tag:'Async continuation'},
 native:{title:'Useful inference, not certainty',lesson:'Inspect the native parent candidate and switch inference off. The depth/timing relationship is a hypothesis.',tag:'Native correlation'},
 ambiguous:{title:'Two parents, no guesswork',lesson:'Open Evidence on the child request. Both timing candidates remain visible and neither is selected.',tag:'Ambiguous parent'},
 retry:{title:'Throttled, then delivered',lesson:'Inspect the failed carrier request and its explicit synthetic retry attempt; successful retry does not erase the original exception.',tag:'429 + retry'},
 slow:{title:'Where did the time go?',lesson:'Inspect a slow pricing dependency and compare another quote trace. Nested durations must not be added together.',tag:'Slow dependency'},
 access:{title:'The right operation, the wrong permission',lesson:'Inspect the business-rule privilege rejection. This is an execution exception, distinct from Studio connection permissions.',tag:'Access denial'},
 rollback:{title:'Logs survive a rejected operation',lesson:'Review the recorded failure and propagation. Trace existence and completed scopes do not prove business-data commit.',tag:'Rollback'},
 duplicate:{title:'An alternate-key collision',lesson:'Inspect contact synchronisation and the duplicate-key exception without exposing actual customer input values.',tag:'Duplicate key'},
 truncated:{title:'The beginning is missing',lesson:'Observe the truncation warning and partial coverage. Never invent missing lines or their timestamps.',tag:'Truncated trace'},
 missing:{title:'Working with incomplete evidence',lesson:'A missing duration and unavailable trace payload stay unknown; inspect the remaining records without fabricating timing.',tag:'Missing data'},
 orphan:{title:'A child without its caller',lesson:'A depth-three native operation has no captured parent. It stays unresolved instead of attaching to a nearby record.',tag:'Orphan operation'},
 recursion:{title:'A depth-six feedback loop',lesson:'Follow repeated account rollups through six levels and inspect the application recursion-guard exception.',tag:'Recursion'},
 nplusone:{title:'Twenty-four avoidable queries',lesson:'Expand individual Dataverse dependency calls and inspect the repeated pricing-rule reads within one plug-in execution.',tag:'N+1 dependency calls'},
 timeout:{title:'An integration times out',lesson:'Inspect the external dependency and its synthetic 504 outcome. The trace duration is measured, not inferred from message text.',tag:'Integration timeout'}
};
function createDemoData() {
  const result=createSeedData();
  const first=result.filter(g=>g.envId==='contoso-prod').slice(0,4);
  ['validation','async','native','ambiguous'].forEach((flavour,i)=>Object.assign(first[i],{featured:true,flavour,businessReference:['ACC-2026-01482','LEAD-2026-03941','SO-2026-08412','OPP-2026-07314'][i],customer:['Alpine Ski House','Litware','Tailspin Toys','Fourth Coffee'][i],archive:true}));
  const featured=[['retry','contoso-prod',9],['slow','contoso-prod',2],['access','contoso-sandbox',7],['rollback','contoso-prod',4],['duplicate','contoso-prod',5],['truncated','contoso-prod',0],['missing','contoso-prod',6],['orphan','contoso-prod',8],['recursion','contoso-uat',7],['nplusone','fabrikam-prod',2],['timeout','adventureworks-int',4]];
  featured.forEach(([flavour,envId,wi],i)=>result.push(...generatedWorkload(5000+i,{envId,base:DEMO_NOW-(i+9)*110000,work:WORKLOADS[wi],flavour,featured:true})));
  for(let i=0;i<2400;i++){
    const env=DEMO_ENVIRONMENTS[i%7],day=i%5===0?(i%13)+1:0;
    const base=DEMO_NOW-(i<70?2800000+i*75000:3600000+((i*127321)%79000000))-day*86400000;
    result.push(...generatedWorkload(i,{envId:env.id,base}));
  }
  return result.sort((a,b)=>(b.startMs??0)-(a.startMs??0)||a.id.localeCompare(b.id));
}
function datasetInventory(groups) {
  const executions=groups.flatMap(g=>g.executions);
  return {groups:groups.length,executions:executions.length,dependencies:executions.reduce((n,e)=>n+(e.spans?.length||0),0),environments:new Set(groups.map(g=>g.envId)).size,tenants:4,featured:groups.filter(g=>g.featured).length,pluginTypes:new Set(executions.map(e=>e.typeName)).size,firstStart:new Date(Math.min(...groups.map(g=>g.startMs).filter(Number.isFinite))).toISOString(),snapshot:new Date(DEMO_NOW).toISOString()};
}
function createSimulationBatch(batch=1,envId='contoso-prod') {
  return Array.from({length:5},(_,i)=>generatedWorkload(10000+batch*10+i,{envId,base:DEMO_NOW+batch*60000+i*3000,work:WORKLOADS[(batch+i)%WORKLOADS.length]})).flat();
}

// MODULE: icons.js
const paths={
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  activity:'<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  chart:'<path d="M4 3v17h17M8 15v-4m5 4V7m5 8V4"/>',
  folder:'<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  layers:'<path d="m12 3 10 6-10 6L2 9l10-6Zm-9 11 9 5 9-5M3 18l9 5 9-5"/>',
  settings:'<path d="m9 3-.5 3-2 .9L4 6l-2 3 2 2v2l-2 2 2 3 2.5-.9 2 .9.5 3h4l.5-3 2-.9 2.5.9 2-3-2-2v-2l2-2-2-3-2.5.9-2-.9L14 3Z"/><circle cx="11.5" cy="12" r="3"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  checkCircle:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  alert:'<path d="m10.2 4-8 14a1.5 1.5 0 0 0 1.3 2h17a1.5 1.5 0 0 0 1.3-2l-8-14a1.5 1.5 0 0 0-2.6 0Z"/><path d="M12 9v4m0 3v.1"/>',
  error:'<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m-6 0 6-6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 6.1A8 8 0 0 1 20 12M4 12a8 8 0 0 0 13.9 5.9"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  bookmark:'<path d="M6 3h12v18l-6-4-6 4z"/>',
  filter:'<path d="M4 6h16M7 12h10m-7 6h4"/>',
  code:'<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-12-2 18"/>',
  tree:'<rect x="3" y="3" width="6" height="5" rx="1"/><rect x="15" y="10" width="6" height="5" rx="1"/><rect x="15" y="18" width="6" height="4" rx="1"/><path d="M6 8v12h9m-9-7h9"/>',
  list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h.1M3 12h.1M3 19h.1"/>',
  waterfall:'<path d="M3 5h10M7 10h10M11 15h8M16 20h5"/>',
  shield:'<path d="M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6z"/><path d="m8 12 3 3 5-6"/>',
  globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z"/>',
  database:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
  bolt:'<path d="m13 2-9 12h7l-1 8L21 9h-8z"/>',
  external:'<path d="M14 3h7v7M21 3 10 14M10 3H3v18h18v-7"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon:'<path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3v.1"/>',
  link:'<path d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 1 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"/>',
  play:'<path d="m7 4 14 8-14 8z"/>',
  pause:'<path d="M8 4v16M16 4v16"/>',
  trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/>',
  command:'<path d="M8 8H5a3 3 0 1 1 3-3v14a3 3 0 1 1-3-3h14a3 3 0 1 1-3 3V5a3 3 0 1 1 3 3Z"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 5v3"/>',
  spark:'<path d="m12 2 2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8z"/>',
  minus:'<path d="M5 12h14"/>',
  sort:'<path d="M8 4v16m-4-4 4 4 4-4m4-12v16m-4-16 4-4 4 4"/>',
  eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'
};
