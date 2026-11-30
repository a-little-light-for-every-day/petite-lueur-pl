export const MEMBERS=['藝俊','諾亞','斑比','銀虎','河玟'];
const fail=m=>{throw Object.assign(Error(m),{status:400});};
const need=(v,m)=>{if(!v)fail(m);};
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const clean=v=>String(v||'').trim().slice(0,2000);
const customer=o=>o.email?.trim().toLowerCase()||'order:'+o.id;
export const LOWKEY_GROUP='PLAVE-LOWKEY-WVS-261130';
export function lowkeyOfficialTotals(merchandise,eligible){
 if(!integer(merchandise)||merchandise<=0||!integer(eligible)||eligible>merchandise)return null;
 return {shipping_krw:merchandise>=50000?0:3000,expected_cards:Math.floor(eligible/50000),next_krw:50000-eligible%50000};
}
const activeOrder=o=>o&&!['cancelled','excluded','waitlisted'].includes(o.status);
export function benefitSummary(s,p){
 const people=new Map(),batches=[];
 for(const e of p.entries){const o=s.orders.find(o=>o.id===e.order_id);if(!o||['cancelled','excluded','waitlisted'].includes(o.status))continue;const key=customer(o),a=people.get(key)||{key,name:o.name,order_ids:[],amount_krw:0,hoodie_qty:0,earphone_qty:0,eligible:true};a.order_ids.push(o.id);a.amount_krw+=e.amount_krw;a.hoodie_qty+=e.hoodie_qty;a.earphone_qty+=e.earphone_qty;const b=s.invoices.find(b=>b.order_id===o.id&&b.phase==='first'&&b.status!=='void');const allocated=b?s.allocations.filter(x=>x.invoice_id===b.id&&!x.reversed_at).reduce((n,x)=>n+x.amount_twd,0):0;a.eligible=a.eligible&&!!b?.finalized&&b.amount_twd!==null&&allocated>=b.amount_twd;people.set(key,a);}
 for(const o of s.orders.filter(o=>o.group_id===p.group_id&&o.benefit_preference&&!['cancelled','excluded','waitlisted'].includes(o.status))){const key=customer(o);if(!people.has(key))people.set(key,{key,name:o.name,order_ids:[o.id],amount_krw:0,hoodie_qty:0,earphone_qty:0,eligible:false});else if(!people.get(key).order_ids.includes(o.id))people.get(key).order_ids.push(o.id);}
 const lowkey=p.group_id===LOWKEY_GROUP;
 for(const a of people.values()){
  const amounts=lowkey?p.batches.map(b=>p.entries.filter(e=>e.batch_id===b.id&&activeOrder(s.orders.find(o=>o.id===e.order_id&&customer(o)===a.key))).reduce((n,e)=>n+e.amount_krw,0)):[a.amount_krw];
  a.qualifications=amounts.reduce((n,v)=>n+Math.floor(v/50000),0);
  a.next_krw=lowkey?null:50000-a.amount_krw%50000;
  a.preference=p.preferences[a.key]||null;
  a.priority_full_set=!lowkey&&a.qualifications>=5&&!!a.preference&&a.preference.prefer_full_set!==false;
 }
 for(const b of p.batches){
  const amount=p.entries.filter(e=>e.batch_id===b.id&&activeOrder(s.orders.find(o=>o.id===e.order_id))).reduce((n,e)=>n+e.amount_krw,0);
  const totals=lowkey?lowkeyOfficialTotals(b.merchandise_krw,b.eligible_krw):null;
  batches.push({...b,amount_krw:totals?b.eligible_krw:amount,allocated_krw:amount,expected_cards:lowkey?(totals?.expected_cards??null):Math.floor(amount/50000),shipping_krw:totals?.shipping_krw??null,next_krw:lowkey?(totals?.next_krw??null):50000-amount%50000});
 }
 return {people:[...people.values()],batches,qualifications:[...people.values()].reduce((n,a)=>n+a.qualifications,0),actual_cards:p.cards.length,remaining:p.cards.filter(c=>!p.tickets?.some(t=>t.card_id===c.id)).length};
}
function allocateRemaining(p){
 const used=new Set(p.tickets.map(t=>t.card_id).filter(Boolean));
 // ₩250,000+ receives priority for an entire five-member set only when all
 // five distinct cards are physically in stock. Never promise or invent cards.
 const owners=[...new Set(p.tickets.map(t=>t.customer_key))];
 for(const key of p.group_id===LOWKEY_GROUP?[]:owners){
  const tickets=p.tickets.filter(t=>t.customer_key===key),pref=p.preferences[key];
  if(tickets.length<5||pref?.prefer_full_set===false||tickets.some(t=>t.card_id))continue;
  const choices=MEMBERS.map(member=>p.cards.find(card=>card.member===member&&!used.has(card.id)));
  if(choices.some(card=>!card))continue;
  for(let i=0;i<5;i++){tickets[i].card_id=choices[i].id;tickets[i].member=choices[i].member;tickets[i].full_set_priority=true;used.add(choices[i].id);}
 }
 for(const t of p.tickets){if(t.card_id)continue;const pref=p.preferences[t.customer_key];if(!pref)continue;const held=p.tickets.filter(x=>x.customer_key===t.customer_key&&x.card_id).map(x=>p.cards.find(c=>c.id===x.card_id)?.member);const order=[...pref.members,...(pref.accept_other?MEMBERS.filter(x=>!pref.members.includes(x)):[])];const card=order.map(member=>p.cards.find(c=>!used.has(c.id)&&c.member===member&&(pref.allow_repeat||!held.includes(member)))).find(Boolean);if(card){t.card_id=card.id;t.member=card.member;used.add(card.id);}}
}
export function applyBenefit(s,c,{id,now}){
 need(c.confirmed===true&&clean(c.evidence),'請確認內容並提供核對證據');s.config.benefit_campaigns=s.config.benefit_campaigns||[];const all=s.config.benefit_campaigns;let p=all.find(p=>p.id===c.campaign_id);let result={};
 if(c.type==='benefit_create'){need(s.groups.some(g=>g.id===c.group_id),'請指定已建立的團次');need(clean(c.title),'請填活動名稱');p={id,title:clean(c.title),group_id:c.group_id,threshold_krw:50000,batches:[],entries:[],preferences:{},cards:[],tickets:null,audit:[],created_at:now};all.push(p);result.campaign_id=id;}
 else {need(p,'找不到特典活動');const locked=!!p.tickets;
 if(locked&&['benefit_inventory','benefit_swap','benefit_fulfillment'].includes(c.type))need(p.qualification_snapshot===JSON.stringify(benefitSummary(s,p).people.map(a=>[a.key,a.amount_krw,a.qualifications,a.eligible]).sort((a,b)=>a[0].localeCompare(b[0]))),'抽籤後客單或核帳已變更，請先核對資格差異，禁止繼續配卡出貨');
 switch(c.type){
 case 'benefit_batch':{
  need(!locked,'已抽順位，官方訂單資料已鎖定');need(clean(c.official_order),'請填官方訂單編號');
  need(!p.batches.some(b=>b.official_order===clean(c.official_order)),'官方訂單已登錄');
  const data={id,official_order:clean(c.official_order),evidence:clean(c.evidence)};
  if(p.group_id===LOWKEY_GROUP){
   const totals=lowkeyOfficialTotals(c.merchandise_krw,c.eligible_krw);
   need(totals,'請填官單商品實付小計及符合特典的商品金額，不含運費');
   Object.assign(data,{merchandise_krw:c.merchandise_krw,eligible_krw:c.eligible_krw});
   Object.assign(result,totals);
  }
  p.batches.push(data);break;
 }
 case 'benefit_entry':{
  need(!locked,'已抽順位，資格金額已鎖定');const o=s.orders.find(o=>o.id===c.order_id&&o.group_id===p.group_id&&activeOrder(o));need(o,'客單不屬於此團或已取消');
  const b=p.batches.find(b=>b.id===c.batch_id);need(b,'請選官方訂單');
  const lowkey=p.group_id===LOWKEY_GROUP;
  need(integer(c.amount_krw)&&c.amount_krw>0&&(lowkey||integer(c.hoodie_qty)&&integer(c.earphone_qty)),'請填有效商品韓元金額及件數');
  const e=p.entries.find(e=>e.order_id===o.id&&e.batch_id===c.batch_id);
  if(lowkey){
   need(lowkeyOfficialTotals(b.merchandise_krw,b.eligible_krw),'這張官單尚未核對有效的商品金額');
   const others=p.entries.filter(x=>x!==e&&x.batch_id===b.id&&activeOrder(s.orders.find(o=>o.id===x.order_id))).reduce((n,x)=>n+x.amount_krw,0);
   need(others+c.amount_krw<=b.eligible_krw,'客單分配金額不能超過官單符合特典的商品總額');
  }
  const data={order_id:o.id,batch_id:c.batch_id,amount_krw:c.amount_krw,hoodie_qty:lowkey?0:c.hoodie_qty,earphone_qty:lowkey?0:c.earphone_qty,evidence:clean(c.evidence)};if(e)Object.assign(e,data);else p.entries.push(data);break;
 }
 case 'benefit_preference':{need(!locked,'抽籤後志願已鎖定');need(benefitSummary(s,p).people.some(a=>a.key===c.customer_key),'找不到此活動客人');need(Array.isArray(c.members)&&c.members.length>0&&c.members.every(x=>MEMBERS.includes(x))&&new Set(c.members).size===c.members.length,'請填不重複的成員志願');p.preferences[c.customer_key]={members:c.members,accept_other:c.accept_other===true,allow_repeat:c.allow_repeat===true,prefer_full_set:c.prefer_full_set!==false,evidence:clean(c.evidence)};break;}
 case 'benefit_inventory':{need(p.batches.some(b=>b.id===c.batch_id),'請選官方訂單');need(MEMBERS.includes(c.member)&&integer(c.quantity)&&c.quantity>0&&c.quantity<=1000,'請填實際收到的成員與張數');need(clean(c.reference)&&!p.cards.some(x=>x.reference===clean(c.reference)),'到卡核對識別碼重複或空白');for(let n=0;n<c.quantity;n++)p.cards.push({id:id+':'+n,batch_id:c.batch_id,member:c.member,reference:clean(c.reference),evidence:clean(c.evidence),received_at:now});if(locked)allocateRemaining(p);break;}
 case 'benefit_draw':{need(!locked,'已保存抽籤順位，不可重抽');if(p.group_id==='WEVERSE-PLAVE-STARTRACE-261106')need(s.groups.find(g=>g.id===p.group_id)?.sale_phase==='finished','二販尚未結束或尚未確認無二販，不可提前鎖定滿額資格');const summary=benefitSummary(s,p);if(p.group_id===LOWKEY_GROUP)need(summary.batches.every(b=>b.expected_cards!==null&&b.allocated_krw<=b.amount_krw),'請先核對官單商品總額與客單分配');need(summary.people.length>0&&p.cards.length>0,'尚無客人或實際到卡');need(summary.people.every(a=>a.eligible),'有客單尚未核實收款，請先核帳');need(summary.people.filter(a=>a.qualifications>0).every(a=>a.preference),'有符合資格客人尚未填寫志願');const tickets=[];for(const a of summary.people)for(let n=0;n<a.qualifications;n++)tickets.push({id:id+':'+tickets.length,customer_key:a.key,order_ids:[...new Set(a.order_ids)],card_id:null,stage:'待配卡'});need(tickets.length>0&&tickets.length<=10000,'資格數量無效');const random=()=>{const n=new Uint32Array(1);crypto.getRandomValues(n);return n[0];};for(let i=tickets.length-1;i>0;i--){const range=i+1,limit=Math.floor(4294967296/range)*range;let n;do{n=random();}while(n>=limit);const j=n%range;[tickets[i],tickets[j]]=[tickets[j],tickets[i]];}p.tickets=tickets.map((t,i)=>({...t,rank:i+1}));p.drawn_at=now;p.draw_command_id=id;allocateRemaining(p);break;}
 case 'benefit_swap':{need(locked,'尚未抽籤');const a=p.tickets.find(t=>t.id===c.ticket_a),b=p.tickets.find(t=>t.id===c.ticket_b);need(a&&b&&a!==b&&a.card_id&&b.card_id,'請選兩個已配卡資格');need(!a.fulfillment&&!b.fulfillment,'已裝箱或寄出的卡不可交換');[a.card_id,b.card_id]=[b.card_id,a.card_id];[a.member,b.member]=[b.member,a.member];break;}
 case 'benefit_fulfillment':{need(locked,'尚未抽籤');const t=p.tickets.find(t=>t.id===c.ticket_id);need(t?.card_id,'此資格尚未配卡');need(['packed','shipped'].includes(c.stage),'不支援的進度');need(!t.fulfillment||t.fulfillment.stage==='packed'&&c.stage==='shipped','進度不可倒退或重複');need(t.order_ids.includes(c.order_id),'請選資格所屬客單');if(c.stage==='shipped'){need(t.fulfillment?.stage==='packed'&&t.fulfillment.order_id===c.order_id,'請先確認同客單裝箱');need(s.shipments.some(sh=>sh.id===c.shipment_id&&sh.items.some(x=>x.order_id===c.order_id)),'須對應該客單的實際寄件紀錄');}t.fulfillment={stage:c.stage,order_id:c.order_id,shipment_id:c.shipment_id||null,evidence:clean(c.evidence),at:now};break;}
 default:fail('不支援的特典操作');
 }}
 if(c.type==='benefit_draw')p.qualification_snapshot=JSON.stringify(benefitSummary(s,p).people.map(a=>[a.key,a.amount_krw,a.qualifications,a.eligible]).sort((a,b)=>a[0].localeCompare(b[0])));
 p.audit.push({id,type:c.type,at:now,evidence:clean(c.evidence),command:structuredClone(c)});s.history.push({id,type:c.type,at:now,result:{campaign_id:p.id}});if(s.history.length>500)s.history=s.history.slice(-500);return {state:s,result:{...result,campaign_id:p.id}};
}
