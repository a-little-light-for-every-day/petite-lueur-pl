import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {runOwnerMailTest,ownerMailTestStatus,validMailTestId} from '../owner-mail-test.js';
const id='ca8a4c3b-44c5-4b54-8e33-6b00dc3d4112';
function setup(){
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE pl_ops_state (version INTEGER); INSERT INTO pl_ops_state VALUES (766); CREATE TABLE pl_ops_mail (status TEXT); INSERT INTO pl_ops_mail VALUES ('unknown');");
 const DB={prepare(sql){
  const stmt=db.prepare(sql);
  const bind=(...params)=>({first:async()=>stmt.get(...params),run:async()=>({meta:{changes:Number(stmt.run(...params).changes)}})});
  return {...bind(),bind};
 }};
 return {db,env:{DB,GMAIL_SENDER:'petitelueur.pl@gmail.com',GMAIL_CLIENT_ID:'test',GMAIL_CLIENT_SECRET:'secret-token',GMAIL_REFRESH_TOKEN:'refresh-token'}};
}
function fake(send){return async(url,options)=>url.includes('oauth2.googleapis.com')?new Response(JSON.stringify({access_token:'private-token'})):send(url,options)}
test('owner test uses production MIME sender and fixed recipient; repeat ID cannot resend or modify operational tables',async()=>{
 const {db,env}=setup();let calls=0;
 assert.equal((await ownerMailTestStatus(env,id)).status,'not_found');
 assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='pl_owner_mail_tests'").get(),undefined);
 const fetcher=fake(async(url,options)=>{
  calls++;assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  const mime=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
  assert.match(mime,/To: petitelueur\.pl@gmail\.com/);
  assert.match(mime,/Message-ID: <plops\.[0-9a-f]{64}@petitelueur-pl\.workers\.dev>/);
  return new Response(JSON.stringify({id:'mock-gmail-id'}),{status:200});
 });
 const first=await runOwnerMailTest(env,id,fetcher),second=await runOwnerMailTest(env,id,fetcher);
 assert.equal(first.status,'acknowledged');assert.equal(first.gmail_id,'mock-gmail-id');assert.equal(second.replayed,true);
 assert.equal(calls,1);assert.equal(first.message_id,second.message_id);
 assert.equal(first.search_query,'in:sent rfc822msgid:'+first.message_id);
 assert.deepEqual(first.events.map(e=>[e.stage,e.http_status]),[['oauth',200],['send',200]]);
 assert.equal((await ownerMailTestStatus(env,id)).gmail_id,'mock-gmail-id');
 assert.equal(db.prepare('SELECT version FROM pl_ops_state').get().version,766);
 assert.equal(db.prepare('SELECT status FROM pl_ops_mail').get().status,'unknown');
 assert.equal(JSON.stringify(first).includes('private-token'),false);db.close();
});
test('lost acknowledgement records only allowlisted network cause and cannot be resent',async()=>{
 const {db,env}=setup();let calls=0;
 const fetcher=fake(async()=>{calls++;throw Object.assign(new TypeError('sensitive raw detail'),{cause:{code:'ECONNRESET'}})});
 const first=await runOwnerMailTest(env,id,fetcher);
 assert.equal(first.status,'unknown');assert.equal(first.error_code,'GMAIL_ACK_TRANSPORT_EXCEPTION');
 assert.equal(first.events[1].transport,'ECONNRESET');assert.equal(first.events[1].http_status,null);
 assert.equal(JSON.stringify(first).includes('sensitive raw detail'),false);
 assert.equal((await runOwnerMailTest(env,id,fetcher)).status,'unknown');assert.equal(calls,1);db.close();
});
test('OAuth rejection never calls Gmail send; an existing unfinished claim never sends',async()=>{
 const {db,env}=setup();let calls=0;
 const first=await runOwnerMailTest(env,id,async()=>{calls++;return new Response('{}',{status:401})});
 assert.equal(first.status,'rejected');assert.equal(first.events.length,1);assert.equal(calls,1);
 const other='be8a4c3b-44c5-4b54-8e33-6b00dc3d4112';
 db.prepare('INSERT INTO pl_owner_mail_tests(id,message_id,started_at) VALUES (?,?,?)').run(other,'test-claim','2026-11-24');
 assert.equal((await runOwnerMailTest(env,other,async()=>{calls++;throw Error('unexpected')})).status,'unknown');
 assert.equal(calls,1);db.close();
});
test('invalid IDs rejected; both endpoint methods protected by owner step-up',()=>{
 assert.equal(validMailTestId('not-a-test-id'),false);
 const source=readFileSync(new URL('../worker-api-candidate.js',import.meta.url),'utf8');
 assert.match(source,/if\(url\.pathname\.startsWith\("\/api\/admin\/ops"\)\)\{\s*const actor=await authorizedOwner\(request,env\)/);
 assert.match(source,/request\.method==="POST"&&!\["\/api\/admin\/ops\/mail-health","\/api\/admin\/ops\/command"\]\.includes\(url\.pathname\)\)/);
 assert.match(source,/url\.pathname==="\/api\/admin\/ops\/mail-test"&&request\.method==="GET"\)\{\s*await requireOwnerStepUp/);
});
