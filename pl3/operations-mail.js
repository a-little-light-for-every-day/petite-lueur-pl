import {noticeHtml} from './notice-format.js';
const enc=new TextEncoder();const base64=s=>btoa(String.fromCharCode(...enc.encode(s)));const url64=s=>base64(s).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const mailError=(code,definite)=>Object.assign(new Error(code),{code,definite});
const transportKind=e=>e?.name==='TimeoutError'?'timeout':e?.name==='AbortError'?'aborted':e?.name==='TypeError'?'fetch_type_error':'transport_exception';
const oauthErrorKind=async r=>{try{const code=(await r.clone().json())?.error;return ['invalid_grant','invalid_client','unauthorized_client','access_denied','temporarily_unavailable','server_error'].includes(code)?code:'provider_error';}catch{return 'unparseable_response';}};
// Stable RFC Message-ID: an operator can search Gmail Sent manually even if
// the send API acknowledgement was lost. This does not require Gmail read scope.
export async function operationsMailMessageId(key){
 const digest=await crypto.subtle.digest('SHA-256',enc.encode(key));
 const hex=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,'0')).join('');
 return `plops.${hex}@petitelueur-pl.workers.dev`;
}
export async function gmailAccess(env,fetcher=fetch){
 if(!env.GMAIL_CLIENT_ID||!env.GMAIL_CLIENT_SECRET||!env.GMAIL_REFRESH_TOKEN)throw mailError('GMAIL_CONFIGURATION_MISSING',true);
 let r;try{r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.GMAIL_CLIENT_ID,client_secret:env.GMAIL_CLIENT_SECRET,refresh_token:env.GMAIL_REFRESH_TOKEN,grant_type:'refresh_token'}),signal:AbortSignal.timeout(15000)});}catch(e){console.error('PL3 Gmail OAuth transport unavailable',transportKind(e));throw mailError('GMAIL_AUTH_UNAVAILABLE',true);}
 if(!r.ok){console.error('PL3 Gmail OAuth rejected',r.status,await oauthErrorKind(r));throw mailError('GMAIL_AUTH_RECONNECT_REQUIRED',true);}
 let token;try{token=await r.json();}catch{console.error('PL3 Gmail OAuth acknowledgement malformed_json',r.status);throw mailError('GMAIL_AUTH_RESPONSE_INVALID',true);}
 if(!token.access_token)throw mailError('GMAIL_AUTH_RECONNECT_REQUIRED',true);return token.access_token;
}
export async function sendOperationsMail(env,n,key,fetcher=fetch){
 if(env.GMAIL_SENDER!=='petitelueur.pl@gmail.com')throw mailError('OFFICIAL_SENDER_REQUIRED',true);
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n.to)||/[\r\n]/.test(n.to+n.subject))throw mailError('INVALID_RECIPIENT',true);
 const files=[];for(const f of n.attachments||[]){const stored=await env.DB.prepare('SELECT name,mime_type,base64_data,sha256 FROM pl_ops_attachments WHERE id=?').bind(f.id).first();if(!stored||stored.sha256!==f.sha256)throw mailError('ATTACHMENT_CHANGED',true);files.push(stored);}
 const token=await gmailAccess(env,fetcher);
 const msgid=await operationsMailMessageId(key);
 const headers=['From: Petite Lueur PL <'+env.GMAIL_SENDER+'>','To: '+n.to,'Message-ID: <'+msgid+'>','Subject: =?UTF-8?B?'+base64(n.subject)+'?=','MIME-Version: 1.0'];
 const boundary='plops_'+msgid.slice('plops.'.length,msgid.indexOf('@'));
 const alternative=boundary+'_alternative';
 const encodePart=(type,content)=>['Content-Type: '+type+'; charset=UTF-8','Content-Transfer-Encoding: base64','',(base64(content).match(/.{1,76}/g)||[]).join('\r\n')].join('\r\n');
 const multipart=(type,delimiter,parts)=>[
  'Content-Type: multipart/'+type+'; boundary="'+delimiter+'"','',
  ...parts.flatMap(part=>['--'+delimiter,part]),'--'+delimiter+'--',
 ].join('\r\n');
 // Both MIME alternatives use the exact approved text snapshot.
 const body=multipart('alternative',alternative,[
  encodePart('text/plain',n.body),encodePart('text/html',noticeHtml(n.body)),
 ]);
 const attachments=files.map(f=>['Content-Type: '+f.mime_type,'Content-Transfer-Encoding: base64',"Content-Disposition: attachment; filename*=UTF-8''"+encodeURIComponent(f.name),'',f.base64_data.match(/.{1,76}/g).join('\r\n')].join('\r\n'));
 const raw=headers.concat(files.length?multipart('mixed',boundary,[body,...attachments]):body).join('\r\n');
 let r;try{r=await fetcher('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({raw:url64(raw)}),signal:AbortSignal.timeout(25000)});}catch(e){
  const reason=transportKind(e);
  console.error('PL3 Gmail acknowledgement unavailable',reason);
  throw mailError(reason==='timeout'||reason==='aborted'?'GMAIL_ACK_TIMEOUT_OR_ABORT':'GMAIL_ACK_TRANSPORT_EXCEPTION',false);
 }
 if(!r.ok){
  console.error('PL3 Gmail send rejected',r.status);
  if(r.status>=500)throw mailError('GMAIL_PROVIDER_HTTP_5XX_UNCERTAIN',false);
  throw mailError(r.status===403?'GMAIL_PERMISSION_DENIED':'GMAIL_SEND_REJECTED',true);
 }
 let sent;try{sent=await r.json();}catch{console.error('PL3 Gmail acknowledgement malformed_json',r.status);throw mailError('GMAIL_ACK_MALFORMED_JSON',false);}
 if(!sent?.id){console.error('PL3 Gmail acknowledgement missing_message_id',r.status);throw mailError('GMAIL_ACK_MISSING_MESSAGE_ID',false);}return sent;
}