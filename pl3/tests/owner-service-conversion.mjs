import test from 'node:test';
import assert from 'node:assert/strict';
import {applyOperation,newOperations} from '../operations-domain.js';
import {paymentInstructionsFor} from '../payment-instructions.js';
import {customerServiceView} from '../operations-services.js';
const now='2026-01-01T00:00:00Z';
const expires_at='2026-01-02T00:00:00Z',payment_due_at='2026-01-03T00:00:00Z';
const request_id='example_service', email='buyer@example.invalid';
const conversion={type:'service_owner_convert',request_id,quote_version:1,amount_twd:1700,name:'Fixture',evidence:'LINE example previous confirmation',confirmed:true};
function quote(){
 let state=newOperations();state.config.payment_accounts={bank_transfer:'000000000001'};
 state=applyOperation(state,{type:'service_request',kind:'ordering',product_url:'https://example.invalid/item',description:'Fixture',quantity:2,authenticated_email:email},{id:request_id,now}).state;
 return applyOperation(state,{type:'service_quote',request_id,items:[{name:'Fixture',quantity:2,unit_price_twd:800}],service_fee_twd:100,checkout_count:1,expires_at,payment_due_at,evidence:'fixture quote evidence',confirmed:true},{id:'quote',now}).state;
}
test('owner conversion preserves quote lines, exposes one unpaid account bill and sends nothing',()=>{
 const original=quote();
 const {state,result}=applyOperation(original,conversion,{id:'convert',now});
 assert.equal(original.orders.length,0);
 assert.equal(state.orders.length,1);
 assert.equal(state.orders[0].goods_twd,1700);
 assert.equal(state.orders[0].email,email);
 assert.equal(state.orders[0].items.length,2);
 assert.equal(state.orders[0].items[1].fulfillment_kind,'fee');
 assert.equal(state.orders[0].acceptance?.adult_confirmed??false,false);
 assert.equal(state.invoices.length,1);
 assert.equal(state.invoices[0].amount_twd,1700);
 assert.equal(state.invoices[0].notified,false);
 assert.equal(state.invoices[0].due_at,payment_due_at);
 assert.equal(state.notices.length,0);
 assert.equal(state.receipts.length,0);
 assert.equal(state.allocations.length,0);
 assert.equal(state.purchases.length,0);
 assert.equal(paymentInstructionsFor(state,state.orders[0],state.invoices[0],Date.parse(now)).length,1);
 assert.equal(paymentInstructionsFor(state,state.orders[0],state.invoices[0],Date.parse(payment_due_at)).length,0);
 assert.equal(customerServiceView(state,email)[0].order_id,result.order_id);
 assert.equal(customerServiceView(state,'other@example.invalid').length,0);
 assert.throws(()=>applyOperation(state,conversion,{id:'retry',now}));
 assert.throws(()=>applyOperation(state,{type:'service_customer_accept',request_id,authenticated_email:email,quote_version:1,name:'Fixture',confirmed:true,adult_confirmed:true},{id:'later',now}));
 const again=applyOperation(state,{type:'close_group',group_id:state.orders[0].group_id,payment_due_at},{id:'reclose',now}).state;
 assert.equal(again.notices.length,0);assert.equal(again.invoices.length,1);
});
test('owner conversion rejects changed, expired, incomplete or previously accepted quote',()=>{
 const original=quote();
 for(const c of [{quote_version:2},{amount_twd:1701},{confirmed:false},{evidence:'x'}])assert.throws(()=>applyOperation(original,{...conversion,...c},{id:'invalid',now}));
 assert.throws(()=>applyOperation(original,conversion,{id:'expired',now:expires_at}));
 const without=structuredClone(original);delete without.config.payment_accounts;assert.throws(()=>applyOperation(without,conversion,{id:'bank',now}));
 const accepted=applyOperation(original,{type:'service_customer_accept',request_id,authenticated_email:email,quote_version:1,name:'Fixture',confirmed:true,adult_confirmed:true},{id:'accepted',now}).state;
 assert.throws(()=>applyOperation(accepted,conversion,{id:'duplicate',now}));
});
