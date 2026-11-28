import test from 'node:test';
import assert from 'node:assert/strict';
import {applyOperation, credit, newOperations} from '../operations-domain.js';
import {customerServiceView} from '../operations-services.js';
import {stepUpScopeForOperationsCommand} from '../admin-session.js';

const now='2026-11-29T01:00:00Z', request_id='qa-inquiry-only', email='test@example.invalid';
const command={type:'service_owner_cancel_unconverted',request_id,quote_version:2,confirmed:true,
 reason:'官方付款無法完成，未採購',payment_state:'refunded',settlement:{
 received_twd:1234,refunded_twd:1234,bank_fee_twd:15,received_at:'2026-11-28T03:01:00Z',refunded_at:'2026-11-28T13:47:00Z',
 receipt_reference:'QA-DEPOSIT-71234',refund_reference:'QA-REFUND-71234',
 receipt_evidence:'isolated bank deposit fixture',refund_evidence:'isolated bank refund fixture'
 }};
function fixture(){
 const s=newOperations();
 s.service_requests.push({id:request_id,email,kind:'ordering',status:'quoted',quote_version:2,
  description:'Example merchandise',quote:{total_twd:1234,expires_at:'2026-11-28T10:00:00Z',items:[]}});
 return s;
}
test('records the original expired inquiry, a matched receipt and full refund with no side effects',()=>{
 const original=fixture();
 const {state:s,result}=applyOperation(original,command,{id:'qa-close-1',now});
 assert.deepEqual(original,fixture());
 assert.equal(stepUpScopeForOperationsCommand(command.type),'high');
 assert.equal(result.status,'cancelled');
 assert.deepEqual(s.service_requests[0].quote,original.service_requests[0].quote);
 for(const k of ['orders','groups','purchases','shipments','invoices','allocations','notices','reports'])assert.equal(s[k].length,0,k);
 assert.equal(s.receipts.length,1);assert.equal(s.refunds.length,1);
 assert.equal(s.receipts[0].amount_twd,1234);assert.equal(s.refunds[0].amount_twd,1234);
 assert.equal(s.refunds[0].bank_fee_twd,15);assert.equal(credit(s,s.receipts[0]),0);
 assert.equal(s.service_requests[0].cancellation.ledger.net_customer_twd,0);
 assert.equal(s.history[0].type,command.type);
 const view=customerServiceView(s,email)[0];
 assert.equal(view.status,'cancelled');
 for(const secret of ['QA-REFUND','QA-DEPOSIT','isolated bank','bank_fee_twd'])assert.ok(!JSON.stringify(view).includes(secret));
 assert.throws(()=>applyOperation(s,command,{id:'new-key-replay',now}),{status:409});
 for(const type of ['service_quote','service_owner_convert','service_customer_accept'])
  assert.throws(()=>applyOperation(s,{type,request_id,authenticated_email:email},{id:'reopen',now}));
});
test('blocks duplicates, quote drift, existing orders and incomplete or future refund evidence',()=>{
 const run=(s,c)=>applyOperation(s,c,{id:'qa-close',now});
 for(const patch of [{quote_version:1},{confirmed:false},{settlement:{...command.settlement,refunded_twd:1233}},
  {settlement:{...command.settlement,refund_evidence:''}},{settlement:{...command.settlement,refunded_at:'2026-11-29T01:00:01Z'}}])
  assert.throws(()=>run(fixture(),{...command,...patch}));
 const receipt=fixture();receipt.receipts.push({transaction_id:'QA-DEPOSIT-71234'});
 assert.throws(()=>run(receipt,command),{status:409});
 const refund=fixture();refund.refunds.push({reference:'QA-REFUND-71234'});
 assert.throws(()=>run(refund,command),{status:409});
 const existing=fixture();existing.orders.push({id:'other-order',service_request_id:request_id});
 assert.throws(()=>run(existing,command),{status:409});
});
test('unpaid cancellations do not create any money records',()=>{
 const {state}=applyOperation(fixture(),{...command,payment_state:'unpaid',settlement:null},{id:'qa-unpaid',now});
 assert.equal(state.service_requests[0].status,'cancelled');
 assert.equal(state.service_requests[0].cancellation.ledger,null);
 assert.deepEqual(state.receipts,[]);assert.deepEqual(state.refunds,[]);
 assert.throws(()=>applyOperation(fixture(),{...command,payment_state:'unpaid'},{id:'qa-bad',now}));
});

import {DatabaseSync} from 'node:sqlite';
import {executeOperation,installOperations,loadOperations} from '../operations-store.js';
test('isolated database commits all three records together; same-key replay and stale/new-key retries cannot duplicate them',async()=>{
 const db=new DatabaseSync(':memory:');
 try {
  const DB={
   prepare(sql){
    const stmt=db.prepare(sql);let args=[];
    return {bind(...values){args=values;return this},async run(){return {meta:{changes:Number(stmt.run(...args).changes)}}},
     async first(){return stmt.get(...args)||null},async all(){return {results:stmt.all(...args)}}};
   },
   async batch(list){
    db.exec('BEGIN');
    try{const result=[];for(const stmt of list)result.push(await stmt.run());db.exec('COMMIT');return result}
    catch(e){db.exec('ROLLBACK');throw e}
   }
  };
  const env={DB};
  await installOperations(env);
  db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify({schema:1,config:newOperations().config,history:[]}));
  db.prepare("INSERT INTO pl_ops_entities(kind,id,document_json) VALUES ('service_requests',?,?)").run(request_id,JSON.stringify(fixture().service_requests[0]));
  const actor='qa-owner@example.invalid', body={key:'qa-cancel-unconverted-01',version:0,command};
  assert.equal((await executeOperation(body,actor,env)).version,1);
  assert.equal((await executeOperation(body,actor,env)).replayed,true);
  await assert.rejects(executeOperation({...body,key:'qa-replay-stale'},actor,env),{status:409});
  await assert.rejects(executeOperation({...body,key:'qa-replay-fresh',version:1},actor,env),{status:409});
  const {version,state}=await loadOperations(env);
  assert.equal(version,1);
  assert.equal(state.service_requests[0].status,'cancelled');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pl_ops_mail').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pl_ops_entity_history').get().n,3);
  assert.equal(state.refunds.length,1);assert.equal(state.receipts.length,1);assert.equal(state.orders.length,0);
  assert.equal(credit(state,state.receipts[0]),0);
 }finally{db.close()}
});
