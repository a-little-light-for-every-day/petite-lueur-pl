// Read-only summary. An empty delivery queue is not proof of past receipt.
export function syncQueueMessage(state){
 if(!state?.enabled)return '同步設定尚未啟用；資料仍留在營運台。';
 if(state.pending||state.retry||state.processing)return null;
 if(state.blocked||state.conflict){
  const action=[];
  if(state.blocked)action.push('目的地權限阻擋 '+state.blocked+' 筆');
  if(state.conflict)action.push('資料差異 '+state.conflict+' 筆');
  return action.join('、')+'；這些項目尚未同步，不會覆寫人工資料。';
 }
 return '目前沒有待處理的同步項目；目的地送達仍以已確認紀錄為準。';
}
