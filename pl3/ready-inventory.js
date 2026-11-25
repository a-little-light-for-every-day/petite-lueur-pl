// PL-owned stock is separate from suppliers' stock and ordinary open preorders.
// Every change passes through the operations versioned command transaction.
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const clean=(v,n=300)=>String(v??'').trim().slice(0,n);
const qty=v=>Number.isSafeInteger(v)&&v>=0;
export const READY_GROUP='PL-READY-INVENTORY';
export const READY_CAMPAIGNS={taiwan_stock:'PL-READY-TAIWAN',japan_stock:'PL-READY-JAPAN',purchased_preorder:'PL-READY-PREORDER'};
export const READY_TITLES={taiwan_stock:'✦ 台灣現貨',japan_stock:'✦ 日本倉庫現貨',purchased_preorder:'✦ 已預購認領'};
// Match the existing checkout selections, never prices supplied by a buyer.
const taiwanDeliveryMethods=new Map([
 ['7-ELEVEN 賣貨便－運費 NT$38',{mode:'prepaid',amount_twd:38}],
 ['7-ELEVEN 交貨便－運費 NT$60',{mode:'collect',carrier_amount_twd:60}],
 ['黑貓宅急便－運費到付',{mode:'collect',carrier_amount_twd:null}],
]);
export function readyTaiwanDelivery(method){
 const d=taiwanDeliveryMethods.get(String(method??'').trim());
 return d?{...d}:null;
}
export const isReadyCampaign=id=>Object.values(READY_CAMPAIGNS).includes(id)||id===READY_GROUP;
export const READY_LOCATIONS=['taiwan_stock','japan_stock','purchased_preorder'];
export function readyAvailable(s,item){
 const reserved=(s.ready_claims||[]).filter(c=>c.stock_id===item.id&&['held','confirmed'].includes(c.status)).reduce((n,c)=>n+c.quantity,0);
 return Math.max(0,item.quantity-reserved);
}
export function readyPublicCatalog(s){
 const items=(s.ready_stock||[]).filter(x=>x.published===true&&x.approved===true&&x.official_image===true&&READY_LOCATIONS.includes(x.location)&&readyAvailable(s,x)>0);
 return {ok:true,items:items.map(x=>({id:x.id,name:x.name,variant:x.variant,sku:x.sku,price_twd:x.price_twd,image_url:x.image_url,source_url:x.source_url,location:x.location,available:readyAvailable(s,x),shipping_units:x.shipping_units,shipping_pending:x.shipping_units===null}))};
}
export function applyReadyOperation(s,c,{id,now}){
 s.ready_stock=s.ready_stock||[];s.ready_claims=s.ready_claims||[];
 if(c.type==='ready_stock_save'){
  if(c.confirmed!==true||!clean(c.evidence,2000))fail('須先核對官方採購及可售數量');
  if(!clean(c.name)||!clean(c.sku)||!clean(c.official_order_id)||!clean(c.source_url))fail('商品、官方貨號、採購編號與來源不可空白');
  if(!/^https:\/\//.test(c.source_url)||c.image_url&&!/^https:\/\//.test(c.image_url))fail('官方來源／圖片必須是 HTTPS');
  if(!qty(c.quantity)||!Number.isSafeInteger(c.price_twd)||c.price_twd<=0||c.price_twd>22000)fail('商品數量或價格無效');
  if(!READY_LOCATIONS.includes(c.location))fail('商品所在地無效');
  if(c.shipping_units!==null&&(!Number.isSafeInteger(c.shipping_units)||c.shipping_units<=0))fail('運費份數無效');
  if(c.published===true&&(!c.official_image||!c.approved))fail('未核准的商品及圖片不能公開');
  const prior=s.ready_stock.find(x=>x.id===c.id),taken=prior?prior.quantity-readyAvailable(s,prior):0;
  const notionId=clean(c.notion_page_id,36).replace(/-/g,''),notionRevision=clean(c.notion_revision,64);
  if(notionId&&(!/^[a-f0-9]{32}$/i.test(notionId)||!Number.isFinite(Date.parse(notionRevision))))fail('既有 Notion 商品需完整頁面 ID 與核對版本');
  if(!notionId&&notionRevision)fail('Notion 版本缺少頁面 ID');
  if(prior?.notion_page_id&&prior.notion_page_id!==notionId)fail('不可更換已綁定 Notion 商品',409);
  if(notionId&&s.ready_stock.some(x=>x.id!==prior?.id&&x.notion_page_id===notionId))fail('Notion 商品已對應其他庫存',409);
  if(prior&&taken>0&&(prior.location!==c.location||prior.sku!==clean(c.sku)||prior.official_order_id!==clean(c.official_order_id)))fail('已有認領的庫存不可更換所在地或原採購識別碼',409);
  if(c.quantity<taken)fail('已保留或已售數量不可被庫存調整覆蓋',409);
  if(!prior&&s.ready_stock.some(x=>x.official_order_id===clean(c.official_order_id)&&x.sku===clean(c.sku)&&x.variant===clean(c.variant)))fail('相同採購／貨號／規格已存在，請編輯原庫存',409);
  const item={id:prior?.id||id,name:clean(c.name),variant:clean(c.variant),sku:clean(c.sku),official_order_id:clean(c.official_order_id),source_url:clean(c.source_url,2000),image_url:clean(c.image_url,2000),official_image:c.official_image===true,location:c.location,quantity:c.quantity,price_twd:c.price_twd,shipping_units:c.shipping_units,approved:c.approved===true,published:c.published===true,evidence:clean(c.evidence,2000),notion_page_id:notionId||null,notion_revision:notionRevision||null,updated_at:now};
  if(prior)Object.assign(prior,item);else s.ready_stock.push(item);
  return {stock_id:item.id,available:readyAvailable(s,item)};
 }
 if(c.type==='ready_claim'){
  if(c.acceptance?.adult_confirmed!==true||c.acceptance?.terms_confirmed!==true)fail('請確認成年及購物須知');
  if(!clean(c.email)||!/^\S+@\S+\.\S+$/.test(c.email)||!clean(c.name))fail('請完成姓名與 Email 驗證');
  if(!Array.isArray(c.items)||!c.items.length||c.items.length>50||new Set(c.items.map(x=>x.stock_id)).size!==c.items.length)fail('商品明細無效');
  const lines=c.items.map((line,i)=>{
   const item=s.ready_stock.find(x=>x.id===line.stock_id);
   if(!item||!item.approved||!item.published||!item.official_image||!qty(line.quantity)||line.quantity<1||line.quantity>readyAvailable(s,item))fail('商品已售完或可認領數量不足，請重新整理',409);
   return {id:id+':'+i,stock_id:item.id,name:item.name,sku:item.sku,variant:item.variant,quantity:line.quantity,unit_price_twd:item.price_twd,ready_location:item.location,purchased:0,overseas:0,transit:0,taiwan:0,shipped:0,delivered:0,shipping_units:item.shipping_units,shipping_units_confirmed:item.shipping_units!==null,fulfillment_kind:'physical',hold:null};
  });
  const locations=new Set(lines.map(l=>l.ready_location));if(locations.size!==1)fail('不同庫存所在地須分開申請');const location=lines[0].ready_location;
  if(c.group_id&&c.group_id!==READY_GROUP&&c.group_id!==READY_CAMPAIGNS[location])fail('商品與認領分區不符');
  const total=lines.reduce((n,l)=>n+l.quantity*l.unit_price_twd,0);if(total>22000)fail('單次申請商品款不得超過 NT$22,000');
  if(location==='taiwan_stock'&&!readyTaiwanDelivery(c.application?.delivery_method))fail('台灣現貨請選賣貨便、交貨便或黑貓運費到付；不提供二補配送方式');
  const orderId='PL3-READY-'+id;
  s.orders.push({id:orderId,group_id:READY_CAMPAIGNS[location],email:clean(c.email,320).toLowerCase(),name:clean(c.name),status:'review_pending',items:lines,goods_twd:total,first_channel:'transfer',raw_item_text:'',created_at:now,acceptance:c.acceptance,application:c.application||null,ready_inventory:true,ready_single_payment:location==='taiwan_stock'});
  for(const line of lines)s.ready_claims.push({id:id+':'+line.stock_id,stock_id:line.stock_id,order_id:orderId,item_id:line.id,quantity:line.quantity,status:'held',created_at:now});
  return {order_id:orderId,status:'review_pending',goods_twd:total};
 }
 if(c.type==='ready_claim_release'){
  const order=s.orders.find(x=>x.id===c.order_id&&x.ready_inventory===true);
  if(!order||order.status!=='review_pending'||c.confirmed!==true||!clean(c.reason))fail('只有未確認承接的備貨認領可直接釋出');
  for(const claim of s.ready_claims.filter(x=>x.order_id===order.id&&x.status==='held')){claim.status='released';claim.released_at=now;claim.reason=clean(c.reason);}
  order.status='cancelled';return {order_id:order.id,status:'cancelled'};
 }
 fail('不支援的庫存操作');
}
