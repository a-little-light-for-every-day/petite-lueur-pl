const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const ORIGIN='https://pl3-ui.test';
const BONUS='KADOKAWA-MEGUMIN-BIRTHDAY-2026', OTHER='PLAVE-LOWKEY-WVS-261130';
const root=path.resolve(__dirname,'../..');
const index=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/window.PL3_API_ORIGIN="[^"]+"/,'window.PL3_API_ORIGIN="'+ORIGIN+'"');
const adapter=fs.readFileSync(path.join(root,'assets/pl3-storefront-cart.js'),'utf8');
const fixture={
 ok:true,
 products:[
  {id:'scroll',campaignCode:BONUS,title:'惠惠 大型掛軸',code:'302603002303',price:3025,officialUnitPrice:12100,officialCurrency:'JPY',shippingPending:true,manualReviewRequired:true,note:'運費暫估8份／件，實際國際運費及台灣宅配費於二補計算。'},
  {id:'stand',campaignCode:BONUS,title:'惠惠 壓克力立牌',code:'QA-StandeE',price:415,officialUnitPrice:1650,officialCurrency:'JPY'},
  {id:'normal',campaignCode:OTHER,title:'合併官單對照品',code:'QA-Normal',price:745,directPayment:true},
 ].map(x=>({published:true,remaining:99,status:'預購中',statuses:['預購中'],displayMode:'formal',kind:'日本代購',...x})),
 campaigns:[
  {id:BONUS,title:'惠惠生日周邊',published:true,officialBonus:{enabled:true,name:'惠惠寫真卡',imageUrl:ORIGIN+'/bonus.png',productIds:[],condition:'per_order',rewardQuantity:1,minimumAmount:0,currency:'JPY',minimumQuantity:0,allowIndependent:true,estimatedDomesticFeeJpy:660,notes:'官方實際配發為準。',status:'available'}},
  {id:OTHER,title:'合併官單對照團',published:true},
 ],
};
const launch=()=>chromium.launch({executablePath:process.env.CHROMIUM_BIN,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--no-zygote','--single-process','--disable-gpu','--disable-software-rasterizer','--in-process-gpu']});
async function harness(viewport,customize){
 const browser=await launch();
 const data=structuredClone(fixture);customize?.(data);
 const calls=[];
 const context=await browser.newContext({viewport,isMobile:viewport.width<500,hasTouch:viewport.width<500,serviceWorkers:'block'});
 const page=await context.newPage();
 page.setDefaultTimeout(8000);
 page.on('dialog',async d=>{await d.dismiss(); throw Error(d.message());});
 await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin!==ORIGIN)return route.abort();
   const send=(json,status=200)=>route.fulfill({status,json});
   if(u.pathname==='/')return route.fulfill({status:200,contentType:'text/html',body:index});
   if(u.pathname==='/assets/pl3-storefront-cart.js')return route.fulfill({status:200,contentType:'application/javascript',body:adapter});
   if(u.pathname==='/bonus.png')return route.fulfill({status:200,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAKEAAAAASUVORK5CYII=','base64')});
   if(u.pathname==='/api/operations/legacy-catalog')return send(data);
   if(u.pathname==='/api/operations/japan-news')return send({items:[]});
   if(u.pathname==='/api/auth/session')return send({email:'fixture@example.invalid'});
   if(u.pathname==='/api/operations/checkout-batch-review'){
     const body=route.request().postDataJSON();calls.push(body);
     if(body.purchaseOptions?.[BONUS]&&data.campaigns[0].officialBonus.status!=='available')return send({error:'特典已送完，請確認購物車的採購方式。'},409);
     const ids=body.groups.map((_,i)=>'test-order-'+i);
     return send({result:{status:body.purchaseOptions||body.groups.some(g=>g.items.some(i=>i.product_id==='scroll'))?'review_pending':'submitted',application_id:'PL3-REVIEW-TEST',order_ids:ids,receipts:body.groups.map((g,i)=>({group_id:g.group_id,order_id:ids[i],status:'confirmed',direct_payment:g.group_id===OTHER}))}});
   }
   return route.fulfill({status:404,body:''});
 });
 await page.goto(ORIGIN+'/#shop');
 await page.waitForFunction(()=>typeof productById==='function'&&plCatalogVerified&&productById('scroll'));
 return {context:{close:()=>browser.close()},page,data,calls};
}
async function add(page,id){
 if(await page.locator('#cartOverlay').isVisible())await page.locator('#cartOverlay .close').click();
 await page.evaluate(id=>openProductDetail(id),id);
 await page.locator('#productOverlay .detailBuyRow button.primary').click();
 await page.locator('#cartOverlay').waitFor({state:'visible'});
}
async function fill(page){
 await page.locator('#customerName').fill('測試訂購人');
 await page.locator('#customerEmail').fill('fixture@example.invalid');
 await page.locator('#customerContact').fill('@fixture');
 for(const id of ['ageConfirmed','termsAccepted','noAbandonConfirmed'])await page.locator('#'+id).check();
}
const panel=page=>page.locator('[data-official-bonus-group="'+BONUS+'"]');
for(const [label,viewport] of [['desktop',{width:1440,height:960}],['mobile',{width:390,height:844}]]){
 test(label+': group-scoped selection survives multiple same-group items and yields one held mixed checkout',async()=>{
  const {context,page,calls}=await harness(viewport);
  try{
   await add(page,'stand');
   const part=panel(page);
   assert.equal(await part.locator('input[value="merge"]').isChecked(),true);
   assert.match(await part.innerText(),/惠惠寫真卡/);
   assert.match(await part.innerText(),/¥660/);
   assert.match(await part.innerText(),/不保證取得/);
   await part.locator('input[value="independent"]').check();
   await add(page,'scroll');
   await add(page,'normal');
   const start=page.url();
   assert.equal(await page.locator('[data-official-bonus-group]').count(),1);
   assert.equal(await part.locator('input[value="independent"]').isChecked(),true);
   assert.match(await part.innerText(),/預估 1 份/);
   assert.match(await page.locator('#cartSummary').innerText(),/整筆申請會先由 PL 審核/);
   assert.doesNotMatch(await page.locator('#cartSummary').innerText(),/不用等付款通知/);
   assert.match(await page.locator('#cartSummary').innerText(),/不併入合單分攤/);
   const box=await part.boundingBox();
   assert.ok(box.x>=0&&box.x+box.width<=viewport.width+1);
   await page.locator('.cartLine',{hasText:'惠惠 壓克力立牌'}).getByRole('button',{name:'＋'}).click();
   await fill(page);
   await page.locator('#submitOrderBtn').click();
   await page.getByText('PL3-REVIEW-TEST',{exact:false}).waitFor();
   assert.match(await page.locator('#submitMsg').innerText(),/不保證取得特典/);
   assert.match(await page.locator('#submitMsg').innerText(),/收到付款通知前請勿付款/);
   assert.equal(page.url(),start);
   assert.equal(await page.locator('#plDirectPayment').count(),0);
   assert.equal(calls.length,1);
   assert.deepEqual(calls[0].purchaseOptions,{[BONUS]:'independent'});
   assert.deepEqual(calls[0].groups,[
    {group_id:BONUS,items:[{product_id:'stand',quantity:2},{product_id:'scroll',quantity:1}]},
    {group_id:OTHER,items:[{product_id:'normal',quantity:1}]},
   ]);
  }finally{await context.close();}
 });
}
test('qualifying value uses official price and scope, updates quantity, and refuses silent merge after dropping below threshold',async()=>{
 const {context,page,calls}=await harness({width:1200,height:800},d=>Object.assign(d.campaigns[0].officialBonus,{condition:'minimum_amount',minimumAmount:3000,productIds:['stand']}));
 try{
  await add(page,'stand');
  await add(page,'scroll');
  const part=panel(page);
  assert.equal(await part.locator('input').count(),0);
  assert.match(await part.innerText(),/¥3,000/);
  const stand=page.locator('.cartLine',{hasText:'惠惠 壓克力立牌'});
  await stand.getByRole('button',{name:'＋'}).click();
  await part.locator('input[value="independent"]').check();
  await stand.getByRole('button',{name:'−'}).click();
  assert.equal(await part.locator('input[value="independent"]').isDisabled(),true);
  await fill(page);
  await page.locator('#submitOrderBtn').click();
  assert.match(await page.locator('#submitMsg').innerText(),/獨立官單目前不適用/);
  assert.equal(calls.length,0);
  await part.locator('input[value="merge"]').click();
  assert.equal(await part.locator('input').count(),0);
  await page.locator('#submitOrderBtn').click();
  await page.getByText('PL3-REVIEW-TEST',{exact:false}).waitFor();
  assert.equal(calls.length,1);
  assert.equal('purchaseOptions' in calls[0],false);
 }finally{await context.close();}
});
test('unconfigured, disabled, pending, sold-out groups cannot choose independent ordering',async()=>{
 for(const [changes,copy] of [[{enabled:false},null],[{status:'sold_out'},/已送完/],[{status:'pending'},/待確認/],[{allowIndependent:false},/惠惠寫真卡/]]){
   const {context,page,calls}=await harness({width:390,height:844},d=>Object.assign(d.campaigns[0].officialBonus,changes));
   try{
    await add(page,'normal');
    assert.equal(await page.locator('[data-official-bonus-group]').count(),0);
    await add(page,'stand');
    if(copy)assert.match(await panel(page).innerText(),copy);
    else assert.equal(await panel(page).count(),0);
    assert.equal(await page.locator('input[value="independent"]').count(),0);
    await fill(page);
    await page.locator('#submitOrderBtn').click();
    await page.getByText('訂購申請已送出！編號：',{exact:false}).waitFor();
    assert.equal('purchaseOptions' in calls[0],false);
    assert.match(await page.locator('#plDirectPayment').innerText(),/前往我的訂單/);
   }finally{await context.close();}
 }
});
test('server-side sold-out rejection preserves chosen cart and reveals no payment',async()=>{
 const {context,page,data,calls}=await harness({width:390,height:844});
 try{
  await add(page,'stand');
  await panel(page).locator('input[value="independent"]').check();
  data.campaigns[0].officialBonus.status='sold_out';
  await fill(page);
  await page.locator('#submitOrderBtn').click();
  await page.getByText('特典已送完，請確認購物車的採購方式。',{exact:true}).waitFor();
  assert.deepEqual(calls[0].purchaseOptions,{[BONUS]:'independent'});
  assert.equal(await page.locator('#plDirectPayment').count(),0);
  assert.equal(await page.locator('.cartLine').count(),1);
  assert.equal(await panel(page).locator('input[value="independent"]').isChecked(),true);
 }finally{await context.close();}
});
test('independent draft survives reload but is cleared when the whole group is removed',async()=>{
 const {context,page}=await harness({width:390,height:844});
 try{
  await add(page,'stand');
  await add(page,'normal');
  await panel(page).locator('input[value="independent"]').check();
  await page.reload();
  await page.waitForFunction(()=>typeof productById==='function'&&plCatalogVerified&&productById('stand'));
  await page.getByRole('button',{name:'購物袋'}).click();
  assert.equal(await panel(page).locator('input[value="independent"]').isChecked(),true);
  await page.locator('.cartLine',{hasText:'惠惠 壓克力立牌'}).getByRole('button',{name:'移除'}).click();
  assert.equal(await panel(page).count(),0);
  assert.match(await page.locator('#cartSummary').innerText(),/不用等付款通知/);
  await add(page,'stand');
  assert.equal(await panel(page).locator('input[value="merge"]').isChecked(),true);
 }finally{await context.close();}
});
test('unknown official price does not masquerade as eligible and quantity-based rules use selected product scope',async()=>{
 for(const condition of ['minimum_amount','specified_quantity','specified_product']){
  const {context,page}=await harness({width:390,height:844},d=>{
   Object.assign(d.campaigns[0].officialBonus,{condition,minimumAmount:100,minimumQuantity:2,productIds:['stand']});
   delete d.products[1].officialUnitPrice;
  });
  try{
   await add(page,'scroll');
   assert.equal(await panel(page).locator('input').count(),0);
   await add(page,'stand');
   if(condition==='minimum_amount'){
    assert.match(await panel(page).innerText(),/官價或幣別待核對/);
    assert.equal(await panel(page).locator('input').count(),0);
   }else{
    if(condition==='specified_quantity'){
     assert.equal(await panel(page).locator('input').count(),0);
     await page.locator('.cartLine',{hasText:'惠惠 壓克力立牌'}).getByRole('button',{name:'＋'}).click();
    }
    assert.equal(await panel(page).locator('input[value="independent"]').isEnabled(),true);
   }
  }finally{await context.close();}
 }
});

// Optional integration against the exact candidate Worker; nothing reaches a live service.
const combinedWorkerPath=process.env.PL_BONUS_WORKER;
async function realWorkerFixture(viewport){
 const {DatabaseSync}=require('node:sqlite'),{createHmac}=require('node:crypto');
 const bytes=fs.readFileSync(combinedWorkerPath,'utf8');
 const {default:worker,St:install,Nt:newState,F:read}=await import('data:text/javascript;base64,'+Buffer.from(bytes+'\nexport {St,Nt,F};\n').toString('base64'));
 const db=new DatabaseSync(':memory:'),secret='fixture-only—not-an-actual-account-key';
 const body=Buffer.from(JSON.stringify({email:'fixture@example.invalid',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');
 const token=body+'.'+createHmac('sha256',secret).update(body).digest('base64url');
 function prepare(sql){
   let args=[];
   return {bind(...parameters){args=parameters;return this;},async first(){return db.prepare(sql).get(...args)||null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}};}};
 }
 let pending=Promise.resolve();
 const env={SESSION_SECRET:secret,PL3_OPS_MAIL_ENABLED:'false',DB:{prepare,async batch(queries){
   const work=pending.then(async()=>{db.exec('BEGIN');try{const rows=[];for(const q of queries)rows.push(await q.run());db.exec('COMMIT');return rows;}catch(e){db.exec('ROLLBACK');throw e;}});
   pending=work.catch(()=>{});return work;
 }}};
 await install(env);
 const state=newState();
 state.groups=fixture.campaigns.map(({published,...group})=>({...group,status:'open',deadline:'2099-02-01T00:00:00Z',payment_due_at:'2099-02-02T00:00:00Z',direct_payment:group.id===OTHER}));
 state.products=fixture.products.map(p=>({id:p.id,sku:p.code,group_id:p.campaignCode,name:p.title,status:'available',published:true,price_twd:p.price,quantity_limit:90,shipping_units:p.shippingPending?null:1,shipping_units_confirmed:!p.shippingPending,manual_review_required:!!p.manualReviewRequired,officialUnitPrice:p.officialUnitPrice,officialCurrency:p.officialCurrency}));
 db.prepare("UPDATE pl_ops_state SET document_json=? WHERE id='main'").run(JSON.stringify(state));
 const browser=await launch();
 const context=await browser.newContext({viewport,isMobile:viewport.width<500,hasTouch:viewport.width<500,serviceWorkers:'block'});
 const page=await context.newPage();
 page.setDefaultTimeout(8000);
 const posts=[];
 await page.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(u.origin!==ORIGIN)return route.abort();
   if(u.pathname==='/')return route.fulfill({status:200,contentType:'text/html',body:index});
   if(u.pathname==='/assets/pl3-storefront-cart.js')return route.fulfill({status:200,contentType:'application/javascript',body:adapter});
   if(u.pathname==='/api/operations/japan-news')return route.fulfill({status:200,json:{items:[]}});
   if(u.pathname==='/api/auth/session')return route.fulfill({status:200,json:{email:'fixture@example.invalid'}});
   if(['/api/operations/legacy-catalog','/api/operations/checkout-batch-review'].includes(u.pathname)){
     const headers=new Headers({'Content-Type':'application/json'});
     const posted=r.method()==='POST'?r.postData():undefined;
     if(posted){posts.push(JSON.parse(posted));headers.set('Authorization','Bearer '+token);}
     const result=await worker.fetch(new Request(r.url(),{method:r.method(),headers,body:posted}),env,{waitUntil(){throw Error('independent request should not dispatch work');}});
     return route.fulfill({status:result.status,body:await result.text(),headers:Object.fromEntries(result.headers)});
   }
   return route.fulfill({status:404,body:''});
 });
 await page.goto(ORIGIN+'/#shop');
 await page.waitForFunction(()=>typeof productById==='function'&&plCatalogVerified&&productById('scroll'));
 return {page,posts,state:async()=>(await read(env)).state,close:async()=>{await browser.close();db.close();}};
}
for(const [label,viewport] of [['desktop',{width:1440,height:960}],['mobile',{width:390,height:844}]]){
 test(label+': actual Worker catalogue, single mixed submission, SQLite orders all held',{skip:!combinedWorkerPath},async()=>{
  const f=await realWorkerFixture(viewport);
  try{
   await add(f.page,'stand');
   await add(f.page,'scroll');
   await add(f.page,'normal');
   await panel(f.page).locator('input[value="independent"]').check();
   await fill(f.page);
   await f.page.locator('#submitOrderBtn').click();
   await f.page.getByText('整筆申請已送出，等待人工審核。',{exact:false}).waitFor();
   assert.equal(f.posts.length,1);
   const state=await f.state();
   assert.equal(state.orders.length,2);
   const purchase=state.orders.find(o=>o.group_id===BONUS);
   assert.deepEqual(purchase.items.map(i=>i.sku).sort(),['302603002303','QA-StandeE']);
   assert.equal(purchase.purchaseOption,'independent');
   assert.equal(purchase.officialBonus.rewardQuantity,1);
   assert.ok(state.orders.every(o=>o.status==='review_pending'));
   assert.equal(state.invoices.length,0);
   assert.equal(state.notices.length,0);
  }finally{await f.close();}
 });
}
