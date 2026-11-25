import test from 'node:test';
import assert from 'node:assert/strict';
import {newOperations,applyOperation,operatingStatus,balance} from '../operations-domain.js';
import {readyAvailable,readyPublicCatalog} from '../ready-inventory.js';
import {operationsMirrorDocuments} from '../operations-mirror.js';
const at='2026-11-08T05:00:00.000Z';
const run=(s,c,id)=>applyOperation(s,c,{now:at,id});
const stock={type:'ready_stock_save',name:'花とゆめ',variant:'2026 年刊',sku:'HANA-2026',official_order_id:'NEOWING-101',source_url:'https://example.org/item',image_url:'https://example.org/official.jpg',location:'purchased_preorder',quantity:4,price_twd:170,shipping_units:null,official_image:true,approved:true,published:true,evidence:'官方訂單與可售數已核對',confirmed:true};
function setup(){const s=newOperations();const r=run(s,stock,'stock1');return r.state;}
const claim=(quantity,id)=>({type:'ready_claim',name:'顧客',email:'buyer@example.org',items:[{stock_id:'stock1',quantity}],acceptance:{adult_confirmed:true,terms_confirmed:true}});
test('only approved PL-owned stock is public; never count self-use or supplier stock',()=>{
 const s=setup();assert.equal(readyPublicCatalog(s).items[0].available,4);
 s.ready_stock[0].approved=false;assert.equal(readyPublicCatalog(s).items.length,0);
 s.ready_stock[0].approved=true;s.ready_stock[0].published=false;assert.equal(readyPublicCatalog(s).items.length,0);
});
test('holds are atomic in the versioned state; oversell is rejected',()=>{
 let s=setup();s=run(s,claim(3),'claim1').state;
 assert.equal(readyAvailable(s,s.ready_stock[0]),1);
 assert.throws(()=>run(s,claim(2),'claim2'),/數量不足/);
 const r=run(s,claim(1),'claim3');assert.equal(readyPublicCatalog(r.state).items.length,0);
});
test('unapproved claim cancellation releases, confirmed sale does not',()=>{
 let s=setup();s=run(s,claim(2),'claim1').state;
 s=run(s,{type:'ready_claim_release',order_id:'PL3-READY-claim1',reason:'客人撤回',confirmed:true},'release1').state;
 assert.equal(readyAvailable(s,s.ready_stock[0]),4);
 assert.throws(()=>run(s,{type:'ready_claim_release',order_id:'PL3-READY-claim1',reason:'重複釋出',confirmed:true},'release2'));
 s=run(s,claim(1),'claim2').state;
 s=run(s,{type:'order_review',order_id:'PL3-READY-claim2',evidence:'已核對備貨與名額',confirmed:true},'review2').state;
 assert.equal(readyAvailable(s,s.ready_stock[0]),3);
 assert.equal(s.orders.find(x=>x.id==='PL3-READY-claim2').items[0].purchased,1);
});
test('already reserved stock cannot be reduced below claims',()=>{
 let s=setup();s=run(s,claim(3),'claim1').state;
 assert.throws(()=>run(s,{...stock,id:'stock1',quantity:2},'edit1'),/保留或已售/);
});
test('Notion and Sheets receive inventory snapshot identities without duplicating official purchase',()=>{
 let s=setup();s=run(s,claim(1),'claim1').state;
 const docs=operationsMirrorDocuments(s).filter(x=>x.kind==='inventory');
 assert.equal(docs.length,1);assert.equal(docs[0].record_id,'inventory:stock1');
 assert.equal(docs[0].document.stock.available,3);
 assert.equal(docs[0].document.claims.length,1);
 assert.equal(s.purchases.length,0);
});
test('confirmed inventory claim issues a first payment bill from original purchase evidence, without a second purchase',()=>{
 let s=setup();s=run(s,claim(1),'claim1').state;
 assert.throws(()=>run(s,{type:'first_invoice_issue',order_id:'PL3-READY-claim1',amount_twd:170,confirmed:true,evidence:'官方採購',due_at:'2026-11-12T12:00:00.000Z'},'invoice0'));
 s=run(s,{type:'order_review',order_id:'PL3-READY-claim1',confirmed:true,evidence:'備貨可承接'},'review1').state;
 s=run(s,{type:'first_invoice_issue',order_id:'PL3-READY-claim1',amount_twd:170,confirmed:true,evidence:'原官方訂單 NEOWING-101',due_at:'2026-11-12T12:00:00.000Z'},'invoice1').state;
 assert.equal(s.invoices[0].amount_twd,170);assert.equal(s.purchases.length,0);
 assert.throws(()=>run(s,{type:'first_invoice_issue',order_id:'PL3-READY-claim1',amount_twd:170,confirmed:true,evidence:'重複',due_at:'2026-11-12T12:00:00.000Z'},'invoice2'),/已有一補/);
});

const deliveryClaim=(method)=>({...claim(2),application:{delivery_method:method}});
const taiwanSetup=()=>run(newOperations(),{...stock,location:'taiwan_stock',shipping_units:3,price_twd:100},'stock1').state;
const issue=(order_id,amount_twd)=>({type:'first_invoice_issue',order_id,amount_twd,confirmed:true,evidence:'原官方單',due_at:'2026-11-12T12:00:00.000Z'});

test('Taiwan Buyer A: invoice NT$200 + NT$38 once, settle NT$238, reject a second bill',()=>{
 let s=run(taiwanSetup(),deliveryClaim('7-ELEVEN 賣貨便－運費 NT$38'),'claim1').state;
 const o=s.orders[0];assert.equal(o.ready_single_payment,true);assert.equal(o.group_id,'PL-READY-TAIWAN');
 s=run(s,{type:'order_review',order_id:o.id,confirmed:true,evidence:'已抵台'},'review1').state;
 assert.equal(s.orders[0].items[0].taiwan,2);
 assert.equal(readyAvailable(s,s.ready_stock[0]),2);
 assert.throws(()=>run(s,issue(o.id,200),'bill-low'),/配送費合計/);
 assert.throws(()=>run(s,issue(o.id,276),'bill-high'),/配送費合計/);
 assert.equal(s.invoices.length,0);
 // Previously approved Buyer A already has the same original application shape.
 s=run(s,issue(o.id,238),'invoice1').state;
 const b=s.invoices[0];assert.equal(b.amount_twd,238);assert.equal(s.orders[0].goods_twd,200);
 assert.deepEqual(b.costs,[{kind:'domestic',amount_twd:38}]);assert.equal(s.notices.length,0);
 assert.throws(()=>run(s,issue(o.id,238),'bill-replay'),/已有一補/);
 assert.throws(()=>run(s,{type:'invoice_confirm',invoice_id:b.id,amount_twd:200,confirmed:true,evidence:'不能改回商品小計'},'reprice'),/原認領配送方式/);
 assert.throws(()=>run(s,{type:'second_settle',order_id:o.id,confirmed:true,evidence:'不得重收',costs:{domestic:38}},'second1'),/不另計二補/);
 s=run(s,{type:'notice_draft',invoice_ids:[b.id]},'notice1').state;
 assert.match(s.notices[0].body,/台灣配送費（已計入本次）：NT\$38/);
 assert.match(s.notices[0].body,/本次應付：NT\$238/);
 assert.match(s.notices[0].subject,/台灣現貨付款通知/);
 assert.equal(s.notices[0].status,'draft');
 s=run(s,{type:'receipt_confirm',confirmed:true,evidence:'隔離測試款',transaction_id:'QA-RECEIPT-238',customer_email:o.email,amount_twd:238,kind:'bank_confirmed',allocations:[{invoice_id:b.id,amount_twd:238}]},'receipt1').state;
 assert.equal(balance(s,s.invoices[0]),0);
 assert.equal(operatingStatus(s,s.orders[0]),'抵台／待出貨');
 assert.match(s.notices.find(n=>n.kind==='first-payment-confirmed').body,/台灣配送費 NT\$38/);
 assert.equal(s.invoices.length,1);assert.equal(s.purchases.length,0);
 assert.throws(()=>run(s,{type:'order_cancel',order_id:o.id,confirmed:true,reason:'測試退款不含運費',refunds:[{receipt_id:'receipt1',amount_twd:200,reference:'QA-REFUND-200',evidence:'模擬退款'}]},'badRefund'),/退款明細/);
 s=run(s,{type:'order_cancel',order_id:o.id,confirmed:true,reason:'測試全額退款',refunds:[{receipt_id:'receipt1',amount_twd:238,reference:'QA-REFUND-238',evidence:'模擬退款'}]},'refund').state;
 assert.equal(s.refunds[0].amount_twd,238);assert.equal(readyAvailable(s,s.ready_stock[0]),4);
});

test('Taiwan ready stock preserves carrier collect and fails closed for unsupported delivery',()=>{
 const open=taiwanSetup();
 for(const method of ['', '7-ELEVEN 賣貨便－運費 NT$1','黑貓宅急便－抵台後併入第二次付款']){
  assert.throws(()=>run(open,deliveryClaim(method),'unsupported'),/不提供二補配送方式/);
 }
 assert.equal(readyAvailable(open,open.ready_stock[0]),4);
 let s=run(open,deliveryClaim('7-ELEVEN 交貨便－運費 NT$60'),'collect').state;
 const order_id=s.orders[0].id;
 s=run(s,{type:'order_review',order_id,confirmed:true,evidence:'已抵台'},'review').state;
 const legacy=structuredClone(s);delete legacy.orders[0].application;
 assert.throws(()=>run(legacy,issue(order_id,200),'unknown'),/配送方式未核實/);
 assert.throws(()=>run(s,issue(order_id,260),'double'),/配送費合計/);
 s=run(s,issue(order_id,200),'invoice').state;
 assert.equal(s.invoices[0].amount_twd,200);
 assert.deepEqual(s.invoices[0].ready_delivery,{mode:'collect',carrier_amount_twd:60});
 assert.equal(s.invoices[0].costs,undefined);
});

test('unshipped approved stock can be cancelled without refund when no collection',()=>{
 let s=setup();s=run(s,claim(1),'c1').state;s=run(s,{type:'order_review',order_id:s.orders[0].id,confirmed:true,evidence:'核對'},'r1').state;
 s=run(s,{type:'order_cancel',order_id:s.orders[0].id,reason:'撤回',confirmed:true},'cancel').state;
 assert.equal(readyAvailable(s,s.ready_stock[0]),4);assert.equal(s.orders[0].status,'cancelled');assert.equal(s.refunds.length,0);
});
test('paid cancellation requires exact refund proof and preserves unrelated credit',()=>{
 let s=setup();s=run(s,claim(1),'c1').state;const order_id=s.orders[0].id;s=run(s,{type:'order_review',order_id,confirmed:true,evidence:'核對'},'r1').state;
 s=run(s,{type:'first_invoice_issue',order_id,amount_twd:170,confirmed:true,evidence:'原單',due_at:'2026-11-12T12:00:00.000Z'},'b1').state;
 s.receipts.push({id:'receipt1',amount_twd:200,customer_email:'buyer@example.org'});
 s.allocations.push({id:'a1',receipt_id:'receipt1',invoice_id:s.invoices[0].id,amount_twd:170});
 const cancel={type:'order_cancel',order_id,confirmed:true,reason:'已同意取消'};
 assert.throws(()=>run(s,cancel,'bad'),/退款證明/);assert.equal(readyAvailable(s,s.ready_stock[0]),3);
 assert.throws(()=>run(s,{...cancel,refunds:[{receipt_id:'receipt1',amount_twd:169,reference:'ref1',evidence:'銀行已退'}]},'bad2'),/退款明細/);
 s=run(s,{...cancel,refunds:[{receipt_id:'receipt1',amount_twd:170,reference:'ref1',evidence:'銀行已退'}]},'ok').state;
 assert.equal(readyAvailable(s,s.ready_stock[0]),4);assert.equal(s.refunds[0].amount_twd,170);assert.ok(s.allocations[0].reversed_at);assert.equal(s.invoices[0].status,'void');
 assert.throws(()=>run(s,cancel,'again'));
});
test('shipped stock cannot be cancelled and released',()=>{
 let s=setup();s=run(s,claim(1),'c1').state;s=run(s,{type:'order_review',order_id:s.orders[0].id,confirmed:true,evidence:'核對'},'r1').state;s.orders[0].items[0].shipped=1;
 assert.throws(()=>run(s,{type:'order_cancel',order_id:s.orders[0].id,confirmed:true,reason:'撤回'},'bad'),/已寄出/);
});
