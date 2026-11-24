import {operationsMailMessageId,sendOperationsMail} from './operations-mail.js';
const RECIPIENT='petitelueur.pl@gmail.com';
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const safeCauses=new Set(['ENOTFOUND','EAI_AGAIN','ECONNRESET','ECONNREFUSED','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID']);
function transport(e){
 const code=e?.cause?.code;
 return safeCauses.has(code)?code:e?.name==='TimeoutError'?'timeout':e?.name==='AbortError'?'aborted':e?.name==='TypeError'?'fetch_type_error':'unclassified_transport';
}
const safeErrors=new Set(['GMAIL_CONFIGURATION_MISSING','OFFICIAL_SENDER_REQUIRED','INVALID_RECIPIENT','GMAIL_AUTH_UNAVAILABLE','GMAIL_AUTH_RECONNECT_REQUIRED','GMAIL_AUTH_RESPONSE_INVALID','GMAIL_ACK_TIMEOUT_OR_ABORT','GMAIL_ACK_TRANSPORT_EXCEPTION','GMAIL_PROVIDER_HTTP_5XX_UNCERTAIN','GMAIL_PERMISSION_DENIED','GMAIL_SEND_REJECTED','GMAIL_ACK_MALFORMED_JSON','GMAIL_ACK_MISSING_MESSAGE_ID']);
export const validMailTestId=id=>typeof id==='string'&&ID.test(id);
export async function diagnoseOwnerMail(env,id,fetcher=fetch){
 const key='owner-mail-test:'+id, message_id=await operationsMailMessageId(key);
 const events=[],start=Date.now();
 const observed=async(url,options)=>{
  const stage=url==='https://oauth2.googleapis.com/token'?'oauth':'send',t=Date.now();
  try{const r=await fetcher(url,options);events.push({stage,http_status:r.status,elapsed_ms:Date.now()-t});return r;}
  catch(e){events.push({stage,http_status:null,elapsed_ms:Date.now()-t,transport:transport(e)});throw e;}
 };
 let result;
 try{
  const sent=await sendOperationsMail(env,{to:RECIPIENT,subject:'【PL3 主購測試】Gmail 實際寄信 '+id,body:'PL3 主購隔離測試。\n測試識別碼：'+id+'\n此信不涉及正式客單或款項。',attachments:[]},key,observed);
  result={status:'acknowledged',gmail_id:sent.id,error_code:null};
 }catch(e){
  result={status:e?.definite===true?'rejected':'unknown',gmail_id:null,error_code:safeErrors.has(e?.code)?e.code:'MAIL_TEST_UNCLASSIFIED'};
 }
 return {...result,message_id,elapsed_ms:Date.now()-start,events,search_query:'in:sent rfc822msgid:'+message_id,verification:'manual_gmail_sent_and_inbox_required'};
}
// Dedicated diagnostic table only. Never install or mutate operations tables.
async function ensure(env){
 await env.DB.prepare('CREATE TABLE IF NOT EXISTS pl_owner_mail_tests (id TEXT PRIMARY KEY, message_id TEXT NOT NULL UNIQUE, started_at TEXT NOT NULL, result_json TEXT)').run();
}
async function read(env,id){
 const row=await env.DB.prepare('SELECT id,message_id,started_at,result_json FROM pl_owner_mail_tests WHERE id=?').bind(id).first();
 if(!row)return {ok:true,status:'not_found'};
 const result=row.result_json?JSON.parse(row.result_json):{status:'unknown',message_id:row.message_id,search_query:'in:sent rfc822msgid:'+row.message_id,error_code:'MAIL_TEST_CLAIMED_NO_RESULT'};
 return {ok:true,id:row.id,started_at:row.started_at,...result};
}
export async function ownerMailTestStatus(env,id){
 if(!validMailTestId(id))throw new Error('Invalid mail test id');
 const table=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pl_owner_mail_tests'").first();
 if(!table)return {ok:true,status:'not_found'};
 return read(env,id);
}
export async function runOwnerMailTest(env,id,fetcher=fetch){
 if(!validMailTestId(id))throw new Error('Invalid mail test id');
 await ensure(env);
 const message_id=await operationsMailMessageId('owner-mail-test:'+id),started_at=new Date().toISOString();
 const claimed=await env.DB.prepare('INSERT OR IGNORE INTO pl_owner_mail_tests (id,message_id,started_at) VALUES (?,?,?)').bind(id,message_id,started_at).run();
 if(claimed.meta?.changes!==1)return {...await read(env,id),replayed:true};
 // A claim survives crashes/response loss. Same ID can never send again.
 const result=await diagnoseOwnerMail(env,id,fetcher);
 await env.DB.prepare('UPDATE pl_owner_mail_tests SET result_json=? WHERE id=? AND result_json IS NULL').bind(JSON.stringify(result),id).run();
 return {ok:true,id,started_at,...result};
}
