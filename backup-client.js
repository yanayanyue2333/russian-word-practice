// Disk requests run independently of IndexedDB commits. Only one request can run at a time.
let backupVersion=0,backedVersion=0,backupRunning=false,backupTimer=null,backupFailures=0,lastBackup=null,pendingBackup=null;
async function backupRequest(method='GET',data){
  let response;
  try{response=await fetch('/api/backup',{method,headers:{'X-Local-Backup':'1',...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(10000)})}
  catch(cause){throw Object.assign(Error('网络连接失败，请运行项目中的“启动网页.cmd”，然后重试备份。'),{code:'NETWORK',cause})}
  let result;try{result=await response.json()}catch(cause){throw Object.assign(Error(`备份接口返回了非 JSON 内容（HTTP ${response.status}），请确认使用本项目的启动服务。`),{code:'PROTOCOL',cause})}
  if(!response.ok)throw Object.assign(Error(`备份接口错误（HTTP ${response.status}）：${result.error||'未知错误'}`),{code:result.code||'HTTP'});
  if(method==='GET'&&(!Array.isArray(result.entries)||result.format!==1))throw Error('备份接口格式不正确');
  if(method==='POST'&&(!result.saved||!result.updatedAt||!result.file))throw Error('服务未确认文件写入，不能确认备份成功');
  return result;
}
function diskWarning(error){console.error('[disk backup]',error);$('diskStatus').textContent='⚠ 目前仅保存到浏览器，磁盘备份未完成：'+error.message;$('diskStatus').className='bad'}
function backupMeta(){return {id:'session',round,scope,posVersion:C.POS_VERSION,storeId}}
function queueBackup(){pendingBackup=structuredClone({storeId,entries,meta:backupMeta()});backupVersion++;$('diskStatus').textContent=backupFailures>=3?'浏览器已保存，磁盘备份等待手动重试。':'浏览器已保存，最新进度等待磁盘备份…';if(!backupRunning&&!backupTimer&&backupFailures<3)backupTimer=setTimeout(()=>{backupTimer=null;flushBackup()},400)}
async function flushBackup(){
  if(backupRunning||!entries.length||backedVersion===backupVersion)return;
  backupRunning=true;const version=backupVersion;
  // Clone now: later answers cannot mutate an in-flight request.
  const data=pendingBackup;
  try{const result=await backupRequest('POST',data);backedVersion=version;backupFailures=0;lastBackup=result;$('lastBackupStatus').textContent='最近备份成功时间：'+new Date(result.updatedAt).toLocaleString();
    $('diskStatus').className='good';$('diskStatus').textContent=`✓ 已同时备份到本机磁盘 · ${new Date(result.updatedAt).toLocaleString()} · ${result.file}`;
  }catch(error){backupFailures++;diskWarning(error)}finally{
    backupRunning=false;
    if(backedVersion!==backupVersion&&backupFailures<3){backupTimer=setTimeout(()=>{backupTimer=null;flushBackup()},backupFailures?5000*backupFailures:400)}
  }
}
async function persist(changed=[],archive=null){await persistBrowser(changed,archive);queueBackup();if(changed.length)enqueueChangedImages(changed)}
async function initializeBackup(){
  let saved;try{saved=await backupRequest()}catch(error){diskWarning(error);if(entries.length)queueBackup();return false}
  if(saved.updatedAt)$('lastBackupStatus').textContent='最近备份成功时间：'+new Date(saved.updatedAt).toLocaleString();
  if(!entries.length&&saved.entries.length){entries=saved.entries;storeId=saved.storeId;scope=saved.meta.scope;round=saved.meta.posVersion===C.POS_VERSION?saved.meta.round:null;await persistBrowser(entries);message(`已从本机磁盘恢复 ${entries.length} 个词条及学习进度。`);$('diskStatus').textContent='✓ 已从本机磁盘恢复 · '+(saved.updatedAt||'');return true}
  if(entries.length){
    // Disk content may be newer than this browser. Merge images by stable sense ID only;
    // local learning history, round, and user-provided pictures remain authoritative.
    const local=new Map(entries.map(e=>[e.id,e])),updates=[];
    for(const remote of saved.entries){const e=local.get(remote.id);if(!e||e.image?.data||!remote.image?.data||e.answer!==remote.answer)continue;
      try{const image=await decodeQueueImage({...remote.image,entryId:remote.image.entryId||e.id,senseId:remote.image.senseId||e.id},{id:e.id,meaning:e.answer});updates.push({e,image,oldImage:e.image,oldTask:e.imageTask})}
      catch(err){console.error('[disk image merge]',e.id,err)}
    }
    if(updates.length){
      for(const u of updates){u.e.image=u.image;u.e.imageTask={status:'complete',reason:'已从磁盘内容备份补全',attempts:u.e.imageTask?.attempts||0}}
      try{await persistBrowser(updates.map(u=>u.e))}
      catch(err){for(const u of updates){u.e.image=u.oldImage;u.e.imageTask=u.oldTask}failure(err);throw err}
    }
    queueBackup();
  }else $('diskStatus').textContent='本机磁盘备份服务已就绪，导入词表后自动保存。';return false;
}
function downloadJSON(value,name){const url=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);message('已发起下载，请在浏览器下载列表确认文件是否保存完成。')}
async function completeBackup(){
  const originals=await getAll('imports');
  let imageQueue;try{imageQueue=await imageAPI()}catch(e){imageQueue={tasks:entries.filter(e=>e.imageTask).map(e=>({id:e.id,senseId:e.id,lemma:e.lemma,meaning:e.answer,...e.imageTask})),note:'服务不可用，仅含浏览器已同步状态'}};return {imageQueue,format:1,kind:'russian-word-practice-complete',exportedAt:new Date().toISOString(),storeId,entries:structuredClone(entries),meta:structuredClone(backupMeta()),imports:originals.map(a=>({...a,data:Array.from(new Uint8Array(a.data))}))};
}
function validateRestore(b){
  if(b?.format!==1||!Array.isArray(b.entries)||!b.meta?.scope||typeof b.storeId!=='string')throw Error('不是支持的完整备份文件');
  const ids=new Set();for(const e of b.entries){if(!e||typeof e.id!=='string'||ids.has(e.id)||typeof e.word!=='string'||typeof e.answer!=='string'||!e.raw||typeof e.mastered!=='boolean')throw Error('备份词条无效或标识重复');ids.add(e.id)}
  for(const a of b.imports||[])if(typeof a.id!=='string'||!Array.isArray(a.data)||a.data.some(n=>!Number.isInteger(n)||n<0||n>255))throw Error('原始文件内容无效');
  if(b.meta.round&&(!Array.isArray(b.meta.round.ids)||b.meta.round.ids.some(id=>!ids.has(id))))throw Error('备份轮次与词条不一致');
}
$('retryBackup').onclick=()=>{if(busy)return;clearTimeout(backupTimer);backupTimer=null;backupFailures=0;queueBackup();clearTimeout(backupTimer);backupTimer=null;flushBackup()};
$('exportBackup').onclick=async()=>{try{if(busy)return;downloadJSON(await completeBackup(),'俄语词汇_完整备份_'+Date.now()+'.json')}catch(e){message('导出失败：'+e.message)}};
$('restoreBackup').onchange=async ev=>{
  const file=ev.target.files[0];ev.target.value='';if(!file||busy)return;
  try{const incoming=JSON.parse(await file.text());validateRestore(incoming);
    if(!confirm(`恢复 ${incoming.entries.length} 条学习记录？相同标识将采用备份中的进度，现有其他词条保留。恢复前会在浏览器保留当前完整副本。`))return;
    busy=true;const before=await completeBackup();
    const merged=new Map(entries.map(e=>[e.id,e]));for(const e of incoming.entries)merged.set(e.id,e);
    const nextEntries=[...merged.values()],nextStore=entries.length?storeId:incoming.storeId;
    await new Promise((resolve,reject)=>{const t=db.transaction(['entries','meta','imports'],'readwrite');
      t.objectStore('meta').put({id:'before-restore-'+Date.now(),backup:before});
      for(const e of nextEntries)t.objectStore('entries').put(e);
      for(const a of incoming.imports||[])t.objectStore('imports').put({...a,data:Uint8Array.from(a.data).buffer});
      t.objectStore('meta').put({...incoming.meta,id:'session',storeId:nextStore});t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);
    });
    let queueRestoreError='';if(incoming.imageQueue)try{await imageAPI('POST',{restore:incoming.imageQueue})}catch(err){queueRestoreError=err.message;console.error('[restore image queue]',err)}entries=nextEntries;storeId=nextStore;scope=incoming.meta.scope;round=incoming.meta.round;groups=C.index(entries);filters();render();await archives();queueBackup();enqueueFailures=0;enqueueChangedImages(entries);message('已恢复学习记录；恢复前副本已保存在浏览器。'+(queueRestoreError?'图片队列尚未恢复：'+queueRestoreError+'。请在图片任务管理中重试。':''));
  }catch(e){message('恢复失败，未清除现有数据：'+e.message)}finally{busy=false;if(groups)render()}
};
$('exportSafety').onclick=async()=>{const copies=(await getAll('meta')).filter(x=>x.backup);if(!copies.length){message('暂无恢复前副本。');return}downloadJSON(copies.at(-1).backup,'俄语词汇_恢复前副本.json')};
