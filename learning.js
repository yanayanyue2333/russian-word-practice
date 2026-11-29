'use strict';
const defaultIntervals=[1,3,7,14,30];
const due=e=>e.learning?e.learning.next<=Date.now():e.mastered;
function schedule(e,result,now=Date.now()){
 const l=e.learning||(e.learning={stage:-1,next:null,history:[],intervals:[...defaultIntervals]});
 if(result==='correct'){l.stage=Math.min(l.stage+1,l.intervals.length-1);l.next=now+l.intervals[l.stage]*86400000}
 else{if(result!=='hinted')l.stage=-1;l.next=now+600000}
 l.last=now;l.history.push({at:now,result,next:l.next,stage:l.stage,usedHint:false});
}
function recordReview(e,q){const result=q.correct&&q.hinted?'hinted':q.outcome;schedule(e,result);e.learning.history.at(-1).usedHint=!!q.hinted;if(result!=='correct')e.mastered=false;if(result==='hinted'){q.correct=false;q.outcome='hinted'}}
async function migrateLearning(){
 const old=entries.filter(e=>!e.learningMigrated);if(!old.length){await applyLearningCatalog();return}
 await new Promise((resolve,reject)=>{const t=db.transaction('meta','readwrite');t.objectStore('meta').put({id:'before-learning-'+Date.now(),backup:{format:1,storeId,entries:structuredClone(entries),meta:backupMeta()}});t.oncomplete=resolve;t.onerror=()=>reject(t.error)});
 const now=Date.now();for(const e of old){e.learningMigrated=true;if(e.mastered&&!e.learning)e.learning={stage:-1,next:now,last:null,history:[],intervals:[...defaultIntervals]}}
 await persist(old);await applyLearningCatalog();
}
function entryPicture(e){
 const box=el('div',undefined,'picture-slot');box.dataset.entryId=e.id;watchImages([e]);
 const media=el('div',undefined,'picture-media');
 if(e.image?.data){const img=el('img');img.src=e.image.data;img.alt='词义情境图片';img.loading='lazy';img.className='sense-photo';img.onerror=()=>{media.replaceChildren(el('p','图片加载失败','picture-message'));recordImageLoadFailure(e.id,e.image.data)};media.append(img)}else media.append(el('p',imageQueueMessage(e),'picture-message'));
 box.append(media);
 if(!(round?.current?.id===e.id&&round.current.selected===null))box.append(...imageEditor(e,box));
 return box;
}
function learningCard(e,imageOnly=false,detailsOnly=false){
 if(imageOnly)return entryPicture(e);
 const card=el('section',undefined,'learning-card');card.dataset.entryId=e.id;
 if(!detailsOnly){const word=el('h3',e.word);word.lang='ru';card.append(word,entryPicture(e))}
 const settings=button('学习记录与设置',()=>entrySettings(e,settings),'entry-settings-button');
 card.append(entryDetails(e,!detailsOnly),settings);return card;
}
function learningDashboard(){
 let host=$('learningHome');if(!host){host=el('section',undefined,'panel');host.id='learningHome';$('quiz').before(host)}host.replaceChildren();host.append(queueControls());const rows=range(),fresh=rows.filter(e=>!e.learning),today=new Date().toLocaleDateString();const events=rows.flatMap(e=>e.learning?.history||[]);host.append(el('h2','学习与复习'),el('p',`现在到期 ${rows.filter(due).length} · 尚未学习 ${fresh.length} · 今日已复习 ${rows.filter(e=>e.learning?.history.some(h=>h.result!=='learned'&&new Date(h.at).toLocaleDateString()===today)).length} · 有答错记录 ${rows.filter(e=>e.errors>0).length} · 有不知道记录 ${rows.filter(e=>e.unknown>0).length}`));
 host.append(el('p','图片：'+contentStatusCounts(rows,'image'),'image-content-counts'),el('p','构词：'+contentStatusCounts(rows,'morphology')));
 host.append(button('学习新词',async()=>{if(busy)return;const e=fresh[0];if(!e){message('当前范围没有新词');return}await transition(()=>{round=null});const box=$('quiz');box.replaceChildren(learningCard(e),button('学完了，10 分钟后检查',async()=>{if(busy)return;busy=true;const old=structuredClone(e);try{schedule(e,'learned');await persist([e]);render()}catch(err){Object.assign(e,old);failure(err)}finally{busy=false}}))}),button('今日复习',()=>{if(!rows.some(due)){message('当前没有到期词');return}start()}));
 const details=el('details');details.append(el('summary','每日复习数量与未来七天安排（真实记录）'));const counts={};for(const h of events){if(h.result==='learned')continue;const d=new Date(h.at).toLocaleDateString();counts[d]=(counts[d]||0)+1}for(const [d,n] of Object.entries(counts)){details.append(el('p',`${d}：${n} 次`));const bar=el('progress');bar.max=Math.max(1,...Object.values(counts));bar.value=n;bar.setAttribute('aria-label',`${d}复习${n}次`);details.append(bar)}for(let i=0;i<7;i++){const d=new Date();d.setDate(d.getDate()+i);const label=d.toLocaleDateString();details.append(el('p',`${label} 待复习：${rows.filter(e=>e.learning&&new Date(e.learning.next).toLocaleDateString()===label).length} 词`))}host.append(details);
}

async function showImageHint(q,e){
 if(busy||q.selected!==null||q.hinted||!e.image?.data)return;
 busy=true;q.hinted=true;
 try{await persist()}catch(err){q.hinted=false;failure(err)}finally{busy=false;render()}
}
