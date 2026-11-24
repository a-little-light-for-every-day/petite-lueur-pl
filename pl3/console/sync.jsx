import React, { useState, useEffect, useRef } from 'react';

function ConflictReview({api,conflicts,onResolved}){
 const [id,I]=useState(''),[review,R]=useState(null),[approved,A]=useState([]),[busy,B]=useState(false),[message,M]=useState('');
 const candidates=conflicts.filter(c=>c.destination==='notion'&&!c.record_id.startsWith('request:')&&!c.record_id.startsWith('benefit:'));
 const changed=(review?.fields||[]).filter(f=>f.classification!=='equal');
 const blocked=(review?.sheets||[]).some(s=>!['equal','format'].includes(s.classification));
 const display=v=>v===null||v===undefined?'（空白）':typeof v==='object'?JSON.stringify(v,null,2):String(v);
 async function inspect(){
  B(true);R(null);A([]);M('');
  try{R(await api('/api/admin/ops/sync-conflict-review',{action:'review',record_id:id}));}catch(e){M(e.message+'；尚未寫入任何資料。')}finally{B(false)}
 }
 async function apply(){
  if(!review||blocked||changed.some(f=>!approved.includes(f.field))||!window.confirm('確認以已核實的 PL3 值修正所選 Notion 欄位，更新同步基準。此操作不修改帳務、不寄信。'))return;
  B(true);M('');
  try{const r=await api('/api/admin/ops/sync-conflict-review',{action:'resolve',record_id:id,projection_hash:review.projection_hash,remote_id:review.remote_id,remote_revision:review.remote_revision,fingerprint:review.fingerprint,approved_fields:approved,confirmed:true});M('Notion 已回讀核對，單筆同步確認；來源版本 '+r.source_version);R(null);A([]);await onResolved();}catch(e){M(e.message+'；請重新查核，不要盲目重送。');R(null);A([])}finally{B(false)}
 }
 if(!candidates.length&&!review&&!message)return null;
 return <section className="panel"><h2>三方同步衝突處理中心｜客單</h2><p>PL3 為營運帳本。預覽只讀取現況；Notion 人工內文及非同步欄位保留。Google 或 PL3 帳務差異必須先依正式操作核實，不在此重做收款或採購。</p>
 <label>衝突客單<select value={id} disabled={busy} onChange={e=>{I(e.target.value);R(null);A([]);M('')}}><option value="">請選擇</option>{candidates.map(c=><option key={c.record_id} value={c.record_id}>{c.record_id}</option>)}</select></label>
 <button className="secondary" disabled={!id||busy} onClick={inspect}>讀取三方最新差異（不寫入）</button>
 {message&&<p role="status">{message}</p>}
 {review&&<><p>來源版本 {review.source_version}｜Notion 版本 {review.remote_revision}｜差異分類：{({content:'內容',format:'格式',revision:'版本／基準'})[review.classification]}</p>
 <p>舊快照：{review.metadata.snapshot_matches?'一致':'待刷新'}；同步識別碼：{review.metadata.event_matches?'一致':'待刷新'}</p>
 {review.fields.map(f=><details key={f.field} open={f.classification!=='equal'}><summary>{f.field} · {({equal:'一致',format:'格式差異',content:'內容差異'})[f.classification]}</summary><p>PL3 目前值</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{display(f.pl3)}</pre><p>Notion 目前值</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{display(f.notion)}</pre>{f.classification!=='equal'&&<label><input type="checkbox" checked={approved.includes(f.field)} disabled={busy||blocked} onChange={e=>A(prev=>e.target.checked?[...prev,f.field]:prev.filter(x=>x!==f.field))}/>已核實，核准以 PL3 值更新此欄</label>}</details>)}
 <h3>Google 目的地逐筆差異</h3>{review.sheets.map((s,i)=><details key={i} open={!['equal','format'].includes(s.classification)}><summary>{s.kind} · {s.id} · {({equal:'一致',format:'格式差異',content:'內容差異',manual_edit:'人工改動',missing:'缺少資料',duplicate:'重複資料'})[s.classification]} · 版本 {s.version??'無'}</summary>{s.differences.map(f=><div key={f.field}><b>{f.field}</b><p>PL3</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{display(f.pl3)}</pre><p>Google</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{display(f.google)}</pre></div>)}</details>)}
 {blocked&&<p className="error">Google 有未核實差異；停止修正，須先核對正式帳本與 Google。不得強制覆寫。</p>}
 <button disabled={busy||blocked||changed.some(f=>!approved.includes(f.field))} onClick={apply}>核准本筆已勾選欄位並重新驗證</button>
 <p className="note">所有不同欄位均須個別核准才會刷新同步基準；任一版本變更須重新預覽。不支援從此介面反向改動 PL3 帳務。</p></>}
 </section>
}
export function SyncPanel({ api }) {
  const [state, S] = useState(null);
  const [msg, M] = useState('');
  const [busy, B] = useState(false);
  const stop = useRef(false);
  const load = async () => {
    const r = await api('/api/admin/ops/sync-status');
    S(r);
    M('');
    return r;
  };
  useEffect(() => {
    load().catch(e => M(e.message));
    return () => { stop.current = true; };
  }, []);
  async function drain() {
    B(true);
    stop.current = false;
    try {
      for (let i = 0; i < 100 && !stop.current; i++) {
        const s = await load();
        if (!s.enabled) { M('同步設定尚未啟用，資料維持在營運資料庫，不會宣稱已同步。'); break; }
        if (!s.pending && !s.retry && !s.processing) {
          M(s.blocked ? '目的地權限不足，已停止重送；已送達紀錄保留。' :
            s.conflict ? '其餘已送達；衝突已停止覆寫，請核對差異。' : 'Notion與試算表均已確認收件。');
          break;
        }
        const r = await api('/api/admin/ops/sync-drain', {});
        if (!r.ok) throw Error(r.error);
        await load();
        if (!r.handled) { M('等待其他工作完成或重試時間；可稍後繼續。'); break; }
      }
    } catch (e) { M(e.message); }
    finally { B(false); }
  }
  async function revokeEveryDevice() {
    if (!window.confirm('確定登出所有 PL3 管理裝置？完成後目前這台也需要重新以 Email 驗證登入。')) return;
    B(true);
    try {
      await api('/api/admin/session/revoke-all', {});
      window.location.reload();
    } catch (e) { M(e.message); B(false); }
  }
  return <>
    <section className="panel">
      <h2>管理裝置安全</h2>
      <p>後台維持長效登入，銀行核帳、寄信與敏感設定須在最近 15 分鐘內完成 Email 驗證。</p>
      <button className="secondary" disabled={busy} onClick={revokeEveryDevice}>登出所有管理裝置</button>
    </section>
    <section className="panel">
      <h2>Notion／試算表營運同步</h2>
      <p>一補、二補、實收、分配、退款及履約分開記錄；原有人工修改衝突會停止覆寫。</p>
      {state && <>
        <p>{state.enabled ? '同步已啟用' : '同步尚未啟用'} · {state.records}筆客單／詢價 · 來源版本{state.source_version}</p>
        <div className="statrow">待送{state.pending} · 已確認{state.delivered} · 重試{state.retry} · 傳送中{state.processing} · 衝突{state.conflict} · 權限阻擋{state.blocked || 0}</div>
        {(state.failures || []).map((c, i) => <p className="error" key={'f' + i}>{c.record_id} · {c.destination} · {c.error_code}{c.status === 'blocked' ? '（待目的地授權）' : ''}</p>)}
        {state.conflicts.map((c, i) => <p className="error" key={i}>{c.record_id} · {c.destination} · {c.error_code}</p>)}
      </>}
      <div className="actions">
        {state?.conflicts?.some(c => c.destination === 'sheets' && c.error_code === 'OPS_SHEET_MANUAL_EDIT') &&
          <button className="secondary" disabled={busy} onClick={async () => {
            try { await api('/api/admin/ops/sync-recheck-sheet-format', {}); await load(); M('已重新核對空白金額格式；原始文件與雜湊仍須一致，實際人工變更不會被覆寫。'); }
            catch (e) { M(e.message); }
          }}>重新核對試算表空白金額格式</button>}
        {state?.conflicts?.some(c => c.error_code === 'OPS_NOTION_REVISION_CHANGED') &&
          <button className="secondary" disabled={busy} onClick={async () => {
            try { await api('/api/admin/ops/sync-recheck-revisions', {}); await load(); M('已排程重新檢查來源時間與原始欄位；內容差異仍會停止覆寫。'); }
            catch (e) { M(e.message); }
          }}>重新檢查來源版本差異</button>}
        {state?.blocked > 0 &&
          <button className="secondary" disabled={busy} onClick={async () => {
            try { await api('/api/admin/ops/sync-retry-blocked', {}); M('已重新排程受阻紀錄，請先確認目的地授權已完成。'); await load(); }
            catch (e) { M(e.message); }
          }}>完成目的地授權後重新排程</button>}
        <button className="secondary" onClick={() => load().catch(e => M(e.message))}>檢查同步狀態</button>
        <button disabled={busy} onClick={drain}>{busy ? '正在逐批同步…' : '同步目前營運資料'}</button>
        {busy && <button className="quiet" onClick={() => { stop.current = true; M('目前這批完成後停止。'); }}>完成本批後停止</button>}
      </div>
      {msg && <p role="status">{msg}</p>}
    </section>
    <ConflictReview api={api} conflicts={state?.conflicts||[]} onResolved={load}/>
  </>;
}
