import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const source=readFileSync(new URL('../operations-receiver.gs',import.meta.url),'utf8');
const hash=s=>createHash('sha256').update(s).digest('hex');
function fixture(){
 const id='PL3-test-order',remote='page-1',revision='2026-11-24T00:00:00Z';
 const v={action:'review',destination:'notion',record_id:id,event_id:'ops:order:'+'a'.repeat(64),version:766,expected_remote_id:remote,projection:{kind:'order',record_id:id,hash:'a'.repeat(64),document:{order:{id,email:'owner@example.com',name:'Example',goods_twd:170,items:[]},status:'預購等待中',invoices:[],notices:[],allocations:[],receipts:[],refunds:[],purchases:[],shipments:[]}}};
 let page={id:remote,parent:{data_source_id:'8c7c6206-6e5a-4850-aac6-712d261432a5'},last_edited_time:revision,properties:{},body:'Preserve historical note'};
 let cells=[],patches=[];
 function apply(properties){for(const [k,value] of Object.entries(properties)){const type=Object.keys(value)[0];page.properties[k]={type,...JSON.parse(JSON.stringify(value))};}}
 const ctx=vm.createContext({formalHash_:hash,SpreadsheetApp:{openById:()=>({getSheetByName:()=>({})})},formalRows_:()=>[{row:2,values:cells}],formalNotionCall_:(_p,method,path,body)=>{
  if(method==='post'&&path.endsWith('/query'))return {results:[page]};
  if(method==='get')return page;
  if(method==='patch'){patches.push(body.properties);apply(body.properties);page.last_edited_time='2026-11-24T01:00:00Z';return page;}
  throw Error('unexpected call');
 }});
 vm.runInContext(source,ctx);
 apply(ctx.opsOrderProperties_(v.projection.document,null,'ops:order:'+'b'.repeat(64)));
 const row=ctx.opsRows_(v)[0];cells=[row.id,766,'',row.amount,row.status,row.summary,row.json,revision];cells[2]=ctx.opsSheetHash_(cells);
 return {ctx,v,page,cells,patches,review:()=>ctx.opsConflictReview_(v,{}),resolve:(r,fields)=>ctx.opsConflictReview_({...v,action:'resolve',review_fingerprint:r.fingerprint,review_revision:r.remote_revision,review_remote_id:r.remote_id,approved_fields:fields,confirmed:true},{})};
}
test('review reads without writing and revision-only approval preserves unrelated Notion properties and page body',()=>{
 const f=fixture();f.page.properties['人工備註']={type:'rich_text',rich_text:[{text:{content:'keep'}}]};
 const r=f.review();assert.equal(r.classification,'revision');assert.equal(f.patches.length,0);
 const saved=f.resolve(r,[]);assert.equal(saved.verified,true);
 assert.deepEqual(Object.keys(f.patches[0]).sort(),['PL3同步版本','PL3營運快照'].sort());
 assert.equal(f.page.body,'Preserve historical note');assert.equal(f.page.properties['人工備註'].rich_text[0].text.content,'keep');
});
test('every changed managed field must be individually approved before any write',()=>{
 const f=fixture();f.page.properties['商品款'].number=999;
 const r=f.review();assert.equal(r.classification,'content');
 assert.throws(()=>f.resolve(r,[]),/OPS_REVIEW_FIELDS_NOT_APPROVED/);
 assert.equal(f.patches.length,0);
 assert.equal(f.resolve(r,['商品款']).verified,true);
 assert.equal(f.page.properties['商品款'].number,170);
});
test('stale Notion revision or Google discrepancy blocks any write',()=>{
 const f=fixture();const r=f.review();f.page.last_edited_time='2026-11-24T02:00:00Z';
 assert.throws(()=>f.resolve(r,[]),/OPS_REVIEW_STALE/);assert.equal(f.patches.length,0);
 const g=fixture();g.cells[6]=JSON.stringify({id:g.v.record_id,goods_twd:999});const changed=g.review();
 assert.equal(changed.sheets[0].classification,'manual_edit');
 assert.throws(()=>g.resolve(changed,[]),/OPS_REVIEW_GOOGLE_DIFFERENCE/);assert.equal(g.patches.length,0);
});
test('new review request cannot be interpreted as legacy sync write',()=>{
 assert.match(source,/v\.event_id!==\(v\.action\?'ops-review:':'ops:'\)/);
 const worker=readFileSync(new URL('../operations-mirror.js',import.meta.url),'utf8');
 assert.match(worker,/event_id:'ops-review:'/);
});
