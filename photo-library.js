let photoManifest;
async function applyPhotoLibrary(){
 let manifest;try{manifest=photoManifest||await fetch('assets/photo-batches.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error('图片批次 HTTP '+r.status);return r.json()});photoManifest=manifest}catch(err){console.error('[photo manifest]',err);message('图片补充清单读取失败，已有图片与学习进度不受影响。');return}
 const changed=[],assets=new Map();
 for(const record of manifest.records){const e=byId(record.id);if(!e)continue;if(e.image?.data)continue;
  if(record.review.status!=='reviewed'){e.imageTask={status:'semantic_review_pending'};changed.push(e);continue}
  if(e.answer!==record.meaning){e.imageTask={status:'association_failed',reason:'稳定 ID 对应的义项不一致'};changed.push(e);continue}
  try{if(!assets.has(record.asset)){let response;try{response=await fetch(record.asset)}catch(err){throw Error('图片获取失败：'+err.message)}if(!response.ok)throw Error('图片获取失败：HTTP '+response.status);const blob=await response.blob();
    const bitmap=await createImageBitmap(blob);bitmap.close();
    const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob)});assets.set(record.asset,data)}
   e.image={data:assets.get(record.asset),source:record.author+' / Pexels · '+record.source,sourceUrl:record.source,license:record.license,asset:record.asset,meaning:record.meaning,entryId:e.id,senseId:e.id,review:record.review,sha256:record.sha256};e.imageTask={status:'ready',batch:record.batch};changed.push(e);
  }catch(err){e.imageTask={status:err.message.startsWith('图片获取失败')?'acquisition_failed':'load_failed',reason:err.message};changed.push(e);console.error('[photo asset]',record.id,err)}
 }
 if(changed.length)await persist(changed);
}
async function openLearningEntry(e){if(busy)return;if(round)await transition(()=>{round=null});if(round)return;$('quiz').replaceChildren(learningCard(e));$('quiz').scrollIntoView({block:'start'})}

let contentTaskState={};
async function applyBatchContent(){
 try{contentTaskState=(await fetch('batch/progress.json',{cache:'no-cache'}).then(r=>r.json())).tasks||{}}catch(err){console.error('[batch progress]',err)}
 let payload;try{const r=await fetch('assets/batch-content.json',{cache:'no-cache'});if(!r.ok)throw Error('HTTP '+r.status);payload=await r.json()}catch(err){console.error('[batch content]',err);return}
 const changed=[];for(const record of payload.records){const e=byId(record.id);if(!e||e.answer!==record.meaning)continue;let update=false;
 if(record.image&&!e.image){try{const decoded=new Image();decoded.src=record.image.data;await decoded.decode();if(!decoded.naturalWidth)throw Error('图片尺寸无效');e.image=record.image;e.imageTask={status:'ready'};update=true}catch(err){e.imageTask={status:'load_failed',reason:err.message};update=true}}
 if(record.morphology&&!e.morphology){e.morphology=record.morphology;update=true}if(update)changed.push(e)}if(changed.length)await persist(changed);
}

function contentStatusCounts(rows,kind){const counts={complete:0,pending:0,processing:0,review:0,...(kind==='image'?{manual:0}:{}),failed:0};for(const e of rows){let status=contentTaskState[kind+':'+e.id]?.status||'pending';if(kind==='image'&&e.imageTask?.status==='manual')status='manual';else if(kind==='image'&&e.image?.data&&!['load_failed','association_failed'].includes(e.imageTask?.status)||kind==='morphology'&&e.morphology?.status==='已核实')status='complete';else if(kind==='morphology'&&e.morphology)status='review';else if(kind==='image'&&['waiting','fetching','review','failed'].includes(e.imageTask?.status))status={waiting:'pending',fetching:'processing',review:'review',failed:'failed'}[e.imageTask.status];else if(kind==='image'&&['load_failed','association_failed','acquisition_failed'].includes(e.imageTask?.status))status='failed';else if(status==='complete')status='pending';counts[status in counts?status:'pending']++}return Object.entries(counts).map(([s,n])=>`${{complete:'完成',pending:'待处理',processing:'处理中',review:'待核对',manual:'疑难待人工处理',failed:'失败'}[s]} ${n}`).join(' · ')}
