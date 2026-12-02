import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac, randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const worker=(await import(process.env.PL3_TEST_WORKER_PATH?pathToFileURL(process.env.PL3_TEST_WORKER_PATH):new URL('../worker-api-candidate.js',import.meta.url))).default;
const ORIGIN='https://qa.example.test', OWNER='qa-owner@example.test', SECRET='qa-in-memory-only-signing-key';
const bearer=email=>{
 const iat=Math.floor(Date.now()/1000);
 const payload=Buffer.from(JSON.stringify({email,iat,exp:iat+600})).toString('base64url');
 return 'Bearer '+payload+'.'+createHmac('sha256',SECRET).update(payload).digest('base64url');
};
function testDB(){
 const db=new DatabaseSync(':memory:');
 const prepare=sql=>{let vals=[];return{bind(...args){vals=args;return this},async first(){return db.prepare(sql).get(...vals)||null},async all(){return{results:db.prepare(sql).all(...vals)}},async run(){return{meta:{changes:Number(db.prepare(sql).run(...vals).changes)}}}}};
 db.exec(readFileSync(new URL('../migrations/0003_admin_sessions.sql',import.meta.url),'utf8'));
 return{db,api:{prepare,async exec(sql){db.exec(sql)},async batch(ss){db.exec('BEGIN');try{const vals=[];for(const s of ss)vals.push(await s.run());db.exec('COMMIT');return vals}catch(e){db.exec('ROLLBACK');throw e}}}};
}
test('operations UI endpoints: two preorders, corrected goods, no notification and immutable bills',async t=>{
 const {db,api}=testDB();t.after(()=>db.close());
 const env={DB:api,PL3_ADMIN_EMAIL:OWNER,SESSION_SECRET:SECRET,PL3_PRODUCTION_CUTOVER:'true',PL3_OPS_SYNC_ENABLED:'false',PL3_OPS_MAIL_ENABLED:'false'};
 const request=async (path,{method='GET',command,email=OWNER,cookie}={})=>{
  const headers={'Content-Type':'application/json',Origin:ORIGIN,'X-PL3-Admin-Action':'1'};
  if(cookie)headers.Cookie=cookie;else headers.Authorization=bearer(email);
  const r=await worker.fetch(new Request(ORIGIN+path,{method,headers,body:command===undefined?undefined:JSON.stringify(command)}),env);
  return {status:r.status,headers:r.headers,body:await r.json()};
 };
 const post=(path,command,extra={})=>request(path,{method:'POST',command,...extra});
 assert.equal((await post('/api/admin/ops/install',{})).status,200);
 const login=await post('/api/admin/session/start',{});assert.equal(login.status,200,JSON.stringify(login.body));
 const cookie=login.headers.get('Set-Cookie').split(';')[0];
 const state=async()=>{const r=await request('/api/admin/ops',{cookie});assert.equal(r.status,200,JSON.stringify(r.body));return r.body};
 const mutate=async(command,status=200,{key=randomUUID(),version,email}={})=>{
  const versionValue=version??(await state()).version;
  const r=await post('/api/admin/ops/command',{command,key,version:versionValue},email?{email}:{cookie});
  assert.equal(r.status,status,JSON.stringify(r.body));
  return r.body;
 };
 const due=new Date(Date.now()+48*60*60*1000).toISOString();
 const group=(await mutate({type:'group_save',title:'QA only application',status:'open',payment_due_at:due})).result.group_id;
 for(const [count,unit,total] of [[5,220,1100],[10,210,2100]]){
  const email='qa-buyer-'+count+'@example.test';
  const id=(await mutate({type:'order_save',id:'synthetic-order-'+count,group_id:group,name:'QA not a real customer',email,first_channel:'transfer',customer_checkout:true,items:[{name:'QA draw',sku:'QA',quantity:count,unit_price_twd:230,shipping_units_confirmed:false}]})).result.order_id;
  await mutate({type:'order_review',order_id:id,evidence:'QA verified quote',confirmed:true});
  const prior=await state(),order=prior.state.orders.find(o=>o.id===id),item=order.items[0];
  const correct={type:'order_preinvoice_price_correct',order_id:id,expected_goods_twd:count*230,prices:[{item_id:item.id,unit_price_twd:unit}],confirmed:true,evidence:'QA tier calculation'};
  await mutate(correct,403,{email});
  await mutate(correct,409,{version:prior.version-1});
  assert.equal((await state()).version,prior.version);
  const applied=await mutate(correct);
  assert.equal(applied.result.goods_twd,total);
  const after=await state(),updated=after.state.orders.find(o=>o.id===id);
  assert.deepEqual(updated.items,[{...item,unit_price_twd:unit}]);
  assert.equal(updated.goods_twd,total);assert.equal(updated.price_corrections.length,1);
  assert.equal(after.state.groups.find(g=>g.id===group).status,'open');
  assert.equal(after.state.invoices.some(b=>b.order_id===id),false);
  assert.equal(after.state.notices.length,0);
  const issue={type:'first_invoice_preorder_issue',order_id:id,amount_twd:total,due_at:due,confirmed:true,evidence:'QA only, separate goods bill'};
  await mutate({...issue,amount_twd:count*230},400);
  const once=await mutate(issue);
  assert.equal(once.result.amount_twd,total);
  await mutate(issue,409);
  await mutate({...correct,expected_goods_twd:total},409);
  const mine=await request('/api/operations/my-orders',{email});
  assert.equal(mine.status,200,JSON.stringify(mine.body));assert.equal(mine.body.orders.length,1);
  assert.equal(mine.body.orders[0].id,id);assert.equal(mine.body.orders[0].invoices[0].amount_twd,total);
  assert.deepEqual(mine.body.orders[0].invoices[0].payment_options,[]);
 }
 const end=(await state()).state;
 assert.deepEqual(end.invoices.map(b=>b.amount_twd).sort((a,b)=>a-b),[1100,2100]);
 assert.equal(end.notices.length,0);assert.equal(end.reports.length,0);assert.equal(end.receipts.length,0);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pl_ops_mail').get().n,0);
});
