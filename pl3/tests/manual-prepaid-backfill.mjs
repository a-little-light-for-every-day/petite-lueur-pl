import test from 'node:test';
import assert from 'node:assert/strict';
import {newOperations,applyOperation,balance,credit,operatingStatus} from '../operations-domain.js';
import {DatabaseSync} from 'node:sqlite';
import {installOperations,loadOperations,executeOperation} from '../operations-store.js';
import {operationsMirrorDocuments} from '../operations-mirror.js';

const NOW='2026-11-21T14:00:00.000Z';
const orderId='MANUAL-EXAMPLE-CUSTOMER-01';
const evidence='主購已逐項核對官方郵件、既有採購與銀行交易截圖，確認應作B款客訂預收款';
const receiptKey='PL3-BANK-EXAMPLE-TRANSACTION-01';
const product=(key,name,price)=>({official_line_key:key,name,quantity:1,unit_price_jpy:price});
const manifest=[
 product('GROUP-A-EYE','A款眼影盤',3080),
 product('GROUP-A-LIP','A款唇彩',1760),
 product('GROUP-A-NAIL','A款指甲油',2860),
 product('GROUP-B-EYE','B款眼影盤',3080),
 product('GROUP-B-LIP','B款唇彩',1760),
 product('GROUP-B-NAIL','B款指甲油',2860)
];
const cmd=()=>({
 type:'manual_prepaid_backfill',confirmed:true,evidence,purchase_evidence:'官方 Example Official Store #EXAMPLE-ORDER-001 確認共六件總額 ¥16080',
 order_id:orderId,customer_name:'測試客人',email:'buyer@example.com',
 source_order_url:'https://app.notion.com/p/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',source_revision:'2026-11-01T14:54:30.583Z',
 purchase_id:'existing-example-purchase',official_order:'EXAMPLE-ORDER-001',shop:'Example Official Store',expected_original_amount:16080,expected_purchase_items:3,expected_official_quantity:6,
 official_manifest:{items:manifest,japan_shipping_jpy:680},customer_japan_shipping_jpy:340,
 items:manifest.slice(3).map(x=>({...x,sku:'CYBER-EXAMPLE-ORDER-001-'+x.official_line_key})),
 receipt:{kind:'bank_confirmed',transaction_id:receiptKey,amount_twd:1200,bank_last5:'12345',received_at:'2026-11-01T12:10:52+08:00',evidence:'銀行實際入帳 NT$1200；交易時間 11/21 12:10:52，末五碼 12345，客人回信相符'}
});
function fixture(){
 const s=newOperations();
 s.purchases.push({id:'existing-example-purchase',shop:'Example Official Store',official_order:'EXAMPLE-ORDER-001',currency:'JPY',original_amount:16080,actual_twd:null,card_budget_impact_twd:0,items:manifest.slice(0,3).map((x,i)=>({order_id:'self',item_id:'self:'+i,quantity:1,official_line_key:x.official_line_key})),allocation_history:[]});
 s.config.card_available_twd=2500;
 return s;
}
function execute(s,c=cmd(),id='cmd-prepaid'){return applyOperation(s,c,{now:NOW,id});}
test('prepaid backfill binds three customer lines to existing six-piece purchase without a second charge or email',()=>{
 const before=fixture(),r=execute(before),s=r.state,o=s.orders[0],bill=s.invoices[0],receipt=s.receipts[0],p=s.purchases[0];
 assert.equal(before.orders.length,0);
 assert.equal(s.orders.length,1);assert.equal(s.purchases.length,1);assert.equal(p.items.length,6);
 assert.equal(o.items.length,3);assert.deepEqual(o.items.map(x=>x.purchased),[1,1,1]);
 assert.deepEqual(o.items.map(x=>x.unit_price_twd),[null,null,null]);
 assert.equal(o.goods_twd,null);assert.equal(o.manual_prepaid.final_goods_twd,null);
 assert.equal(o.manual_prepaid.official_goods_jpy,7700);assert.equal(o.manual_prepaid.japan_shipping_jpy,340);
 assert.equal(bill.phase,'deposit');assert.equal(bill.issue_basis,'owner_manual_prepaid');assert.equal(bill.amount_twd,1200);assert.equal(bill.goods_amount_twd,null);
 assert.equal(balance(s,bill),0);assert.equal(receipt.transaction_id,receiptKey);assert.equal(receipt.bank_last5,'12345');
 assert.equal(s.allocations.length,1);assert.equal(s.allocations[0].amount_twd,1200);assert.equal(credit(s,receipt),0);
 assert.equal(p.original_amount,16080);assert.equal(p.actual_twd,null);assert.equal(s.config.card_available_twd,2500);
 assert.equal(s.notices.length,0);assert.equal(r.result.card_charge_added_twd,0);assert.equal(r.result.notices_sent,0);
 assert.equal(operatingStatus(s,o),'預購等待中');
 assert.equal(p.allocation_history.at(-1).origin,'owner_manual_prepaid');
 const mirrored=operationsMirrorDocuments(s).find(x=>x.record_id===o.id);
 assert.equal(mirrored.document.purchases.length,1);assert.equal(mirrored.document.receipts.length,1);
 assert.equal(mirrored.document.invoices[0].phase,'deposit');
});
test('duplicate order, existing owner-specific official allocation and duplicate bank key fail closed with no mutation',()=>{
 const created=execute(fixture()).state;
 assert.throws(()=>execute(created),/重複回填/);
 const s=fixture();s.receipts.push({id:'existing',transaction_id:receiptKey,customer_email:'other@example.com',amount_twd:1200});
 assert.throws(()=>execute(s),/可能已入帳/);assert.equal(s.orders.length,0);
});
test('ambiguous same-day cash match blocks even if the transfer key differs',()=>{
 const s=fixture();s.receipts.push({id:'old',transaction_id:'other-bank-transaction',customer_email:'buyer@example.com',amount_twd:1200,received_at:'2026-11-01T12:12:22+08:00'});
 assert.throws(()=>execute(s),/可能已入帳/);assert.equal(s.purchases[0].items.length,3);
});
test('owner evidence, official item total and expected purchase allocation counts are required',()=>{
 const s=fixture();
 assert.throws(()=>execute(s,{...cmd(),confirmed:false}),/主購確認/);
 assert.throws(()=>execute(s,{...cmd(),purchase_id:'missing'}),/找不到指定|同一官方採購/);
 assert.throws(()=>execute(s,{...cmd(),expected_original_amount:16050}),/金額已變動/);
 assert.throws(()=>execute(s,{...cmd(),expected_purchase_items:2}),/分配資料已變更/);
 assert.throws(()=>execute(s,{...cmd(),official_manifest:{...cmd().official_manifest,japan_shipping_jpy:650}}),/總額不符/);
 assert.throws(()=>execute(s,{...cmd(),source_revision:'bad'}),/來源版本/);
 assert.equal(s.orders.length,0);assert.equal(s.invoices.length,0);
});
test('no duplicated or over-capacity official merchandise may be reallocated',()=>{
 const s=fixture();s.purchases[0].items.push(...manifest.slice(3).map((x,i)=>({order_id:'other',item_id:'allocated:'+i,quantity:1,official_line_key:x.official_line_key})));
 const c=cmd();c.expected_purchase_items=6;
 assert.throws(()=>execute(s,c),/足夠未分配件數|已有歸屬/);
 assert.equal(s.orders.length,0);
 const ss=fixture();ss.purchases[0].items[0].official_line_key='GROUP-B-EYE';
 assert.throws(()=>execute(ss),/已有歸屬/);
});
test('bank deposit is not an invented final goods invoice and cannot be used as a regular fully-paid first invoice',()=>{
 const s=execute(fixture()).state;
 assert.equal(s.invoices.filter(x=>x.phase==='first').length,0);
 assert.equal(s.invoices.filter(x=>x.phase==='deposit').length,1);
 assert.equal(s.orders[0].goods_twd,null);
 assert.throws(()=>execute(s,{...cmd(),order_id:'MANUAL-ANOTHER-CUSTOMER',source_order_url:'https://app.notion.com/p/11111111111111111111111111111111'}),/可能已入帳|客單/);
});

test('prior allocations without official-line keys are blocked unless the owner maps each original line',()=>{
 const s=fixture();for(const line of s.purchases[0].items)delete line.official_line_key;
 assert.throws(()=>execute(s),/未標記品項必須逐筆核定/);
 const c=cmd();c.existing_line_mappings=s.purchases[0].items.map((x,i)=>({order_id:x.order_id,item_id:x.item_id,quantity:x.quantity,official_line_key:manifest[i].official_line_key}));
 const r=execute(s,c);assert.equal(r.state.purchases[0].items.length,6);
 assert.deepEqual(r.state.purchases[0].items.slice(0,3).map(x=>x.official_line_key),manifest.slice(0,3).map(x=>x.official_line_key));
 assert.equal(s.purchases[0].items[0].official_line_key,undefined);
});
test('payment reports with the same owner-confirmed transfer must be reconciled rather than silently duplicated',()=>{
 const s=fixture();s.reports.push({order_id:'old',customer_email:'buyer@example.com',amount_twd:1200,last5:'12345',paid_at:'2026-11-01T12:10:52+08:00',status:'pending'});
 assert.throws(()=>execute(s),/已有付款回報/);
 assert.equal(s.receipts.length,0);
});

function sqlEnv(){
 const db=new DatabaseSync(':memory:');
 function prepare(sql){let args=[];const q={bind(...a){args=a;return q},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){const z=db.prepare(sql).run(...args);return{meta:{changes:Number(z.changes)}}}};return q;}
 return {db,DB:{prepare,async exec(sql){db.exec(sql)},async batch(stmts){db.exec('BEGIN');try{const out=[];for(const q of stmts)out.push(await q.run());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}}};
}
test('D1 atomic backfill persists one receipt and replays idempotency key without another allocation',async()=>{
 const env=sqlEnv();await installOperations(env);
 const initial=fixture();
 env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(initial));
 const payload={key:'prepaid-case-00001',version:0,command:cmd()};
 const result=await executeOperation(payload,'owner',env);
 assert.equal(result.ok,true);assert.equal(result.result.deposit_twd,1200);
 const replay=await executeOperation(payload,'owner',env);assert.equal(replay.replayed,true);
 const snapshot=await loadOperations(env);
 assert.equal(snapshot.state.orders.length,1);assert.equal(snapshot.state.invoices.length,1);
 assert.equal(snapshot.state.receipts.length,1);assert.equal(snapshot.state.allocations.length,1);
 assert.equal(snapshot.state.purchases.length,1);assert.equal(snapshot.state.notices.length,0);
 assert.equal(snapshot.state.purchases[0].original_amount,16080);
 assert.equal(snapshot.version,1);
 await assert.rejects(()=>executeOperation({key:'prepaid-case-00002',version:1,command:cmd()},'owner',env),/重複回填/);
 assert.equal((await loadOperations(env)).version,1);
 env.db.close();
});

const historicalCommand=()=>{
 const c=cmd();
 return {...c,purchase_id:'HISTORICAL-EXAMPLE-ORDER-001',expected_purchase_items:0,
  historical_import:{confirmed:true,no_new_card_spend:true,
   evidence:'主購已核對官方 #EXAMPLE-ORDER-001 原訂單紀錄，現有 Notion 已記支出；只補 D1 追蹤證據，不新增刷卡',
   original_purchase_url:'https://app.notion.com/p/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
   official_order_date:'2026-11-01',
   owner_self_items:manifest.slice(0,3).map(x=>({...x}))}
 };
};
test('historical missing-purchase path records one evidence-only D1 reference, six-piece ownership, one prepaid receipt and no second charge',()=>{
 const before=fixture();before.purchases=[];
 const result=execute(before,historicalCommand()),s=result.state,p=s.purchases[0];
 assert.equal(before.purchases.length,0);
 assert.equal(s.purchases.length,1);assert.equal(p.id,'HISTORICAL-EXAMPLE-ORDER-001');
 assert.equal(p.shop,'Example Official Store');assert.equal(p.official_order,'EXAMPLE-ORDER-001');
 assert.equal(p.original_amount,16080);assert.equal(p.actual_twd,null);
 assert.equal(p.card_budget_impact_twd,0);assert.equal(p.budget_mode,'historical_evidence_only');
 assert.equal(p.owner_self_items.length,3);assert.equal(p.items.length,3);
 assert.equal(p.owner_self_items.reduce((n,x)=>n+x.quantity,0)+p.items.reduce((n,x)=>n+x.quantity,0),6);
 assert.equal(s.orders.length,1);assert.equal(s.orders[0].items.length,3);
 assert.equal(s.orders[0].goods_twd,null);assert.equal(s.invoices.length,1);
 assert.equal(s.invoices[0].phase,'deposit');assert.equal(s.invoices[0].goods_amount_twd,null);
 assert.equal(s.receipts.length,1);assert.equal(s.allocations.length,1);assert.equal(s.allocations[0].amount_twd,1200);
 assert.equal(s.notices.length,0);assert.equal(s.config.card_available_twd,2500);
 assert.equal(result.result.historical_purchase_reference_created,true);
 assert.equal(result.result.official_orders_placed,0);assert.equal(result.result.card_charge_added_twd,0);
 const mirrored=operationsMirrorDocuments(s).find(x=>x.record_id===orderId);
 assert.equal(mirrored.document.purchases[0].historical_import.official_order_placed,false);
});
test('missing historical evidence, owner self mapping or explicit no-new-card confirmation fails closed',()=>{
 const prior=fixture();prior.purchases=[];
 const c=historicalCommand();
 assert.throws(()=>execute(prior,{...c,historical_import:undefined}),/缺少既有官方訂單/);
 assert.throws(()=>execute(prior,{...c,historical_import:{...c.historical_import,no_new_card_spend:false}}),/缺少既有官方訂單/);
 assert.throws(()=>execute(prior,{...c,historical_import:{...c.historical_import,owner_self_items:c.historical_import.owner_self_items.slice(1)}}),/主購自購品項/);
 assert.throws(()=>execute(prior,{...c,expected_purchase_items:3}),/零筆分配/);
 assert.equal(prior.orders.length,0);assert.equal(prior.purchases.length,0);assert.equal(prior.receipts.length,0);
});
test('historical mode refuses to bypass an existing official purchase even if the requested purchase ID differs',()=>{
 const prior=fixture();
 assert.throws(()=>execute(prior,historicalCommand()),/同一官方採購在正式帳本已有其他紀錄/);
 assert.equal(prior.orders.length,0);assert.equal(prior.receipts.length,0);
});
test('historical evidence mirror import is idempotent through D1 and cannot create a second purchase or bank receipt',async()=>{
 const env=sqlEnv();await installOperations(env);
 const s=fixture();s.purchases=[];
 env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(s));
 const first={key:'example-history-0001',version:0,command:historicalCommand()};
 const executed=await executeOperation(first,'owner',env);
 assert.equal(executed.ok,true);assert.equal(executed.result.historical_purchase_reference_created,true);
 const replay=await executeOperation(first,'owner',env);assert.equal(replay.replayed,true);
 const current=await loadOperations(env);
 assert.equal(current.version,1);assert.equal(current.state.orders.length,1);
 assert.equal(current.state.purchases.length,1);assert.equal(current.state.receipts.length,1);
 assert.equal(current.state.allocations.length,1);assert.equal(current.state.notices.length,0);
 await assert.rejects(()=>executeOperation({key:'example-history-0002',version:1,command:historicalCommand()},'owner',env),/重複回填/);
 assert.equal((await loadOperations(env)).version,1);
 env.db.close();
});

test('preview against current D1 state is read-only; subsequent atomic submit with the same key matches the preview',async()=>{
 const env=sqlEnv();await installOperations(env);
 const initial=fixture();initial.purchases=[];
 env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(initial));
 const key='prepaid:12345678-1234-4234-8234-123456789abc',command=historicalCommand(),current=await loadOperations(env);
 const preview=applyOperation(current.state,command,{id:key});
 assert.equal(preview.result.deposit_twd,1200);
 assert.equal(preview.result.card_charge_added_twd,0);
 assert.equal(preview.result.notices_created,0);
 assert.equal((await loadOperations(env)).version,current.version);
 assert.equal((await loadOperations(env)).state.orders.length,0);
 const saved=await executeOperation({key,version:current.version,command},'owner',env);
 assert.deepEqual(saved.result,preview.result);
 assert.equal((await loadOperations(env)).state.receipts.length,1);
 env.db.close();
});
test('prepaid preview route is owner guarded and has no commit or mail side effects; UI uses stable preview key/version',async()=>{
 const {readFileSync}=await import('node:fs');
 const source=readFileSync(new URL('../worker-api-candidate.js',import.meta.url),'utf8');
 const route=source.slice(source.indexOf('if(url.pathname==="/api/admin/ops/manual-prepaid-preview"'),source.indexOf('if(url.pathname==="/api/admin/ops/command"'));
 assert.match(route,/loadOperations\(env\)/);
 assert.match(route,/applyOperation\(current.state,body.command/);
 assert.doesNotMatch(route,/executeOperation|sendQueuedNotice/);
 assert.match(source,/if\(\(request.method==="POST"&&!\["\/api\/admin\/ops\/mail-health","\/api\/admin\/ops\/command"\].includes\(url.pathname\)\)/);
 const ui=readFileSync(new URL('../console/manual-prepaid.jsx',import.meta.url),'utf8');
 assert.match(ui,/key:preview.key,version:preview.version,command:preview.command/);
 assert.match(ui,/U\(true\)/);
});

test('historical import detects existing official purchase regardless of hash prefix or shop case',()=>{
 const s=fixture();s.purchases[0].official_order='#EXAMPLE-ORDER-001';s.purchases[0].shop='example official store';
 assert.throws(()=>execute(s,historicalCommand()),/同一官方採購/);
 assert.equal(s.purchases.length,1);assert.equal(s.orders.length,0);
});
