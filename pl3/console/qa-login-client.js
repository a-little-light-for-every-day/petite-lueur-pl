// No persistence or cross-origin requests. The operator supplies an independent QA secret.
export const QA_TEST_EMAIL='pl3-qa@example.invalid';
export const QA_BUYERS=Object.freeze(['pl3-qa-buyer1@example.invalid','pl3-qa-buyer2@example.invalid']);
const QA_ORIGIN='https://pl3-ready-qa.petitelueur-pl.workers.dev';
export function qaLoginEnabled(origin,marker){return origin===QA_ORIGIN&&marker==='1';}
export async function requestQaCode({origin,marker,email,secret,fetcher=fetch}){
 if(!qaLoginEnabled(origin,marker)||![QA_TEST_EMAIL,...QA_BUYERS].includes(email))throw Error('QA 登入僅可在隔離測試站使用');
 if(typeof secret!=='string'||secret.length<32)throw Error('請輸入 QA 專用授權密鑰');
 const r=await fetcher(QA_ORIGIN+'/api/auth/request-code',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json','X-PL3-Admin-Action':'1','X-PL3-QA-OTP-Secret':secret},body:JSON.stringify({email})});
 const data=await r.json();if(!r.ok||data.ok===false)throw Error(data.error||'QA 請碼失敗');
 if(!/^\d{6}$/.test(String(data.verification_code||'')))throw Error('QA 請碼回應無效');
 return {verification_code:String(data.verification_code)};
}
