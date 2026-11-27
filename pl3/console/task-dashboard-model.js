// A read-only projection of operationalTasks. Never change bookkeeping or the task source here.
const WAITING_TITLES=new Set(['等待海外倉入庫','轉運品等待海外倉入庫','等待付款','貨到付款待平台撥款','貨到付款尚未結清','等待國際包裹抵台']);
const HISTORICAL_TITLES=new Set(['歷史已核對款項待補入帳證據']);

export function taskCategory(state,task){
 if(HISTORICAL_TITLES.has(task.title))return 'historical';
 if(WAITING_TITLES.has(task.title))return 'waiting';
 if(task.type==='invoice'){
  const bill=(state.invoices||[]).find(x=>x.id===task.object_id);
  if(bill?.legacy_settlement&&task.title==='帳款金額待確認')return 'historical';
 }
 return 'action';
}

export function taskOrderId(state,task){
 if(['order','prepaid','settlement','warehouse_order','shipment_order'].includes(task.type))return task.object_id;
 if(['invoice','report','service'].includes(task.type)){
  const source={invoice:state.invoices,report:state.reports,service:state.service_requests}[task.type]||[];
  return source.find(x=>x.id===task.object_id)?.order_id||null;
 }
 if(['warehouse','shipment','purchase'].includes(task.type)){
  const owners=(state.orders||[]).filter(o=>(o.items||[]).some(l=>l.id===task.object_id));
  if(owners.length===1)return owners[0].id;
 }
 if(task.type==='notice'){
  const notice=(state.notices||[]).find(n=>n.id===task.object_id);
  if(notice?.order_ids?.length===1)return notice.order_ids[0];
 }
 return null;
}

function standaloneLabel(state,task){
 if(task.type==='purchase'){
  const p=(state.purchases||[]).find(x=>x.id===task.object_id);
  return p?task.title+' · '+[p.shop,p.official_order||p.id].filter(Boolean).join(' / '):task.title+' · '+task.object_id;
 }
 if(task.type==='credit'){
  const receipt=(state.receipts||[]).find(x=>x.id===task.object_id);
  return task.title+' · '+(receipt?.transaction_id||task.object_id);
 }
 if(task.type==='notice'){
  const notice=(state.notices||[]).find(x=>x.id===task.object_id);
  return task.title+' · '+(notice?.subject||task.object_id);
 }
 return task.title;
}

export const workflowStages={
 intake:{label:'詢價／團次',page:'services'},payment:{label:'付款／核帳',page:'payments'},
 purchase:{label:'採購／刷卡',page:'purchases'},warehouse:{label:'入庫／物流',page:'warehouse'},
 shipping:{label:'二補／出貨',page:'shipments'},notices:{label:'通知審核',page:'notices'},sync:{label:'同步／差異',page:'system'},
};
const stageMap={group:'intake',service:'intake',star_trace:'intake',order:'intake',invoice:'payment',report:'payment',prepaid:'payment',credit:'payment',purchase:'purchase',warehouse:'warehouse',warehouse_order:'warehouse',shipment:'shipping',shipment_order:'shipping',settlement:'shipping',notice:'notices',sync:'sync'};
export function workflowStage(state,task){
 if(task.type==='invoice'&&(state.invoices||[]).some(b=>b.id===task.object_id&&b.phase==='second'))return 'shipping';
 return stageMap[task.type]||'intake';
}
export function taskDestination(task){
 const special={group:'groups',star_trace:'benefits',order:'orders',prepaid:'orders',invoice:'payments',report:'payments',credit:'payments'};
 return special[task.type]||workflowStages[stageMap[task.type]||'intake'].page;
}
export function taskDashboardModel(state,tasks,stage='all'){
 const sections={action:[],waiting:[],historical:[]};
 const indexes={action:new Map(),waiting:new Map(),historical:new Map()};
 const stages=Object.fromEntries(Object.keys(workflowStages).map(k=>[k,{action:0,waiting:0,historical:0}]));
 for(const task of tasks){
  const workflow=workflowStage(state,task);
  stages[workflow][taskCategory(state,task)]++;
  if(stage!=='all'&&workflow!==stage)continue;
  const category=taskCategory(state,task),orderId=taskOrderId(state,task);
  // Global/official-purchase tasks must not be attributed to arbitrary customer orders.
  const key=orderId?'order:'+orderId:'standalone:'+task.id;
  let entry=indexes[category].get(key);
  if(!entry){
   const order=(state.orders||[]).find(o=>o.id===orderId);
   entry={key,orderId,title:orderId?orderId+(order?.name?' · '+order.name:''):standaloneLabel(state,task),tasks:[]};
   indexes[category].set(key,entry);
   sections[category].push(entry);
  }
  entry.tasks.push(task);
 }
 const result={rawCount:tasks.length,stages};
 for(const [name,entries] of Object.entries(sections))result[name]={groups:entries,taskCount:entries.reduce((sum,g)=>sum+g.tasks.length,0),orderCount:new Set(entries.map(e=>e.orderId).filter(Boolean)).size};
 return result;
}
