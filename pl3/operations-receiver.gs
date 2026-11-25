/** PL3 operations receiver. Appended to the existing isolated receiver project.
 * Uses the existing server-side HMAC secret and Notion integration token.
 * No credentials, bank transfer, purchase, or customer email execution is exposed.
 * Original business workbook permissions were checked private before enabling.
 */
const OPS_BOOK_ID='1Ts9N_UCnn5YITrT6M3CmliKswB78q6gtoxQR9zNkEPI';
const OPS_ORDER_SOURCE='8c7c6206-6e5a-4850-aac6-712d261432a5';
const OPS_REQUEST_SOURCE='2e870f14-4ca7-4fde-bad8-39e30dea5e25';
const OPS_STOCK_SOURCE='8c9ed868-0266-4446-93ab-a2b8c0166749';
const OPS_HEADERS=['entity_id','ops_version','sha256','amount_twd','status','summary','document_json','updated_at'];
function opsPlain_(p){return (p&&p[p.type]||[]).map(x=>x.plain_text||x.text&&x.text.content||'').join('');}
function opsText_(s){const t=String(s||'');if(t.length>160000)throw Error('OPS_PAYLOAD_LIMIT');const out=[];for(let i=0;i<t.length;i+=1900)out.push({type:'text',text:{content:t.slice(i,i+1900)}});return out;}
function opsResponse_(data){return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);}
function opsConfig_(){const p=PropertiesService.getScriptProperties(),qa=p.getProperty('PL3_OPS_QA_MODE')==='true';const secret=p.getProperty(qa?'PL3_OPS_QA_SECRET':'PL3_FORMAL_SYNC_SECRET'),token=p.getProperty(qa?'PL3_OPS_QA_NOTION_TOKEN':'PL3_FORMAL_NOTION_TOKEN');const bookId=qa?p.getProperty('PL3_OPS_QA_SPREADSHEET_ID'):OPS_BOOK_ID,benefitSource=p.getProperty(qa?'PL3_OPS_QA_BENEFIT_SOURCE_ID':'PL3_STAR_TRACE_NOTION_DATA_SOURCE_ID');if(!secret||!token||!bookId||!benefitSource||qa&&(bookId===OPS_BOOK_ID||benefitSource===p.getProperty('PL3_STAR_TRACE_NOTION_DATA_SOURCE_ID')))throw Error('OPS_CONFIG_MISSING');return {secret,PL3_FORMAL_NOTION_TOKEN:token,bookId,benefitSource,qa};}
function opsVerify_(raw,p){if(!raw||typeof raw.body!=='string'||raw.body.length>180000||!/^[a-f0-9]{64}$/.test(raw.signature||''))throw Error('OPS_SIGNATURE_INVALID');const expected=formalHex_(Utilities.computeHmacSha256Signature(raw.body,p.secret,Utilities.Charset.UTF_8));let bad=0;for(let i=0;i<64;i++)bad|=expected.charCodeAt(i)^raw.signature.charCodeAt(i);if(bad)throw Error('OPS_SIGNATURE_INVALID');const v=JSON.parse(raw.body);if(v.protocol!=='pl3-operations-v1'||!['notion','sheets'].includes(v.destination)||!['order','request','benefit','inventory'].includes(v.projection&&v.projection.kind)||v.record_id!==v.projection.record_id||v.event_id!==(v.action?'ops-review:':'ops:')+v.projection.kind+':'+v.projection.hash||!Number.isFinite(Date.parse(v.issued_at))||Math.abs(Date.now()-Date.parse(v.issued_at))>600000||!Number.isInteger(v.version))throw Error('OPS_MESSAGE_INVALID');if(v.projection.kind==='benefit'&&(!v.projection.document||!v.projection.document.star_trace||v.record_id!=='benefit:'+v.projection.document.star_trace.group_id))throw Error('OPS_MESSAGE_INVALID');return v;}
function opsCanonical_(x){if(x===null||typeof x!=='object')return JSON.stringify(x);if(Array.isArray(x))return '['+x.map(opsCanonical_).join(',')+']';return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+opsCanonical_(x[k])).join(',')+'}';}
function opsBenefitRows_(d,put){
 const s=d.star_trace,g=s.group_id,a=s.allocation||{},id=(type,key)=>g+':'+type+':'+key;
 put('特典活動',{id:g,name:'STAR TRACE',status:a.allocated?'已抽籤':'待抽籤',group_id:g,customer_count:(s.customers||[]).length,qualification_count:(s.qualifications||[]).reduce((n,q)=>n+q.slots,0),official_gifts_expected:(s.official_orders||[]).reduce((n,o)=>n+o.gifts_expected,0),cards_received:(s.received_cards||[]).length,draw_evidence:s.draw_evidence||null,notes:s.notes||[]});
 for(const c of s.customers||[])put('特典客單',{...c,id:id('customer',c.customer_order_id)});
 for(const q of s.qualifications||[])put('特典資格',{...q,id:id('qualification',q.customer_order_id)});
 for(const o of s.official_orders||[])put('特典官方訂單',{...o,id:id('checkout',o.official_order_id)});
 for(const [i,c]of (s.received_cards||[]).entries())put('特典實寄卡',{...c,id:id('card',c.id||c.card_id||i)});
 for(const [i,x]of (s.draw_order||[]).entries())put('特典抽籤',{id:id('draw',i+1),rank:i+1,slot_id:typeof x==='string'?x:x.slot_id,draw_value:x,draw_evidence:s.draw_evidence||null});
 for(const [i,x]of (a.allocated||[]).entries())put('特典排卡',{...x,id:id('allocation',x.slot_id||i)});
 for(const [i,x]of (a.unallocated||[]).entries())put('特典未配資格',{...x,id:id('unallocated',x.slot_id||i)});
 for(const [i,x]of (a.extra_cards||[]).entries())put('特典餘卡',{...x,id:id('extra',x.id||x.card_id||i)});
 for(const [i,x]of (a.adjustment_history||[]).entries())put('特典調整',{...x,id:id('adjustment',i+1)});
 for(const [i,x]of (a.packing_history||[]).entries())put('特典出貨',{...x,id:id('packing',i+1)});
 for(const x of s.audit_events||[])put('特典操作稽核',{...x,id:id('event',x.event_id)});
}
function opsRows_(v){const d=v.projection.document;const rows=[];const put=(kind,x)=>{const doc=opsCanonical_(x);if(doc.length>45000)throw Error('OPS_SHEET_CELL_LIMIT');rows.push({kind,id:String(x.id),amount:Number.isSafeInteger(x.amount_twd)?x.amount_twd:Number.isSafeInteger(x.goods_twd)?x.goods_twd:null,status:String(x.live_status||x.status||''),summary:String(x.name||x.description||x.official_order||x.tracking||x.phase||x.transaction_id||x.id).slice(0,500),json:doc});};
 if(v.projection.kind==='benefit'){opsBenefitRows_(d,put);return rows;}if(v.projection.kind==='request'){put('詢價委託',d.request);return rows;}if(v.projection.kind==='inventory'){put('備貨庫存',{...d.stock,status:d.stock.published?'公開':'未公開'});for(const c of d.claims||[])put('備貨認領',c);return rows;}put('客單',{...d.order,live_status:d.status});if(d.star_trace){const benefit=d.star_trace,quantity=(benefit.allocations||[]).length;put('特典分配',{id:d.order.id+':star-trace',name:'STAR TRACE｜'+d.order.id,status:quantity?'已配卡':'待配卡',qualification_count:Math.floor((benefit.customer.lines||[]).reduce((n,l)=>n+l.eligible_krw,0)/50000),allocated_count:quantity,document:benefit});}for(const b of d.invoices)put('帳款',b);for(const r of d.receipts)put('收款',r);for(const a of d.allocations)put('款項分配',a);for(const r of d.refunds)put('退款',r);for(const p of d.purchases)put('官方採購',p);for(const p of d.shipments)put('物流出貨',p);for(const n of d.notices)put('通知紀錄',n);return rows;}
function opsSheetHash_(cells){return formalHash_(JSON.stringify([cells[0],Number(cells[1]),cells[3]===''||cells[3]===null||cells[3]===undefined?null:Number(cells[3]),String(cells[4]||''),String(cells[5]||''),String(cells[6]||'')]));}
function opsSheetUnchanged_(cells){if(opsSheetHash_(cells)===cells[2])return true;if(cells[3]!=='')return false;let doc;try{doc=JSON.parse(cells[6]);}catch(e){return false;}if(Number.isSafeInteger(doc.amount_twd)||Number.isSafeInteger(doc.goods_twd))return false;const legacy=formalHash_(JSON.stringify([cells[0],Number(cells[1]),0,String(cells[4]||''),String(cells[5]||''),String(cells[6]||'')]));return legacy===cells[2];}
function opsSheets_(v,p){const book=SpreadsheetApp.openById(p&&p.bookId||OPS_BOOK_ID),managed=opsRows_(v);let revision=null;const cache={};for(const item of managed){let tab=cache[item.kind];if(!tab){const sheet=formalTab_(book,'PL3 營運｜'+item.kind,OPS_HEADERS);tab=cache[item.kind]={sheet,rows:formalRows_(sheet)};}const safeId=/^[=+@-]/.test(item.id)?'\u200B'+item.id:item.id;const matches=tab.rows.filter(r=>String(r.values[0])===safeId);if(matches.length>1)return{ok:false,conflict:true,error_code:'OPS_DUPLICATE_SHEET_ID'};const old=matches[0];if(old&&!opsSheetUnchanged_(old.values))return{ok:false,conflict:true,error_code:'OPS_SHEET_MANUAL_EDIT'};const safeSummary=/^[=+@-]/.test(item.summary)?'\u200B'+item.summary:item.summary;const cells=[safeId,v.version,'',item.amount,item.status,safeSummary,item.json,new Date().toISOString()];cells[2]=opsSheetHash_(cells);if(old&&Number(old.values[1])>v.version&&old.values[6]!==item.json)return{ok:false,conflict:true,error_code:'OPS_STALE_VERSION'};if(!old||old.values[6]!==item.json){if(old)tab.sheet.getRange(old.row,1,1,cells.length).setValues([cells]);else{tab.sheet.appendRow(cells);tab.rows.push({row:tab.sheet.getLastRow(),values:cells});}}if(item.kind==='客單'||item.kind==='詢價委託')revision=old&&old.values[6]===item.json?old.values[2]:cells[2];}SpreadsheetApp.flush();return{ok:true,ack_event_id:v.event_id,destination:'sheets',remote_id:v.record_id,remote_revision:revision||v.projection.hash};}
function opsEnsureSchema_(p,ds){const data=formalNotionCall_(p,'get','/data_sources/'+ds),properties={};for(const [name,type]of Object.entries({'PL3同步版本':'rich_text','PL3營運快照':'rich_text','PL3一補待收':'number','PL3二補待收':'number','PL3核帳狀態':'rich_text'}))if(!data.properties[name])properties[name]={[type]:{}};if(Object.keys(properties).length)formalNotionCall_(p,'patch','/data_sources/'+ds,{properties});}
function opsLegacyBaselineMatches_(page,o){const p=page.properties||{};return Number(p['商品款']&&p['商品款'].number)===o.goods_twd&&String(p.Email&&p.Email.email||'').toLowerCase()===String(o.email||'').toLowerCase()&&(!o.source_status||p['狀態']&&p['狀態'].select&&p['狀態'].select.name===o.source_status)&&(!o.source_payment_status||p['付款狀態']&&p['付款狀態'].select&&p['付款狀態'].select.name===o.source_payment_status)&&(!o.raw_item_text||opsPlain_(p['商品明細'])===o.raw_item_text);}
function opsOrderProperties_(d,current,event){const o=d.order,first=d.invoices.find(b=>b.phase==='first'),second=d.invoices.find(b=>b.phase==='second');const props={'訂單編號':{title:opsText_(o.id)},'網站訂單識別碼':{rich_text:opsText_(o.id)},'Email':{email:o.email||null},'訂購人姓名':{rich_text:opsText_(o.name||'')},'顧客姓名':{rich_text:opsText_(o.name||'')},'商品款':{number:o.goods_twd},'PL3同步版本':{rich_text:opsText_(event)},'PL3營運快照':{rich_text:opsText_(opsCanonical_(d))},'PL3一補待收':{number:first&&first.finalized?first.outstanding_twd:null},'PL3二補待收':{number:second&&second.finalized?second.outstanding_twd:null},'PL3核帳狀態':{rich_text:opsText_(first&&first.finalized&&first.outstanding_twd===null?'歷史已核對／入帳證據待補；不可催繳':'依PL3分階段帳款與實收分配核對')}};
 const canonical=['訂購申請待確認','商品款待確認','申請已撤回','待第一階段付款','第一階段付款待核對','已付款／訂單正式成立','已向日本商店下單','預購等待中','日本倉庫已到貨','國際運送中','商品已抵台','配送方式待確認','等待第二次付款','第二階段付款待核對','二補逾期','等待收件資料','台灣已寄出','已完成','官方缺貨','官方砍單','已取消','退款處理中','已退款','逾期保管','物流異常','售後處理中'];const mapped={'海外倉庫已到貨':'日本倉庫已到貨','商品抵台／待二補結算':'商品已抵台','抵台／待出貨':'商品已抵台','部分已寄出':'台灣已寄出','已收款／待採購':'已付款／訂單正式成立','部分已採購':'已向日本商店下單','取消／缺貨歷史':o.source_status||'已取消'};const status=canonical.includes(d.status)?d.status:mapped[d.status]||o.source_status||'訂購申請待確認';if(canonical.includes(status))props['狀態']={select:{name:status}};
 if(current&&opsPlain_(current.properties['網站訂單識別碼']))delete props['網站訂單識別碼'];
 if(o.items.length)props['商品明細']={rich_text:opsText_(o.items.map(l=>l.name+(l.variant?'｜'+l.variant:'')+' ×'+l.quantity).join('；'))};
 // Native PL3 orders expose independent SKU rows without replacing legacy item text.
 if(/^PL3-[0-9a-f-]{36}$/i.test(o.id)&&o.items.length&&o.items.every(l=>String(l.sku||'').trim())){
  const compact=o.items.map(l=>({c:l.sku,v:l.variant||'',q:l.quantity,p:l.unit_price_twd,s:l.shipping_units||0}));
  props['結構化商品明細']={rich_text:opsText_(JSON.stringify(compact))};
 }
 if(second&&second.finalized){props['第二次付款']={number:second.amount_twd};if(second.outstanding_twd===0)props['付款狀態']={select:{name:'第二次付款已核對'}};else if(second.outstanding_twd>0&&second.channel!=='cod')props['付款狀態']={select:{name:'等待第二次付款'}};}
 if(!props['付款狀態']&&first&&first.finalized){if(first.outstanding_twd===0)props['付款狀態']={select:{name:'第一階段已核對'}};else if(first.outstanding_twd>0&&first.channel!=='cod')props['付款狀態']={select:{name:'待第一階段付款'}};}
 const sent=d.notices.filter(n=>n.status==='sent');if(sent.length){const old=current&&current.properties&&current.properties['通知狀態']&&current.properties['通知狀態'].select&&current.properties['通知狀態'].select.name||'';const rank={'第一階段付款已通知':1,'第二階段付款已通知':2,'出貨已通知':3};let level=rank[old]||0;for(const n of sent)level=Math.max(level,n.kind==='shipping'?3:d.invoices.some(b=>(n.invoice_ids||[]).includes(b.id)&&b.phase==='second')?2:1);props['通知狀態']={select:{name:['','第一階段付款已通知','第二階段付款已通知','出貨已通知'][level]}};}
 return props;}
function opsRequestProperties_(d,event){const r=d.request;return {'許願編號':{title:opsText_(r.id)},'Email':{email:r.email},'商品名稱':{rich_text:opsText_(r.description)},'商品網址':{url:r.product_url},'狀態':{select:{name:({pending:'待主購確認',quoted:'已報價',accepted:'已轉商品',declined:'已取消／結案',completed:'已取消／結案'})[r.status]||'待主購確認'}},'台幣試算':{number:r.quote?r.quote.total_twd:null},'顧客備註':{rich_text:opsText_('服務：'+r.kind+'；數量：'+r.quantity+'；'+r.note+(r.order_id?'；已對應客單：'+r.order_id:''))},'PL3同步版本':{rich_text:opsText_(event)},'PL3營運快照':{rich_text:opsText_(opsCanonical_(d))}};}
function opsBenefitProperties_(d,event){const s=d.star_trace,a=s.allocation||{};return {'活動識別碼':{title:opsText_(s.group_id)},'PL3同步版本':{rich_text:opsText_(event)},'PL3營運快照':{rich_text:opsText_(opsCanonical_(d))},'資格數':{number:(s.qualifications||[]).reduce((n,q)=>n+q.slots,0)},'預計滿額卡':{number:(s.official_orders||[]).reduce((n,o)=>n+o.gifts_expected,0)},'實寄卡':{number:(s.received_cards||[]).length},'已分配':{number:(a.allocated||[]).length},'未分配':{number:(a.unallocated||[]).length}};}
function opsPropsMatch_(page,expected){const props=page.properties||{};return Object.keys(expected).every(k=>{const v=expected[k],p=props[k];if(!p)return false;if(v.title)return opsPlain_(p)===v.title.map(x=>x.text.content).join('');if(v.rich_text)return opsPlain_(p)===v.rich_text.map(x=>x.text.content).join('');if(Object.prototype.hasOwnProperty.call(v,'number'))return p.number===v.number;if(v.select)return p.select&&p.select.name===v.select.name;if(Object.prototype.hasOwnProperty.call(v,'email'))return (p.email||null)===(v.email||null);if(Object.prototype.hasOwnProperty.call(v,'url'))return p.url===v.url;return false;});}
// A human note or page-body edit advances Notion's last_edited_time without
// changing any PL3-managed fields. Rebase only when the previous PL3 snapshot
// still reproduces every field previously written by the receiver.
function opsNotionSafeRebase_(page,pr,nextProps){
 const event=opsPlain_(page.properties&&page.properties['PL3同步版本']);
 if(!new RegExp('^ops:'+pr.kind+':[a-f0-9]{64}$').test(event))return false;
 let previous;try{previous=JSON.parse(opsPlain_(page.properties['PL3營運快照']));}catch(e){return false;}
 if(!previous||typeof previous!=='object')return false;
 let expected;
 if(pr.kind==='order'){
  if(!previous.order||previous.order.id!==pr.document.order.id||!Array.isArray(previous.order.items)||!Array.isArray(previous.invoices)||!Array.isArray(previous.notices))return false;
  expected=opsOrderProperties_(previous,page,event);
 }else if(pr.kind==='request'){
  if(!previous.request||previous.request.id!==pr.document.request.id)return false;
  expected=opsRequestProperties_(previous,event);
 }else if(pr.kind==='benefit'){
  if(!previous.star_trace||previous.star_trace.group_id!==pr.document.star_trace.group_id)return false;
  expected=opsBenefitProperties_(previous,event);
 }else return false;
 // A status already advanced to the same PL3 state is convergent. Older
 // receiver versions omitted private name and structured SKU fields: backfill only
 // when both old and new snapshots agree and the destination is still blank.
 // Never allow these exceptions for payment, price, or fulfillment fields.
 return Object.keys(expected).every(k=>opsPropsMatch_(page,{[k]:expected[k]})||
  (pr.kind==='order'&&k==='狀態'&&nextProps&&nextProps['狀態']&&opsPropsMatch_(page,{'狀態':nextProps['狀態']}))||
  // A settled PL3 invoice may already be reflected in Notion before the stale snapshot catches up.
  // Accept only exact convergence to the authoritative PL3 projection, backed by an allocation.
  (pr.kind==='order'&&['PL3一補待收','PL3二補待收','付款狀態'].includes(k)&&nextProps&&nextProps[k]&&
   Array.isArray(pr.document.allocations)&&pr.document.allocations.length>0&&opsPropsMatch_(page,{[k]:nextProps[k]}))||
  (pr.kind==='order'&&['訂購人姓名','顧客姓名','結構化商品明細'].includes(k)&&nextProps&&nextProps[k]&&expected[k]&&
   !!expected[k].rich_text?.map(x=>x.text.content).join('')&&
   expected[k].rich_text.map(x=>x.text.content).join('')===nextProps[k].rich_text.map(x=>x.text.content).join('')&&
   !opsPlain_(page.properties&&page.properties[k])));
}
function opsNotion_(v,p){const pr=v.projection,ds=pr.kind==='order'?OPS_ORDER_SOURCE:pr.kind==='request'?OPS_REQUEST_SOURCE:p.benefitSource,title=pr.kind==='order'?'訂單編號':pr.kind==='request'?'許願編號':'活動識別碼',id=pr.kind==='order'?pr.document.order.id:pr.kind==='request'?pr.document.request.id:pr.document.star_trace.group_id;if(!ds)throw Error('OPS_CONFIG_MISSING');if(pr.kind!=='benefit')opsEnsureSchema_(p,ds);let current=null;
 if(pr.source_id){current=formalNotionCall_(p,'get','/pages/'+pr.source_id);if(current.parent&&current.parent.data_source_id!==ds)throw Error('OPS_NOTION_PARENT_MISMATCH');}else{const query=formalNotionCall_(p,'post','/data_sources/'+ds+'/query',{filter:{property:title,title:{equals:id}},page_size:2});if(!Array.isArray(query.results)||query.results.length>1)return{ok:false,conflict:true,error_code:'OPS_DUPLICATE_NOTION_ID'};current=query.results[0]||null;}
 const props=pr.kind==='order'?opsOrderProperties_(pr.document,current,v.event_id):pr.kind==='request'?opsRequestProperties_(pr.document,v.event_id):opsBenefitProperties_(pr.document,v.event_id);
 if(current&&opsPlain_(current.properties['PL3同步版本'])===v.event_id){const compact=props['結構化商品明細'];if(compact&&!opsPlain_(current.properties['結構化商品明細'])){const prior={...props};delete prior['結構化商品明細'];if(opsPropsMatch_(current,prior))current=formalNotionCall_(p,'patch','/pages/'+current.id,{properties:{'結構化商品明細':compact}});}if(!opsPropsMatch_(current,props))return{ok:false,conflict:true,error_code:'OPS_NOTION_MANUAL_EDIT'};return{ok:true,ack_event_id:v.event_id,destination:'notion',remote_id:current.id,remote_revision:current.last_edited_time};}
 if(current){const sameId=v.expected_remote_id&&String(v.expected_remote_id).replace(/-/g,'')===current.id.replace(/-/g,'');const sameTime=v.expected_remote_revision&&Date.parse(v.expected_remote_revision)===Date.parse(current.last_edited_time);const initialLegacy=pr.kind==='order'&&pr.source_id&&!opsPlain_(current.properties['PL3同步版本'])&&v.expected_remote_revision&&Math.floor(Date.parse(v.expected_remote_revision)/60000)===Math.floor(Date.parse(current.last_edited_time)/60000)&&opsLegacyBaselineMatches_(current,pr.document.order);if(!sameId||!(sameTime||initialLegacy||opsNotionSafeRebase_(current,pr,props)))return{ok:false,conflict:true,error_code:'OPS_NOTION_REVISION_CHANGED'};}
 else if(v.expected_remote_id||v.expected_remote_revision)return{ok:false,conflict:true,error_code:'OPS_NOTION_MISSING'};
 const saved=current?formalNotionCall_(p,'patch','/pages/'+current.id,{properties:props}):formalNotionCall_(p,'post','/pages',{parent:{type:'data_source_id',data_source_id:ds},properties:props});if(!saved.id||!saved.last_edited_time)throw Error('OPS_NOTION_ACK_INVALID');return{ok:true,ack_event_id:v.event_id,destination:'notion',remote_id:saved.id,remote_revision:saved.last_edited_time};}
// Owner-only requests are signed by the PL3 Worker; never accept a remote ID from the browser.
function opsReviewValue_(p){
 if(!p)return null;
 if(p.title||p.rich_text)return opsPlain_(p);
 if(Object.prototype.hasOwnProperty.call(p,'number'))return p.number;
 if(p.select)return p.select.name;
 if(Object.prototype.hasOwnProperty.call(p,'email'))return p.email;
 if(Object.prototype.hasOwnProperty.call(p,'url'))return p.url;
 return null;
}
function opsReviewExpected_(p){
 if(p.title||p.rich_text)return (p.title||p.rich_text).map(x=>x.text.content).join('');
 if(p.select)return p.select.name;
 return opsReviewValue_(p);
}
function opsReviewEqual_(a,b){
 if(a===b)return true;
 if(typeof a==='string'&&typeof b==='string'){try{return opsCanonical_(JSON.parse(a))===opsCanonical_(JSON.parse(b));}catch(e){return false;}}
 return false;
}
function opsConflictReview_(v,p){
 if(v.destination!=='notion'||v.projection.kind!=='order'||!['review','resolve'].includes(v.action))throw Error('OPS_REVIEW_SCOPE_INVALID');
 const pr=v.projection,id=pr.document.order.id;
 const q=formalNotionCall_(p,'post','/data_sources/'+OPS_ORDER_SOURCE+'/query',{filter:{property:'訂單編號',title:{equals:id}},page_size:2});
 if(!Array.isArray(q.results)||q.results.length!==1)throw Error('OPS_REVIEW_NOTION_ID_AMBIGUOUS');
 const page=q.results[0];
 if(!page.parent||page.parent.data_source_id!==OPS_ORDER_SOURCE||opsPlain_(page.properties['訂單編號'])!==id||
  (v.expected_remote_id&&String(v.expected_remote_id).replace(/-/g,'')!==page.id.replace(/-/g,'')))throw Error('OPS_REVIEW_NOTION_ID_MISMATCH');
 const expected=opsOrderProperties_(pr.document,page,v.event_id);
 const fields=Object.keys(expected).filter(k=>!['PL3同步版本','PL3營運快照'].includes(k)).map(k=>{
  const remote=opsReviewValue_(page.properties[k]),source=opsReviewExpected_(expected[k]);
  const exact=opsPropsMatch_(page,{[k]:expected[k]});
  return {field:k,pl3:source,notion:remote,classification:exact?'equal':opsReviewEqual_(source,remote)?'format':'content'};
 });
 // Read only existing tabs and rows. Never create tabs, overwrite cells, or interpret a shared receipt as a new receipt.
 const book=SpreadsheetApp.openById(p.bookId),cache={},sheets=[];
 for(const item of opsRows_(v)){
  if(!cache[item.kind]){const tab=book.getSheetByName('PL3 營運｜'+item.kind);cache[item.kind]=tab?formalRows_(tab):[];}
  const safeId=/^[=+@-]/.test(item.id)?'\u200B'+item.id:item.id;
  const matches=cache[item.kind].filter(r=>String(r.values[0])===safeId);
  const actual=matches.length===1?matches[0].values:null;
  let doc=null;if(actual)try{doc=JSON.parse(actual[6]);}catch(e){}
  const target=JSON.parse(item.json),diff=[];
  for(const key of new Set([...Object.keys(target),...Object.keys(doc||{})])){
   const a=Object.prototype.hasOwnProperty.call(target,key)?target[key]:null,b=doc&&Object.prototype.hasOwnProperty.call(doc,key)?doc[key]:null;
   if(opsCanonical_(a)!==opsCanonical_(b))diff.push({field:key,pl3:a,google:b});
  }
  const intact=actual&&opsSheetUnchanged_(actual);
  const equal=actual&&String(actual[6])===item.json;
  const classification=matches.length>1?'duplicate':!actual?'missing':!intact?'manual_edit':equal?'equal':!diff.length?'format':'content';
  sheets.push({kind:item.kind,id:item.id,version:actual?Number(actual[1]):null,classification,differences:diff});
 }
 let previous=null;try{previous=JSON.parse(opsPlain_(page.properties['PL3營運快照']));}catch(e){}
 const metadata={snapshot_matches:previous!==null&&opsCanonical_(previous)===opsCanonical_(pr.document),event_matches:opsPlain_(page.properties['PL3同步版本'])===v.event_id};
 const revision=page.last_edited_time;
 const fingerprint=formalHash_(opsCanonical_({id,revision,remote_id:page.id,fields,sheets,metadata,projection_hash:pr.hash}));
 const review={ok:true,action:'review',record_id:id,projection_hash:pr.hash,remote_id:page.id,remote_revision:revision,fingerprint,fields,sheets,metadata,classification:fields.some(f=>f.classification==='content')?'content':fields.some(f=>f.classification==='format')?'format':'revision'};
 if(v.action==='review')return review;
 // A stale preview, an unapproved field, or an unresolved Google discrepancy prevents any write.
 if(v.review_fingerprint!==fingerprint||v.review_revision!==revision||v.review_remote_id!==page.id)throw Error('OPS_REVIEW_STALE');
 const changed=fields.filter(f=>f.classification!=='equal').map(f=>f.field).sort();
 if(!Array.isArray(v.approved_fields)||opsCanonical_([...new Set(v.approved_fields)].sort())!==opsCanonical_(changed)||v.confirmed!==true)throw Error('OPS_REVIEW_FIELDS_NOT_APPROVED');
 if(sheets.some(s=>!['equal','format'].includes(s.classification)))throw Error('OPS_REVIEW_GOOGLE_DIFFERENCE');
 // Final revision re-read; only managed properties are patched. Notion body, notes and unrelated properties are untouched.
 const latest=formalNotionCall_(p,'get','/pages/'+page.id);
 if(latest.last_edited_time!==revision)throw Error('OPS_REVIEW_STALE');
 const patch={};for(const k of [...changed,'PL3同步版本','PL3營運快照'])patch[k]=expected[k];
 formalNotionCall_(p,'patch','/pages/'+page.id,{properties:patch});
 const verified=formalNotionCall_(p,'get','/pages/'+page.id);
 if(!opsPropsMatch_(verified,expected))throw Error('OPS_REVIEW_VERIFY_FAILED');
 return {ok:true,action:'resolve',record_id:id,projection_hash:pr.hash,ack_event_id:v.event_id,destination:'notion',remote_id:verified.id,remote_revision:verified.last_edited_time,verified:true};
}
function opsInventoryNotion_(v,p){
 const ds=OPS_STOCK_SOURCE,stock=v.projection.document.stock;
 const schema=formalNotionCall_(p,'get','/data_sources/'+ds),fields={};
 for(const [name,type]of Object.entries({'PL3庫存識別碼':'rich_text','PL3同步版本':'rich_text','PL3營運快照':'rich_text','PL3可認領數':'number','PL3備貨總數':'number'}))if(!schema.properties[name])fields[name]={[type]:{}};
 if(Object.keys(fields).length)formalNotionCall_(p,'patch','/data_sources/'+ds,{properties:fields});
 const props={'商品名稱':{title:opsText_(stock.name+(stock.variant?'｜'+stock.variant:''))},'PL3庫存識別碼':{rich_text:opsText_(stock.id)},'PL3同步版本':{rich_text:opsText_(v.event_id)},'PL3營運快照':{rich_text:opsText_(opsCanonical_(v.projection.document))},'PL3可認領數':{number:stock.available},'PL3備貨總數':{number:stock.quantity}};
 const found=formalNotionCall_(p,'post','/data_sources/'+ds+'/query',{filter:{property:'PL3庫存識別碼',rich_text:{equals:stock.id}},page_size:2});
 if(!Array.isArray(found.results)||found.results.length>1)return{ok:false,conflict:true,error_code:'OPS_DUPLICATE_NOTION_ID'};
 let current=found.results[0]||null;
 if(!current&&stock.notion_page_id){const page=formalNotionCall_(p,'get','/pages/'+stock.notion_page_id);if(!page||page.archived||String(page.parent?.data_source_id||'').replace(/-/g,'')!==ds.replace(/-/g,'')||opsPlain_(page.properties['商品編號'])!==stock.sku)return{ok:false,conflict:true,error_code:'OPS_NOTION_STOCK_ID_MISMATCH'};const linked=opsPlain_(page.properties['PL3庫存識別碼']);if(linked&&linked!==stock.id)return{ok:false,conflict:true,error_code:'OPS_DUPLICATE_NOTION_ID'};current=page;}
 if(!current){const skuFound=formalNotionCall_(p,'post','/data_sources/'+ds+'/query',{filter:{property:'商品編號',rich_text:{equals:stock.sku}},page_size:2});if(!Array.isArray(skuFound.results)||skuFound.results.length)return{ok:false,conflict:true,error_code:'OPS_NOTION_STOCK_LINK_REQUIRED'};props['商品編號']={rich_text:opsText_(stock.sku)};}
 if(current&&opsPlain_(current.properties['PL3同步版本'])===v.event_id){if(!opsPropsMatch_(current,props))return{ok:false,conflict:true,error_code:'OPS_NOTION_MANUAL_EDIT'};return{ok:true,ack_event_id:v.event_id,destination:'notion',remote_id:current.id,remote_revision:current.last_edited_time};}
 if(current&&(!v.expected_remote_id||String(v.expected_remote_id).replace(/-/g,'')!==current.id.replace(/-/g,'')||!v.expected_remote_revision||Date.parse(v.expected_remote_revision)!==Date.parse(current.last_edited_time)))return{ok:false,conflict:true,error_code:'OPS_NOTION_REVISION_CHANGED'};
 if(!current&&(v.expected_remote_id||v.expected_remote_revision))return{ok:false,conflict:true,error_code:'OPS_NOTION_MISSING'};
 const saved=current?formalNotionCall_(p,'patch','/pages/'+current.id,{properties:props}):formalNotionCall_(p,'post','/pages',{parent:{type:'data_source_id',data_source_id:ds},properties:props});
 return{ok:true,ack_event_id:v.event_id,destination:'notion',remote_id:saved.id,remote_revision:saved.last_edited_time};
}
function operationsDoPost_(raw){try{const p=opsConfig_(),v=opsVerify_(raw,p);if(p.qa&&(v.projection.kind!=='benefit'||!v.projection.document.star_trace.group_id.startsWith('PL3-QA-')))throw Error('OPS_QA_SCOPE_INVALID');const lock=LockService.getScriptLock();if(!lock.tryLock(20000))throw Error('OPS_BUSY');try{if(v.action){if(p.qa)throw Error('OPS_REVIEW_QA_SCOPE');v.event_id='ops:'+v.projection.kind+':'+v.projection.hash;return opsResponse_(opsConflictReview_(v,p));}return opsResponse_(v.destination==='sheets'?opsSheets_(v,p):v.projection.kind==='inventory'?opsInventoryNotion_(v,p):opsNotion_(v,p));}finally{lock.releaseLock();}}catch(e){return opsResponse_({ok:false,conflict:false,error_code:/^OPS_[A-Z_]+$/.test(String(e.message))?e.message:'OPS_'+formalErrorCode_(e)});}}

// Owner-run access diagnostics: outputs no customer content or credentials.
function operationsSelfCheck(){const p=opsConfig_(),result={qa:p.qa,sheets:false,notion_orders:false,notion_requests:false,notion_benefit:false};try{const bot=formalNotionCall_(p,'get','/users/me');result.notion_connection_name=bot.name;result.notion_connection_id=bot.id;}catch(e){result.notion_connection_error=formalErrorCode_(e);}try{SpreadsheetApp.openById(p.bookId).getSheets();result.sheets=true;}catch(e){result.sheets_error=formalErrorCode_(e);}for(const [key,ds]of [['notion_orders',p.qa?null:OPS_ORDER_SOURCE],['notion_requests',p.qa?null:OPS_REQUEST_SOURCE],['notion_benefit',p.benefitSource]])if(ds)try{const d=formalNotionCall_(p,'get','/data_sources/'+ds);result[key]=!!d.id;}catch(e){result[key+'_error']=formalErrorCode_(e);}console.log(JSON.stringify(result));return result;}
