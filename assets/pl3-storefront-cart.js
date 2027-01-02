/* PL3 operating entry-point adapter. Original mutation calls are never forwarded. */
(()=>{
 window.PL3_OPERATING_STOREFRONT=true;
 const base=String(window.PL3_API_ORIGIN||'');if(!/^https:\/\//.test(base))throw Error('安全服務未設定，尚未送出訂單。');const old=window.PL2_READONLY_RPC||window.plGithubRpc;
 
  const plPG=new Map(),plPP=new Map(),star='WEVERSE-PLAVE-STARTRACE-261106';
 // Keep official purchase rewards separate from existing member-card preferences.
 const bonusCampaigns=new Map(),bonusProducts=new Map(),bonusPanels=new Map();
 const bonusStorage='pl3-independent-purchase-v1';
 let bonusCatalogLoaded=false;
 let checkoutSubmitting=false;
 let independentChoices=new Set();
 try{const saved=JSON.parse(sessionStorage.getItem(bonusStorage)||'[]');if(Array.isArray(saved))independentChoices=new Set(saved.filter(id=>typeof id==='string'));}catch{}
 function saveIndependentChoices(){try{sessionStorage.setItem(bonusStorage,JSON.stringify([...independentChoices]));}catch{}}
 function officialBonusGroups(){
   const groups=new Map();
   for(const line of cart){
     const id=String(line.productId),p=productById(id)||bonusProducts.get(id),key=String(p?.campaignCode||'');
     if(!key)continue;
     if(!groups.has(key))groups.set(key,[]);
     groups.get(key).push({id,quantity:Number(line.quantity),product:bonusProducts.get(id)||p});
   }
   return groups;
 }
 function officialBonusMoney(amount,currency){
   return ({JPY:'¥',KRW:'₩',TWD:'NT$',USD:'US$'}[currency]||String(currency||'')+' ')+Number(amount).toLocaleString('zh-TW');
 }
 function officialBonusEligibility(settings,lines){
   const currency=String(settings.currency||'JPY').toUpperCase(),scope=new Set(Array.isArray(settings.productIds)?settings.productIds.map(String):[]);
   const target=lines.filter(x=>!scope.size||scope.has(x.id));
   const quantity=target.reduce((sum,x)=>sum+x.quantity,0);
   const reward=Number(settings.rewardQuantity)||0;
   const count=Number(settings.minimumQuantity)||0, minimum=Number(settings.minimumAmount)||0;
   const result={eligible:false,expected:0,unknown:false,rule:''};
   if(settings.condition==='per_order'){result.rule='每筆符合資格的官單';result.eligible=quantity>0;}
   else if(settings.condition==='specified_product'){result.rule='官單包含指定商品';result.eligible=quantity>0;}
   else if(settings.condition==='specified_quantity'){result.rule='指定商品滿 '+count+' 件';result.eligible=count>0&&quantity>=count;if(result.eligible&&settings.repeatThreshold===true)result.expected=reward*Math.floor(quantity/count);}
   else if(settings.condition==='minimum_amount'){
     result.rule='符合資格的商品滿 '+officialBonusMoney(minimum,currency);
     result.unknown=target.some(x=>!(Number(x.product?.officialUnitPrice)>0)||String(x.product?.officialCurrency||'').toUpperCase()!==currency);
     const subtotal=target.reduce((sum,x)=>sum+Number(x.product?.officialUnitPrice||0)*x.quantity,0);
     result.eligible=minimum>0&&quantity>0&&!result.unknown&&subtotal>=minimum;
     if(result.eligible&&settings.repeatThreshold===true)result.expected=reward*Math.floor(subtotal/minimum);
   }
   if(result.eligible&&!result.expected)result.expected=reward;
   return result;
 }
 function officialBonusCanChoose(settings,lines){
   return !!settings?.enabled&&settings.allowIndependent===true&&settings.status==='available'&&officialBonusEligibility(settings,lines).eligible;
 }
 window.plIndependentBonusNeedsReview=()=>independentChoices.size>0&&[...officialBonusGroups().keys()].some(id=>independentChoices.has(id));
 function setIndependentChoice(id,value){
   if(value)independentChoices.add(id);else independentChoices.delete(id);
   saveIndependentChoices();
   window.renderCart();
 }
 function refreshOfficialBonus(){
   if(checkoutSubmitting)return;
   const anchor=document.getElementById('cartSummary');
   if(!anchor)return;
   const groups=officialBonusGroups();
   // Do not discard a choice just because the initial public catalogue is still loading.
   if(!cart.length||bonusCatalogLoaded&&cart.every(line=>productById(line.productId)?.campaignCode)){
     for(const id of independentChoices)if(!groups.has(id)){independentChoices.delete(id);saveIndependentChoices();}
   }
   for(const [id,panel] of bonusPanels){
     if(!groups.has(id)||(!bonusCampaigns.get(id)?.settings?.enabled&&!independentChoices.has(id))){
       panel.remove();bonusPanels.delete(id);
     }
   }
   for(const [id,lines] of groups){
     const config=bonusCampaigns.get(id),settings=config?.settings||{};
     const chosen=independentChoices.has(id);
     if(!settings.enabled&&!chosen)continue;
     const available=officialBonusCanChoose(settings,lines);
     const estimate=officialBonusEligibility(settings,lines);
     const signature=JSON.stringify([config,chosen,available,estimate]);
     let panel=bonusPanels.get(id);
     if(panel?.dataset.signature===signature)continue;
     const p=document.createElement('section');p.dataset.signature=signature;p.dataset.officialBonusGroup=id;p.className='noticeBox bonus';p.style.cssText='margin:12px 0;overflow-wrap:anywhere';
     const add=(tag,copy)=>{const node=document.createElement(tag);node.textContent=copy;p.append(node);return node;};
     add('h3',(config?.title||id)+'｜官方購買特典');
     if(settings.enabled){
       add('p',settings.name||'官方購買特典');
       try{const src=new URL(settings.imageUrl);if(src.protocol==='https:'){const img=document.createElement('img');img.src=src.href;img.alt=settings.name||'官方特典原圖';img.loading='lazy';img.referrerPolicy='no-referrer';img.style.cssText='display:block;width:min(100%,160px);height:auto;margin:8px 0';p.append(img);}}catch{}
       if(estimate.rule)add('p',estimate.rule+(Number(settings.rewardQuantity)>0?'，贈送 '+Number(settings.rewardQuantity)+' 份。':'。'));
       const status={available:'供應中，送完為止。',sold_out:'官方特典已送完，不再開放以特典為目的的獨立官單。',pending:'特典供應狀態待確認，目前不開放獨立官單。'}[settings.status]||'特典供應狀態待確認。';
       add('p',status);
       if(settings.status==='available'&&estimate.unknown)add('p','部分商品官價或幣別待核對，暫無法確認是否達標。');
       else if(settings.status==='available'&&estimate.expected>0)add('p','以本團購物袋商品試算，獨立官單預估 '+estimate.expected+' 份；以官方實際認列與配發為準，不保證取得。');
       else if(settings.status==='available')add('p','目前本團購物袋商品尚未符合特典條件。');
       const showDate=(label,value)=>{
         if(!value||!Number.isFinite(Date.parse(value)))return;
         const fmt=(h)=>new Date(Date.parse(value)+h*3600000).toISOString().slice(0,16).replace('T',' ').replace(/-/g,'/');
         add('p',label+'：'+fmt(9)+' JST（台灣 '+fmt(8)+'）');
       };
       showDate('官方商品預約截止',config?.preorderEndsAt);
       showDate('特典活動開始',settings.startsAt);
       showDate('特典活動截止',settings.endsAt);
       if(settings.notes)add('p',String(settings.notes));
     }
     if(available||chosen){
       const fieldset=document.createElement('fieldset');fieldset.style.cssText='border:0;padding:0;margin:8px 0;min-width:0';
       const legend=document.createElement('legend');legend.textContent='本團採購方式';fieldset.append(legend);
       for(const [value,labelText] of [['merge','合併官單採購'],['independent','獨立官單採購（希望取得官方購買特典）']]){
         const label=document.createElement('label');label.style.cssText='display:flex;align-items:flex-start;gap:8px;margin:4px 0;padding:8px 0';
         const input=document.createElement('input');input.type='radio';input.name='plOfficialPurchase-'+id;input.value=value;
         input.style.cssText='margin:3px 0 0;flex:0 0 auto';input.checked=chosen===(value==='independent');input.disabled=value==='independent'&&!available;
         input.addEventListener('change',()=>{if(input.checked){setIndependentChoice(id,value==='independent');bonusPanels.get(id)?.querySelector('input[value="'+value+'"]')?.focus();}});
         const span=document.createElement('span');span.textContent=labelText;label.append(input,span);fieldset.append(label);
       }
       p.append(fieldset);
       if(chosen&&!available)add('p','先前選擇的獨立官單目前不適用；請調整數量或改選合併官單後再送出。').setAttribute('role','alert');
       if(available){
         const fee=settings.estimatedDomesticFeeJpy;
         const feeText=fee!==null&&fee!==undefined&&fee!==''&&Number.isFinite(Number(fee))?'（本團暫估 ¥'+Number(fee).toLocaleString('zh-TW')+'）':'（待確認）';
         add('p','同團商品合為一筆獨立官單，日本境內運費由您負擔'+feeText+'，於二補依實際金額結算，不再分攤合併官單的日本境內運費。').className='meta';
       }
     }
     if(panel)panel.replaceWith(p);else anchor.before(p);
     bonusPanels.set(id,p);
   }
 }
 function officialBonusPayload(){
   if(!independentChoices.size)return {};
   const groups=officialBonusGroups();
   const selected=[];
   for(const id of groups.keys()){
     if(!independentChoices.has(id))continue;
     const config=bonusCampaigns.get(id);
     if(!officialBonusCanChoose(config?.settings,groups.get(id)))throw Error((config?.title||id)+'的獨立官單目前不適用，請先調整購物袋的採購方式。');
     selected.push([id,'independent']);
   }
   return selected.length?{purchaseOptions:Object.fromEntries(selected)}:{};
 }
function plLowkeyCheckoutCopy(){
 const summary=document.getElementById("cartSummary")?.querySelector(".meta");
 const pledge=document.querySelector("#noAbandonConfirmed + span");
 const before="我了解送出申請後，經主購確認並通知付款的訂單不可任意棄單。";
 const after="我了解訂單成立後不可任意棄單。";
 const products=cart.map(line=>productById(line.productId));
 const review=typeof plCartNeedsReview==='function'&&plCartNeedsReview();
 const low=(review?[]:products).filter(item=>item?.campaignCode==="PLAVE-LOWKEY-WVS-261130"&&item.directPayment===true).length;
 if(pledge?.textContent===before&&low)pledge.textContent=after;
 else if(pledge?.textContent===after&&!low)pledge.textContent=before;
 if(!low||!summary)return;
 const pending="此步驟是送出訂購申請，主購確認商品與金額後才會付款通知；付款核對完成才正式成立。";
 const all=low===products.length;
 const direct="Lowkey 訂購申請送出後，可到「訂單查詢」查看一補金額和匯款資訊，不用等付款通知。匯款後請回原單回報。";
 if(all){const br=document.createElement("br");summary.replaceChildren(direct,br,"一補收商品款；運費於二補結算。");}
 else {const first=summary.firstChild;if(first?.nodeType===3&&!first.nodeValue.includes(direct))first.nodeValue=first.nodeValue.includes(pending)?first.nodeValue.replace(pending,direct+" 其他團次依各團付款流程辦理。"):first.nodeValue+" "+direct;}
}

const plAikatsuBonusUrl="https://raw.githubusercontent.com/a-little-light-for-every-day/petite-lueur-pl/main/assets/aikatsu-colorful-fashion/bonus-reference.jpg",plAikatsuBonusItems=[["掛繩｜星宮莓", "720.000000% 533.333333%", "12.903226% 41.987179%", "200 / 360"], ["掛繩｜霧矢葵", "720.000000% 533.333333%", "27.741935% 41.987179%", "200 / 360"], ["掛繩｜紫吹蘭", "720.000000% 533.333333%", "42.580645% 41.987179%", "200 / 360"], ["掛繩｜有栖川乙女", "720.000000% 533.333333%", "57.419355% 41.987179%", "200 / 360"], ["掛繩｜藤堂百合香", "720.000000% 533.333333%", "72.258065% 41.987179%", "200 / 360"], ["掛繩｜神崎美月", "720.000000% 533.333333%", "87.096774% 41.987179%", "200 / 360"], ["貼紙 01｜藍框", "705.882353% 698.181818%", "9.627832% 82.370821%", "204 / 275"], ["貼紙 02｜粉框①", "705.882353% 698.181818%", "25.728155% 82.370821%", "204 / 275"], ["貼紙 03｜粉框②", "705.882353% 698.181818%", "41.828479% 82.370821%", "204 / 275"], ["貼紙 04｜紫框", "705.882353% 698.181818%", "57.928803% 82.370821%", "204 / 275"], ["貼紙 05｜黃框", "705.882353% 698.181818%", "74.029126% 82.370821%", "204 / 275"], ["貼紙 06｜綠框", "705.882353% 698.181818%", "90.129450% 82.370821%", "204 / 275"]];
function plAikatsuBonusActive(group,choices){return group==='MARCHMONSTER-AIKATSU-COLORFUL-270102'&&plAikatsuBonusItems.every(([label])=>choices.includes(label));}
function plAikatsuRankGallery(group, choices){
 if(!plAikatsuBonusActive(group,choices))return null;
 const fig=document.createElement('figure');fig.dataset.rankGallery='aikatsu';fig.style.cssText='margin:12px 0;max-width:660px';
 const cap=document.createElement('figcaption');cap.textContent='官方特典款式對照｜依實際配發，不保證指定款';fig.append(cap);
 for(const [name,items] of [['滿人民幣89元：掛繩（隨機6款）',plAikatsuBonusItems.slice(0,6)],['滿人民幣109元：貼紙（隨機6款）',plAikatsuBonusItems.slice(6)]]){
  const heading=document.createElement('p');heading.textContent=name;heading.style.cssText='font-weight:600;margin:12px 0 6px';fig.append(heading);
  const grid=document.createElement('div');grid.style.cssText='display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px';
  for(const [label,size,pos,ratio] of items){const a=document.createElement('a');a.href=plAikatsuBonusUrl;a.target='_blank';a.rel='noopener noreferrer';a.style.cssText='display:block;text-align:center;color:inherit;font-size:.83rem;min-width:0;text-decoration:none';const img=document.createElement('span');img.setAttribute('role','img');img.setAttribute('aria-label',label+' 官方示意');Object.assign(img.style,{display:'block',width:'100%',aspectRatio:ratio,backgroundImage:'url('+plAikatsuBonusUrl+')',backgroundSize:size,backgroundPosition:pos,backgroundRepeat:'no-repeat',borderRadius:'6px'});const title=document.createElement('span');title.textContent=label;a.append(img,title);grid.append(a);}fig.append(grid);
 }
 const full=document.createElement('a');full.href=plAikatsuBonusUrl;full.target='_blank';full.rel='noopener noreferrer';full.textContent='查看完整官方特典圖 ↗';fig.append(full);return fig;
}

  function plHotaruRankGallery(groupId, choices) {
   if(groupId!=='NOITAMINA-HOTARU-261221-QUICK')return null;
   const officialCards=[
    ['紗都子 1','01'],['進平 1','02'],['康太郎 1','03'],
    ['紗都子 2','04'],['進平 2','05'],['康太郎 2','06']
   ];
   if(!officialCards.every(([label])=>choices.includes(label)))return null;
   const overview=document.createElement('figure');
   overview.dataset.rankGallery='hotaru';
   overview.style.cssText='margin:12px 0;max-width:440px';
   const caption=document.createElement('figcaption');
   caption.textContent='官方特典示意圖｜上排 1、下排 2（點圖可放大）';
   caption.style.cssText='font-size:.92rem;margin-bottom:8px';
   const grid=document.createElement('div');
   grid.style.cssText='display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px';
   for(const [label,number] of officialCards){
    const link=document.createElement('a');
    link.href='https://www.noitamina-shop.com/image/hotaru-anime/hotayome-bm'+number+'.jpg';
    link.target='_blank';link.rel='noopener noreferrer';link.style.cssText='display:block;text-align:center;min-width:0';
    const img=document.createElement('img');
    img.src=link.href;img.alt=label+' 官方示意圖';img.width=310;img.height=442;img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
    img.style.cssText='display:block;width:100%;height:auto;border-radius:5px';
    const text=document.createElement('span');text.textContent=label;
    link.append(img,text);grid.append(link);
   }
   overview.append(caption,grid);
   return overview;
  }

  function plRefresh(){
   const a=document.getElementById("checkout"),st=document.getElementById("plStarBonusCart");
   if(st&&plPG.get(star)===false)st.hidden=true;
   if(!a||typeof cart==="undefined"||typeof productById!=="function")return;
   refreshOfficialBonus();
   plLowkeyCheckoutCopy();
   const vis=new Set(cart.map(x=>productById(x.productId)?.campaignCode).filter(x=>x!==star&&plPG.get(x)===true));
   for(const[id,p]of plPP)if(!vis.has(id)){p.remove();plPP.delete(id)}
   for(const id of vis){if(plPP.has(id))continue;const p=document.createElement("section");p.className="noticeBox bonus";
    p.innerHTML="<h3></h3><p>不填也能照常下單。特典以官方實際採購及到卡為準，不保證指定成員。</p><div data-ranks></div><label><input type=checkbox data-repeat> 接受重複成員卡</label><br><label><input type=checkbox data-confirm> 我了解排卡規則</label>";
    if(id==="PLAVE-LOWKEY-WVS-261130"){const msg=document.createElement("p");msg.textContent="同一位客人在本團符合資格的商品金額可跨 Weverse 官單累計，滿 ₩250,000 列入整套優先。官方贈卡逐筆官單計算；須有 5 張分配資格且實到五款齊全，PL 才優先配一整套，不保證成套。";p.querySelector("[data-ranks]").before(msg);}
    p.querySelector("h3").textContent=(plPG.get(id+":title")||"此團")+"｜排卡志願（選填）";
    const custom=plPG.get(id+":choices")||[], choices=custom.length?custom:["藝俊","諾亞","斑比","銀虎","河玟"];const gallery=plAikatsuRankGallery(id,custom)||plHotaruRankGallery(id,custom);if(gallery)p.querySelector("[data-ranks]").before(gallery);if(custom.length){p.querySelector("p").textContent="志願並非指定或保留。特典款式及張數只依官方實際配發，不填也能下單。";p.querySelector("[data-repeat]").parentElement.lastChild.textContent=" 接受同款重複";}for(let i=1;i<=choices.length;i++){const l=document.createElement("label"),v=document.createElement("select");l.className="field";l.textContent="第 "+i+" 志願";v.add(new Option(custom.length?"請選擇款式":"請選擇成員",""));for(const m of choices)v.add(new Option(m,m));l.append(v);p.querySelector("[data-ranks]").append(l)}a.before(p);plPP.set(id,p);
   }
  }
  function plDraft(id){const p=plPP.get(id);if(!p||p.hidden||plPG.get(id)!==true)return null;const members=[...p.querySelectorAll("select")].map(x=>x.value),allow_repeat=p.querySelector("[data-repeat]").checked,confirmed=p.querySelector("[data-confirm]").checked;if(!members.some(Boolean)&&!allow_repeat&&!confirmed)return null;const custom=plPG.get(id+":choices")||[];if(custom.length){const selected=members.filter(Boolean);if(!confirmed||!selected.length||members.slice(0,selected.length).some(x=>!x)||new Set(selected).size!==selected.length||!selected.every(x=>custom.includes(x)))throw Error("請依序選擇不重複的款式，並確認排卡規則");return{mode:"custom",members:selected,allow_repeat,confirmed,prefer_full_set:false};}if(!confirmed||members.some(x=>!x)||new Set(members).size!==5)throw Error("請選五位不重複的排卡志願並確認規則，或全部留空");return{members,allow_repeat,confirmed,prefer_full_set:id==="PLAVE-LOWKEY-WVS-261130"}}
  document.addEventListener("DOMContentLoaded",()=>{const target=document.getElementById("cartLines");if(target)new MutationObserver(plRefresh).observe(target,{childList:true,subtree:true});plRefresh()});
 
 const go=(path,fragment)=>{location.assign(base+path+(fragment||''));return Promise.reject(Error('請在安全入口確認內容並驗證Email，尚未送出訂單。'));};
 window.plGithubRpc=async(name,args=[])=>{
  if(name==='plGetShoppingGuide')return{ok:true,html:"<p class=\"guideRuleLead\">請依商品頁的團次規則及當次付款通知辦理。訂購／委託人須年滿 18 歲。</p><details class=\"guideDetail\" open><summary><span>01</span> 訂購申請與一般預購</summary><div><p>在購物袋核對商品、規格與數量，填寫申請資料並完成 Email 驗證。一般預購由 PL 確認可承接後提供一補通知，核對入帳後依團次安排採購。</p></div></details><details class=\"guideDetail\" open><summary><span>02</span> 限量搶購與候補</summary><div><p>標示先搶後收的團次，申請時不用付款。正式名額額滿後列入候補。以官方實際買到的品項及數量通知第一階段付款，未購得的品項不收商品款。</p></div></details><details class=\"guideDetail\" open><summary><span>03</span> 付款與核帳</summary><div><p>依當次通知提供的收款資料付款。目前可使用銀行匯款、台灣 Pay（合庫 TWQR）或中信無卡存款，依通知所列方式辦理。付款後請回網站回報，PL 核對實際入帳後更新狀態。</p></div></details><details class=\"guideDetail\" open><summary><span>04</span> 運費與二補</summary><div><p>一補為已確認的商品款。合併官單的海外境內運費按同筆官方訂單實際購入件數分攤；若選擇獨立官單，該筆日本境內運費由申請人負擔，不另外分攤合併官單的境內運費。國際運費按商品份數分攤，包材、實際稅費及台灣配送依當次規則結算。二補以實際費用為準。賣貨便 NT$38，交貨便 NT$60（到付），其他配送依通知。</p></div></details><details class=\"guideDetail\"><summary><span>05</span> 代下單、代付與轉運</summary><div><p>日本網站代下單同站同次結帳 NT$100。銀行振込、超商代付、代收轉運及韓國代付，請先提供通路、金額或期限等必要資料，待 PL 確認可承接與報價後再辦理。</p></div></details><details class=\"guideDetail\"><summary><span>06</span> 限購、特典與出貨</summary><div><p>商品庫存、限購、特典與官方出貨依實際結果。海外入庫、國際運送與台灣配送會依訂單進度更新。若遇缺貨、砍單或規格變動，PL 會聯絡確認後續。</p></div></details><details class=\"guideDetail\"><summary><span>07</span> 查單與申請撤回</summary><div><p>使用下單 Email 驗證後，可在網站查看帳款、期限、付款回報與出貨進度。付款通知前可聯絡 PL 申請撤回，後續依團次通知和實際採購進度處理。</p></div></details>"};
  if(['plStoreBootstrap','plStoreLoadEnhancements'].includes(name)){const workRead=fetch(base+'/api/operations/catalog',{cache:'no-store',signal:AbortSignal.timeout(1250)}).then(r=>r.ok?r.json():null).catch(()=>null);const r=await fetch(base+'/api/operations/legacy-catalog',{cache:'no-store'});if(!r.ok)throw Error('目前無法核對商品，請稍後重試。');const d=await r.json();plPG.clear();bonusCampaigns.clear();bonusProducts.clear();for(const g of d.campaigns||[])if(g.officialBonus?.enabled)bonusCampaigns.set(String(g.id),{title:g.title||g.name||"",settings:g.officialBonus,preorderEndsAt:g.officialPreorderEndsAt});for(const p of d.products||[])bonusProducts.set(String(p.id),p);bonusCatalogLoaded=true;for(const g of d.campaigns||[])if(typeof g.benefit_preferences_open==="boolean"){plPG.set(g.id,g.benefit_preferences_open);plPG.set(g.id+":title",g.title||g.name||"");plPG.set(g.id+":choices",Array.isArray(g.benefit_preference_options)?g.benefit_preference_options:[]);}queueMicrotask(plRefresh);const initial=typeof INITIAL_STORE_DATA==='object'?INITIAL_STORE_DATA:{};let managedNews=[];try{const nr=await fetch(base+'/api/operations/japan-news',{cache:'no-store'});if(nr.ok){const nd=await nr.json();managedNews=Array.isArray(nd.items)?nd.items:[];}}catch{}const existing=Array.isArray(initial.news)?initial.news:[];const seen=new Set(managedNews.map(x=>String(x.sourceUrl||x.title||'')));const news=[...managedNews,...existing.filter(x=>!seen.has(String(x.sourceUrl||x.title||'')))];const workRows=(await workRead)?.products;const frierenSizes=new Map((Array.isArray(workRows)?workRows:[]).filter(x=>/^catalog:BIBISAMA-FRIEREN-ULT-SPLIT-261216-0[1-8]$/.test(x?.id||'')&&Array.isArray(x.size_options)&&x.size_options.length&&x.size_options.every(v=>['S','M','L','XL','2XL'].includes(v))).map(x=>[x.id,x.size_options]));const ip=new Map((Array.isArray(workRows)?workRows:[]).filter(x=>typeof x?.id==='string'&&x.id&&Object.hasOwn(x,'work_title')&&(x.work_title===null||typeof x.work_title==='string')).map(x=>[x.id,x.work_title]));return{...d,products:(Array.isArray(d.products)?d.products:[]).map(p=>({...p,...(ip.has(p.id)?{work_title:ip.get(p.id)}:{}),...(frierenSizes.has(p.id)?{frierenSizeOptions:frierenSizes.get(p.id)}:{})})),news,siteSettings:{...(initial.siteSettings||{}),...d.siteSettings}};}
  if(name==='plStoreSubmitOrder')throw Error('請在本頁購物袋填寫申請資料並送出。');
  if(['plStoreSubmitWish','plStoreSubmitDirectOrderInquiry'].includes(name)){const d=args[0]||{},k={direct_order:'ordering',cvs_payment:'payment',forwarding:'forwarding'};return go('/services','#request='+encodeURIComponent(JSON.stringify({kind:k[d.serviceType]||'proxy',product_url:d.urls||d.url||'',description:d.variant||'',quantity:d.quantity||1})));}
  if(/Lookup|Otp|PaymentReport/.test(name))return go('/account');
  if(['plStorePreviewWish','plStoreListPublicSplitGroups'].includes(name)&&typeof old==='function')return old(name,args);
  throw Error('此操作已移至新的安全入口，請使用正式商店或Email查單。');
 };
 document.addEventListener('DOMContentLoaded',()=>{if(typeof retryStoreLoad==='function')retryStoreLoad();
  for(const a of document.querySelectorAll('a[href$="#lookup"]'))a.href=base+'/account';
  const checkout=document.getElementById('checkout');
  if(checkout){
   const el=id=>document.getElementById(id),value=id=>String(el(id)?.value||'').trim();
   let token='',verifiedEmail='',busy=false,requestedEmail='';
   const qa=base==='https://pl3-ready-qa.petitelueur-pl.workers.dev'&&base===location.origin&&document.querySelector?.('meta[name="pl3-ready-qa-login"]')?.content==='1';
   const qaBuyers=['pl3-qa-buyer1@example.invalid','pl3-qa-buyer2@example.invalid'];
   const send=document.createElement('button');send.type='button';send.className='softbtn';send.textContent='寄送 Email 驗證碼';
   const auth=document.createElement('div');auth.className='field';auth.innerHTML='<label for="plInlineOtp">Email 六位數驗證碼</label><input id="plInlineOtp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="在本頁完成驗證，不需重新選商品"><small id="plInlineAuthStatus" class="meta" role="status"></small>';auth.append(send);
   el('customerEmail').closest('.field').after(auth);
   let qaSecret=null;
   if(qa){
    const label=document.createElement('label');label.textContent='QA 專用授權密鑰（僅本次請碼）';qaSecret=document.createElement('input');qaSecret.type='password';qaSecret.autocomplete='off';qaSecret.minLength=32;qaSecret.setAttribute('aria-label','QA 專用授權密鑰');label.append(qaSecret);auth.prepend(label);
    el('customerEmail').value=qaBuyers[0];send.textContent='取得 QA 驗證碼';
   }
   const note=document.createElement('p');note.textContent='填寫申請資料，在本頁完成 Email 驗證後直接送出；商品與選填的採購方式、排卡志願會一併保存。';checkout.prepend(note);
   const btn=el('submitOrderBtn');btn.textContent='驗證並送出訂購申請 →';
   const overlay=el('cartOverlay'),feedback=el('submitMsg');
   feedback?.setAttribute('role','status');
   let lockedElements=[];
   function setCheckoutLocked(locked){
    checkoutSubmitting=locked;
    if(!locked){
     for(const node of lockedElements.reverse())node.inert=false;
     lockedElements=[];
     overlay?.removeAttribute('aria-busy');
     refreshOfficialBonus();
     return;
    }
    const drawerBody=checkout.parentElement, drawerHead=overlay?.querySelector('.drawerHead');
    const nodes=[drawerHead,...(drawerBody?.children||[]),...checkout.children];
    lockedElements=nodes.filter(node=>node&&node!==checkout&&node!==feedback&&node!==btn&&!node.inert);
    for(const node of lockedElements)node.inert=true;
    overlay?.setAttribute('aria-busy','true');
   }
   const originalClose=window.closeCart;
   if(typeof originalClose==='function')window.closeCart=function(){
    if(busy)return;
    return originalClose.apply(this,arguments);
   };
   const show=(text,kind='warn')=>{if(typeof msg==='function')msg('submitMsg',text,kind);};
   const request=async(path,body,bearer='',qaKey='')=>{if(qaKey&&(!qa||path!=='/api/auth/request-code'))throw Error('QA 請求不符合隔離條件');const same=base===location.origin;const r=await fetch(base+path,{method:body===undefined?'GET':'POST',credentials:same?'same-origin':'omit',...(qaKey?{redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'}:{}),headers:{...(body===undefined?{}:{'Content-Type':'application/json',...(same?{'X-PL3-Admin-Action':'1'}:{})}),...(bearer?{Authorization:'Bearer '+bearer}:{}),...(qaKey?{'X-PL3-QA-OTP-Secret':qaKey}:{})},body:body===undefined?undefined:JSON.stringify(body)});const d=await r.json();if(!r.ok||d.ok===false){if(r.status===401&&bearer){token='';verifiedEmail='';}throw Error(d.error||d.message||'目前無法完成，請稍後重試。');}return d;};
   const email=()=>{const e=value('customerEmail').toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e))throw Error('請確認 Email 格式');if(qa&&!qaBuyers.includes(e))throw Error('QA 客人請使用 pl3-qa-buyer1 或 pl3-qa-buyer2@example.invalid');return e;};
   el('customerEmail').addEventListener('input',()=>{document.getElementById('plDirectPayment')?.remove();token='';verifiedEmail='';requestedEmail='';el('plInlineOtp').value='';el('plInlineAuthStatus').textContent='';});
   send.onclick=async()=>{if(busy||send.disabled)return;try{const e=email();send.disabled=true;if(qa){const secret=qaSecret.value;qaSecret.value='';if(secret.length<32)throw Error('請輸入 QA 專用授權密鑰');const d=await request('/api/auth/request-code',{email:e},'',secret);if(!/^\d{6}$/.test(String(d.verification_code||'')))throw Error('QA 請碼回應無效');if(email()!==e)throw Error('測試身分已變更，請重新請碼');el('plInlineOtp').value=String(d.verification_code);el('plInlineAuthStatus').textContent='QA 驗證碼已填入；不寄信。請確認訂購資料後送出。';send.textContent='重新取得 QA 驗證碼';}else{await request('/api/auth/request-code',{email:e});el('plInlineAuthStatus').textContent='驗證碼已寄出，請在下方填寫申請資料，輸入驗證碼後送出。';send.textContent='重新寄送驗證碼';}requestedEmail=e;}catch(e){show(e.message);}finally{send.disabled=false;}};
   const attemptKey=async payload=>{const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload))))).map(x=>x.toString(16).padStart(2,'0')).join('');let attempts=[];try{attempts=JSON.parse(sessionStorage.getItem('pl3-inline-attempts-v1')||'[]');}catch{}const found=attempts.find(x=>x.digest===digest);if(found)return found.key;const key=crypto.randomUUID();attempts.push({digest,key});try{sessionStorage.setItem('pl3-inline-attempts-v1',JSON.stringify(attempts.slice(-50)));}catch{}return key;};
   window.submitOrder=async()=>{
    if(busy)return;const completed=[];const receipts=[];
    try{
     if(typeof cart==='undefined'||!cart.length)throw Error('購物袋目前沒有商品');
     if(typeof plCatalogVerified!=='undefined'&&!plCatalogVerified)throw Error('商品仍在核對最新資料，請稍等後再送出。');
     const e=email(),name=value('customerName'),contact=value('customerContact'),delivery=value('deliveryMethod');
     if(!name)throw Error('請填寫訂購人本名');if(!contact)throw Error('請填寫社群帳號或手機');if(!delivery)throw Error('請選擇希望收貨方式');
     if(!el('ageConfirmed').checked||!el('termsAccepted').checked||!el('noAbandonConfirmed').checked)throw Error('請確認成年、購物須知與訂購約定');
     const preference=plPG.get(star)!==false&&window.plStarBonusDraft?window.plStarBonusDraft():null;
     const bundleError=plBundleCartIssue();if(bundleError)throw Error(bundleError);const groups=new Map();for(const line of cart){const p=typeof productById==='function'?productById(line.productId):null;if(!p?.campaignCode)throw Error('部分商品團次尚未核實，請重新整理後確認');if(!groups.has(p.campaignCode))groups.set(p.campaignCode,[]);const sized=typeof plFrierenSized==='function'&&plFrierenSized(p);const size=line.selections?.['尺寸'];if(sized&&(!Array.isArray(p.frierenSizeOptions)||!p.frierenSizeOptions.includes(size)))throw Error('請返回選擇官方可認領尺寸');groups.get(p.campaignCode).push({product_id:line.productId,quantity:line.quantity,...(Array.isArray(p.quantity_price_tiers)&&p.quantity_price_tiers.length?{expected_unit_price_twd:plTierPrice(p,currentInCart(line.productId))}:{}),...(sized?{size}:{})});}
     if(groups.has('PL-READY-TAIWAN')&&delivery==='黑貓宅急便－抵台後併入第二次付款')throw Error('台灣現貨沒有二補，請選賣貨便、交貨便或黑貓運費到付。');
     const orderFees=new Map();
     for(const line of cart){const p=productById(line.productId),fee=p?.orderFeeTwd??0;if(!Number.isSafeInteger(fee)||fee<0)throw Error('代購費尚未核實');if(orderFees.has(p.campaignCode)&&orderFees.get(p.campaignCode)!==fee)throw Error('同團代購費不一致，請重新整理');orderFees.set(p.campaignCode,fee);}
     const firstTotal=cart.reduce((s,line)=>s+plCartLinePrice(line)*Number(line.quantity||0),0)+[...orderFees.values()].reduce((n,v)=>n+v,0);
     if(firstTotal>22000)throw Error('超過單筆上限（含代購費），請拆單。');
     const prefs=new Map([...groups.keys()].map(id=>[id,id===star?preference:plDraft(id)]));
     const purchaseOptions=officialBonusPayload();
     busy=true;btn.disabled=true;send.disabled=true;btn.textContent='正在驗證與送出…';setCheckoutLocked(true);show('正在送出原本的申請，請稍候。');
     if(!token||verifiedEmail!==e){let restored=false;if(base===location.origin){try{const session=await request('/api/auth/session');restored=session.email?.toLowerCase()===e;}catch{}}
      if(!restored){if(requestedEmail!==e||!/^\d{6}$/.test(value('plInlineOtp')))throw Error('請先寄送並填寫這個 Email 的六位數驗證碼');const verified=await request('/api/auth/verify-code',{email:e,code:value('plInlineOtp')});token=verified.token;}verifiedEmail=e;
     }
     // A single authoritative request for all selected groups, including carts whose cached products looked ordinary.
     const payload={name,...purchaseOptions,groups:[...groups].map(([group_id,items])=>({group_id,items,...(orderFees.get(group_id)?{expected_order_fee_twd:orderFees.get(group_id)}:{}),...(prefs.get(group_id)?{benefit_preference:prefs.get(group_id)}:{})})),adult_confirmed:true,terms_confirmed:true,no_abandon_confirmed:true,contact,delivery_method:delivery};
     const key=await attemptKey({email:e,...payload});
     const r=await request('/api/operations/checkout-batch-review',{key,...payload},token);
     const result=r.result,ids=result?.order_ids;
     if((purchaseOptions.purchaseOptions&&result?.status!=='review_pending')||!['review_pending','submitted'].includes(result?.status)||!Array.isArray(ids)||ids.length!==groups.size||ids.some(id=>typeof id!=='string'||!id)
       ||(result.status==='submitted'&&(!Array.isArray(result.receipts)||result.receipts.length!==ids.length||result.receipts.some(receipt=>!ids.includes(receipt?.order_id)||!groups.has(receipt?.group_id)))))throw Error('未能確認整筆購物車已送出。請保留購物車並聯繫 PL，勿先付款。');
     completed.push(...ids);
     if(result.status==='submitted')receipts.push(...result.receipts);
     cart=[];independentChoices.clear();saveIndependentChoices();if(typeof saveCart==='function')saveCart();
     try{const attempts=JSON.parse(sessionStorage.getItem('pl3-inline-attempts-v1')||'[]');sessionStorage.setItem('pl3-inline-attempts-v1',JSON.stringify(attempts.filter(x=>x.key!==key)));}catch{}
     if(result.status==='review_pending'){
      if(typeof renderCart==='function')renderCart();if(typeof renderProducts==='function')renderProducts();
      checkout.classList.remove('hidden');btn.hidden=true;el('plDirectPayment')?.remove();overlay.dataset.plResult='review';overlay.querySelector('.drawer')?.scrollTo(0,0);
      show('整筆申請已送出，等待人工審核。申請編號：'+(result.application_id||ids.join('、'))+'。'+(purchaseOptions.purchaseOptions?'獨立官單需求已登記，不保證取得特典。':'')+'收到付款通知前請勿付款。','ok');
      return;
     }
     if(typeof renderCart==='function')renderCart();if(typeof renderProducts==='function')renderProducts();
     checkout.classList.remove('hidden');btn.hidden=true;overlay.dataset.plResult='submitted';overlay.querySelector('.drawer')?.scrollTo(0,0);
     const hasDirectPayment=receipts.some(r=>r.direct_payment&&r.status!=='waitlisted');
     const notices=['訂購申請已送出！編號：'+completed.join('、')+'。'];
     if(receipts.some(r=>r.status==='waitlisted'))notices.push('候補訂單尚未取得採購名額，請等候後續通知，暫無須付款。');
     if(receipts.some(r=>r.group_id==='WEVERSE-PLAVE-STARTRACE-261106'&&r.status!=='waitlisted'))notices.push('一販未買到的品項將保留至官方二販（如有）；成功購得後才通知第一階段付款，運費於二補結算。兩販未得或無二販則另公告處理時間。');
     if(receipts.some(r=>r.group_id==='PL-READY-TAIWAN'))notices.push('台灣現貨已保留，待主購確認付款；國際運費已含於售價。賣貨便運費併入一次付款，到付運費由物流端收取，不另收二補。');
     if(receipts.some(r=>['PL-READY-JAPAN','PL-READY-PREORDER'].includes(r.group_id)))notices.push('已購入商品認領申請已保留，待主購核對後通知付款，後續運費二補另計。');
     if(receipts.some(r=>!r.direct_payment&&r.status!=='waitlisted'&&r.group_id!=='WEVERSE-PLAVE-STARTRACE-261106'&&!r.group_id.startsWith('PL-READY-')))notices.push('一般預購將於結單後提供第一階段付款通知，運費另於二補核算。');
     document.getElementById('plDirectPayment')?.remove();
     if(hasDirectPayment){
      notices.push('請到「我的訂單」選擇付款方式，查看一補金額、期限及收款資料，付款後請回報。');
      const payment=document.createElement('section');payment.id='plDirectPayment';checkout.append(payment);
      const paymentLink=document.createElement('a');paymentLink.href=base+'/account';paymentLink.className='legacyPrimary';paymentLink.textContent='前往我的訂單查看付款資料與回報 →';payment.append(paymentLink);
     }
     show(notices.join(''),'ok');
    }catch(e){if(completed.length){if(typeof renderCart==='function')renderCart();checkout.classList.remove('hidden');}show((completed.length?'已保存 '+completed.join('、')+'；其他商品尚未送出：':'')+e.message);}
    finally{busy=false;setCheckoutLocked(false);btn.disabled=false;send.disabled=false;btn.textContent='驗證並送出訂購申請 →';}
   };
   const originalRender=window.renderCart;if(typeof originalRender==='function')window.renderCart=function(){const r=originalRender.apply(this,arguments);if(typeof cart!=='undefined'&&cart.length)btn.hidden=false;return r;};
  }
  const lookup=document.getElementById('lookup');if(lookup){for(const el of lookup.children)if(!['H2'].includes(el.tagName)){el.hidden=true;el.style.setProperty('display','none','important');};const link=document.createElement('a');link.href=base+'/account';link.className='legacyPrimary';link.textContent='前往Email安全查單 →';lookup.append(link);}
  const oldOpen=window.plOpenQuickService;window.plOpenQuickService=type=>{if(type==='progress'||type==='anonymous')return oldOpen(type);const kind={proxy_purchase:'proxy',direct_order:'ordering',cvs_payment:'payment',forwarding:'forwarding'}[type];if(kind)location.assign(base+'/services#request='+encodeURIComponent(JSON.stringify({kind})));};const link=document.getElementById('plOwnerMobileShortcut');if(link)link.href=base+'/admin-operations';});
})();
