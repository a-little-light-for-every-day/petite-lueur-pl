import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeQaOtp } from '../qa-otp.js';

const baseEnv={
  PL3_QA_OTP_ENABLED:'true',
  PL3_QA_OTP_EMAIL:'pl3-qa@example.invalid',
  PL3_QA_OTP_SECRET:'qa-only-secret-'.padEnd(40,'x'),
  PL3_PRODUCTION_CUTOVER:'false'
};
const request=secret=>new Request('https://qa.example.invalid/api/auth/request-code',{
  method:'POST',headers:{'x-pl3-qa-otp-secret':secret}
});

test('QA OTP is unavailable unless explicitly enabled', async()=>{
  assert.equal(await authorizeQaOtp({...baseEnv,PL3_QA_OTP_ENABLED:'false'},'pl3-qa@example.invalid',request(baseEnv.PL3_QA_OTP_SECRET)),false);
});
test('QA OTP requires the dedicated test identity and secret', async()=>{
  assert.equal(await authorizeQaOtp(baseEnv,'pl3-qa@example.invalid',request(baseEnv.PL3_QA_OTP_SECRET)),true);
  await assert.rejects(authorizeQaOtp(baseEnv,'someone@example.invalid',request(baseEnv.PL3_QA_OTP_SECRET)),e=>e.status===403);
  await assert.rejects(authorizeQaOtp(baseEnv,'pl3-qa@example.invalid',request('wrong-secret')),e=>e.status===401);
});
test('QA OTP fails closed for production or missing secrets', async()=>{
  await assert.rejects(authorizeQaOtp({...baseEnv,PL3_PRODUCTION_CUTOVER:'true'},'pl3-qa@example.invalid',request(baseEnv.PL3_QA_OTP_SECRET)),e=>e.status===403);
  await assert.rejects(authorizeQaOtp({...baseEnv,PL3_QA_OTP_SECRET:''},'pl3-qa@example.invalid',request('')),e=>e.status===503);
  await assert.rejects(authorizeQaOtp({...baseEnv,PL3_QA_OTP_SECRET:'short'},'pl3-qa@example.invalid',request('short')),e=>e.status===503);
});

test('only the two explicit synthetic buyers may request QA codes with the same isolated operator key',async()=>{
 for(const email of ['pl3-qa-buyer1@example.invalid','pl3-qa-buyer2@example.invalid']){assert.equal(await authorizeQaOtp(baseEnv,email,request(baseEnv.PL3_QA_OTP_SECRET)),true);await assert.rejects(authorizeQaOtp(baseEnv,email,request('wrong')),e=>e.status===401);}
 await assert.rejects(authorizeQaOtp(baseEnv,'pl3-qa-buyer3@example.invalid',request(baseEnv.PL3_QA_OTP_SECRET)),e=>e.status===403);
});
