// Owner-only historical prepaid allocation. Never invents a goods price or a second card charge.
// Called only through the authenticated operations command endpoint; the store commits atomically.
const conflict = message => { throw Object.assign(new Error(message), {status:409}); };
const ensure = (condition,message) => {if(!condition) conflict(message);};
const positive = v => Number.isSafeInteger(v) && v > 0;
const wellFormedEmail = v => typeof v==='string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const proof = v => typeof v==='string' && v.trim().length>=20 && v.length<=2000;
const itemKey = x => String(x.official_line_key||'');
const internalGroup = 'manual-owner-prepaid';
const exactDate = v => typeof v==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));

export function ownerPrepaidBackfill(s,c,{now,id}){
 ensure(c.confirmed===true && proof(c.evidence) && proof(c.purchase_evidence) && proof(c.receipt?.evidence),'須經主購確認並保存官方訂單與銀行原始證據');
 ensure(/^MANUAL-[A-Z0-9-]{6,100}$/.test(c.order_id||''),'人工客單編號不合法');
 const e=String(c.email||'').trim().toLowerCase();
 ensure(wellFormedEmail(e) && typeof c.customer_name==='string' && c.customer_name.trim().length>0,'客人Email或稱呼無效');
 ensure(typeof c.source_order_url==='string' && /^https:\/\/app\.notion\.com\/p\/[0-9a-f]{32}(?:[/?#]|$)/i.test(c.source_order_url),'須關聯既有 Notion 人工客單');
 ensure(exactDate(c.source_revision),'缺少已核對之 Notion 來源版本');
 ensure(!s.orders.some(o=>o.id===c.order_id || o.source_url===c.source_order_url || (o.source_purchase_id===c.purchase_id && o.email?.toLowerCase()===e)),'此客單／來源或官方採購客訂已存在，禁止重複回填');
 let p=s.purchases.find(x=>x.id===c.purchase_id);
 const normalizeShop=x=>String(x||'').trim().toLowerCase();
 const normalizeOfficial=x=>String(x||'').trim().replace(/^#\s*/,'').toUpperCase();
 const matchingPurchases=s.purchases.filter(x=>normalizeShop(x.shop)===normalizeShop(c.shop) && normalizeOfficial(x.official_order)===normalizeOfficial(c.official_order));
 ensure(matchingPurchases.length<=1 && (!matchingPurchases.length || matchingPurchases[0]===p),'同一官方採購在正式帳本已有其他紀錄，先停止查重');
 const historicalMissing=!p;
 ensure(positive(c.expected_original_amount),'必須核對官方採購原幣總額');
 if(historicalMissing){
  // This is a D1 *evidence-only mirror* of an official order already placed externally.
  // It must never place an order, recognize an additional card payment, or create a sales price.
  const h=c.historical_import;
  ensure(h?.confirmed===true && h.no_new_card_spend===true && proof(h.evidence) &&
    typeof h.original_purchase_url==='string' && /^https:\/\/app\.notion\.com\/p\/[0-9a-f]{32}(?:[/?#]|$)/i.test(h.original_purchase_url) &&
    /^HISTORICAL-[A-Z0-9-]{8,120}$/.test(c.purchase_id||'') &&
    /^\d{4}-\d{2}-\d{2}$/.test(h.official_order_date||'') &&
    Date.parse(h.official_order_date)<=Date.parse(now),'缺少既有官方訂單的來源證據或禁止新增刷卡的確認');
  ensure(matchingPurchases.length===0 && c.expected_purchase_items===0,'正式帳本已有同單採購或未正確核對零筆分配');
 }else{
  ensure(!c.historical_import && p.official_order===c.official_order && p.shop===c.shop && p.currency==='JPY','指定採購與正式帳本不符，禁止改用歷史回填');
  ensure(p.original_amount===c.expected_original_amount,'官方採購原幣金額已變動，請重新核對');
  ensure(Array.isArray(p.items) && Number.isSafeInteger(c.expected_purchase_items) && p.items.length===c.expected_purchase_items,'官方採購分配資料已變更，請重新整理');
 }
 const manifest=c.official_manifest;
 ensure(manifest && Array.isArray(manifest.items) && manifest.items.length>0 && manifest.items.length<=100 && Number.isSafeInteger(manifest.japan_shipping_jpy) && manifest.japan_shipping_jpy>=0,'缺少完整官方採購六件明細及日本境內運費');
 const knownKeys=new Set(); let manifestUnits=0,manifestGoods=0;
 for(const x of manifest.items){
  ensure(itemKey(x) && itemKey(x).length<=150 && !knownKeys.has(itemKey(x)) && typeof x.name==='string' && x.name.trim() && positive(x.quantity) && positive(x.unit_price_jpy),'官方明細需含不重複之商品識別、數量與日幣單價');
  knownKeys.add(itemKey(x));manifestUnits+=x.quantity;manifestGoods+=x.quantity*x.unit_price_jpy;
 }
 ensure(manifestGoods+manifest.japan_shipping_jpy===c.expected_original_amount,'完整官方明細與既有日圓採購總額不符');
 ensure(Number.isSafeInteger(c.expected_official_quantity) && manifestUnits===c.expected_official_quantity,'官方總件數不符');
 ensure(Array.isArray(c.items) && c.items.length>=1 && c.items.length<=50,'客訂商品不得空白');
 const requestedKeys=new Set(),items=[];let requestedUnits=0,requestedJpy=0;
 for(const [i,x] of c.items.entries()){
  const line=manifest.items.find(z=>itemKey(z)===itemKey(x));
  ensure(line && !requestedKeys.has(itemKey(x)) && x.quantity===line.quantity && x.name===line.name && x.unit_price_jpy===line.unit_price_jpy,'客訂品項必須逐項吻合官方原始明細且不得重複');
  ensure(typeof x.sku==='string' && x.sku.trim().length>0,'需提供可追蹤之內部品項識別碼');
  requestedKeys.add(itemKey(x));requestedUnits+=x.quantity;requestedJpy+=x.quantity*x.unit_price_jpy;
  items.push({id:c.order_id+':'+(i+1),name:x.name,sku:x.sku,variant:String(x.variant||''),quantity:x.quantity,unit_price_twd:null,unit_price_jpy:x.unit_price_jpy,purchased:x.quantity,overseas:0,transit:0,taiwan:0,shipped:0,delivered:0,shipping_units:null,shipping_units_confirmed:false,fulfillment_kind:'physical',hold:null,official_line_key:itemKey(x)});
 }
 if(historicalMissing){
  const h=c.historical_import;
  const ownerLines=manifest.items.filter(x=>!requestedKeys.has(itemKey(x)));
  ensure(Array.isArray(h.owner_self_items) && h.owner_self_items.length===ownerLines.length &&
   ownerLines.every(line=>h.owner_self_items.some(x=>itemKey(x)===itemKey(line) &&
      x.name===line.name && x.quantity===line.quantity && x.unit_price_jpy===line.unit_price_jpy)),
   '原官方採購的主購自購品項尚未完整核對，禁止建立歷史鏡像');
  ensure(ownerLines.length>0 && ownerLines.reduce((n,x)=>n+x.quantity,0)+requestedUnits===manifestUnits,
   '客訂與主購自購件數不等於官方完整採購');
  p={id:c.purchase_id,shop:c.shop,official_order:c.official_order,currency:'JPY',
   original_amount:c.expected_original_amount,actual_twd:null,budget_mode:'historical_evidence_only',
   card_budget_impact_twd:0,purchased_at:h.official_order_date,items:[],
   official_manifest:manifest,owner_self_items:ownerLines.map(x=>({...x})),
   historical_import:{at:now,original_purchase_url:h.original_purchase_url,
    evidence:h.evidence,official_order_date:h.official_order_date,
    cash_expense_created:false,official_order_placed:false,notion_expense_already_recorded:true,
    requires_final_twd_card_cost:true},
   allocation_history:[],evidence:c.purchase_evidence,created_at:now};
  s.purchases.push(p);
 }
 ensure(p.items.every(x=>positive(x.quantity)),'既有官方採購分配數量異常，須人工修復');
 // Older allocations lack official-line keys. Require an explicit exact mapping before
 // touching them; otherwise an untagged line could silently be assigned twice.
 const mappings=c.existing_line_mappings||[];
 ensure(Array.isArray(mappings) && mappings.length===p.items.filter(x=>!itemKey(x)).length,
  '既有採購的未標記品項必須逐筆核定官方商品行，不能推測剩餘庫存');
 const assignedUnits=new Map();
 for(const prior of p.items){
  let key=itemKey(prior);
  if(!key){
   const candidates=mappings.filter(m=>m.order_id===prior.order_id && m.item_id===prior.item_id && m.quantity===prior.quantity);
   ensure(candidates.length===1,'未標記原有採購品項無法唯一對應官方明細');
   key=itemKey(candidates[0]);prior.official_line_key=key;
  }
  const source=manifest.items.find(x=>itemKey(x)===key);
  ensure(source,'原有採購品項未對應本次核對的官方明細');
  assignedUnits.set(key,(assignedUnits.get(key)||0)+prior.quantity);
  ensure(assignedUnits.get(key)<=source.quantity,'原採購商品行已超過官方數量');
 }
 ensure([...requestedKeys].every(key=>(assignedUnits.get(key)||0)===0) &&
        !(p.manual_prepaid_backfills||[]).some(x=>x.order_id===c.order_id),'官方商品行已有歸屬，禁止重複分配');
 const already=p.items.reduce((sum,x)=>sum+x.quantity,0);
 ensure(already+requestedUnits<=manifestUnits,'既有官方採購已無足夠未分配件數，禁止超額分配');
 ensure(Number.isSafeInteger(c.customer_japan_shipping_jpy) && c.customer_japan_shipping_jpy>=0 && c.customer_japan_shipping_jpy<=manifest.japan_shipping_jpy,'客訂日本境內運費分攤無效');
 const receipt=c.receipt;
 ensure(receipt && positive(receipt.amount_twd) && receipt.kind==='bank_confirmed' && /^\d{5}$/.test(receipt.bank_last5||'') && exactDate(receipt.received_at) && typeof receipt.transaction_id==='string' && receipt.transaction_id.length>=16 && receipt.transaction_id.length<=160,'銀行預收資料不完整');
 const incomingTime=Date.parse(receipt.received_at);
 // Exact transaction IDs must be globally unique. Fail closed on ambiguous same-day matching receipts.
 ensure(!s.receipts.some(r=>r.transaction_id===receipt.transaction_id ||
 (r.amount_twd===receipt.amount_twd && (r.customer_email||'').toLowerCase()===e &&
 Number.isFinite(Date.parse(r.received_at)) && Math.abs(Date.parse(r.received_at)-incomingTime)<86400000) ||
 (r.amount_twd===receipt.amount_twd && r.bank_last5===receipt.bank_last5 &&
 Number.isFinite(Date.parse(r.received_at)) && Math.abs(Date.parse(r.received_at)-incomingTime)<120000)),'銀行交易可能已入帳，請先核對既有實收');
 ensure(!s.reports?.some(r=>r.amount_twd===receipt.amount_twd && r.last5===receipt.bank_last5 &&
  r.status!=='void' && (r.customer_email||'').toLowerCase()===e &&
  (!r.paid_at || Math.abs(Date.parse(r.paid_at)-incomingTime)<86400000)),
  '相同客人已有付款回報，須先核對再綁定實收');
 ensure(!s.invoices.some(b=>b.id==='deposit:'+c.order_id),'相同預收帳款已存在');
 if(!s.groups.some(g=>g.id===internalGroup))s.groups.push({id:internalGroup,title:'人工已購預收｜內部追蹤',status:'closed',auto_close:false,deadline:null,payment_due_at:null,private:true});
 const order={id:c.order_id,group_id:internalGroup,name:c.customer_name.trim(),email:e,status:'active',items,goods_twd:null,first_channel:'transfer',raw_item_text:items.map(x=>x.name+' ×'+x.quantity).join('；'),source_url:c.source_order_url,source_revision:c.source_revision,source_purchase_id:p.id,source_official_order:p.official_order,source_status:'已向日本商店下單',notified_first:false,
  manual_prepaid:{deposit_amount_twd:receipt.amount_twd,final_goods_twd:null,official_goods_jpy:requestedJpy,japan_shipping_jpy:c.customer_japan_shipping_jpy,original_receipt_key:receipt.transaction_id,goods_price_pending:true,purchase_evidence:c.purchase_evidence,owner_evidence:c.evidence,imported_at:now}};
 const invoice={id:'deposit:'+c.order_id,order_id:order.id,phase:'deposit',issue_basis:'owner_manual_prepaid',is_deposit:true,amount_twd:receipt.amount_twd,goods_amount_twd:null,channel:'transfer',finalized:true,status:'open',notified:false,due_at:null,created_at:now,evidence:c.evidence};
 const paid={id:id+':bank',transaction_id:receipt.transaction_id,customer_email:e,customer_key:e,customer_order_id:order.id,amount_twd:receipt.amount_twd,bank_last5:receipt.bank_last5,kind:'bank_confirmed',evidence:receipt.evidence,received_at:receipt.received_at};
 const allocation={id:id+':deposit',receipt_id:paid.id,invoice_id:invoice.id,amount_twd:paid.amount_twd};
 s.orders.push(order);s.invoices.push(invoice);s.receipts.push(paid);s.allocations.push(allocation);
 const purchaseLines=items.map(x=>({order_id:order.id,item_id:x.id,quantity:x.quantity,official_line_key:x.official_line_key}));
 p.items.push(...purchaseLines);
 p.allocation_history=p.allocation_history||[];
 p.allocation_history.push({id,at:now,evidence:c.purchase_evidence,origin:'owner_manual_prepaid',items:purchaseLines,previous_original_amount:p.original_amount,original_amount:p.original_amount});
 p.manual_prepaid_backfills=p.manual_prepaid_backfills||[];
 p.manual_prepaid_backfills.push({id,at:now,order_id:order.id,receipt_id:paid.id,deposit_twd:paid.amount_twd,official_jpy:requestedJpy,shipped:false});
 return {order_id:order.id,receipt_id:paid.id,deposit_invoice_id:invoice.id,purchase_id:p.id,allocated_items:items.length,allocated_quantity:requestedUnits,deposit_twd:paid.amount_twd,final_goods_twd:null,official_purchase_original_amount:p.original_amount,historical_purchase_reference_created:historicalMissing,official_orders_placed:0,card_charge_added_twd:0,notices_created:0,notices_sent:0};
}
