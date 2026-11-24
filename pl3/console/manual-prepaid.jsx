import React,{useState}from'react';
const template={order_id:'',email:'',customer_name:'',source_order_url:'',source_revision:'',purchase_id:'',shop:'',official_order:'',expected_original_amount:0,expected_purchase_items:0,expected_official_quantity:0,official_manifest:{japan_shipping_jpy:0,items:[]},items:[],existing_line_mappings:[],customer_japan_shipping_jpy:0,receipt:{kind:'bank_confirmed',amount_twd:0,bank_last5:'',received_at:'',transaction_id:'',evidence:''},evidence:'',purchase_evidence:''};
export function ManualPrepaidPanel({api,refresh}){
 const [raw,R]=useState(''),[preview,P]=useState(null),[busy,B]=useState(false),[msg,M]=useState(''),[uncertain,U]=useState(false),[confirmed,C]=useState(false),[saved,S]=useState(null);
 function edit(v){R(v);P(null);C(false);M('');S(null)}
 async function inspect(){
  B(true);M('');P(null);C(false);S(null);
  try{
   const input=JSON.parse(raw);
   if(!input||Array.isArray(input)||typeof input!=='object')throw Error('請輸入單筆 JSON 物件');
   const command={...input,type:'manual_prepaid_backfill',confirmed:true};
   const key='prepaid:'+crypto.randomUUID();
   const r=await api('/api/admin/ops/manual-prepaid-preview',{key,command});
   if(!r.preview||!Number.isInteger(r.version)||r.result?.order_id!==command.order_id||r.result?.notices_created!==0||r.result?.notices_sent!==0||r.result?.card_charge_added_twd!==0||r.result?.official_orders_placed!==0)throw Error('預覽結果不符，禁止提交');
   P({key,command,version:r.version,result:r.result});
  }catch(e){M('預覽未通過：'+e.message)}finally{B(false)}
 }
 async function submit(){
  if(!preview||!confirmed||busy||uncertain||saved)return;
  if(!window.confirm('確認已查核原始銀行及官方採購證據，只回填這筆預收，不新增刷卡、採購或寄信？'))return;
  B(true);M('');
  try{
   const r=await api('/api/admin/ops/command',{key:preview.key,version:preview.version,command:preview.command});
   if(r.result?.order_id!==preview.result.order_id||r.result?.receipt_id!==preview.result.receipt_id||r.result?.deposit_twd!==preview.result.deposit_twd||r.result?.notices_created!==0||r.result?.notices_sent!==0||r.result?.card_charge_added_twd!==0||r.result?.official_orders_placed!==0)throw Error('回應資料不符，請先查核是否已儲存');
   S(r);P(null);C(false);M('回填已提交，請核對客單、預收與採購分配，並另行驗收同步。');
   try{await refresh()}catch(e){M('已收到成功回應，但工作台重新讀取失敗；請重新整理查核，勿再提交。')}
  }catch(e){
   if(e.status===428){M('請完成主購 Email 二次驗證，再沿用此預覽提交。')}
   else if(e.status===409||e.status===423){P(null);C(false);M('操作未通過：'+e.message+'。請查核現有紀錄並重新預覽。')}
   else{U(true);M('提交結果不明：'+e.message+'。請先核對正式客單與收款，不要重送。')}
  }finally{B(false)}
 }
 return <section className="panel"><h2>人工已購預收款／實報實銷回填</h2><p>限已存在的外部官方採購與真實銀行預收。以正式帳本即時查重、原子回填；不代購、不新增刷卡支出、不寄信。商品台幣最終價維持未定。</p>
 <p className="note">請貼上已核對的單筆 JSON 資料。歷史採購缺失時必須提供 historical_import 及完整主購自購明細；既有採購須使用正式採購 ID 與既有分配。</p>
 <button className="secondary" disabled={busy||uncertain||!!saved} onClick={()=>edit(JSON.stringify(template,null,2))}>載入空白欄位範本</button>
 <label>單筆預收回填資料（JSON）<textarea rows={12} value={raw} disabled={busy||uncertain||!!saved} onChange={e=>edit(e.target.value)}/></label>
 <button className="secondary" disabled={!raw.trim()||busy||uncertain||!!saved} onClick={inspect}>唯讀預覽及查重</button>
 {preview&&<div className="note"><p>已通過正式帳本預覽，來源版本 {preview.version}。尚未寫入。</p><p>客單：{preview.result.order_id}</p><p>既有採購：{preview.result.purchase_id}；{preview.result.historical_purchase_reference_created?'將建立歷史證據參照':'沿用正式採購'}</p><p>客訂 {preview.result.allocated_quantity} 件；原幣整單 ¥{preview.result.official_purchase_original_amount}；預收 NT${preview.result.deposit_twd}；最終商品價待確認。</p><p>新增刷卡 NT$0；新增官方訂單 0；新增通知 0。</p><label><input type="checkbox" checked={confirmed} disabled={busy||uncertain} onChange={e=>C(e.target.checked)}/>已核實銀行、客戶、品項歸屬、來源證據及現有紀錄，確認只回填此筆</label><button disabled={!confirmed||busy||uncertain} onClick={submit}>確認原子回填（不寄信）</button></div>}
 {msg&&<p role="status">{msg}</p>}{saved&&<p>正式回應版本 {saved.version}；收款 ID {saved.result.receipt_id}；預收帳款 {saved.result.deposit_invoice_id}。三方同步需另外回讀。</p>}
 </section>
}
