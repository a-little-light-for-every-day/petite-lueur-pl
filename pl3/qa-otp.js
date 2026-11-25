export const QA_BUYERS=Object.freeze(['pl3-qa-buyer1@example.invalid','pl3-qa-buyer2@example.invalid']);
const encoder = new TextEncoder();

function fail(message,status) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function timingSafeTextEqual(left,right) {
  const a=encoder.encode(String(left));
  const b=encoder.encode(String(right));
  let difference=a.length^b.length;
  const length=Math.max(a.length,b.length);
  for(let i=0;i<length;i++) difference|=(a[i]||0)^(b[i]||0);
  return difference===0;
}

export async function authorizeQaOtp(env,email,request) {
  if(env.PL3_QA_OTP_ENABLED!=="true") return false;
  if(env.PL3_PRODUCTION_CUTOVER==="true") fail("QA OTP is disabled for production cutover",403);
  const allowed=String(env.PL3_QA_OTP_EMAIL||"").trim().toLowerCase();
  if(!allowed||!(email===allowed||allowed==='pl3-qa@example.invalid'&&QA_BUYERS.includes(email))) fail("QA test identity not allowed",403);
  const expectedSecret=String(env.PL3_QA_OTP_SECRET||"");
  if(expectedSecret.length<32) fail("QA OTP secret is not configured",503);
  const suppliedSecret=request?.headers?.get("x-pl3-qa-otp-secret")||"";
  if(!timingSafeTextEqual(suppliedSecret,expectedSecret)) fail("QA test authorization required",401);
  return true;
}

// Only the isolated worker advertises the QA login UI. No secret is serialized.
export function qaLoginPageEnabled(env,origin){
 return origin==='https://pl3-ready-qa.petitelueur-pl.workers.dev'&&env.PL3_QA_OTP_ENABLED==='true'&&env.PL3_PRODUCTION_CUTOVER==='false'&&env.PL3_OPS_MAIL_ENABLED==='false'&&env.PL3_OPS_SYNC_ENABLED==='false'&&env.PL3_QA_OTP_EMAIL==='pl3-qa@example.invalid';
}
