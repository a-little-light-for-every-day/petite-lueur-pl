import{readyAvailable}from './ready-inventory.js';
import{loadOperations}from'./operations-store.js';import{balance,credit,operatingStatus}from'./operations-domain.js';
import {benefitCampaignProjection} from './benefit-sync-projection.js';
import {readStarTrace,readStarTraceAudit} from './star-trace-store.js';
import {eligibility,officialGiftCount} from './plave-star-trace.js';
export const mirrorSchema=`CREATE TABLE IF NOT EXISTS pl_ops_sync_deliveries(record_id TEXT NOT NULL,destination TEXT NOT NULL,projection_hash TEXT NOT NULL,delivered_hash TEXT,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,lease_until TEXT,next_retry_at TEXT,remote_id TEXT,remote_revision TEXT,error_code TEXT,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(record_id,destination));`;
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))).map(x=>x.toString(16).padStart(2,'0')).join('');
const destinations=['sheets','notion'];
export const operationsMirrorEnabled=env=>env.PL3_OPS_SYNC_ENABLED==='true'&&!!env.PL3_FORMAL_SYNC_SECRET&&!!env.PL3_FORMAL_SHEETS_WEBHOOK_URL;
const sourceId=o=>String(o.source_url||'').replace(/-/g,'').match(/[a-f0-9]{32}/i)?.[0]||null;
export function operationsMirrorDocuments(s,starTrace=null,starTraceAudit=[],{includeCampaigns=true}={}){
 const docs=s.orders.map(o=>{const invoices=s.invoices.filter(b=>b.order_id===o.id).map(b=>({...b,allocated_twd:s.allocations.filter(a=>a.invoice_id===b.id&&!a.reversed_at).reduce((n,a)=>n+a.amount_twd,0),outstanding_twd:balance(s,b)})),ids=invoices.map(b=>b.id),allocations=s.allocations.filter(a=>ids.includes(a.invoice_id)),receiptIds=[...new Set(allocations.map(a=>a.receipt_id))];return {record_id:o.id,kind:'order',source_id:sourceId(o),source_revision:o.source_revision||null,document:{order:{...o,...(o.group_id==='WEVERSE-PLAVE-STARTRACE-261106'?{star_trace_sale:s.groups.find(g=>g.id===o.group_id)?.sale_phase||'intake'}:{}),...((s.config.benefit_campaigns||[]).some(p=>p.entries.some(e=>e.order_id===o.id))?{benefit_campaigns:(s.config.benefit_campaigns||[]).filter(p=>p.entries.some(e=>e.order_id===o.id)).map(p=>({id:p.id,title:p.title,threshold_krw:50000,entries:p.entries.filter(e=>e.order_id===o.id),preference:p.preferences[o.email?.trim().toLowerCase()||'order:'+o.id]||null,tickets:(p.tickets||[]).filter(t=>t.order_ids.includes(o.id)),drawn_at:p.drawn_at||null}))}:{})},status:operatingStatus(s,o),invoices,allocations,receipts:s.receipts.filter(r=>receiptIds.includes(r.id)).map(r=>({...r,unallocated_credit_twd:credit(s,r)})),refunds:s.refunds.filter(r=>receiptIds.includes(r.receipt_id)),notices:s.notices.filter(n=>n.order_ids.includes(o.id)).map(({id,kind,status,version,gmail_message_id,gmail_thread_id,sent_at,error_code,invoice_ids})=>({id,kind,status,version,gmail_message_id,gmail_thread_id,sent_at,error_code,invoice_ids})),purchases:s.purchases.filter(p=>p.items.some(i=>i.order_id===o.id)).map(p=>({...p,items:p.items.filter(i=>i.order_id===o.id),allocation_history:(p.allocation_history||[]).filter(a=>a.items.some(i=>i.order_id===o.id)).map(a=>({...a,items:a.items.filter(i=>i.order_id===o.id)}))})),shipments:s.shipments.filter(p=>p.items.some(i=>i.order_id===o.id))}};});
 for(const stock of s.ready_stock||[]){
  const claims=(s.ready_claims||[]).filter(x=>x.stock_id===stock.id).map(x=>({...x}));
  docs.push({record_id:'inventory:'+stock.id,kind:'inventory',source_id:stock.notion_page_id||null,source_revision:stock.notion_revision||null,document:{stock:{...stock,available:readyAvailable(s,stock)},claims}});
 }
 for(const r of s.service_requests||[])docs.push({record_id:'request:'+r.id,kind:'request',source_id:sourceId(r),source_revision:r.source_revision||null,document:{request:r}});
 for(const campaign of includeCampaigns?s.config.benefit_campaigns||[]:[]){
  const projection=benefitCampaignProjection(s,campaign);
  docs.push({record_id:'benefit:'+projection.group_id,kind:'benefit',source_id:null,source_revision:null,document:{star_trace:projection}});
 }
 if(starTrace?.group_id){
  if(docs.some(d=>d.record_id==='benefit:'+starTrace.group_id))throw Error('STAR_TRACE_GROUP_COLLISION');
  const customers=starTrace.customers||[];
  docs.push({record_id:'benefit:'+starTrace.group_id,kind:'benefit',source_id:null,source_revision:null,document:{star_trace:{
   group_id:starTrace.group_id,customers,
   qualifications:customers.map(c=>({customer_order_id:c.customer_order_id,...eligibility(c.lines||[])})),
   official_orders:officialGiftCount(starTrace.official_orders||[]),
   received_cards:starTrace.cards||[],draw_order:starTrace.draw_order||[],
   draw_evidence:starTrace.draw_evidence||null,allocation:starTrace.allocation||null,
   notes:starTrace.notes||[],audit_events:starTraceAudit
  }}});
 }
 return docs;
}
async function documents(env){const {state,version}=await loadOperations(env);let starTrace=null,starTraceAudit=[];if(env.PL3_STAR_TRACE_SYNC_ENABLED==='true'){starTrace=(await readStarTrace(env)).document;starTraceAudit=await readStarTraceAudit(env);}const docs=operationsMirrorDocuments(state,starTrace,starTraceAudit,{includeCampaigns:env.PL3_BENEFIT_GROUP_SYNC_ENABLED==='true'});for(const d of docs)d.hash=await sha(canonical(d));return {docs,version};}
export async function operationsMirrorStatus(env){const {docs,version}=await documents(env);const rows=(await env.DB.prepare('SELECT * FROM pl_ops_sync_deliveries').all()).results||[];const stats={pending:0,delivered:0,conflict:0,retry:0,processing:0,blocked:0};for(const d of docs)for(const dst of destinations){const row=rows.find(r=>r.record_id===d.record_id&&r.destination===dst);if(row?.status==='blocked')stats.blocked++;else if(row?.status==='conflict')stats.conflict++;else if(row?.delivered_hash===d.hash)stats.delivered++;else if(row?.status==='processing'&&row.lease_until>new Date().toISOString())stats.processing++;else if(row?.status==='retry')stats.retry++;else stats.pending++;}return{ok:true,enabled:operationsMirrorEnabled(env),protocol:'pl3-operations-v1',source_version:version,records:docs.length,...stats,failures:rows.filter(r=>['retry','blocked'].includes(r.status)).map(r=>({record_id:r.record_id,destination:r.destination,status:r.status,error_code:r.error_code})),conflicts:rows.filter(r=>r.status==='conflict').map(r=>({record_id:r.record_id,destination:r.destination,error_code:r.error_code,remote_id:r.remote_id}))};}
async function sign(secret,body){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(body)))).map(x=>x.toString(16).padStart(2,'0')).join('');}
export async function drainOperationsMirror(env,{limit=2,transport=fetch}={}){
 if(!operationsMirrorEnabled(env))return{ok:false,error:'營運同步尚未啟用'};const url=new URL(env.PL3_FORMAL_SHEETS_WEBHOOK_URL);if(url.protocol!=='https:'||url.hostname!=='script.google.com'||!/^\/macros\/s\/[^/]+\/exec$/.test(url.pathname))throw Error('同步目的地不在允許清單');
 const {docs,version}=await documents(env);const rows=(await env.DB.prepare('SELECT * FROM pl_ops_sync_deliveries').all()).results||[];let handled=0;const results=[];
 for(const d of docs){for(const dst of destinations){if(handled>=Math.max(1,Math.min(limit,6)))break;let row=rows.find(r=>r.record_id===d.record_id&&r.destination===dst);const now=new Date().toISOString();if(['conflict','blocked'].includes(row?.status)||(row?.delivered_hash===d.hash&&!['pending','retry'].includes(row?.status))||row?.status==='processing'&&row.lease_until>now||row?.next_retry_at>now)continue;
  await env.DB.prepare("INSERT INTO pl_ops_sync_deliveries(record_id,destination,projection_hash,status) VALUES(?,?,?,'pending') ON CONFLICT(record_id,destination) DO UPDATE SET projection_hash=excluded.projection_hash,status='pending' WHERE pl_ops_sync_deliveries.status!='conflict' AND (pl_ops_sync_deliveries.status!='processing' OR pl_ops_sync_deliveries.lease_until<=?)").bind(d.record_id,dst,d.hash,now).run();
  const lease=new Date(Date.now()+180000).toISOString();const claim=await env.DB.prepare("UPDATE pl_ops_sync_deliveries SET status='processing',lease_until=?,attempts=attempts+1 WHERE record_id=? AND destination=? AND projection_hash=? AND status IN('pending','retry')").bind(lease,d.record_id,dst,d.hash).run();if(!claim.meta?.changes)continue;handled++;
  const event_id='ops:'+d.kind+':'+d.hash;const payload={protocol:'pl3-operations-v1',event_id,record_id:d.record_id,destination:dst,version,issued_at:new Date().toISOString(),projection:d,expected_remote_id:row?.remote_id||(dst==='notion'?d.source_id:null)||null,expected_remote_revision:row?.remote_revision||(dst==='notion'?d.source_revision:null)};
  let status='retry',error='SYNC_TRANSPORT_UNCERTAIN',ack=null;try{const body=canonical(payload);if(body.length>180000)throw Object.assign(Error('SYNC_PAYLOAD_LIMIT'),{fixed:true});const response=await transport(url.href,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body,signature:await sign(env.PL3_FORMAL_SYNC_SECRET,body)}),redirect:'follow',signal:AbortSignal.timeout(45000)});if(!response.ok)throw Error('receiver');const r=await response.json();if(r.conflict){status='conflict';error=r.error_code||'REMOTE_CHANGED';}else if(r.ok&&r.ack_event_id===event_id&&r.destination===dst&&r.remote_id&&r.remote_revision){status='delivered';error=null;ack=r;}else {error=r.error_code||'INVALID_ACK';if(['OPS_NOTION_ACCESS_DENIED','OPS_DESTINATION_ACCESS_DENIED','OPS_CONFIG_MISSING'].includes(error))status='blocked';}}catch(e){if(e.fixed){status='conflict';error=e.message;}}
  await env.DB.prepare("UPDATE pl_ops_sync_deliveries SET status=?,delivered_hash=CASE WHEN ?='delivered' THEN ? ELSE delivered_hash END,remote_id=COALESCE(?,remote_id),remote_revision=COALESCE(?,remote_revision),error_code=?,lease_until=NULL,next_retry_at=?,updated_at=CURRENT_TIMESTAMP WHERE record_id=? AND destination=? AND projection_hash=? AND status='processing' AND lease_until=?").bind(status,status,d.hash,ack?.remote_id||null,ack?.remote_revision||null,error,status==='retry'?new Date(Date.now()+60000).toISOString():null,d.record_id,dst,d.hash,lease).run();results.push({record_id:d.record_id,destination:dst,status,error_code:error});
 }}return{ok:true,handled,results};
}

export async function reviewOperationsConflict(env,body,{transport=fetch}={}){
 if(!operationsMirrorEnabled(env))return {ok:false,error:'OPS_REVIEW_DISABLED'};
 if(!body||typeof body.record_id!=='string'||body.record_id.length>120||!['review','resolve'].includes(body.action))return {ok:false,error:'OPS_REVIEW_INVALID'};
 const url=new URL(env.PL3_FORMAL_SHEETS_WEBHOOK_URL);
 if(url.protocol!=='https:'||url.hostname!=='script.google.com'||!/^\/macros\/s\/[^/]+\/exec$/.test(url.pathname))return {ok:false,error:'OPS_REVIEW_DESTINATION_INVALID'};
 const {docs,version}=await documents(env);
 const d=docs.find(x=>x.record_id===body.record_id&&x.kind==='order');
 const row=await env.DB.prepare("SELECT * FROM pl_ops_sync_deliveries WHERE record_id=? AND destination='notion' AND status='conflict'").bind(body.record_id).first();
 if(!d||!row)return {ok:false,error:'OPS_REVIEW_CONFLICT_MISSING'};
 const resolving=body.action==='resolve';
 if(resolving&&(body.confirmed!==true||body.projection_hash!==d.hash||!Array.isArray(body.approved_fields)||body.approved_fields.length>50||!body.fingerprint||!body.remote_revision||!body.remote_id))return {ok:false,error:'OPS_REVIEW_STALE_OR_UNAPPROVED'};
 const payload={protocol:'pl3-operations-v1',event_id:'ops-review:'+d.kind+':'+d.hash,action:body.action,record_id:d.record_id,destination:'notion',version,issued_at:new Date().toISOString(),projection:d,expected_remote_id:row.remote_id||d.source_id||null,expected_remote_revision:row.remote_revision||d.source_revision||null,...(resolving?{review_fingerprint:body.fingerprint,review_revision:body.remote_revision,review_remote_id:body.remote_id,approved_fields:body.approved_fields,confirmed:true}:{})};
 let result;
 try{
  const raw=canonical(payload);
  if(raw.length>180000)return {ok:false,error:'OPS_REVIEW_PAYLOAD_LIMIT'};
  const r=await transport(url.href,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body:raw,signature:await sign(env.PL3_FORMAL_SYNC_SECRET,raw)}),redirect:'follow',signal:AbortSignal.timeout(45000)});
  if(!r.ok)throw Error('receiver');
  result=await r.json();
 }catch(e){return {ok:false,error:resolving?'OPS_REVIEW_WRITE_UNCERTAIN':'OPS_REVIEW_TRANSPORT_UNAVAILABLE'};}
 if(!result.ok)return {ok:false,error:/^OPS_[A-Z_]+$/.test(result.error_code||'')?result.error_code:'OPS_REVIEW_RECEIVER_NOT_READY'};
 if(result.action!==body.action||result.record_id!==d.record_id||result.projection_hash!==d.hash)return {ok:false,error:'OPS_REVIEW_INVALID_ACK'};
 if(!resolving)return {...result,source_version:version};
 if(!result.verified||result.ack_event_id!=='ops:'+d.kind+':'+d.hash||result.destination!=='notion'||result.remote_id!==body.remote_id||!result.remote_revision)return {ok:false,error:'OPS_REVIEW_INVALID_ACK'};
 const latest=await documents(env);
 if(latest.docs.find(x=>x.record_id===d.record_id)?.hash!==d.hash)return {ok:false,error:'OPS_REVIEW_SOURCE_CHANGED_AFTER_WRITE'};
 const updated=await env.DB.prepare("UPDATE pl_ops_sync_deliveries SET status='delivered',projection_hash=?,delivered_hash=?,remote_id=?,remote_revision=?,error_code=NULL,next_retry_at=NULL,lease_until=NULL,updated_at=CURRENT_TIMESTAMP WHERE record_id=? AND destination='notion' AND status='conflict' AND projection_hash=? AND COALESCE(remote_revision,'')=?").bind(d.hash,d.hash,result.remote_id,result.remote_revision,d.record_id,row.projection_hash,row.remote_revision||'').run();
 if(updated.meta?.changes!==1)return {ok:false,error:'OPS_REVIEW_ACK_RACE'};
 return {...result,source_version:latest.version};
}
