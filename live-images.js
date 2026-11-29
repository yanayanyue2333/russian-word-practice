let watchedImageIds=new Set(),imageSyncRunning=false;
const queueLabels={waiting:'图片等待处理',fetching:'正在获取图片',review:'图片待核对',manual:'图片需人工确认',complete:'图片准备就绪',failed:'图片获取失败',load_failed:'图片加载失败',association_failed:'图片关联待核对',acquisition_failed:'图片获取失败',semantic_review_pending:'图片待核对'};
const imageQueueState={paused:false,pauseReason:'',lastError:''};
const imagePrioritySent=new Map(),imagePriorityPending=new Map();
let imagePriorityRunning=false,imagePriorityFailures=0,imagePriorityRetryAt=0,imageFocusId=null;
async function imageAPI(method='GET',body,ids=[]){
 const query=new URLSearchParams();ids.forEach(id=>query.append('id',id));let response;
 try{response=await fetch('/api/images?'+query,{method,headers:{'X-Local-Backup':'1','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)})}
 catch(cause){throw Object.assign(Error('图片服务连接失败，任务已保留'),{cause})}
 let result;try{result=await response.json()}catch(cause){throw Object.assign(Error('图片服务返回格式错误（HTTP '+response.status+'）'),{cause})}
 if(!response.ok)throw Error('图片队列 HTTP '+response.status+'：'+(result.error||result.message||'接口错误'));return result;
}
function imageQueueMessage(e){return e.imageTask?.status==='waiting'&&(e.imageTask.paused||imageQueueState.paused)?'图片等待处理（获取已暂停）':queueLabels[e.imageTask?.status]||'图片等待处理'}
function updateImageQueueSummary(){let text=imageQueueState.lastError||(imageQueueState.paused?'图片获取已暂停'+(imageQueueState.pauseReason?'：'+imageQueueState.pauseReason:''):imageQueueState.blockedReason||'图片获取队列可运行；等待处理的词按优先级依次获取');if(imageEnqueueBlocked.size)text+='；'+[...imageEnqueueBlocked.values()].slice(0,3).join('；');if(imagePriorityFailures>=3||enqueueFailures>=3)text+='；本页还有未成功入队的记录，请点击重试失败任务';for(const node of document.querySelectorAll('.image-queue-summary'))node.textContent=text}
function updateImageQueueState(result){if(typeof result.paused==='boolean')imageQueueState.paused=result.paused;if('pauseReason'in result)imageQueueState.pauseReason=result.pauseReason||'';if('blockedReason'in result)imageQueueState.blockedReason=result.blockedReason||'';imageQueueState.lastError=result.storageError?'图片队列磁盘保存失败：'+result.storageError:'';updateImageQueueSummary()}
function watchImages(rows){
 const valid=rows.filter(Boolean),focus=valid[0]?.id,focusChanged=!!focus&&focus!==imageFocusId;if(focus)imageFocusId=focus;
 for(const e of valid){watchedImageIds.delete(e.id);watchedImageIds.add(e.id);if((focusChanged&&e.id===focus)||!imagePrioritySent.has(e.id)||Date.now()-imagePrioritySent.get(e.id)>30000)imagePriorityPending.set(e.id,{id:e.id,lemma:e.lemma,answer:e.answer})}
 if(watchedImageIds.size>20)watchedImageIds=new Set([...watchedImageIds].slice(-20));void flushImagePriorities();
}
async function flushImagePriorities(){
 if(imagePriorityRunning||!imagePriorityPending.size||imagePriorityFailures>=3||Date.now()<imagePriorityRetryAt)return;
 imagePriorityRunning=true;const batch=[...imagePriorityPending.values()].sort((a,b)=>Number(b.id===imageFocusId)-Number(a.id===imageFocusId));
 try{const result=await imageAPI('POST',{priority:true,focusId:imageFocusId,entries:batch});updateImageQueueState(result);for(const row of batch){imagePrioritySent.set(row.id,Date.now());if(imagePriorityPending.get(row.id)===row)imagePriorityPending.delete(row.id)}imagePriorityFailures=0;imagePriorityRetryAt=0}
 catch(err){imagePriorityFailures++;imagePriorityRetryAt=Date.now()+5000*imagePriorityFailures;imageQueueState.lastError=err.message;updateImageQueueSummary();console.error('[image priority enqueue]',err)}finally{imagePriorityRunning=false}
}
async function decodeQueueImage(image,task){
 if(!image?.data||image.entryId&&image.entryId!==task.id||image.senseId&&image.senseId!==task.id||image.meaning&&image.meaning!==task.meaning&&!(image.entryId===task.id&&image.senseId===task.id))throw Object.assign(Error('图片资源的稳定标识或义项不匹配'),{code:'ASSOCIATION'});
 const decoded=new Image();decoded.src=image.data;let timer;
 try{await Promise.race([decoded.decode(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('图片解码超时')),10000)})]);if(!decoded.naturalWidth||!decoded.naturalHeight)throw Error('图片尺寸无效')}finally{clearTimeout(timer)}return image;
}
function imageIsUserUpload(image){return image?.origin==='user_upload'||(!image?.origin&&/^用户(?:自行)?上传[：:]/u.test(image?.source||''))}
function imageRevision(image){return JSON.stringify([image?.origin||'',image?.version||'',image?.updatedAt||''])}
function shouldSyncQueueImage(current,incoming,retryFailed=false){
 if(!incoming?.data)return false;if(!current?.data)return true;
 // User-selected art remains authoritative over automatically reviewed candidates, including legacy uploads.
 if(imageIsUserUpload(current)&&!imageIsUserUpload(incoming))return false;
 const oldTime=Date.parse(current.updatedAt),newTime=Date.parse(incoming.updatedAt),oldVersioned=typeof current.version==='string'&&!!current.version&&Number.isFinite(oldTime),newVersioned=typeof incoming.version==='string'&&!!incoming.version&&Number.isFinite(newTime);
 if(oldVersioned&&newVersioned&&current.version===incoming.version)return retryFailed&&oldTime===newTime;
 // Legacy unversioned files can fill an empty image slot but never roll back a versioned image.
 if(!newVersioned)return retryFailed&&!oldVersioned&&current.data===incoming.data;
 if(!oldVersioned)return true;
 return newTime>oldTime;
}
function refreshImageSlots(changed){
 for(const node of document.querySelectorAll('.image-content-counts'))node.textContent='图片：'+contentStatusCounts(range(),'image');
 const ids=new Set(changed.map(e=>e.id));for(const slot of document.querySelectorAll('.picture-slot')){const e=byId(slot.dataset.entryId);if(e&&ids.has(e.id)&&slot.dataset.uploading!=='true'){const active=document.activeElement,refocus=!!active&&slot.contains?.(active)&&active.matches?.('.image-edit-button');const replacement=entryPicture(e);slot.replaceWith(replacement);if(refocus)replacement.querySelector('.image-edit-button')?.focus()}}
 // A photo arriving during an unanswered test offers a hint; it never reveals the answer itself.
 if(round?.current?.selected===null&&!round.current.hinted&&ids.has(round.current.id)){const e=byId(round.current.id),host=$('quiz');if(e?.image?.data&&host&&!host.querySelector('.picture-hint')){const q=round.current,options=host.querySelector('.options');if(options)options.before(button('查看图片提示（不算独立答对）',()=>showImageHint(q,e),'picture-hint'))}}
}
async function pollImages(){
 if(imageSyncRunning||busy||!db||!watchedImageIds.size)return;imageSyncRunning=true;
 try{
  void flushImagePriorities();const result=await imageAPI('GET',null,[...watchedImageIds]);updateImageQueueState(result);if(!Array.isArray(result.tasks))throw Error('图片队列响应缺少任务列表');const staged=[];
  // Stage all asynchronous decoding without mutating entries that an answer/import may be saving.
  for(const task of result.tasks){const e=byId(task.id);if(!e||e.answer!==task.meaning)continue;const originalImage=e.image,revision=imageRevision(originalImage);const patch={imageTask:{status:task.status,reason:task.reason||'',attempts:task.attempts||0,paused:!!result.paused}};
   if(task.status==='complete'){
    const replace=shouldSyncQueueImage(originalImage,task.image,e.imageTask?.status==='load_failed');
    if(replace||!originalImage?.data){try{patch.image=await decodeQueueImage(task.image,task)}catch(err){patch.imageTask={...patch.imageTask,status:err.code==='ASSOCIATION'?'association_failed':'load_failed',reason:err.message}}}
    else if(originalImage?.data&&(task.image?.data!==originalImage.data||e.imageTask?.status==='load_failed'))continue; // A stale server revision cannot relabel the current local image or clear an unverified load failure.
   }else if(originalImage?.data&&imageIsUserUpload(originalImage))continue;
   staged.push({id:task.id,meaning:task.meaning,currentImage:originalImage,currentRevision:revision,patch});
  }
  if(busy)return; // A later poll retries the durable server task; no local state was changed.
  const commits=[];for(const item of staged){const e=byId(item.id);if(!e||e.answer!==item.meaning)continue;if(e.image?.data&&(e.image!==item.currentImage||imageRevision(e.image)!==item.currentRevision))continue;if(JSON.stringify(e.imageTask)===JSON.stringify(item.patch.imageTask)&&!item.patch.image)continue;commits.push({e,patch:item.patch,old:{image:e.image,imageTask:e.imageTask}})}
  if(!commits.length)return;busy=true;
  try{for(const {e,patch} of commits)Object.assign(e,patch);await persist(commits.map(c=>c.e))}
  catch(err){for(const {e,old} of commits)for(const key of ['image','imageTask']){if(old[key]===undefined)delete e[key];else e[key]=old[key]}failure(err);throw err}finally{busy=false}
  refreshImageSlots(commits.map(c=>c.e));
 }catch(err){imageQueueState.lastError=err.message;updateImageQueueSummary();console.error('[image poll]',err)}finally{imageSyncRunning=false}
}
setInterval(pollImages,4000);
async function recordImageLoadFailure(id,data,retries=0){
 const e=byId(id);if(!e||e.image?.data!==data)return;
 if(busy){if(retries<25)setTimeout(()=>recordImageLoadFailure(id,data,retries+1),200);else console.error('[image status save] 界面忙，加载失败状态待下次显示核对',id);return}
 busy=true;const old=e.imageTask;e.imageTask={status:'load_failed',reason:'浏览器无法解码或加载已关联图片'};
 try{await persist([e])}catch(err){e.imageTask=old;failure(err);console.error('[image status save]',err)}finally{busy=false}
}
function queueControls(){
 const d=el('details');d.append(el('summary','图片任务管理'),el('p','','image-queue-summary'));let running=false;
 for(const [label,action]of[['暂停获取','pause'],['继续获取','resume'],['重试失败任务','retry']])d.append(button(label,async()=>{if(running)return;running=true;for(const b of d.querySelectorAll('button'))b.disabled=true;
  try{const result=await imageAPI('POST',{action});updateImageQueueState(result);if(action!=='pause'){imagePriorityFailures=0;imagePriorityRetryAt=0;enqueueFailures=0;enqueueChangedImages(entries);void flushImagePriorities()}message(label+'：请求已保存');await pollImages()}
  catch(err){imageQueueState.lastError=err.message;message(err.message);console.error('[image queue control]',err)}finally{running=false;for(const b of d.querySelectorAll('button'))b.disabled=false;updateImageQueueSummary()}
 }));const review=button('审核候选图片',()=>openImageReview(review));review.className='image-review-open';d.append(review,el('p','自动视觉审核未配置；候选图片需经审核后发布。','review-capability-note'));queueMicrotask(updateImageQueueSummary);return d;
}
const imageEnqueuePending=new Map(),imageEnqueueBlocked=new Map();let enqueueTimer=null,enqueueFailures=0,imageEnqueueRunning=false;
function enqueueChangedImages(rows){for(const e of rows)imageEnqueuePending.set(e.id,{id:e.id,lemma:e.lemma,answer:e.answer,...(e.image?.data?{image:{...e.image,entryId:e.id,senseId:e.id,meaning:e.answer}}:{})});if(!enqueueTimer&&!imageEnqueueRunning&&enqueueFailures<3)enqueueTimer=setTimeout(flushImageEnqueues,500)}
async function flushImageEnqueues(){
 enqueueTimer=null;if(imageEnqueueRunning)return;
 const batch=[],budget=8*1024*1024,encoder=new TextEncoder();let bytes=14;
 for(const row of imageEnqueuePending.values()){
  const size=encoder.encode(JSON.stringify(row)).byteLength+1;
  if(size+14>budget){const reason='词条「'+row.lemma+'」图片入队失败：单条内容超过 8 MiB，请缩小图片后重试；浏览器图片与学习记录仍保留';if(imageEnqueueBlocked.get(row.id)!==reason)console.error('[image enqueue too large]',row.id,size,reason);imageEnqueueBlocked.set(row.id,reason);imageEnqueuePending.delete(row.id);continue}
  imageEnqueueBlocked.delete(row.id);if(batch.length>=500||bytes+size>budget)break;batch.push(row);bytes+=size;
 }
 updateImageQueueSummary();if(!batch.length)return;imageEnqueueRunning=true;
 try{await imageAPI('POST',{entries:batch});for(const row of batch)if(imageEnqueuePending.get(row.id)===row)imageEnqueuePending.delete(row.id);enqueueFailures=0}
 catch(err){enqueueFailures++;imageQueueState.lastError=err.message;updateImageQueueSummary();console.error('[import image enqueue]',err)}
 finally{imageEnqueueRunning=false;if(imageEnqueuePending.size&&enqueueFailures<3)enqueueTimer=setTimeout(flushImageEnqueues,enqueueFailures?5000*enqueueFailures:500)}
}
