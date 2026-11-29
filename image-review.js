'use strict';
// This screen records a user's explicit decision. It never impersonates a background vision service.
async function reviewRequest(method,query,body){
 let response;try{response=await fetch('/api/images'+(query?'?'+query:''),{method,headers:{'X-Local-Backup':'1',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(20000)})}catch(cause){throw Object.assign(Error('审核服务连接失败，未确认保存。请重试或刷新列表。'),{cause})}
 let result;try{result=await response.json()}catch(cause){throw Object.assign(Error('审核服务返回格式错误（HTTP '+response.status+'）。'),{cause})}
 if(!response.ok)throw Object.assign(Error(response.status===409?'候选已变化或正在被其他会话审核，请刷新列表。'+(result.error||''):'审核服务 HTTP '+response.status+'：'+(result.error||'请求失败')),{status:response.status,code:result.code});
 return result;
}
function reviewPlain(value){return new DOMParser().parseFromString(String(value||''),'text/html').body.textContent.trim()}
function openImageReview(trigger){
 if(round?.current&&round.current.selected===null){message('审核界面会显示词义。请先完成当前题，再打开图片审核。');return}
 const existing=$('image-review-dialog');if(existing){existing.showModal();return}
 const dialog=el('dialog',undefined,'image-review-dialog');dialog.id='image-review-dialog';dialog.setAttribute('aria-labelledby','image-review-title');
 const header=el('div',undefined,'image-review-header'),title=el('h2','候选图片审核');title.id='image-review-title';const close=button('关闭',()=>dialog.close(),'quiet');header.append(title,close);
 const capability=el('p','自动视觉审核未配置；下载候选需审核。此窗口只在你实际查看并提交后记录人工审核。','review-capability');
 const controls=el('div',undefined,'image-review-filters'),kindLabel=el('label','审核列表'),kind=el('select');kind.id='image-review-kind';kindLabel.htmlFor=kind.id;kind.append(new Option('普通待核对','review'),new Option('疑难待人工处理','manual'));kindLabel.append(kind);
 const itemLabel=el('label','候选词条（按学习优先级排列）'),items=el('select');items.id='image-review-items';itemLabel.htmlFor=items.id;itemLabel.append(items);const refresh=button('刷新列表',()=>loadList());controls.append(kindLabel,itemLabel,refresh);
 const counts=el('p','','image-review-counts'),notice=el('p','','image-review-notice');notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
 const content=el('div',undefined,'image-review-content'),word=el('h3','','review-word');word.lang='ru';const meaning=el('p','','review-meaning'),pos=el('p','','review-pos'),identity=el('p','','review-identity');
 const media=el('div',undefined,'review-media'),status=el('p','正在读取待核对列表…','review-task-status'),metadata=el('div',undefined,'review-metadata');
 const form=el('div',undefined,'review-decision-form'),label=el('label','判断依据（必填）：请描述你在图中看到的内容，以及它与本义项是否一致。'),reason=el('textarea');reason.id='image-review-reason';label.htmlFor=reason.id;reason.rows=3;reason.maxLength=2000;
 const actions=el('div',undefined,'review-decision-actions'),approve=button('匹配，发布图片',()=>submit('approve'),'primary'),reject=button('不匹配，拒绝并重找',()=>submit('reject')),manual=button('无法确认，转入疑难列表',()=>submit('manual'));
 actions.append(approve,reject,manual);form.append(label,reason,actions);content.append(word,meaning,pos,identity,media,status,metadata,form);dialog.append(header,capability,controls,counts,notice,content);
 const session=crypto.randomUUID();let tasks=[],current=null,lease=null,objectURL=null,generation=0,loading=true,submitting=false,decoded=false,closed=false,controller=null,pendingDecision=null;
 const buttons=[approve,reject,manual];
 function setControls(){for(const b of buttons)b.disabled=loading||submitting||!decoded||!lease;kind.disabled=items.disabled=refresh.disabled=submitting||loading;close.disabled=submitting;reason.disabled=submitting||!current}
 function showError(error){notice.textContent=error.message;notice.classList.add('bad');console.error('[image review]',error)}
 function clearMedia(){controller?.abort();controller=null;if(objectURL){URL.revokeObjectURL(objectURL);objectURL=null}media.replaceChildren();decoded=false}
 async function release(old){if(!old)return;try{await reviewRequest('POST','',{action:'release-review',id:old.id,leaseToken:old.token})}catch(error){console.error('[review lease release; expires automatically]',error)}}
 function addSourceLink(caption,value){try{const url=new URL(value);if(!['http:','https:'].includes(url.protocol))return;const link=el('a',caption);link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';metadata.append(link)}catch{}}
 async function loadList(){
  if(submitting||closed)return;const token=++generation;loading=true;current=null;clearMedia();const old=lease;lease=null;setControls();status.textContent='正在读取候选列表…';
  try{await release(old);const data=await reviewRequest('GET',new URLSearchParams({review:kind.value}).toString());if(token!==generation||closed)return;
   if(!Array.isArray(data.tasks))throw Error('审核列表格式不正确。');tasks=data.tasks;items.replaceChildren(...tasks.map(t=>new Option(t.lemma+' · '+(t.pos||'词性待核对'),t.id)));
   const c=data.counts||{};counts.textContent='普通待核对 '+(c.review??(kind.value==='review'?tasks.length:'—'))+' · 疑难待人工处理 '+(c.manual??(kind.value==='manual'?tasks.length:'—'))+' · 已完成 '+(c.complete??'—');
   capability.textContent=data.reviewCapability?.automatic?'后台视觉审核配置状态以任务记录为准；本窗口的提交仍记录为人工审核。':'自动视觉审核未配置；下载候选需审核。'+(data.reviewCapability?.reason?' '+data.reviewCapability.reason:'')+' 下载暂停不会关闭此审核入口。';
   loading=false;setControls();if(tasks.length){items.value=tasks[0].id;await selectTask()}else{word.textContent='暂无候选';meaning.textContent=pos.textContent=identity.textContent='';metadata.replaceChildren();status.textContent=kind.value==='manual'?'疑难列表为空。':'普通待核对列表为空；下载任务会按容量和图源限流继续。';form.hidden=true}
  }catch(error){if(token===generation&&!closed){loading=false;status.textContent='列表未加载成功。';setControls();showError(error)}}
 }
 async function selectTask(){
  if(submitting||closed)return;const task=tasks.find(t=>t.id===items.value);if(!task)return;const token=++generation;const old=lease;lease=null;current=task;loading=true;clearMedia();pendingDecision=null;reason.value='';form.hidden=false;metadata.replaceChildren();word.textContent=task.lemma;meaning.textContent='本义项：'+task.meaning;pos.textContent='词性：'+(task.pos||byId(task.id)?.pos||'待核对');identity.textContent='词条 ID / 义项 ID：'+task.id;status.textContent='正在取得本候选的审核权限…';setControls();
  const candidate=task.candidate||{},meta=candidate.extmetadata||{};metadata.append(el('p','作者：'+(reviewPlain(meta.Artist?.value)||'未提供')+' · 许可：'+(reviewPlain(meta.LicenseShortName?.value)||'未提供')));addSourceLink('查看素材来源',candidate.descriptionurl);addSourceLink('查看许可',meta.LicenseUrl?.value);if(task.reason)metadata.append(el('p','任务说明：'+task.reason));
  try{await release(old);if(!candidate.sha256)throw Error('候选缺少文件校验值，暂不能审核；请刷新或检查服务。');const claim=await reviewRequest('POST','',{action:'claim-review',id:task.id,candidateHash:candidate.sha256,owner:session});if(!claim.leaseToken)throw Error('服务未授予审核权限。');const acquired={id:task.id,token:claim.leaseToken};if(token!==generation||closed){await release(acquired);return}lease=acquired;
   const fetchController=new AbortController();controller=fetchController;const timeout=setTimeout(()=>fetchController.abort(),20000);let response,bytes,mime;
   try{response=await fetch('/api/images?'+new URLSearchParams({candidate:task.id,hash:candidate.sha256}),{headers:{'X-Local-Backup':'1'},cache:'no-store',signal:fetchController.signal});if(!response.ok)throw Error('候选图片读取失败（HTTP '+response.status+'）。');mime=response.headers.get('content-type')||candidate.mime||'application/octet-stream';bytes=await response.arrayBuffer()}finally{clearTimeout(timeout)}
   const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');if(hash!==candidate.sha256)throw Error('候选文件已变化，刷新后再审核。');if(token!==generation||closed)return;
   objectURL=URL.createObjectURL(new Blob([bytes],{type:mime}));const photo=el('img');photo.alt='待核对候选图片';photo.src=objectURL;await photo.decode();if(!photo.naturalWidth||!photo.naturalHeight)throw Error('候选图片无法解码。');if(token!==generation||closed)return;media.replaceChildren(photo);decoded=true;status.textContent='图片已加载。请实际查看后再判断；不能仅凭文件名或搜索命中通过。';
  }catch(error){if(token===generation&&!closed){clearMedia();status.textContent='本候选暂不能提交审核。';showError(error);const failed=lease;lease=null;await release(failed)}}finally{if(token===generation&&!closed){loading=false;setControls()}}
 }
 async function submit(decision){
  if(submitting||loading||!decoded||!lease||!current)return;const explanation=reason.value.trim();if(!explanation){notice.textContent='请填写具体判断依据。';reason.focus();return}
  const task=current,held=lease,key=JSON.stringify([task.id,task.candidate.sha256,decision,explanation]);if(pendingDecision?.key!==key)pendingDecision={key,requestId:crypto.randomUUID()};submitting=true;notice.classList.remove('bad');notice.textContent='正在保存审核结果…';setControls();
  try{const result=await reviewRequest('POST','',{action:'review',id:task.id,candidateHash:task.candidate.sha256,leaseToken:held.token,decision,reason:explanation,observations:explanation,actorType:'human',method:'用户在审核界面查看图片与义项对照',requestId:pendingDecision.requestId});if(result.saved!==true)throw Error('服务未确认审核结果保存，不能算审核完成。');lease=null;decoded=false;notice.textContent={approve:'审核通过，图片已保存并发布到该义项。',reject:'错误候选已拒绝并记录；将按限流规则寻找不同候选。',manual:'已转入疑难待人工处理列表，不发布图片，也不占普通待核对容量。'}[decision];pendingDecision=null;void pollImages();
  }catch(error){showError(error);if(error.status===409){decoded=false;lease=null;status.textContent='审核权限或候选已过期，请刷新列表。'}return}
  finally{submitting=false;setControls()}
  await loadList();
 }
 kind.addEventListener('change',()=>loadList());items.addEventListener('change',()=>selectTask());
 dialog.addEventListener('cancel',event=>{if(submitting){event.preventDefault();notice.textContent='审核结果正在保存，请稍候。'}});
 dialog.addEventListener('close',()=>{closed=true;generation++;clearMedia();const old=lease;lease=null;void release(old);dialog.remove();if(trigger?.isConnected)trigger.focus()},{once:true});document.body.append(dialog);dialog.showModal();close.focus();void loadList();
}
