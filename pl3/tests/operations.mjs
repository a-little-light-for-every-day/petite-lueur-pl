import test from 'node:test';import assert from 'node:assert/strict';import{DatabaseSync}from'node:sqlite';
import{newOperations,applyOperation,balance,credit,noticeContent,operationalTasks,invoiceNotificationStatus}from'../operations-domain.js';
import{installOperations,loadOperations,executeOperation,sendQueuedNotice,operationsView,saveOperationsAttachment,recoverMailClaims}from'../operations-store.js';
import{sendOperationsMail}from'../operations-mail.js';
import{operationsMirrorDocuments}from'../operations-mirror.js';
import{BENEFIT_GROUP}from'../benefit-checkout.js';
const NOW='2026-11-04T01:00:00.000Z';
test('payment notice and paid confirmation have independent delivery states',()=>{
 const f=fixture();f.go({type:'close_group',group_id:f.g});const b=f.state.invoices[0];
 assert.equal(invoiceNotificationStatus(f.state,b).payment_notice.status,'draft');
 assert.equal(invoiceNotificationStatus(f.state,b).receipt_confirmation.status,'none');
 const request=f.state.notices[0];request.status='sent';request.gmail_message_id='request-1';
 let status=invoiceNotificationStatus(f.state,b);
 assert.equal(status.payment_notice.status,'sent');assert.equal(status.receipt_confirmation.status,'none');
 f.go({type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'paid-1',evidence:'bank proof',confirmed:true,allocations:[{invoice_id:b.id,amount_twd:890}]});
 const receipt=f.state.notices.find(n=>n.kind==='first-payment-confirmed');
 assert.equal(receipt.status,'draft');status=invoiceNotificationStatus(f.state,b);
 assert.equal(status.payment_notice.status,'sent');assert.equal(status.receipt_confirmation.status,'draft');
 receipt.status='sent';receipt.gmail_message_id='receipt-1';
 status=invoiceNotificationStatus(f.state,b);
 assert.equal(status.payment_notice.gmail_message_id,'request-1');
 assert.equal(status.receipt_confirmation.gmail_message_id,'receipt-1');
 const historic=structuredClone(f.state);historic.notices=[];historic.invoices[0].notified=true;
 status=invoiceNotificationStatus(historic,historic.invoices[0]);
 assert.equal(status.payment_notice.status,'legacy_unverified');
 assert.equal(status.receipt_confirmation.status,'none');
});
test('sending a paid confirmation alone does not mark the payment notice as sent',async()=>{
 const env=dbEnv(),f=fixture();await installOperations(env);
 const bill=f.go({type:'first_invoice_preorder_issue',order_id:f.o,amount_twd:890,due_at:'2026-11-08T12:00:00Z',confirmed:true,evidence:'official preorder'});
 f.go({type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'bank-1',evidence:'bank',confirmed:true,allocations:[{invoice_id:bill.invoice_id,amount_twd:890}]});
 env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(f.state));
 const notice=f.state.notices.find(n=>n.kind==='first-payment-confirmed');
 await executeOperation({key:'approve-paid-confirmation-01',version:0,command:{type:'notice_approve',notice_id:notice.id,version:notice.version,content:noticeContent(notice),confirmed:true}},'owner',env);
 await sendQueuedNotice(env,notice.id,async()=>({id:'gmail-paid-1',threadId:'thread-paid'}));
 const view=await operationsView(env),invoice=view.state.invoices[0],status=invoiceNotificationStatus(view.state,invoice);
 assert.equal(invoice.notified,false);
 assert.equal(status.payment_notice.status,'none');
 assert.equal(status.receipt_confirmation.status,'sent');
 assert.equal(status.receipt_confirmation.gmail_message_id,'gmail-paid-1');
 env.db.close();
});
function fixture(){let s=newOperations();let n=0;const go=c=>{const r=applyOperation(s,c,{id:'test-'+(++n),now:NOW});s=r.state;return r.result};const g=go({type:'group_save',title:'測試團次',payment_due_at:'2026-11-05T12:00:00Z'}).group_id;const o=go({type:'order_save',id:'ORDER-A',name:'測試顧客',email:'customer@example.com',group_id:g,items:[{name:'測試商品',sku:'A',quantity:2,unit_price_twd:445,shipping_units:1}]}).order_id;return{get state(){return s},go,g,o};}
function dbEnv(){const db=new DatabaseSync(':memory:');function prepare(sql){let args=[];const q={bind(...a){args=a;return q},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){const r=db.prepare(sql).run(...args);return{meta:{changes:Number(r.changes)}}}};return q}
return{DB:{prepare,async exec(sql){db.exec(sql)},async batch(stmts){db.exec('BEGIN');try{const out=[];for(const q of stmts)out.push(await q.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}},db,PL3_OPS_MAIL_ENABLED:'true'};}
test('Gmail already-sent backfill never sends, persists evidence and rejects duplicate message IDs',async()=>{
 const env=dbEnv(),f=fixture();await installOperations(env);f.go({type:'close_group',group_id:f.g});
 const first=f.state.notices[0];env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(f.state));
 const command=n=>({type:'notice_backfill_sent',notice_id:n.id,version:n.version,content:noticeContent(n),gmail_message_id:'gmail-backfilled-001',sent_at:'2026-11-04T00:30:00Z',evidence:'Gmail Sent verified by owner',confirmed:true});
 const result=await executeOperation({key:'backfill-first-0001',version:0,command:command(first)},'owner',env);
 assert.equal(result.result.backfilled,true);const view=await operationsView(env);
 assert.equal(view.state.notices[0].status,'sent');assert.equal(view.state.invoices[0].notified,true);
 assert.equal(view.state.notices[0].gmail_message_id,'gmail-backfilled-001');
 assert.equal(env.db.prepare('SELECT status FROM pl_ops_mail WHERE notice_id=?').get(first.id).status,'sent');
 assert.equal((await sendQueuedNotice(env,first.id,async()=>{throw Error('MUST NOT SEND')})).status,'sent');
 await assert.rejects(()=>executeOperation({key:'backfill-again-0001',version:1,command:command(first)},'owner',env),/不能回填覆蓋/);
 const current=await loadOperations(env),second={...first,id:'second-notice',status:'draft',gmail_message_id:null};current.state.notices.push(second);
 env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(current.state));
 await assert.rejects(()=>executeOperation({key:'backfill-second-01',version:1,command:command(second)},'owner',env),/已綁定/);
 env.db.close();
});
test('group closing creates one bill and draft, repeated close never duplicates',()=>{const f=fixture();f.go({type:'close_group',group_id:f.g});f.go({type:'close_group',group_id:f.g});assert.equal(f.state.invoices.length,1);assert.equal(f.state.notices.length,1);assert.equal(f.state.notices[0].status,'draft');assert.match(f.state.notices[0].body,/NT\$890/);assert.equal(f.state.invoices[0].notified,false)});
test('confirmed preorder creates first-stage bill while group stays open, without sending notice',()=>{
 const f=fixture();const c={type:'first_invoice_preorder_issue',order_id:f.o,amount_twd:890,due_at:'2026-11-08T12:00:00Z',confirmed:true,evidence:'官方開放預購與客單報價已核對'};
 const result=f.go(c);assert.equal(result.amount_twd,890);assert.equal(f.state.groups[0].status,'open');assert.equal(f.state.invoices[0].due_at,c.due_at);assert.equal(f.state.notices.length,0);
 assert.throws(()=>f.go(c),/已有一補帳款/);
 f.go({type:'notice_draft',invoice_ids:[result.invoice_id]});assert.equal(f.state.notices.length,1);assert.equal(f.state.notices[0].status,'draft');
 assert.match(f.state.notices[0].body,/付款期限：2026\/11\/8 20:00（台灣時間）/);
 assert.doesNotMatch(f.state.notices[0].body,/2026-11-08T12:00:00/);
});
test('manually reviewed pending-freight preorder can bill goods without inventing shipping units',()=>{
 const f=fixture();let s=structuredClone(f.state);
 const o=s.orders[0];o.status='review_pending';o.items[0].shipping_units=null;o.items[0].shipping_units_confirmed=false;
 const issue={type:'first_invoice_preorder_issue',order_id:o.id,amount_twd:890,due_at:'2026-11-13T12:00:00Z',confirmed:true,evidence:'已向官方預購，商品款核對，海外運費留待二補'};
 assert.throws(()=>applyOperation(s,issue,{id:'unreviewed',now:NOW}),/已確認/);
 s.orders[0].status='active';
 assert.throws(()=>applyOperation(s,issue,{id:'no-review',now:NOW}),/人工審核/);
 s.orders[0].status='review_pending';
 s=applyOperation(s,{type:'order_review',order_id:o.id,confirmed:true,evidence:'已核對預購及商品數量與單價，運費仍待實算'},{id:'reviewed',now:NOW}).state;
 const result=applyOperation(s,issue,{id:'bill',now:NOW});s=result.state;
 assert.equal(result.result.amount_twd,890);assert.equal(s.invoices.length,1);assert.equal(s.invoices[0].notified,false);
 assert.equal(s.invoices[0].due_at,'2026-11-13T12:00:00Z');assert.equal(s.orders[0].items[0].shipping_units,null);
 assert.equal(s.orders[0].items[0].shipping_units_confirmed,false);assert.equal(s.orders[0].items[0].purchased,0);
 assert.equal(s.notices.length,0);assert.throws(()=>applyOperation(s,issue,{id:'duplicate',now:NOW}),/已有一補帳款/);
 s=applyOperation(s,{type:'notice_draft',invoice_ids:[result.result.invoice_id]},{id:'draft',now:NOW}).state;
 assert.equal(s.notices.length,1);assert.equal(s.notices[0].status,'draft');
});
test('changing pending-freight product details after review requires a fresh manual approval',()=>{
 const f=fixture();let s=structuredClone(f.state),o=s.orders[0];o.status='review_pending';o.items[0].shipping_units=null;o.items[0].shipping_units_confirmed=false;
 s=applyOperation(s,{type:'order_review',order_id:o.id,confirmed:true,evidence:'confirmed quote and item'},{id:'review',now:NOW}).state;
 const edited={...s.orders[0].items[0],variant:'新規格',shipping_units:null,shipping_units_confirmed:false};
 s=applyOperation(s,{type:'order_details',id:o.id,name:o.name,email:o.email,items:[edited]},{id:'edit',now:NOW}).state;
 assert.equal(s.orders[0].status,'review_pending');assert.equal(s.orders[0].review,null);
 assert.throws(()=>applyOperation(s,{type:'first_invoice_preorder_issue',order_id:o.id,amount_twd:890,due_at:'2026-11-13T12:00:00Z',confirmed:true,evidence:'preorder'},{id:'blocked',now:NOW}),/已確認/);
});
test('owner can extend only an outstanding bill and history remains intact',()=>{
 const f=fixture(),billed=f.go({type:'first_invoice_preorder_issue',order_id:f.o,amount_twd:890,due_at:'2026-11-08T12:00:00Z',confirmed:true,evidence:'official preorder'});
 const b=f.state.invoices[0];f.go({type:'notice_draft',invoice_ids:[b.id]});
 const original=f.state.notices[0];original.status='sent';original.gmail_message_id='sent-original';
 const command={type:'invoice_due_extend',invoice_id:billed.invoice_id,expected_due_at:b.due_at,due_at:'2026-11-13T15:59:00.000Z',reason:'主購同意延長至 11/13 23:59',confirmed:true};
 const result=f.go(command);
 assert.equal(result.notice_created,false);
 assert.equal(f.state.invoices.length,1);
 assert.equal(f.state.invoices[0].due_at,'2026-11-13T15:59:00.000Z');
 assert.equal(f.state.invoices[0].amount_twd,890);
 assert.equal(f.state.invoices[0].deadline_changes[0].from,'2026-11-08T12:00:00Z');
 assert.equal(f.state.notices[0].status,'sent');assert.equal(f.state.notices[0].gmail_message_id,'sent-original');
 assert.throws(()=>f.go(command),/重新整理/);
 assert.throws(()=>f.go({...command,expected_due_at:f.state.invoices[0].due_at,due_at:'2026-11-07T12:00:00Z'}),/新期限/);
 f.go({type:'payment_report',order_id:f.o,authenticated_email:'customer@example.com',amount_twd:890,method:'銀行匯款'});
 assert.equal(f.state.reports[0].status,'pending');assert.equal(balance(f.state,f.state.invoices[0]),890);
 f.go({type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'bank-extend',evidence:'bank statement',confirmed:true,allocations:[{invoice_id:b.id,amount_twd:890}]});
 assert.throws(()=>f.go({...command,expected_due_at:f.state.invoices[0].due_at,due_at:'2026-11-14T15:59:00Z'}),/已結清/);
});
test('preorder billing rejects unreviewed, stale, mismatched, and previously purchased orders',()=>{
 const c={type:'first_invoice_preorder_issue',order_id:'ORDER-A',amount_twd:890,due_at:'2026-11-08T12:00:00Z',confirmed:true,evidence:'官方已開放預購'};
 let f=fixture();assert.throws(()=>f.go({...c,amount_twd:240}),/商品款一致/);
 assert.throws(()=>f.go({...c,due_at:'2026-11-03T00:00:00Z'}),/未來/);
 f.state.orders[0].status='review_pending';assert.throws(()=>f.go(c),/已確認/);
 f=fixture();f.state.orders[0].items[0].purchased=1;assert.throws(()=>f.go(c),/實購紀錄/);
});
test('STAR TRACE partial first purchase bills only verified purchased quantities without ending second-sale claims',()=>{
 const f=fixture(),s=structuredClone(f.state),o=s.orders[0],g=s.groups[0];
 g.id=BENEFIT_GROUP;g.sale_phase='awaiting_second';o.group_id=BENEFIT_GROUP;
 o.items[0].purchased=1;
 s.purchases.push({id:'weverse-purchase',shop:'Weverse',official_order:'124180455570448660',items:[{order_id:o.id,item_id:o.items[0].id,quantity:1}]});
 const command={type:'first_invoice_partial_purchase_issue',order_id:o.id,amount_twd:445,due_at:'2026-11-12T12:00:00Z',confirmed:true,evidence:'Weverse 官方 124180455570448660 購得 1 件，另 1 件順延二販'};
 assert.throws(()=>applyOperation(s,{...command,amount_twd:890},{id:'wrong-amount',now:NOW}),/已購得商品款一致/);
 assert.throws(()=>applyOperation(s,{...command,due_at:'2026-11-03T12:00:00Z'},{id:'old-deadline',now:NOW}),/未來/);
 assert.throws(()=>applyOperation(s,{...command,evidence:''},{id:'missing-proof',now:NOW}),/實購證據/);
 const noProof=structuredClone(s);noProof.purchases=[];
 assert.throws(()=>applyOperation(noProof,command,{id:'missing-purchase',now:NOW}),/官方採購紀錄/);
 const result=applyOperation(s,command,{id:'valid',now:NOW}),bill=result.state.invoices[0];
 assert.equal(result.result.amount_twd,445);assert.equal(bill.amount_twd,445);
 assert.equal(bill.due_at,'2026-11-12T12:00:00Z');assert.equal(bill.issue_basis,'partial_purchase_confirmed');
 assert.equal(result.state.notices.length,0);assert.equal(result.state.orders[0].items[0].purchased,1);
 assert.equal(result.state.orders[0].items[0].quantity,2);assert.equal(result.state.groups[0].sale_phase,'awaiting_second');
 assert.throws(()=>applyOperation(result.state,command,{id:'duplicate',now:NOW}),/已有一補帳款/);
 const finished=structuredClone(s);finished.groups[0].sale_phase='finished';
 assert.throws(()=>applyOperation(finished,command,{id:'finished',now:NOW}),/待二販客單/);
 const allBought=structuredClone(s);allBought.orders[0].items[0].purchased=2;
 assert.throws(()=>applyOperation(allBought,command,{id:'fully-bought',now:NOW}),/部分實購客單/);
});
test('missing email blocks one notice without blocking valid orders',()=>{const f=fixture();const s=structuredClone(f.state);s.orders.push({...s.orders[0],id:'B',email:''});const r=applyOperation(s,{type:'close_group',group_id:f.g},{id:'close',now:NOW});assert.equal(r.result.drafts.length,1);assert.equal(r.result.blocked.length,1);assert.equal(r.state.invoices.length,2)});
test('notice approval binds full contents and current version',()=>{const f=fixture();f.go({type:'close_group',group_id:f.g});let n=f.state.notices[0];assert.throws(()=>f.go({type:'notice_approve',notice_id:n.id,version:n.version,confirmed:true,content:'forged'}),/完整/);const prior=structuredClone(n);f.go({type:'notice_edit',notice_id:n.id,subject:n.subject,body:n.body+'\n請確認。'});assert.throws(()=>f.go({type:'notice_approve',notice_id:n.id,version:prior.version,confirmed:true,content:noticeContent(prior)}),/版本/);n=f.state.notices[0];f.go({type:'notice_approve',notice_id:n.id,version:n.version,confirmed:true,content:noticeContent(n)});assert.equal(f.state.notices[0].status,'queued')});
test('payment report cannot settle a bill; authenticated email cannot report another order',()=>{const f=fixture();f.go({type:'close_group',group_id:f.g});f.go({type:'payment_report',order_id:f.o,authenticated_email:'customer@example.com',amount_twd:890,method:'銀行匯款'});assert.equal(balance(f.state,f.state.invoices[0]),890);assert.equal(f.state.reports[0].status,'pending');assert.throws(()=>f.go({type:'payment_report',order_id:f.o,authenticated_email:'other@example.com',amount_twd:890,method:'銀行匯款'}),/他人/)});
test('partial payment and authorized carry preserve 890 original goods and avoid double 90',()=>{const f=fixture();f.go({type:'close_group',group_id:f.g});const b=f.state.invoices[0];f.go({type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:800,kind:'bank_confirmed',transaction_id:'bank-1',evidence:'bank statement',confirmed:true,allocations:[{invoice_id:b.id,amount_twd:800}]});assert.equal(balance(f.state,f.state.invoices[0]),90);f.go({type:'carry_to_second',order_id:f.o,amount_twd:90,confirmed:true,evidence:'authorized carry',included_in_second:false});f.go({type:'second_settle',order_id:f.o,costs:{domestic:38},confirmed:true,evidence:'shipping cost'});assert.equal(f.state.orders[0].goods_twd,890);assert.deepEqual(f.state.invoices.map(b=>b.amount_twd),[800,128]);assert.throws(()=>f.go({type:'carry_to_second',order_id:f.o,amount_twd:90,confirmed:true,evidence:'again',included_in_second:false}),/尾款|超過|確認/)});
test('overpayment remains credit; duplicates, cross customer and over allocation fail',()=>{const f=fixture();f.go({type:'close_group',group_id:f.g});const c={type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:950,kind:'bank_confirmed',transaction_id:'unique',evidence:'bank',confirmed:true,allocations:[{invoice_id:f.state.invoices[0].id,amount_twd:890}]};f.go(c);assert.equal(credit(f.state,f.state.receipts[0]),60);assert.throws(()=>f.go(c),/重複/);const g=fixture();g.go({type:'close_group',group_id:g.g});assert.throws(()=>g.go({...c,customer_email:'other@example.com',allocations:[{invoice_id:g.state.invoices[0].id,amount_twd:890}]}),/跨顧客/);assert.throws(()=>g.go({...c,amount_twd:800,allocations:[{invoice_id:g.state.invoices[0].id,amount_twd:890}]}),/超過/)});
test('hold survives its date and purchase enforces real card budget and payment',()=>{const f=fixture();f.go({type:'close_group',group_id:f.g});let s=structuredClone(f.state);s.orders[0].items[0].hold={until:'2026-11-04',reason:'Ensky card limit'};const l=s.orders[0].items[0],c={type:'purchase_record',shop:'official',official_order:'P-1',currency:'JPY',original_amount:1000,actual_twd:0,evidence:'official proof',items:[{order_id:f.o,item_id:l.id,quantity:1}],advance_approved:true,advance_reason:'authorized'};assert.throws(()=>applyOperation(s,c,{id:'x',now:'2026-11-05T00:00:00Z'}),/解除/);s=applyOperation(s,{type:'hold_release',order_id:f.o,item_id:l.id,confirmed:true,evidence:'actual limit restored'},{id:'release'}).state;assert.throws(()=>applyOperation(s,{...c,actual_twd:300},{id:'x'}),/額度/);s=applyOperation(s,{type:'card_budget',available_twd:100,limit_twd:22000,confirmed:true,evidence:'bank card'},{id:'budget'}).state;assert.throws(()=>applyOperation(s,{...c,actual_twd:300},{id:'x'}),/超過/);assert.equal(applyOperation(s,c,{id:'purchase'}).state.orders[0].items[0].purchased,1)});
test('historic purchase backfill preserves the actual charge without debiting current credit or invoices',()=>{
 const f=fixture();f.go({type:'card_budget',available_twd:2467,limit_twd:22000,confirmed:true,evidence:'verified bank card'});
 const item={order_id:f.o,item_id:f.state.orders[0].items[0].id,quantity:1};
 const c={type:'purchase_record',shop:'historical official shop',official_order:'HISTORY-1',currency:'JPY',original_amount:5000,actual_twd:1387,evidence:'old official invoice and bank statement',items:[item],budget_mode:'historical',purchased_at:'2026-10-21',historical_reason:'2026-10-21 card transaction already reflected in current balance',historical_confirmed:true,advance_approved:true,advance_reason:'owner approved historical purchase before invoice'};
 assert.throws(()=>f.go({...c,historical_confirmed:false}),/補登原因/);
 assert.throws(()=>f.go({...c,historical_reason:''}),/補登原因/);
 assert.throws(()=>f.go({...c,purchased_at:'2026-11-05'}),/不晚於今日/);
 assert.throws(()=>f.go({...c,purchased_at:'2026-02-30'}),/不晚於今日/);
 assert.throws(()=>f.go({...c,budget_mode:'other'}),/處理方式無效/);
 const before=structuredClone(f.state.invoices),res=f.go(c),purchase=f.state.purchases[0];
 assert.equal(f.state.config.card_available_twd,2467);
 assert.equal(res.card_budget_impact_twd,0);assert.equal(purchase.card_budget_impact_twd,0);
 assert.equal(purchase.actual_twd,1387);assert.equal(purchase.budget_mode,'historical');assert.equal(purchase.purchased_at,'2026-10-21');
 assert.deepEqual(f.state.invoices,before);assert.equal(f.state.orders[0].items[0].purchased,1);
 assert.throws(()=>f.go({...c,official_order:'HISTORY-1'}),/官方訂單已登錄/);
});
test('same-day paid debit-card order is safely backfilled with zero credit-card budget impact',()=>{
 const f=fixture();f.go({type:'card_budget',available_twd:2467,limit_twd:22000,confirmed:true,evidence:'bank statement'});
 const c={type:'purchase_record',shop:'Neowing',official_order:'10115425119',currency:'JPY',original_amount:3780,actual_twd:822,evidence:'PayPal transaction with Taishin debit card ending 9501',items:[{order_id:f.o,item_id:f.state.orders[0].items[0].id,quantity:1}],budget_mode:'historical',purchased_at:'2026-11-04',historical_reason:'paid today by debit card; add existing paid transaction without deducting credit card budget',historical_confirmed:true,advance_approved:true,advance_reason:'owner already paid before the customer first installment'};
 const before=structuredClone(f.state.invoices),result=f.go(c);
 assert.equal(result.card_budget_impact_twd,0);assert.equal(f.state.config.card_available_twd,2467);
 assert.equal(f.state.purchases[0].actual_twd,822);assert.equal(f.state.purchases[0].purchased_at,'2026-11-04');
 assert.equal(f.state.orders[0].items[0].purchased,1);assert.deepEqual(f.state.invoices,before);
 assert.throws(()=>f.go(c),/官方訂單已登錄/);
});
test('new purchase still reduces current available credit exactly once',()=>{
 const f=fixture();f.go({type:'card_budget',available_twd:2467,limit_twd:22000,confirmed:true,evidence:'verified card balance'});
 const c={type:'purchase_record',shop:'new official shop',official_order:'NEW-1',currency:'JPY',original_amount:1500,actual_twd:595,evidence:'just placed',items:[{order_id:f.o,item_id:f.state.orders[0].items[0].id,quantity:1}],advance_approved:true,advance_reason:'owner approved purchase before invoice'};
 const result=f.go(c);assert.equal(result.card_budget_impact_twd,595);assert.equal(f.state.config.card_available_twd,1872);
 assert.equal(f.state.purchases[0].budget_mode,'current');assert.equal(f.state.purchases[0].card_budget_impact_twd,595);
});
test('one real official purchase allocates to multiple customer orders once, without double charging or purchasing pending goods',()=>{
 const f=fixture();const other=f.go({type:'order_save',id:'ORDER-B',name:'Second customer',email:'second@example.com',group_id:f.g,items:[{name:'earphone',sku:'EAR',quantity:1,unit_price_twd:1775,shipping_units:1},{name:'hoodie not yet on sale',sku:'HOOD',quantity:1,unit_price_twd:2390,shipping_units:3}]}).order_id;
 f.go({type:'card_budget',available_twd:10000,limit_twd:22000,confirmed:true,evidence:'bank app'});
 const first={order_id:f.o,item_id:f.state.orders[0].items[0].id,quantity:1};const second={order_id:other,item_id:f.state.orders[1].items[0].id,quantity:1};
 const p=f.go({type:'purchase_record',shop:'Weverse Global',official_order:'WEVERSE-001',currency:'KRW',original_amount:65000,actual_twd:3000,evidence:'first official proof',items:[first],advance_approved:true,advance_reason:'owner approved'});
 assert.throws(()=>f.go({type:'purchase_record',shop:'Weverse Global',official_order:'WEVERSE-001',currency:'KRW',original_amount:65000,actual_twd:3000,evidence:'duplicated order',items:[second],advance_approved:true,advance_reason:'owner approved'}),/官方訂單已登錄/);
 const command={type:'purchase_allocate',purchase_id:p.purchase_id,expected_original_amount:65000,original_amount:130000,evidence:'two earphones in same official order',confirmed:true,items:[second],advance_approved:true,advance_reason:'owner approved'};
 assert.throws(()=>f.go({...command,confirmed:false}),/確認/);
 assert.throws(()=>f.go({...command,expected_original_amount:64000}),/已變動/);
 assert.throws(()=>f.go({...command,original_amount:60000}),/不得.*調低/);
 const noticesBefore=structuredClone(f.state.notices),availableBefore=f.state.config.card_available_twd;
 const res=f.go(command),purchased=f.state.purchases[0];
 assert.equal(res.card_charge_added_twd,0);assert.equal(f.state.purchases.length,1);
 assert.equal(purchased.original_amount,130000);assert.equal(purchased.actual_twd,3000);assert.equal(f.state.config.card_available_twd,availableBefore);
 assert.deepEqual(f.state.notices,noticesBefore);assert.equal(f.state.orders[0].items[0].purchased,1);
 assert.equal(f.state.orders[1].items[0].purchased,1);assert.equal(f.state.orders[1].items[1].purchased,0);
 assert.deepEqual(purchased.items,[first,second]);assert.equal(purchased.allocation_history.length,1);
 const mirror=operationsMirrorDocuments(f.state),firstDoc=mirror.find(x=>x.record_id===f.o),secondDoc=mirror.find(x=>x.record_id===other);
 assert.deepEqual(firstDoc.document.purchases[0].items,[first]);assert.deepEqual(secondDoc.document.purchases[0].items,[second]);
 assert.equal(firstDoc.document.purchases[0].original_amount,130000);assert.equal(secondDoc.document.purchases[0].original_amount,130000);
 assert.equal(firstDoc.document.purchases[0].allocation_history.length,0);assert.equal(secondDoc.document.purchases[0].allocation_history.length,1);
 assert.throws(()=>f.go({...command,expected_original_amount:130000}),/重複分配/);
 const fromOther={...command,expected_original_amount:130000,original_amount:130000,items:[{...second,quantity:2}]};
 assert.throws(()=>f.go(fromOther),/重複分配/);
});
test('full cycle from confirmed funds to procurement, warehouse, second payment and shipment',()=>{const f=fixture();f.go({type:'close_group',group_id:f.g});f.go({type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'first-bank',evidence:'bank',confirmed:true,allocations:[{invoice_id:f.state.invoices[0].id,amount_twd:890}]});const items=[{order_id:f.o,item_id:f.state.orders[0].items[0].id,quantity:2}];f.go({type:'purchase_record',shop:'official',official_order:'P1',currency:'JPY',original_amount:2000,actual_twd:0,evidence:'official',items});for(const stage of ['overseas','transit','taiwan'])f.go({type:'movement_record',stage,items,evidence:'tracking'});assert.throws(()=>f.go({type:'shipment_record',items,carrier:'7-11',tracking:'T1',recipient:'customer',phone:'0900000000',destination:'store',confirmed:true,expected_cod_twd:0}),/二補/);f.go({type:'second_settle',order_id:f.o,costs:{international:100,domestic:38},evidence:'cost allocation',confirmed:true});const second=f.state.invoices.find(b=>b.phase==='second');f.go({type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:138,kind:'bank_confirmed',transaction_id:'second-bank',evidence:'bank',confirmed:true,allocations:[{invoice_id:second.id,amount_twd:138}]});f.go({type:'shipment_record',items,carrier:'7-11',tracking:'T1',recipient:'customer',phone:'0900000000',destination:'store',confirmed:true,expected_cod_twd:0});assert.equal(f.state.orders[0].items[0].shipped,2);assert.equal(f.state.notices.at(-1).kind,'shipping');assert.equal(f.state.notices.at(-1).status,'draft');f.go({type:'movement_record',stage:'delivered',items,evidence:'delivery receipt'});assert.equal(f.state.orders[0].items[0].delivered,2)});
test('COD can only settle by platform payout and is not charged twice on split shipments',()=>{const f=fixture();let s=structuredClone(f.state);s.orders[0].first_channel='cod';s=applyOperation(s,{type:'close_group',group_id:f.g},{id:'close'}).state;const b=s.invoices[0];assert.equal(s.notices.length,0);assert.throws(()=>applyOperation(s,{type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,transaction_id:'bank',kind:'bank_confirmed',evidence:'bank',confirmed:true,allocations:[{invoice_id:b.id,amount_twd:890}]},{id:'r'}),/撥款/);s.orders[0].items[0].purchased=s.orders[0].items[0].overseas=s.orders[0].items[0].transit=s.orders[0].items[0].taiwan=2;s=applyOperation(s,{type:'second_settle',order_id:f.o,costs:{},evidence:'zero fee confirmed',confirmed:true},{id:'second'}).state;const sh={type:'shipment_record',items:[{order_id:f.o,item_id:s.orders[0].items[0].id,quantity:1}],carrier:'7-11',recipient:'customer',phone:'0900000000',destination:'store',confirmed:true};s=applyOperation(s,{...sh,tracking:'T1',expected_cod_twd:890},{id:'ship1'}).state;s=applyOperation(s,{...sh,tracking:'T2',expected_cod_twd:0},{id:'ship2'}).state;assert.deepEqual(s.shipments.map(x=>x.cod_twd),[890,0]);assert.equal(balance(s,s.invoices[0]),890)});
test('cancelling an unpurchased paid order releases allocations for an evidenced refund',()=>{const f=fixture();f.go({type:'close_group',group_id:f.g});f.go({type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'r',evidence:'bank',confirmed:true,allocations:[{invoice_id:f.state.invoices[0].id,amount_twd:890}]});f.go({type:'order_cancel',order_id:f.o,reason:'customer withdrawal',confirmed:true});assert.equal(credit(f.state,f.state.receipts[0]),890);f.go({type:'refund_record',receipt_id:f.state.receipts[0].id,amount_twd:890,reference:'refund1',evidence:'completed bank refund',confirmed:true});assert.equal(credit(f.state,f.state.receipts[0]),0);assert.ok(f.state.allocations[0].reversed_at)});
test('SQLite command CAS and idempotency survive retries without duplicate bills',async()=>{const env=dbEnv();await installOperations(env);const st=fixture().state;env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(st));const c={key:'close-group-0001',version:0,command:{type:'close_group',group_id:st.groups[0].id}};await executeOperation(c,'owner',env);const replay=await executeOperation(c,'owner',env);assert.equal(replay.replayed,true);assert.equal((await loadOperations(env)).state.invoices.length,1);await assert.rejects(()=>executeOperation({...c,key:'different-0001'},'owner',env),/版本/);await assert.rejects(()=>executeOperation({...c,command:{type:'group_save',title:'changed'}},'owner',env),/識別碼/);env.db.close()});
test('persisted approval sends once, records Gmail result, and sets notified only after success',async()=>{const env=dbEnv();await installOperations(env);const f=fixture();f.go({type:'close_group',group_id:f.g});env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(f.state));let n=f.state.notices[0];await executeOperation({key:'approve-notice-0001',version:0,command:{type:'notice_approve',notice_id:n.id,version:n.version,content:noticeContent(n),confirmed:true}},'owner',env);let sends=0;const send=async()=>{sends++;return{id:'gmail-1',threadId:'thread-1'}};await sendQueuedNotice(env,n.id,send);await sendQueuedNotice(env,n.id,send);assert.equal(sends,1);const v=await operationsView(env);assert.equal(v.state.notices[0].status,'sent');assert.equal(v.state.invoices[0].notified,true);assert.equal(v.state.notices[0].gmail_message_id,'gmail-1');env.db.close()});
test('ambiguous mail failure is locked, never retried, and exposes exact Gmail search and timeline',async()=>{const env=dbEnv();await installOperations(env);const f=fixture();f.go({type:'close_group',group_id:f.g});env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(f.state));const n=f.state.notices[0];await executeOperation({key:'approve-notice-0002',version:0,command:{type:'notice_approve',notice_id:n.id,version:n.version,content:noticeContent(n),confirmed:true}},'owner',env);let sends=0;const send=async()=>{sends++;throw Object.assign(Error('network'),{definite:false,code:'GMAIL_ACK_TRANSPORT_EXCEPTION'})};await sendQueuedNotice(env,n.id,send);await sendQueuedNotice(env,n.id,send);assert.equal(sends,1);const record=(await operationsView(env)).state.notices[0];assert.equal(record.status,'unknown');assert.equal(record.error_code,'GMAIL_ACK_TRANSPORT_EXCEPTION');assert.match(record.gmail_manual_search,/^in:sent rfc822msgid:plops\.[0-9a-f]{64}@petitelueur-pl\.workers\.dev$/);assert.ok(record.mail_claimed_at);assert.ok(record.mail_result_at);env.db.close()});
test('changing funds invalidates queued approval before external delivery',async()=>{const env=dbEnv();await installOperations(env);const f=fixture();f.go({type:'close_group',group_id:f.g});env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(f.state));const n=f.state.notices[0];await executeOperation({key:'approve-notice-0003',version:0,command:{type:'notice_approve',notice_id:n.id,version:n.version,content:noticeContent(n),confirmed:true}},'owner',env);await executeOperation({key:'receipt-confirm-1',version:1,command:{type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'bank',evidence:'bank',confirmed:true,allocations:[{invoice_id:f.state.invoices[0].id,amount_twd:890}]}},'owner',env);let called=false;const r=await sendQueuedNotice(env,n.id,async()=>{called=true});assert.equal(called,false);assert.equal(r.status,'void');env.db.close()});
test('attachment validation rejects disguised files and stores immutable content hashes',async()=>{const env=dbEnv();await installOperations(env);await assert.rejects(()=>saveOperationsAttachment({name:'fake.pdf',mime_type:'application/pdf',base64_data:btoa('not a pdf')},'owner',env),/格式/);const f=await saveOperationsAttachment({name:'proof.pdf',mime_type:'application/pdf',base64_data:btoa('%PDF-1.4\ntest')},'owner',env);assert.equal(f.file.size_bytes,13);assert.match(f.file.sha256,/^[a-f0-9]{64}$/);env.db.close()});
test('Gmail send failures distinguish pre-send auth from uncertain external acknowledgement',async()=>{const env={GMAIL_SENDER:'petitelueur.pl@gmail.com',GMAIL_CLIENT_ID:'test',GMAIL_CLIENT_SECRET:'test',GMAIL_REFRESH_TOKEN:'test'};const n={to:'customer@example.com',subject:'測試通知',body:'您好：測試',attachments:[]};await assert.rejects(()=>sendOperationsMail(env,n,'key',async()=>new Response('{}',{status:401})),e=>e.definite===true);let calls=0;await assert.rejects(()=>sendOperationsMail(env,n,'key',async()=>{if(++calls===1)return new Response(JSON.stringify({access_token:'test'}));throw Error('timeout')}),e=>e.definite===false);let raw;const r=await sendOperationsMail(env,n,'key',async(url,opt)=>url.includes('/token')?new Response(JSON.stringify({access_token:'test'})):(raw=JSON.parse(opt.body).raw,new Response(JSON.stringify({id:'x'}))));assert.equal(r.id,'x');const mime=Buffer.from(raw,'base64url').toString();assert.match(mime,/Message-ID: <plops\./);assert.match(mime,/To: customer@example.com/)});

test('catalog drafts never publish by import, official images require approval, and Animate is allowed',()=>{const f=fixture();f.go({type:'catalog_migrate',group_id:f.g,confirmed:true,products:[{id:'SKU1',name:'來源商品',official_sku:'OFFICIAL',variant:'白色 M',price_twd:350,image_url:'https://example.com/official.jpg'}]});const p=f.state.products[0];assert.equal(p.published,false);assert.equal(p.shipping_units_confirmed,false);assert.throws(()=>f.go({...p,type:'product_save',published:true,confirmed:true,source_url:'https://official.example/product'}),/官方原圖/);f.go({...p,type:'product_save',published:true,confirmed:true,shipping_units_confirmed:true,image_official:true,source_url:'https://www.animate-onlineshop.jp/products/detail.php?id=1'});assert.equal(f.state.products[0].published,true);assert.equal(f.state.products[0].shipping_units_confirmed,true);assert.match(f.state.products[0].source_url,/animate-onlineshop/)});
test('public checkout enters operating ledger and retry after closure preserves original order without duplicate',async()=>{const {checkoutOperations,publicOperationsCatalog}=await import('../operations-store.js');const env=dbEnv();await installOperations(env);const f=fixture();f.go({type:'group_save',id:f.g,title:'測試團次',status:'open',deadline:'2099-01-01T00:00:00Z',payment_due_at:'2099-01-02T00:00:00Z'});f.go({type:'product_save',group_id:f.g,name:'官方商品',sku:'OFF1',variant:'白色 M',price_twd:350,shipping_units:2,source_url:'https://official.example/item',image_url:'https://official.example/item.jpg',image_official:true,published:true,confirmed:true,quantity_limit:2});env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(f.state));const p=f.state.products[0];const body={key:'checkout-test-00000001',name:'測試顧客',group_id:f.g,adult_confirmed:true,terms_confirmed:true,items:[{product_id:p.id,quantity:2}]};const r=await checkoutOperations(body,'buyer@example.com',env);let current=await loadOperations(env);const o=current.state.orders.find(o=>o.id===r.result.order_id);assert.equal(o.email,'buyer@example.com');assert.equal(o.goods_twd,700);assert.equal(o.acceptance.terms_confirmed,true);assert.equal(o.items[0].shipping_units,2);assert.equal(current.state.notices.length,0);await executeOperation({key:'close-next-0001',version:current.version,command:{type:'close_group',group_id:f.g}},'owner',env);assert.equal((await checkoutOperations(body,'buyer@example.com',env)).replayed,true);await assert.rejects(()=>checkoutOperations({...body,name:'changed'},'buyer@example.com',env),/識別碼/);current=await loadOperations(env);assert.equal(publicOperationsCatalog(current.state).products.length,0);await assert.rejects(()=>checkoutOperations({...body,key:'checkout-test-00000002'},'buyer@example.com',env),/截止/);assert.equal(current.state.orders.filter(o=>o.email==='buyer@example.com').length,1);assert.equal(current.state.invoices.find(b=>b.order_id===o.id).amount_twd,700);assert.ok(env.db.prepare("SELECT count(*) n FROM pl_ops_entity_history WHERE kind='products'").get().n>0);env.db.close()});
test('order group reconciliation preserves funds, quantities and explicit Ensky hold',()=>{const f=fixture();let s=structuredClone(f.state);s.orders[0].items[0].hold={until:'2026-11-04',reason:'Ensky額度未恢復'};s=applyOperation(s,{type:'group_save',title:'新對應團次'},{id:'another-group',now:NOW}).state;const before=structuredClone(s.orders[0].items);s=applyOperation(s,{type:'order_group',order_id:f.o,group_id:'another-group',evidence:'原始團次來源核對',confirmed:true},{id:'move-group',now:NOW}).state;assert.deepEqual(s.orders[0].items,before);assert.equal(s.orders[0].goods_twd,890);assert.equal(s.orders[0].group_id,'another-group')});
test('public legacy catalog allows only approved products and exact group identity',async()=>{const{readApprovedLegacyCatalog,planLegacyCatalogImport}=await import('../catalog-source.js');const raw={ok:true,products:[{code:'CODE',title:'官方商品',price:350,published:true,displayMode:'formal',campaignName:'精確團次',shippingShares:2},{code:'DRAFT',title:'未核准',price:100,published:false,displayMode:'formal'}]};const html='plInitialStoreData data-payload="'+Buffer.from(JSON.stringify(raw)).toString('base64url')+'"';const products=await readApprovedLegacyCatalog(async()=>new Response(html));assert.equal(products.length,1);const planned=planLegacyCatalogImport(products,[{id:'G',title:'精確團次'}]);assert.equal(planned.matched[0].group_id,'G');assert.equal(planned.matched[0].shipping_units,2);assert.equal(planLegacyCatalogImport(products,[{id:'G',title:'相似團次'}]).matched.length,0);await assert.rejects(()=>readApprovedLegacyCatalog(async()=>new Response('invalid')),/商品資料/)});
test('legacy verified payment without historical receipt is reconciliation, never a fresh unpaid debt',()=>{const f=fixture();f.go({type:'close_group',group_id:f.g});let s=structuredClone(f.state);s.invoices[0].source_status='第一階段已核對';s.invoices[0].notified=true;s.notices=[];assert.equal(balance(s,s.invoices[0]),null);assert.throws(()=>applyOperation(s,{type:'notice_draft',invoice_ids:[s.invoices[0].id],kind:'reminder'},{id:'reminder'}),/帳款/);assert.ok(operationalTasks(s).some(t=>t.title==='歷史已核對款項待補入帳證據'));s=applyOperation(s,{type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'historical-bank',evidence:'historical bank statement verified',confirmed:true,allocations:[{invoice_id:s.invoices[0].id,amount_twd:890}]},{id:'receipt'}).state;assert.equal(balance(s,s.invoices[0]),0)});

test('explicit failed acquisition source never creates a collectible closure notice',()=>{const f=fixture();let s=structuredClone(f.state);s.orders[0].raw_item_text='【未搶到】來源商品';const r=applyOperation(s,{type:'close_group',group_id:f.g},{id:'close-failed',now:NOW});assert.equal(r.state.invoices.length,0);assert.equal(r.state.notices.length,0);assert.equal(r.result.blocked.length,1)});
test('text-only approved catalog restores unchanged live products but never draft images or closed groups',()=>{const f=fixture();f.go({type:'group_save',id:f.g,title:'測試團次',deadline:'2099-01-01T00:00:00Z',status:'open'});let s=structuredClone(f.state);s.products=[{id:'P',group_id:f.g,name:'已核准文字商品',sku:'SKU',variant:'',price_twd:350,image_url:'',shipping_units:2,shipping_units_confirmed:true,status:'available',published:false,source_snapshot:{published:true,displayMode:'formal',title:'已核准文字商品',price:350,variantText:'',image:'',imagePublicApproved:false}}];let r=applyOperation(s,{type:'catalog_restore_approved',confirmed:true},{id:'restore',now:NOW});assert.equal(r.result.published,1);s.products[0].image_url=s.products[0].source_snapshot.image='https://example.com/unapproved.jpg';r=applyOperation(s,{type:'catalog_restore_approved',confirmed:true},{id:'restore-2',now:NOW});assert.equal(r.result.published,0);assert.match(r.result.blocked[0].reason,/圖片/);s.products[0].image_url=s.products[0].source_snapshot.image='';s.groups[0].status='closed';assert.equal(applyOperation(s,{type:'catalog_restore_approved',confirmed:true},{id:'restore-3',now:NOW}).result.published,0)});
test('anonymous COD payout uses immutable order identity and cannot consume another anonymous order',()=>{const f=fixture();let s=structuredClone(f.state);s.orders[0].email='';s.orders[0].first_channel='cod';s=applyOperation(s,{type:'close_group',group_id:f.g},{id:'cod-close',now:NOW}).state;s.orders.push({...structuredClone(s.orders[0]),id:'OTHER-COD'});s.invoices.push({...s.invoices[0],id:'OTHER-COD-INVOICE',order_id:'OTHER-COD'});const c={type:'receipt_confirm',customer_order_id:f.o,customer_email:'',kind:'cod_settled',amount_twd:890,transaction_id:'COD-platform-1',evidence:'actual platform payout verified',confirmed:true,allocations:[{invoice_id:s.invoices[0].id,amount_twd:890}]};assert.throws(()=>applyOperation(s,{...c,allocations:[{invoice_id:'OTHER-COD-INVOICE',amount_twd:890}]},{id:'wrong'}),/跨顧客/);s=applyOperation(s,c,{id:'correct',now:NOW}).state;assert.equal(balance(s,s.invoices[0]),0);assert.equal(s.receipts[0].customer_key,'order:'+f.o);assert.equal(s.receipts[0].customer_email,null);assert.equal(balance(s,s.invoices[1]),890)});

test('service intake, revised quote ownership and acceptance create exactly one customer order and reviewed payment draft',async()=>{const{customerServiceView}=await import('../operations-services.js');let s=newOperations();let r=applyOperation(s,{type:'service_request',kind:'ordering',product_url:'https://official.example/item',description:'白色L',quantity:2,authenticated_email:'service@example.com'},{id:'SERVICE-1',now:NOW});s=r.state;assert.equal(s.orders.length,0);assert.equal(s.notices.length,0);s=applyOperation(s,{type:'service_quote',request_id:'SERVICE-1',confirmed:true,evidence:'official price and order route verified',items:[{name:'白色L',quantity:2,unit_price_twd:350,shipping_units:4}],service_fee_twd:100,expires_at:'2099-01-01T00:00:00Z',payment_due_at:'2099-01-02T00:00:00Z'},{id:'QUOTE-1',now:NOW}).state;assert.equal(customerServiceView(s,'other@example.com').length,0);assert.equal(customerServiceView(s,'service@example.com')[0].quote.total_twd,800);const c={type:'service_customer_accept',request_id:'SERVICE-1',authenticated_email:'service@example.com',name:'測試',quote_version:1,confirmed:true,adult_confirmed:true};assert.throws(()=>applyOperation(s,{...c,authenticated_email:'other@example.com'},{id:'BAD',now:NOW}),/他人/);assert.throws(()=>applyOperation(s,{...c,quote_version:0},{id:'STALE',now:NOW}),/有效報價/);s=applyOperation(s,c,{id:'ACCEPT-1',now:NOW}).state;assert.equal(s.orders.length,1);assert.equal(s.invoices[0].amount_twd,800);assert.equal(s.notices.length,1);assert.equal(s.notices[0].status,'draft');assert.equal(s.orders[0].items[1].fulfillment_kind,'fee');assert.throws(()=>applyOperation(s,c,{id:'ACCEPT-AGAIN',now:NOW}),/有效報價/)});
test('full backup restores receipts, allocations, commands, attachment hashes and holds only into an empty target',async()=>{const{exportOperationsBackup,restoreOperationsBackup,verifyOperationsBackup}=await import('../operations-backup.js');const env=dbEnv();await installOperations(env);const f=fixture();f.go({type:'close_group',group_id:f.g});f.state.orders[0].items[0].hold={until:'2026-11-04',reason:'Ensky card'};env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(f.state));await saveOperationsAttachment({name:'proof.pdf',mime_type:'application/pdf',base64_data:btoa('%PDF-1.4\ntest')},'owner',env);const n=f.state.notices[0];await executeOperation({key:'backup-approve-0001',version:0,command:{type:'notice_approve',notice_id:n.id,version:n.version,content:noticeContent(n),confirmed:true}},'owner',env);const file=await exportOperationsBackup(env);const target=dbEnv();await installOperations(target);await restoreOperationsBackup(file,'owner',target,{confirmed:true,expected_version:0});const restored=await loadOperations(target);assert.equal(restored.state.notices[0].status,'unknown');assert.equal(restored.state.orders[0].items[0].hold.reason,'Ensky card');assert.equal(target.db.prepare('SELECT COUNT(*) n FROM pl_ops_attachments').get().n,1);await assert.rejects(()=>restoreOperationsBackup(file,'owner',target,{confirmed:true,expected_version:restored.version}),/空白/);const broken=structuredClone(file);broken.payload.state.orders[0].goods_twd=1;await assert.rejects(()=>restoreOperationsBackup(broken,'owner',dbEnv(),{confirmed:true,expected_version:0}),/校驗/);const verified=await verifyOperationsBackup(env,'owner');assert.equal(verified.orders,1);assert.equal(verified.attachments,1);assert.equal(verified.delivery_replay_disabled,true);assert.equal(env.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'pl_ops_verify_%'").get().n,0);assert.equal((await loadOperations(env)).state.notices[0].status,'queued');env.db.close();target.db.close()});
test('operational mirror separates both destinations and only acknowledges exact events; conflicts never auto overwrite',async()=>{const{drainOperationsMirror,operationsMirrorStatus}=await import('../operations-mirror.js');const env=dbEnv();env.PL3_OPS_SYNC_ENABLED='true';env.PL3_FORMAL_SYNC_SECRET='local-test';env.PL3_FORMAL_SHEETS_WEBHOOK_URL='https://script.google.com/macros/s/test/exec';await installOperations(env);const f=fixture();f.go({type:'close_group',group_id:f.g});env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(f.state));let sends=0;const ack=async(url,opt)=>{sends++;const envelope=JSON.parse(opt.body),v=JSON.parse(envelope.body);assert.match(envelope.signature,/^[a-f0-9]{64}$/);assert.equal(v.protocol,'pl3-operations-v1');return new Response(JSON.stringify({ok:true,ack_event_id:v.event_id,destination:v.destination,remote_id:v.record_id,remote_revision:'r1'}))};assert.equal((await drainOperationsMirror(env,{transport:ack})).handled,2);assert.equal((await operationsMirrorStatus(env)).delivered,2);assert.equal((await drainOperationsMirror(env,{transport:ack})).handled,0);assert.equal(sends,2);const current=await loadOperations(env);await executeOperation({key:'mirror-funds-0001',version:current.version,command:{type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'mirror-bank',evidence:'bank statement',confirmed:true,allocations:[{invoice_id:f.state.invoices[0].id,amount_twd:890}]}},'owner',env);assert.equal((await operationsMirrorStatus(env)).pending,2);await drainOperationsMirror(env,{transport:async(url,opt)=>{const v=JSON.parse(JSON.parse(opt.body).body);if(v.destination==='sheets')return new Response(JSON.stringify({ok:false,conflict:true,error_code:'MANUAL_EDIT'}));return ack(url,opt)}});const status=await operationsMirrorStatus(env);assert.equal(status.conflict,1);assert.equal(status.delivered,1);assert.equal((await drainOperationsMirror(env,{transport:ack})).handled,0);assert.equal((await loadOperations(env)).state.receipts.length,1);env.db.close()});
test('explicit Notion revision recheck resends a conflicted record even if the prior hash was delivered',async()=>{
 const{drainOperationsMirror,operationsMirrorStatus}=await import('../operations-mirror.js');
 const env=dbEnv();Object.assign(env,{PL3_OPS_SYNC_ENABLED:'true',PL3_FORMAL_SYNC_SECRET:'test',PL3_FORMAL_SHEETS_WEBHOOK_URL:'https://script.google.com/macros/s/test/exec'});
 await installOperations(env);env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(fixture().state));
 let sent=0;const ack=async(u,opt)=>{sent++;const v=JSON.parse(JSON.parse(opt.body).body);return new Response(JSON.stringify({ok:true,ack_event_id:v.event_id,destination:v.destination,remote_id:v.record_id,remote_revision:'r2'}))};
 assert.equal((await drainOperationsMirror(env,{transport:ack})).handled,2);
 env.db.prepare("UPDATE pl_ops_sync_deliveries SET status='conflict',error_code='OPS_NOTION_REVISION_CHANGED' WHERE destination='notion'").run();
 assert.equal((await drainOperationsMirror(env,{transport:ack})).handled,0);
 assert.equal(env.db.prepare("UPDATE pl_ops_sync_deliveries SET status='pending',error_code=NULL,next_retry_at=NULL WHERE status='conflict' AND destination='notion' AND error_code='OPS_NOTION_REVISION_CHANGED'").run().changes,1);
 const retried=await drainOperationsMirror(env,{transport:ack});assert.equal(retried.handled,1);
 assert.equal(retried.results[0].destination,'notion');assert.equal(retried.results[0].status,'delivered');
 assert.equal(sent,3);assert.equal((await operationsMirrorStatus(env)).conflict,0);
 env.db.close();
});

test('forwarding records actual warehouse receipt without fabricating a purchase and never creates purchase demand',()=>{const f=fixture();let s=structuredClone(f.state);s.orders[0].service_kind='forwarding';s.orders[0].items[0].fulfillment_kind='forwarding';s=applyOperation(s,{type:'close_group',group_id:f.g},{id:'f-close',now:NOW}).state;const bill=s.invoices[0];s=applyOperation(s,{type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'forward-bank',evidence:'verified',confirmed:true,allocations:[{invoice_id:bill.id,amount_twd:890}]},{id:'f-paid',now:NOW}).state;assert.equal(operationalTasks(s).filter(t=>t.title==='可採購').length,0);assert.ok(operationalTasks(s).some(t=>t.title==='轉運品等待海外倉入庫'));const items=[{order_id:f.o,item_id:s.orders[0].items[0].id,quantity:2}];assert.throws(()=>applyOperation(s,{type:'purchase_record',shop:'official',official_order:'X',evidence:'proof',currency:'JPY',original_amount:0,actual_twd:0,items},{id:'f-purchase',now:NOW}),/轉運品/);for(const stage of ['overseas','transit','taiwan'])s=applyOperation(s,{type:'movement_record',stage,evidence:'actual shipment '+stage,items},{id:'f-'+stage,now:NOW}).state;assert.equal(s.orders[0].items[0].purchased,0);assert.equal(s.orders[0].items[0].taiwan,2);assert.equal(s.purchases.length,0);assert.equal(operationalTasks(s).filter(t=>t.title==='可採購').length,0);assert.throws(()=>applyOperation(s,{type:'order_cancel',order_id:f.o,reason:'cancel',confirmed:true},{id:'f-cancel',now:NOW}),/到倉/)});
test('backup preserves destination identities for deduplicated post-restore synchronization',async()=>{const{exportOperationsBackup,restoreOperationsBackup}=await import('../operations-backup.js');const source=dbEnv(),target=dbEnv();await installOperations(source);await installOperations(target);source.db.prepare("INSERT INTO pl_ops_sync_deliveries(record_id,destination,projection_hash,status,remote_id,remote_revision,lease_until) VALUES('O','notion','hash','processing','page-id','r1','future')").run();const backup=await exportOperationsBackup(source);await restoreOperationsBackup(backup,'owner',target,{confirmed:true,expected_version:0});const row=target.db.prepare('SELECT * FROM pl_ops_sync_deliveries').get();assert.equal(row.remote_id,'page-id');assert.equal(row.remote_revision,'r1');assert.equal(row.status,'retry');assert.equal(row.lease_until,null);source.db.close();target.db.close()});
test('destination authorization failures stop retries without blocking an independently acknowledged destination',async()=>{const{drainOperationsMirror,operationsMirrorStatus}=await import('../operations-mirror.js');const env=dbEnv();Object.assign(env,{PL3_OPS_SYNC_ENABLED:'true',PL3_FORMAL_SYNC_SECRET:'test',PL3_FORMAL_SHEETS_WEBHOOK_URL:'https://script.google.com/macros/s/test/exec'});await installOperations(env);env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(fixture().state));let sent=0;const transport=async(u,opt)=>{sent++;const v=JSON.parse(JSON.parse(opt.body).body);return new Response(JSON.stringify(v.destination==='notion'?{ok:false,error_code:'OPS_NOTION_ACCESS_DENIED'}:{ok:true,ack_event_id:v.event_id,destination:v.destination,remote_id:v.record_id,remote_revision:'r1'}))};await drainOperationsMirror(env,{transport});const status=await operationsMirrorStatus(env);assert.equal(status.delivered,1);assert.equal(status.blocked,1);assert.equal(status.pending,0);assert.equal(status.failures[0].error_code,'OPS_NOTION_ACCESS_DENIED');assert.equal((await drainOperationsMirror(env,{transport})).handled,0);assert.equal(sent,2);env.db.close()});

test('owner mail acceptance prepares only a reviewable self-addressed draft with no financial or delivery side effect',()=>{const s=newOperations();const r=applyOperation(s,{type:'owner_test_notice'},{id:'OWNER-TEST',now:NOW});const n=r.state.notices[0];assert.equal(n.to,'petitelueur.pl@gmail.com');assert.equal(n.status,'draft');assert.equal(r.state.orders.length,0);assert.equal(r.state.invoices.length,0);assert.deepEqual(n.order_ids,[]);assert.equal(r.result.queue,undefined);assert.throws(()=>applyOperation(r.state,{type:'owner_test_notice'},{id:'DUP',now:NOW}),/已有/);assert.throws(()=>applyOperation(r.state,{type:'notice_approve',notice_id:n.id,version:1,confirmed:true,content:'not reviewed'},{id:'BAD',now:NOW}),/完整/)});

test('editing imported shipping settings never upgrades a source code to a verified manufacturer SKU',()=>{const f=fixture();const s=structuredClone(f.state);s.products=[{id:'imported',group_id:f.g,name:'badge box',sku:'NEOGDS-SOURCE',sku_confirmed:false,shipping_units_confirmed:false,shipping_units:1,price_twd:780,published:false,status:'available',source_url:'https://www.neowing.co.jp/product/source'}];const c={type:'product_save',...s.products[0],shipping_units:6,shipping_units_confirmed:true,published:true,confirmed:true,setting_evidence:'6 badges × existing 1 unit badge policy'};const r=applyOperation(s,c,{id:'edit',now:NOW}).state.products[0];assert.equal(r.sku_confirmed,false);assert.equal(r.shipping_units_confirmed,true);assert.equal(r.shipping_units,6);assert.equal(r.setting_evidence,c.setting_evidence);const verified=applyOperation({...s,products:[{...s.products[0],sku_confirmed:true}]},{...c,sku_confirmed:undefined},{id:'retain',now:NOW}).state.products[0];assert.equal(verified.sku_confirmed,true);const changed=applyOperation({...s,products:[{...s.products[0],sku_confirmed:true}]},{...c,sku:'OTHER',sku_confirmed:false},{id:'changed',now:NOW}).state.products[0];assert.equal(changed.sku_confirmed,false);});

test('pending international shipping accepts applications only, without default shares, invoices or customer payment prompts',async()=>{
 const {checkoutOperations,publicOperationsCatalog}=await import('../operations-store.js');
 const env=dbEnv();await installOperations(env);
 const group='NEOWING-KIMISHINU-FIG-261028';
 let s=newOperations();s=applyOperation(s,{type:'group_save',id:group,title:'席娜＆美美 1/8 模型',status:'open',deadline:'2099-01-01T00:00:00Z',payment_due_at:'2099-01-03T00:00:00Z'},{id:'group',now:NOW}).state;
 const item={type:'product_save',group_id:group,name:'席娜＆美美 1/8 模型',sku:'NEOGDS-1098444',price_twd:7590,shipping_units:null,shipping_units_confirmed:false,manual_review_required:true,source_url:'https://www.neowing.co.jp/product/NEOGDS-1098444',published:true,confirmed:true};
 assert.throws(()=>applyOperation(s,{...item,manual_review_required:false},{id:'unsafe',now:NOW}),/人工審核/);
 s=applyOperation(s,item,{id:'product',now:NOW}).state;
 assert.equal(s.products[0].shipping_units,null);
 assert.equal(publicOperationsCatalog(s).products[0].shipping_pending,true);
 env.db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(s));
 const body={key:'shipping-review-test-00001',group_id:group,name:'測試申請者',adult_confirmed:true,terms_confirmed:true,items:[{product_id:s.products[0].id,quantity:1}]};
 const result=await checkoutOperations(body,'applicant@example.com',env);
 let current=await loadOperations(env),o=current.state.orders.find(x=>x.id===result.result.order_id);
 assert.equal(result.result.status,'review_pending');assert.equal(o.items[0].shipping_units,null);assert.equal(o.items[0].shipping_units_confirmed,false);
 assert.equal(current.state.invoices.length,0);assert.equal(current.state.notices.length,0);
 assert.ok(operationalTasks(current.state).some(t=>t.title==='待實算申請需主購人工審核'));
 assert.throws(()=>applyOperation(current.state,{type:'payment_report',order_id:o.id,authenticated_email:o.email,amount_twd:7590,method:'銀行匯款'},{id:'no-payment'}),/禁止/);
 assert.throws(()=>applyOperation(current.state,{type:'order_review',order_id:o.id,confirmed:true,evidence:''},{id:'no-evidence'}),/依據/);
 await executeOperation({key:'shipping-close-00001',version:current.version,command:{type:'close_group',group_id:group}},'owner',env);
 current=await loadOperations(env);assert.equal(current.state.invoices.length,0);assert.equal(current.state.notices.length,0);
 await executeOperation({key:'shipping-review-0001',version:current.version,command:{type:'order_review',order_id:o.id,confirmed:true,evidence:'已核對商品款，國際運費實際分攤於二補確認'}},'owner',env);
 current=await loadOperations(env);assert.equal(current.state.invoices.length,0);
 await executeOperation({key:'shipping-reclose-01',version:current.version,command:{type:'close_group',group_id:group}},'owner',env);
 current=await loadOperations(env);assert.equal(current.state.invoices.length,1);assert.equal(current.state.notices.length,1);assert.equal(current.state.notices[0].status,'draft');
 env.db.close();
});


test('test-only payment report void preserves audit and excludes pending accounting without any ledger or mail changes',()=>{
 const f=fixture(),payment={type:'payment_report',order_id:f.o,authenticated_email:'customer@example.com',amount_twd:765,method:'銀行匯款',last5:'12345',phase:'first',paid_at:'2026-11-12T07:07:00.000Z',note:'測試'};
 const reportId=f.go(payment).report_id;
 assert.equal(operationalTasks(f.state).filter(t=>t.type==='report').length,1);
 const before={receipts:f.state.receipts.length,allocations:f.state.allocations.length,notices:f.state.notices.length,invoices:f.state.invoices.length};
 const voidCommand={type:'payment_report_void_test',report_id:reportId,expected_order_id:f.o,expected_amount_twd:765,expected_last5:'12345',expected_paid_at:'2026-11-12T07:07:00.000Z',reason:'主購確認僅為測試回報，沒有發生真實匯款',bank_transfer_not_made:true,confirmed:true};
 const result=f.go(voidCommand);
 assert.equal(result.status,'void');
 const report=f.state.reports[0];
 assert.equal(report.status,'void');assert.equal(report.void_kind,'test_only');
 assert.equal(report.amount_twd,765);assert.equal(report.last5,'12345');
 assert.ok(report.voided_at);assert.ok(report.void_operation_id);
 assert.equal(f.state.history.at(-1).type,'payment_report_void_test');
 assert.equal(operationalTasks(f.state).filter(t=>t.type==='report').length,0);
 for(const [k,v] of Object.entries(before))assert.equal(f.state[k].length,v,k);
 assert.throws(()=>f.go(voidCommand),/僅可作廢/);
});

test('void test reports rejects real, confirmed, mismatched or linked payments',()=>{
 const f=fixture();
 const add=(note='測試',last5='12345')=>f.go({type:'payment_report',order_id:f.o,authenticated_email:'customer@example.com',amount_twd:890,method:'銀行匯款',last5,note}).report_id;
 const reportId=add();
 const cmd={type:'payment_report_void_test',report_id:reportId,expected_order_id:f.o,expected_amount_twd:890,expected_last5:'12345',expected_paid_at:null,bank_transfer_not_made:true,confirmed:true,reason:'測試資料作廢：銀行確定沒有此筆交易'};
 assert.throws(()=>f.go({...cmd,confirmed:false}),/須確認/);
 assert.throws(()=>f.go({...cmd,bank_transfer_not_made:false}),/須確認/);
 assert.throws(()=>f.go({...cmd,expected_amount_twd:765}),/已變更/);
 assert.throws(()=>f.go({...cmd,expected_last5:'54321'}),/已變更/);
 assert.throws(()=>f.go({...cmd,reason:'ok'}),/須確認/);
 const real=add('已匯款','54321');
 assert.throws(()=>f.go({...cmd,report_id:real}),/明確標示/);
 f.go({type:'close_group',group_id:f.g});
 const bill=f.state.invoices[0];
 f.go({type:'receipt_confirm',customer_email:'customer@example.com',amount_twd:890,kind:'bank_confirmed',transaction_id:'verified-bank-void-guard',evidence:'bank statement',confirmed:true,allocations:[{invoice_id:bill.id,amount_twd:890}]});
 assert.throws(()=>f.go(cmd),/已有關聯的銀行實收/);
 assert.equal(f.state.reports.find(r=>r.id===reportId).status,'pending');
});

test('void test payment report through operations command uses CAS, persists audit and is replay safe',async()=>{
 const {db,...env}=dbEnv();await installOperations(env);
 const f=fixture(),id=f.go({type:'payment_report',order_id:f.o,authenticated_email:'customer@example.com',amount_twd:765,method:'銀行匯款',last5:'12345',note:'測試'}).report_id;
 db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(f.state));
 const cmd={key:'void-test-report-0001',version:0,command:{type:'payment_report_void_test',report_id:id,expected_order_id:f.o,expected_amount_twd:765,expected_last5:'12345',expected_paid_at:null,bank_transfer_not_made:true,confirmed:true,reason:'測試回報未實際匯款，經人工確認作廢'}};
 const first=await executeOperation(cmd,'owner@example.test',env);
 assert.equal(first.result.status,'void');assert.equal(first.result.receipts_created,0);assert.equal(first.result.notices_created,0);
 const repeat=await executeOperation(cmd,'owner@example.test',env);
 assert.equal(repeat.replayed,true);
 const view=await operationsView(env);
 assert.equal(view.state.reports.find(r=>r.id===id).status,'void');
 assert.equal(view.state.receipts.length,0);assert.equal(view.state.allocations.length,0);assert.equal(view.state.notices.length,0);
 assert.equal(view.tasks.filter(t=>t.type==='report').length,0);
 const audit=db.prepare("SELECT COUNT(*) AS n FROM pl_ops_entity_history WHERE kind='reports' AND entity_id=?").get(id);
 assert.equal(audit.n,1);
 db.close();
});

test('corrects reviewed 5- and 10-pull preorders on the original orders before billing',()=>{
 const f=fixture();
 for(const [quantity,unit,wanted] of [[5,220,1100],[10,210,2100]]){
  const orderId='HOTARU-'+quantity;
  f.go({type:'order_save',id:orderId,name:'測試',email:'test'+quantity+'@example.com',first_channel:'transfer',group_id:f.g,customer_checkout:true,items:[{name:'隨機周邊',sku:'draw',quantity,unit_price_twd:230,shipping_units_confirmed:false}]});
  f.go({type:'order_review',order_id:orderId,confirmed:true,evidence:'已審核，運費待實算'});
  const original=structuredClone(f.state.orders.find(o=>o.id===orderId));
  const command={type:'order_preinvoice_price_correct',order_id:orderId,expected_goods_twd:230*quantity,prices:[{item_id:original.items[0].id,unit_price_twd:unit}],confirmed:true,evidence:'核對已確認的階梯商品款，運費留待二補'};
  assert.throws(()=>f.go({...command,confirmed:false}),/報價依據/);
  assert.throws(()=>f.go({...command,expected_goods_twd:0}),/重新整理/);
  assert.throws(()=>f.go({...command,prices:[{item_id:'wrong',unit_price_twd:unit}]}),/不相符/);
  assert.throws(()=>f.go({...command,prices:[{item_id:original.items[0].id,unit_price_twd:0}]}),/正整數/);
  const result=f.go(command),o=f.state.orders.find(o=>o.id===orderId);
  assert.deepEqual(o.items,[{...original.items[0],unit_price_twd:unit}]);
  assert.equal(o.goods_twd,wanted);assert.equal(result.goods_twd,wanted);
  assert.deepEqual(o.price_corrections[0].prior_review,original.review);
  assert.equal(f.state.notices.length,0);
  assert.ok(!f.state.invoices.some(b=>b.order_id===orderId));
  assert.equal(f.state.groups[0].status,'open');
  const bill={type:'first_invoice_preorder_issue',order_id:orderId,amount_twd:wanted,confirmed:true,evidence:'核對階梯商品款'};
  assert.throws(()=>f.go({...bill,amount_twd:230*quantity}),/商品款一致/);
  assert.equal(f.go(bill).amount_twd,wanted);
  assert.throws(()=>f.go({...command,expected_goods_twd:wanted}),/尚無帳款/);
  assert.equal(f.state.notices.length,0);
 }
});
test('price correction rejects historical payment, notice, or procurement state',()=>{
 const f=fixture(),seed=structuredClone(f.state);
 seed.orders[0].status='review_pending';seed.orders[0].first_channel='transfer';
 const reviewed=applyOperation(seed,{type:'order_review',order_id:f.o,confirmed:true,evidence:'原價已核對'},{id:'review',now:NOW}).state;
 const command={type:'order_preinvoice_price_correct',order_id:f.o,expected_goods_twd:890,prices:[{item_id:reviewed.orders[0].items[0].id,unit_price_twd:400}],confirmed:true,evidence:'新價核對'};
 for(const protect of [
  s=>s.invoices.push({order_id:f.o,status:'void'}),
  s=>s.reports.push({order_id:f.o,status:'pending'}),
  s=>s.receipts.push({customer_order_id:f.o}),
  s=>s.notices.push({order_ids:[f.o],status:'sent'}),
  s=>s.orders[0].items[0].purchased=1,
  s=>s.purchases.push({items:[{order_id:f.o}]}),
  s=>s.groups[0].direct_payment=true,
 ]){
  const s=structuredClone(reviewed);protect(s);
  assert.throws(()=>applyOperation(s,command,{id:'blocked',now:NOW}),/尚無帳款/);
 }
});
