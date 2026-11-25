import test from 'node:test';
import assert from 'node:assert/strict';
import{qaLoginEnabled,requestQaCode,QA_TEST_EMAIL}from '../console/qa-login-client.js';
import{qaLoginPageEnabled}from '../qa-otp.js';
const origin='https://pl3-ready-qa.petitelueur-pl.workers.dev',secret='test-only-'.padEnd(40,'x');
const flags={PL3_QA_OTP_ENABLED:'true',PL3_PRODUCTION_CUTOVER:'false',PL3_OPS_MAIL_ENABLED:'false',PL3_OPS_SYNC_ENABLED:'false',PL3_QA_OTP_EMAIL:QA_TEST_EMAIL};
test('QA login UI requires exact QA origin and server marker, never on production',()=>{
 assert.equal(qaLoginEnabled(origin,'1'),true);assert.equal(qaLoginEnabled(origin,null),false);
 assert.equal(qaLoginEnabled('https://pl3-staging-api.petitelueur-pl.workers.dev','1'),false);
 assert.equal(qaLoginPageEnabled(flags,origin),true);
 for(const key of ['PL3_QA_OTP_ENABLED','PL3_PRODUCTION_CUTOVER','PL3_OPS_MAIL_ENABLED','PL3_OPS_SYNC_ENABLED','PL3_QA_OTP_EMAIL'])assert.equal(qaLoginPageEnabled({...flags,[key]:'invalid'},origin),false);
 assert.equal(qaLoginPageEnabled(flags,'https://pl3-staging-api.petitelueur-pl.workers.dev'),false);
});
test('QA request carries secret only in header, refuses redirects, returns OTP only',async()=>{
 let calls=0;const fetcher=async(url,options)=>{calls++;assert.equal(url,origin+'/api/auth/request-code');assert.equal(options.headers['X-PL3-QA-OTP-Secret'],secret);assert.equal(options.body,JSON.stringify({email:QA_TEST_EMAIL}));assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');assert.equal(options.referrerPolicy,'no-referrer');return new Response(JSON.stringify({ok:true,verification_code:'012345'}));};
 assert.deepEqual(await requestQaCode({origin,marker:'1',email:QA_TEST_EMAIL,secret,fetcher}),{verification_code:'012345'});
 for(const changed of [{origin:'https://wrong.example'},{marker:null},{email:'buyer@example.invalid'},{secret:'short'}])await assert.rejects(requestQaCode({origin,marker:'1',email:QA_TEST_EMAIL,secret,fetcher,...changed}));
 assert.equal(calls,1);
});

test('QA client permits synthetic buyer, not real Gmail',async()=>{let called=false;const email='pl3-qa-buyer1@example.invalid';const fetcher=async(u,o)=>{called=true;assert.equal(JSON.parse(o.body).email,email);return new Response(JSON.stringify({ok:true,verification_code:'654321'}))};assert.deepEqual(await requestQaCode({origin,marker:'1',email,secret,fetcher}),{verification_code:'654321'});assert.equal(called,true);await assert.rejects(requestQaCode({origin,marker:'1',email:'real@gmail.com',secret,fetcher}));});
