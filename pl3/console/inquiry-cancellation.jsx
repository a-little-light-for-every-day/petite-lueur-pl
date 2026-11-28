import React,{useState} from 'react';

const money=n=>'NT$'+Number(n).toLocaleString('zh-TW');
const fields=[
 ['received_twd','實際收款金額','number'],
 ['received_at','實際收款時間（台灣）','datetime-local'],
 ['receipt_reference','原收款交易／核帳識別碼','text'],
 ['receipt_evidence','實際收款憑證','textarea'],
 ['refunded_twd','已退回客人的金額','number'],
 ['refunded_at','實際退款時間（台灣）','datetime-local'],
 ['refund_reference','退款交易／核帳識別碼','text'],
 ['refund_evidence','實際退款憑證','textarea'],
 ['bank_fee_twd','PL 吸收的銀行手續費','number'],
];
const fresh=r=>({reason:'',payment_state:'',confirmed:false,
 received_twd:r.quote?.total_twd,refunded_twd:r.quote?.total_twd,bank_fee_twd:0});
const taipei=value=>new Date(value+'+08:00').toISOString();

export function InquiryCancellation({r,run,Input,Modal}){
 const [open,O]=useState(false),[v,V]=useState(()=>fresh(r)),[busy,B]=useState(false),[error,E]=useState('');
 const set=(k,value)=>V(old=>({...old,[k]:value}));
 const canClose=!r.order_id&&['pending','quoted'].includes(r.status);
 const ledger=r.cancellation?.ledger;
 async function save(e){
  e.preventDefault();
  if(busy)return;
  B(true);E('');
  try{
   const settlement=v.payment_state==='refunded'?{
    received_twd:Number(v.received_twd),refunded_twd:Number(v.refunded_twd),bank_fee_twd:Number(v.bank_fee_twd),
    received_at:taipei(v.received_at),refunded_at:taipei(v.refunded_at),
    receipt_reference:v.receipt_reference,refund_reference:v.refund_reference,
    receipt_evidence:v.receipt_evidence,refund_evidence:v.refund_evidence,
   }:null;
   await run({type:'service_owner_cancel_unconverted',request_id:r.id,quote_version:r.quote_version,
    reason:v.reason,payment_state:v.payment_state,confirmed:v.confirmed,settlement});
   O(false);
  }catch(err){E(err.message)}finally{B(false)}
 }
 return <>
  {r.cancellation&&<p role="status">取消原因：{r.cancellation.reason}。{ledger
   ?<>原實收 {money(ledger.received_twd)}／已全額退款 {money(ledger.refunded_twd)}／淨收款 {money(ledger.net_customer_twd)}／PL 手續費 {money(ledger.bank_fee_twd)}</>
   :'未收款，無需退款。'}</p>}
  {canClose&&<button className="secondary" onClick={()=>{V(fresh(r));E('');O(true)}}>取消委託／登記已退款</button>}
  {open&&<Modal title="取消未成立客單的委託" close={()=>{if(!busy)O(false)}}>
   <form onSubmit={save}>
    <p>只關閉原詢價和登記既有交易，不建立客單、不執行轉帳、不寄通知。</p>
    <Input label="取消原因" type="textarea" required value={v.reason} onChange={e=>set('reason',e.target.value)}/>
    <Input label="實際收退款狀態" required options={[['','請選擇'],['unpaid','未收款'],...(r.quote?[['refunded','已收款且已全額退回']]:[])]}
     value={v.payment_state} onChange={e=>set('payment_state',e.target.value)}/>
    {v.payment_state==='refunded'&&<><p>原報價 {money(r.quote.total_twd)}。請勿填完整銀行帳號。</p>
     {fields.map(([key,label,type])=><Input key={key} label={label} type={type} required min={type==='number'?0:undefined}
      step={type==='datetime-local'?1:undefined} value={v[key]??''} onChange={e=>set(key,e.target.value)}/>)}</>}
    <label className="check"><input type="checkbox" required checked={v.confirmed} onChange={e=>set('confirmed',e.target.checked)}/>
     我已核對本委託、取消原因與實際收退款狀態</label>
    {error&&<p role="alert" className="error">{error}</p>}
    <button disabled={busy}>{busy?'登記中…':'確認取消並登記'}</button>
   </form>
  </Modal>}
 </>;
}
