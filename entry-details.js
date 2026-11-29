'use strict';
const morphologyLiveStatus=new Map();
const morphologyLabels={prefix:'前缀',root:'词根',suffix:'构词后缀',ending:'词尾',postfix:'后置成分'};
function entryRaw(e,...keys){return keys.map(k=>String(e.raw?.[k]??'').trim()).find(Boolean)||''}
function shortMorphologyStatus(e,task=morphologyLiveStatus.get(e.id)||contentTaskState['morphology:'+e.id]){
 if(task?.status==='failed')return '处理失败，可重试';
 return task?.status==='processing'&&task.active===true&&Date.now()-(task.checkedAt||0)<15000?'处理中':'待处理';
}
async function fetchMorphologyStatus(e){
 const response=await fetch('/api/morphology-status?id='+encodeURIComponent(e.id),{headers:{'X-Local-Backup':'1'},cache:'no-store',signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error('构词任务状态 HTTP '+response.status);
 const task=await response.json();if(task.id!==e.id)throw Error('构词任务标识不匹配');task.checkedAt=Date.now();morphologyLiveStatus.set(e.id,task);return task;
}
function morphologyBody(e){
 const body=el('div',undefined,'morphology-body'),m=e.morphology;
 if(!m){body.append(el('p',shortMorphologyStatus(e),'morphology-status'));return body}
 body.append(el('p',m.status==='已核实'?'已核实':'待核对','morphology-status'));
 const line=el('div',undefined,'morphemes');line.lang='ru';
 for(const part of m.parts||[]){const span=el('span',part.text,'morph-'+part.kind);span.title=(morphologyLabels[part.kind]||part.kind)+'：'+(part.note||'');line.append(span)}
 body.append(line);
 for(const part of m.parts||[])body.append(el('p',(morphologyLabels[part.kind]||part.kind)+' '+(part.text||'∅')+'：'+(part.note||''),'morpheme-note'));
 if(m.note)body.append(el('p',m.note));if(m.related)body.append(el('p','相关词：'+m.related));
 return body;
}
function entryDetails(e,open=false){
 const details=el('details',undefined,'entry-details');details.dataset.entryId=e.id;details.open=open;
 const summary=el('summary'),toggle=el('span',open?'收起':'展开','details-toggle-label');summary.append(el('span','词条详情'),toggle);details.append(summary);
 const body=el('div',undefined,'entry-details-body');
 body.append(el('p','中文释义：'+e.answer,'detail-meaning'),el('p','词性：'+(e.pos||'待核对'),'detail-pos'));
 function block(title){const section=el('section',undefined,'detail-block');section.append(el('h3',title,'detail-title'));body.append(section);return section}
 const usage=block('接格与常用搭配');usage.append(el('p','接格：'+(entryRaw(e,'接格关系','接格')||'待核对')));
 const notes=[...new Set([entryRaw(e,'用法'),entryRaw(e,'常见搭配','常用搭配','搭配')].filter(Boolean))];
 for(const text of notes)usage.append(el('p',text,'detail-text'));if(!notes.length)usage.append(el('p','常用搭配：待补充','detail-muted'));
 const examples=block('例句');let example=entryRaw(e,'例句');
 if(!example){const ru=entryRaw(e,'俄语例句','俄语'),zh=entryRaw(e,'例句翻译','例句中文翻译','中文例句');example=[ru&&'俄语：'+ru,zh&&'中文：'+zh].filter(Boolean).join('\n')}
 if(example){for(const text of example.replace(/([^\n])\s*(中文[：:])/g,'$1\n$2').split(/\r?\n/).filter(t=>t.trim())){const p=el('p',text,'detail-example');if(/^(?:[①-⑳\d.、\s]*)俄语[：:]/u.test(text)||/^[А-Яа-яЁё]/u.test(text))p.lang='ru';examples.append(p)}}else examples.append(el('p','待补充','detail-muted'));
 block('构词分析').append(morphologyBody(e));details.append(body);
 let timer=null;
 async function refreshStatus(){if(!details.isConnected||!details.open){clearInterval(timer);timer=null;return}if(e.morphology)return;
  try{const task=await fetchMorphologyStatus(e);if(details.isConnected&&details.dataset.entryId===e.id)details.querySelector('.morphology-status').textContent=shortMorphologyStatus(e,task)}catch(err){if(details.isConnected)details.querySelector('.morphology-status').textContent=shortMorphologyStatus(e);console.error('[morphology status]',err)}
 }
 details.addEventListener('toggle',()=>{toggle.textContent=details.open?'收起':'展开';if(details.open){void refreshStatus();if(!timer&&!e.morphology)timer=setInterval(refreshStatus,10000)}else{clearInterval(timer);timer=null}});
 return details;
}
function imageEditor(e,box){
 const input=el('input');input.type='file';input.accept='image/png,image/jpeg,image/webp';input.hidden=true;input.className='image-file-input';input.setAttribute('aria-label','为 '+e.word+' 上传图片');
 const edit=button(e.image?.data?'更换图片':'上传图片',()=>{box.dataset.uploading='true';input.click()},'image-edit-button');edit.type='button';
 input.addEventListener('cancel',()=>{delete box.dataset.uploading;if(box.isConnected){refreshImageSlots([byId(e.id)||e]);[...document.querySelectorAll('.picture-slot')].find(n=>n.dataset.entryId===e.id)?.querySelector('.image-edit-button')?.focus()}});
 input.onchange=async()=>{const f=input.files[0];if(!f){delete box.dataset.uploading;return}box.dataset.uploading='true';edit.disabled=true;
  const release=()=>{delete box.dataset.uploading;edit.disabled=false;input.value=''};
  // Opening a chooser does not write state. Wait only after selection, before taking the save lock.
  for(let n=0;busy&&n<150;n++)await new Promise(resolve=>setTimeout(resolve,100));
  if(busy){release();message('当前保存尚未结束，图片未保存，请稍后重试。');return}
  const current=byId(e.id);if(!current||current.answer!==e.answer){release();message('词条已变化，请重新选择图片。');return}
  busy=true;const before={image:current.image,imageTask:current.imageTask};let bitmap;
  try{bitmap=await createImageBitmap(f);const canvas=document.createElement('canvas'),ratio=Math.min(1,640/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
   current.image={data:canvas.toDataURL('image/webp',.8),source:'用户自行上传：'+f.name,meaning:current.answer,entryId:current.id,senseId:current.id,origin:'user_upload',updatedAt:new Date().toISOString(),version:crypto.randomUUID()};current.imageTask={status:'complete',reason:null,attempts:current.imageTask?.attempts||0};await persist([current]);
   delete box.dataset.uploading;const connected=box.isConnected;refreshImageSlots([current]);if(connected){const replacement=[...document.querySelectorAll('.picture-slot')].find(n=>n.dataset.entryId===current.id);replacement?.querySelector('.image-edit-button')?.focus()}message(current.word+' 的图片已保存。');
  }catch(err){for(const key of ['image','imageTask']){if(before[key]===undefined)delete current[key];else current[key]=before[key]}message('图片保存失败：'+err.message)}finally{bitmap?.close();busy=false;release()}
 };return [edit,input];
}
function entrySettings(e,trigger){
 document.getElementById('entry-settings-dialog')?.remove();
 const dialog=el('dialog',undefined,'entry-settings-dialog');dialog.id='entry-settings-dialog';dialog.setAttribute('aria-labelledby','entry-settings-title');dialog.dataset.entryId=e.id;
 const header=el('div',undefined,'entry-settings-header'),close=button('关闭',()=>dialog.close(),'quiet');header.append(el('h2','学习记录与设置 · '+e.word));header.firstChild.id='entry-settings-title';header.append(close);dialog.append(header);
 const notice=el('p',undefined,'settings-notice');notice.setAttribute('role','status');dialog.append(notice);
 function section(title){const s=el('section',undefined,'settings-section');s.append(el('h3',title));dialog.append(s);return s}
 const info=section('学习记录');info.append(el('p','原形：'+(e.lemma||e.word)));
 const l=e.learning;info.append(el('p',l?'阶段 '+(l.stage+1)+' · 最近学习：'+(l.last?new Date(l.last).toLocaleString():'尚未记录')+' · 下次复习：'+(l.next?new Date(l.next).toLocaleString():'尚未安排'):'尚未学习；历史尚未记录'));
 if(l?.history?.length){const list=el('ul',undefined,'review-history');for(const h of l.history)list.append(el('li',new Date(h.at).toLocaleString()+' · '+({correct:'独立答对',wrong:'答错',unknown:'不知道',hinted:'提示后答对',learned:'首次学习'}[h.result]||h.result)+' → '+new Date(h.next).toLocaleString()));info.append(list)}
 const configSection=section('复习设置'),label=el('label','复习间隔（天，逗号分隔）'),config=el('input');config.id='entry-review-intervals';label.htmlFor=config.id;config.value=(l?.intervals||defaultIntervals).join(',');
 configSection.append(label,config,button('保存复习间隔',async()=>{if(busy)return;const days=config.value.split(',').map(Number);if(!days.length||days.some(n=>!Number.isFinite(n)||n<=0)){notice.textContent='请输入正数天数。';return}if(!e.learning){notice.textContent='请先学习本词。';return}const old=e.learning.intervals;busy=true;e.learning.intervals=days;try{await persist([e]);notice.textContent='复习间隔已保存。'}catch(err){e.learning.intervals=old;notice.textContent=err.message}finally{busy=false}}));
 const manager=section('任务管理'),taskText=el('p','正在读取任务状态…');manager.append(taskText);
 fetchMorphologyStatus(e).then(task=>{if(dialog.isConnected)taskText.textContent='构词任务：'+(task.status==='complete'?'已完成':task.status==='review'?'词典资料已取得，分析待核对':shortMorphologyStatus(e,task))+(task.reason?'。'+task.reason:'')}).catch(()=>{if(dialog.isConnected)taskText.textContent='暂时无法读取实时任务状态。'});
 if(e.morphology?.source)manager.append(el('p','构词资料来源：'+e.morphology.source));
 const edit=el('details',undefined,'morphology-editor');edit.append(el('summary','录入或修改构词分析'));const input=el('textarea');input.rows=8;input.setAttribute('aria-label','构词分析 JSON');input.value=JSON.stringify(e.morphology||{parts:[{text:e.lemma||e.word,kind:'root',note:'待核对'}],note:'待核对',source:'',related:'',status:'待核对'},null,2);edit.append(input,button('保存分析',async()=>{if(busy)return;const current=byId(e.id);if(!current||current.answer!==e.answer){notice.textContent='词条已变化，请重新打开设置。';return}const old=current.morphology;
  try{const m=JSON.parse(input.value);if(!m.source||!Array.isArray(m.parts)||m.parts.map(p=>p.text).join('').normalize('NFC')!==(current.lemma||current.word).normalize('NFC'))throw Error('请填写来源，各部分须完整拼回词典原形（保留重音）。');if(m.parts.some(p=>!Object.hasOwn(morphologyLabels,p.kind)||/^\p{M}/u.test(p.text)))throw Error('成分类型无效或组合重音被拆开。');m.status='待核对（用户录入）';busy=true;current.morphology=m;await persist([current]);for(const d of document.querySelectorAll('.entry-details'))if(d.dataset.entryId===current.id)d.querySelector('.morphology-body').replaceWith(morphologyBody(current));notice.textContent='分析已保存，核实前保留待核对标记。'}catch(err){current.morphology=old;notice.textContent=err.message}finally{busy=false}
 }));manager.append(edit);
 dialog.addEventListener('close',()=>{dialog.remove();if(trigger?.isConnected)trigger.focus()},{once:true});document.body.append(dialog);dialog.showModal();close.focus();
}
