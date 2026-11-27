import test from 'node:test';
import assert from 'node:assert/strict';
import {taskCategory,taskOrderId,taskDashboardModel} from '../console/task-dashboard-model.js';

const state={
 orders:[{id:'PL-1',name:'甲',items:[{id:'L-1'},{id:'L-2'}]},{id:'PL-2',name:'乙',items:[{id:'L-3'}]}],
 invoices:[{id:'B-1',order_id:'PL-1',phase:'first'},{id:'B-2',order_id:'PL-1',phase:'second'},{id:'B-old',order_id:'PL-2',legacy_settlement:{recognized_twd:100}}],
 reports:[{id:'R-1',order_id:'PL-1'}],service_requests:[],notices:[{id:'N-1',order_ids:['PL-1','PL-2']}],
};
const task=(type,id,title)=>({id:type+':'+id,type,object_id:id,title,detail:'細節',priority:2});

test('waiting stages are separate from main work, while payment review stays actionable',()=>{
 assert.equal(taskCategory(state,task('warehouse','L-1','等待海外倉入庫')),'waiting');
 assert.equal(taskCategory(state,task('warehouse','L-2','轉運品等待海外倉入庫')),'waiting');
 assert.equal(taskCategory(state,task('invoice','B-1','等待付款')),'waiting');
 assert.equal(taskCategory(state,task('invoice','B-1','付款已逾期')),'action');
 assert.equal(taskCategory(state,task('report','R-1','客人付款回報待核帳')),'action');
 assert.equal(taskCategory(state,task('invoice','B-old','帳款金額待確認')),'historical');
});

test('separate historic evidence from live alerts without erasing raw records',()=>{
 const raw=[task('invoice','B-1','帳款金額待確認'),task('invoice','B-2','帳款金額待確認'),task('warehouse','L-1','等待海外倉入庫'),task('warehouse','L-2','等待海外倉入庫'),task('invoice','B-old','歷史已核對款項待補入帳證據'),task('report','R-1','客人付款回報待核帳')];
 const before=JSON.stringify({state,raw});
 const m=taskDashboardModel(state,raw);
 assert.deepEqual([m.action.taskCount,m.waiting.taskCount,m.historical.taskCount],[3,2,1]);
 assert.deepEqual([m.action.orderCount,m.waiting.orderCount,m.historical.orderCount],[1,1,1]);
 assert.equal(m.action.groups.length,1);
 assert.equal(m.action.groups[0].tasks.length,3);
 assert.deepEqual(m.action.groups[0].tasks.map(t=>t.id),[raw[0].id,raw[1].id,raw[5].id]);
 assert.equal(m.rawCount,raw.length);
 assert.equal(JSON.stringify({state,raw}),before);
});

test('a cross-customer notice or official purchase is not assigned to one customer',()=>{
 const purchase=task('purchase','P-1','實際刷卡金額待核對');
 const notice=task('notice','N-1','待審通知');
 assert.equal(taskOrderId(state,purchase),null);
 assert.equal(taskOrderId(state,notice),null);
 const m=taskDashboardModel(state,[purchase,notice]);
 assert.equal(m.action.taskCount,2);
 assert.equal(m.action.orderCount,0);
 assert.equal(m.action.groups.length,2);
});

test('unassigned official purchases show their real reference rather than identical labels',()=>{
 const withPurchase={...state,purchases:[{id:'P-1',shop:'日本官方',official_order:'ABC-123'}]};
 const m=taskDashboardModel(withPurchase,[task('purchase','P-1','實際刷卡金額待核對')]);
 assert.match(m.action.groups[0].title,/日本官方 \/ ABC-123/);
 assert.equal(m.action.orderCount,0);
});

test('workflow filters, view-only help and destination mapping preserve original data',async()=>{
 const {taskDestination}=await import('../console/task-dashboard-model.js');
 const raw=[task('prepaid','PL-1','已收預付款'),task('warehouse_order','PL-1','等待國際包裹抵台'),task('settlement','PL-1','已抵台／待結算二補'),task('shipment_order','PL-2','台灣倉待出貨'),task('notice','N-1','通知待審核')];
 const m=taskDashboardModel(state,raw,'shipping');
 assert.equal(m.rawCount,5);assert.equal(m.action.taskCount,2);assert.equal(m.waiting.taskCount,0);
 assert.equal(m.stages.warehouse.waiting,1);assert.equal(m.stages.notices.action,1);
 assert.equal(taskDestination(raw[2]),'shipments');assert.equal(taskDestination(raw[0]),'orders');
 assert.equal(taskOrderId(state,raw[1]),'PL-1');
});
test('do not show ready to ship until both balances permit shipment, and do not double-remind a matching payment report',async()=>{
 const {newOperations,operationalTasks}=await import('../operations-domain.js');
 const data=newOperations();
 const o={id:'PL-X',status:'active',email:'someone@example.invalid',items:[{id:'line',name:'物件',quantity:2,purchased:2,overseas:2,transit:2,taiwan:1,shipped:0}]};
 data.orders=[o];
 data.invoices=[{id:'b1',order_id:o.id,phase:'first',status:'open',finalized:true,amount_twd:100,due_at:'2025-12-31T00:00:00Z',channel:'transfer'}];
 const now='2026-01-01T00:00:00Z';const list=()=>operationalTasks(data,now);
 assert.ok(list().some(t=>t.type==='warehouse_order'));
 assert.ok(list().some(t=>t.title==='付款已逾期'));
 assert.ok(!list().some(t=>t.type==='shipment_order'));
 data.reports=[{id:'r1',order_id:o.id,customer_email:o.email,phase:'first',status:'pending',amount_twd:99}];
 assert.ok(list().some(t=>t.title==='付款已逾期'));
 data.reports[0].amount_twd=100;
 assert.ok(!list().some(t=>t.title==='付款已逾期'));assert.ok(list().some(t=>t.type==='report'));
 data.invoices[0].amount_twd=0;
 assert.ok(list().some(t=>t.type==='settlement'));assert.ok(!list().some(t=>t.type==='shipment_order'));
 data.invoices.push({id:'b2',order_id:o.id,phase:'second',status:'open',finalized:true,amount_twd:38,channel:'transfer'});
 assert.ok(!list().some(t=>t.type==='shipment_order'));
 data.invoices[1].channel='cod';
 assert.equal(list().filter(t=>t.type==='shipment_order').length,1);
});

test('empty sync queue is not labeled as fully received and mixed exceptions remain visible',async()=>{
 const {syncQueueMessage}=await import('../console/sync-queue-message.js');
 assert.match(syncQueueMessage({enabled:true,delivered:0}),/沒有待處理.*以已確認紀錄為準/);
 assert.match(syncQueueMessage({enabled:true,blocked:1,conflict:2}),/權限阻擋 1 筆、資料差異 2 筆/);
 assert.equal(syncQueueMessage({enabled:true,retry:1}),null);
});

test('COD shows a shipping action before dispatch, an unpaid balance after dispatch, and no task after settlement',async()=>{
 const {applyOperation,newOperations,operationalTasks}=await import('../operations-domain.js');
 const data=newOperations(), now='2026-11-28T00:00:00Z';
 const o={id:'PL-COD',name:'測試',status:'active',email:'cod@example.invalid',items:[{id:'line',name:'物件',quantity:1,purchased:1,overseas:1,transit:1,taiwan:1,shipped:0}]};
 data.orders.push(o);
 data.invoices.push(
  {id:'first',order_id:o.id,phase:'first',status:'open',finalized:true,amount_twd:0,channel:'transfer'},
  {id:'second',order_id:o.id,phase:'second',status:'open',finalized:true,amount_twd:235,channel:'cod'});
 // Another order's shipment must not put this invoice in the COD queue.
 data.shipments.push({id:'unrelated',cod_twd:235,cod_claims:[{invoice_id:'other',amount_twd:235}],items:[{order_id:'OTHER'}]});
 const list=s=>operationalTasks(s,now);
 assert.ok(list(data).some(t=>t.type==='shipment_order'&&t.object_id===o.id));
 assert.ok(!list(data).some(t=>t.object_id==='second'));
 const shipped=applyOperation(data,{
  type:'shipment_record',confirmed:true,expected_cod_twd:235,tracking:'QA-123',carrier:'QA 7-11',
  recipient:'測試',destination:'測試門市',phone:'0900000000',items:[{order_id:o.id,item_id:'line',quantity:1}]
 },{now,id:'shipping-1'}).state;
 assert.deepEqual(shipped.shipments.at(-1).cod_claims,[{invoice_id:'second',amount_twd:235}]);
 assert.ok(!list(shipped).some(t=>t.type==='shipment_order'&&t.object_id===o.id));
 const pending=list(shipped).find(t=>t.object_id==='second');
 assert.equal(pending?.title,'貨到付款尚未結清');
 assert.match(pending.detail,/NT\$235/);
 assert.equal(taskCategory(shipped,pending),'waiting');
 const model=taskDashboardModel(shipped,list(shipped),'shipping');
 assert.equal(model.waiting.groups[0]?.orderId,o.id);
 const legacy=structuredClone(shipped);
 delete legacy.shipments.at(-1).cod_claims;
 assert.equal(list(legacy).find(t=>t.object_id==='second')?.title,'貨到付款尚未結清');
 shipped.allocations.push({invoice_id:'second',amount_twd:235});
 assert.ok(!list(shipped).some(t=>t.object_id==='second'));
});
