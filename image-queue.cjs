const fs=require('fs'),path=require('path'),crypto=require('crypto');
module.exports=function(base,dir){
 const file=path.join(dir,'image-queue.json'),events=path.join(dir,'image-events.jsonl');fs.mkdirSync(dir,{recursive:true});
 let state={paused:false,tasks:{}},running=false,dirty=false,failures=0,storageError=null;
 try{if(fs.existsSync(file))state=JSON.parse(fs.readFileSync(file,'utf8'))}catch(e){const preserved=file+'.unreadable-'+Date.now();fs.copyFileSync(file,preserved);state.recovery={file:preserved,error:e.message};dirty=true;console.error('[image queue recovery]',preserved,e.message)}
 const values=s=>Array.isArray(s?.tasks)?s.tasks:Object.values(s?.tasks||{});
 function normalizeImage(image){if(!image?.data?.startsWith('data:application/octet-stream;base64,'))return image;const encoded=image.data.slice(37),head=Buffer.from(encoded.slice(0,40),'base64');let mime;if(head[0]===255&&head[1]===216)mime='image/jpeg';else if(head.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))mime='image/png';else if(head.subarray(0,4).toString()==='RIFF'&&head.subarray(8,12).toString()==='WEBP')mime='image/webp';return mime?{...image,data:'data:'+mime+';base64,'+encoded}:image}
 const hasImage=(image,id)=>{image=normalizeImage(image);return typeof image?.data==='string'&&/^data:image\/(?:jpeg|png|webp|svg\+xml)[;,]/.test(image.data)&&image.data.length>80&&(!image.entryId||image.entryId===id)&&(!image.senseId||image.senseId===id)};
 const uploaded=image=>image?.origin==='user_upload'||/^用户自行上传[:：]/.test(image?.source||'');
 const imageTime=image=>Math.max(0,...[image?.updatedAt,image?.review?.reviewedAt].map(value=>Date.parse(value)||0));
 const imageVersion=image=>image?.version||image?.review?.requestId||null;
 // User selections take priority; two server images or two uploads are ordered by
 // their saved revision time. A stale client must not undo a newer reviewed image.
 function chooseImage(current,incoming,id){
  current=normalizeImage(current);incoming=normalizeImage(incoming);
  if(!hasImage(incoming,id))return hasImage(current,id)?current:undefined;
  if(!hasImage(current,id))return incoming;
  if(uploaded(current)!==uploaded(incoming))return uploaded(incoming)?incoming:current;
  if(imageVersion(current)&&imageVersion(current)===imageVersion(incoming))return current;
  const a=imageTime(current),b=imageTime(incoming);
  if(b>a)return incoming;if(a>b)return current;
  // A first legacy migration may carry the user's existing choice. Once adopted,
  // sync stamps it, so another old browser cannot roll it back on the next save.
  if(!a&&!b&&uploaded(incoming)&&!imageVersion(current)&&!imageVersion(incoming))return incoming;
  return current;
 }
 function stampLegacyUpload(image){return uploaded(image)&&!imageTime(image)?{...image,origin:'user_upload',updatedAt:new Date().toISOString(),version:imageVersion(image)||'legacy-upload-'+crypto.createHash('sha256').update(image.data).digest('hex')}:image}
 function normalize(t){const next={...t,image:normalizeImage(t.image),senseId:t.id,attempts:Number(t.attempts)||0,priority:Number(t.priority)||0};delete next.fetchToken;if(next.status==='fetching')next.status='waiting';if(next.status==='complete'&&!hasImage(next.image,next.id)){next.status='waiting';next.reason='历史完成标志没有实际图片，已重新排队';delete next.image}return next}
 const initial=values(state);state.tasks={};for(const t of initial)if(typeof t?.id==='string'){state.tasks[t.id]=normalize(t);if(t.status!==state.tasks[t.id].status)dirty=true}
 if(state.paused&&/^连续获取失败3次/.test(state.pauseReason||'')&&/未找到许可明确/.test(state.pauseReason)){state.paused=false;state.pauseReason=null;dirty=true}
 let legacy={};try{legacy=JSON.parse(fs.readFileSync(path.join(base,'batch/progress.json'),'utf8')).tasks||{}}catch{}
 for(const t of Object.values(state.tasks)){const old=legacy['image:'+t.id];if(t.attempts===0&&!t.image&&!t.reviews?.length&&old&&['review','failed'].includes(old.status)){t.status=old.status;t.reason=old.reason;t.candidate=old.candidate;t.legacyEvidence=old.evidence;dirty=true}}
 // Keep previous semantic rejections: do not download the same rejected search hit again.
 for(const t of Object.values(state.tasks)){const old=legacy['image:'+t.id];if(!t.reviews?.length&&old?.phase==='semantic_review'&&old.status==='failed'&&old.candidate?.descriptionurl){t.rejectedSources=[...new Set([...(t.rejectedSources||[]),old.candidate.descriptionurl])];if(t.status==='review'&&t.candidate?.descriptionurl===old.candidate.descriptionurl){t.status='failed';t.reason=old.reason;t.failureKind='semantic_rejected'}dirty=true}}
 function save(){let fd;try{fd=fs.openSync(file+'.tmp','w');fs.writeFileSync(fd,JSON.stringify(state));fs.fsyncSync(fd);fs.closeSync(fd);fd=null;fs.renameSync(file+'.tmp',file);dirty=false;storageError=null}catch(e){if(fd!==undefined&&fd!==null)fs.closeSync(fd);dirty=true;storageError=e.message;e.code='QUEUE_DISK_WRITE';throw e}}
 const reviewer=require('./image-review.cjs')(base,dir,state,save);
 const canonical=u=>{try{const v=new URL(u);v.search='';v.hash='';return v.href}catch{return u}};
 function event(t,name){dirty=true;save();try{fs.appendFileSync(events,JSON.stringify({at:new Date().toISOString(),id:t.id,event:name,status:t.status,reason:t.reason})+'\n')}catch(e){state.auditError={at:new Date().toISOString(),message:e.message};dirty=true;console.error('[image queue audit log]',e.message)}}
 function sync(entries,priority=false){for(const e of entries){if(!e||typeof e.id!=='string'||typeof e.lemma!=='string'||typeof e.answer!=='string')continue;let t=state.tasks[e.id];if(!t){t=state.tasks[e.id]={id:e.id,senseId:e.id,lemma:e.lemma,meaning:e.answer,status:'waiting',attempts:0,priority:0};const old=legacy['image:'+e.id];if(old&&['review','failed'].includes(old.status)){t.status=old.status;t.reason=old.reason;t.candidate=old.candidate;t.legacyEvidence=old.evidence;if(old.phase==='semantic_review'&&old.status==='failed'&&old.candidate?.descriptionurl)t.rejectedSources=[old.candidate.descriptionurl]}dirty=true}if(t.meaning!==e.answer)continue;if(e.pos)t.pos=e.pos;if(e.raw?.用法)t.usage=e.raw.用法;if(priority){t.priority=Date.now();dirty=true}
  const selected=chooseImage(t.image,e.image,e.id);
  if(hasImage(selected,e.id)&&(selected!==t.image||t.status!=='complete')){const image=stampLegacyUpload(selected);t.image={...image,originalMeaning:image.originalMeaning||image.meaning,meaning:e.answer,entryId:e.id,senseId:e.id};t.status='complete';t.reason=null;delete t.retryAt;delete t.fetchToken;delete t.reviewLease;dirty=true}
 }}
 // Content-only merge: learning fields always remain from the supplied entry.
 function enrich(e,previous){const t=state.tasks[e.id];let image=normalizeImage(e.image);if(previous?.answer===e.answer)image=chooseImage(image,previous.image,e.id);if(t?.meaning===e.answer&&t.status==='complete')image=chooseImage(image,t.image,e.id);
  const imageTask=t?.meaning===e.answer?{status:hasImage(image,e.id)?'complete':t.status,reason:hasImage(image,e.id)?null:t.reason,attempts:t.attempts,paused:!!state.paused}:e.imageTask;
  return image!==e.image||JSON.stringify(imageTask)!==JSON.stringify(e.imageTask)?{...e,...(image?{image}:{}),imageTask}:e;
 }
 async function fetchBytes(url){let r;try{r=await fetch(url,{headers:{'User-Agent':'RussianVocabularyLearning/1.0'},signal:AbortSignal.timeout(15000)})}catch(e){throw Error('网络请求失败：'+e.message)}if(!r.ok){const e=Error('HTTP '+r.status);e.httpStatus=r.status;if(r.status===429)state.nextNetworkAt=Date.now()+Math.max(60000,Number(r.headers?.get('retry-after'))*1000||300000);throw e}let bytes;try{bytes=await r.arrayBuffer()}catch(e){throw Error('网络请求失败：读取响应正文失败：'+e.message)}const a=Buffer.from(bytes);if(a.length>12000000)throw Error('图片或响应超过12MB');return a}
 async function tick(){if(running||storageError)return;running=true;
 try{let approved=[];try{approved=JSON.parse(fs.readFileSync(path.join(base,'assets/batch-content.json'),'utf8')).records||[]}catch{}
 const approvedById=new Map(approved.filter(r=>r.image?.review?.status==='verified'&&hasImage(r.image,r.id)).map(r=>[r.id,r]));
 const local=t=>{const r=approvedById.get(t.id);return r?.meaning===t.meaning&&!hasImage(t.image,t.id)};
 const reviewLimit=Number(process.env.IMAGE_REVIEW_LIMIT||100),reviewCount=Object.values(state.tasks).filter(t=>t.status==='review').length;
 const waitingForReview=reviewCount>=reviewLimit?'已有'+reviewCount+'张候选图待逐义项核对，核对后自动继续获取':null;if(state.blockedReason!==waitingForReview){state.blockedReason=waitingForReview;dirty=true}
 const t=Object.values(state.tasks).filter(t=>local(t)||!state.paused&&!waitingForReview&&(!state.nextNetworkAt||state.nextNetworkAt<=Date.now())&&t.status==='waiting'&&(!t.retryAt||t.retryAt<=Date.now())).sort((a,b)=>Number(local(b))-Number(local(a))||b.priority-a.priority)[0];if(!t)return;
 const before={...t},fetchToken=crypto.randomUUID();
 const ownsTask=()=>state.tasks[t.id]===t&&t.fetchToken===fetchToken;
 try{t.fetchToken=fetchToken;t.status='fetching';t.attempts++;event(t,'started');const ready=approvedById.get(t.id);
 if(ready?.meaning===t.meaning){t.image=ready.image;t.status='complete';t.reason=null;delete t.retryAt;failures=0;event(t,'published');return}
 state.nextNetworkAt=Date.now()+Number(process.env.IMAGE_NETWORK_DELAY_MS||15000);const searchQuery=t.searchPlan?.queries?.[t.searchPlan.index||0]||t.lemma;const u=new URL('https://commons.wikimedia.org/w/api.php');Object.entries({action:'query',format:'json',generator:'search',gsrsearch:searchQuery+' filetype:bitmap',gsrnamespace:'6',gsrlimit:t.searchPlan?'8':'3',prop:'imageinfo',iiprop:'url|extmetadata|mime',iiurlwidth:'800'}).forEach(([k,v])=>u.searchParams.set(k,v));
 const response=await fetchBytes(u);if(!ownsTask()||t.status!=='fetching')return;const j=JSON.parse(response.toString());if(j.error)throw Error('图源接口错误：'+(j.error.info||j.error.code));const i=Object.values(j.query?.pages||{}).sort((a,b)=>(a.index??999)-(b.index??999)).flatMap(p=>p.imageinfo||[]).find(i=>/image\/(jpeg|png)/.test(i.mime)&&/CC0|CC BY|Public domain/i.test(i.extmetadata?.LicenseShortName?.value||'')&&![i.descriptionurl,i.url,i.thumburl].some(u=>(t.rejectedSources||[]).map(canonical).includes(canonical(u))));if(!i){if(t.searchPlan&&(t.searchPlan.index||0)+1<t.searchPlan.queries.length){t.searchPlan.index=(t.searchPlan.index||0)+1;t.status='waiting';t.attempts=0;t.reason='本次检索未找到可用候选，冷却后换用下一条义项检索';t.retryAt=state.nextNetworkAt;event(t,'query_advanced');return}throw Error('未找到许可明确且未被语义核对排除的候选图')}
 const bytes=await fetchBytes(i.thumburl||i.url);if(!ownsTask()||t.status!=='fetching')return;if(i.mime==='image/jpeg'&&!(bytes[0]===255&&bytes[1]===216)||i.mime==='image/png'&&bytes.subarray(1,4).toString()!=='PNG')throw Error('图源返回的文件不是声明的图片格式');
 const contentHash=crypto.createHash('sha256').update(bytes).digest('hex');if(t.rejectedHashes?.includes(contentHash)){t.rejectedSources=[...new Set([...(t.rejectedSources||[]),i.descriptionurl].map(canonical))];const error=Error('候选与已拒绝图片内容相同，等待其他图片');error.code='REJECTED_CONTENT';throw error}const name=crypto.createHash('sha256').update(t.id).digest('hex')+'-'+contentHash.slice(0,16)+(i.mime==='image/png'?'.png':'.jpg');fs.mkdirSync(path.join(dir,'image-candidates'),{recursive:true});fs.writeFileSync(path.join(dir,'image-candidates',name),bytes);t.candidate={...i,file:name,sha256:contentHash,searchQuery};t.status='review';t.reason='候选已下载，等待逐义项视觉核对';delete t.retryAt;failures=0;event(t,'candidate_saved');
 }catch(e){if(!ownsTask())return;if(e.code==='QUEUE_DISK_WRITE'){for(const key of Object.keys(t))delete t[key];Object.assign(t,before);throw e}t.reason=e.message;const rejectedAgain=e.code==='REJECTED_CONTENT';const unavailable=/^(?:HTTP (?:429|5\d\d|403)|网络请求失败)/.test(e.message);t.failureKind=unavailable?'source_unavailable':rejectedAgain?'semantic_rejected_duplicate':/未找到许可明确/.test(e.message)?'no_licensed_candidate':'resource_error';t.status=(unavailable||rejectedAgain)&&t.attempts<3?'waiting':'failed';if(unavailable||rejectedAgain)t.retryAt=Math.max(state.nextNetworkAt||0,Date.now()+t.attempts*Number(process.env.IMAGE_RETRY_DELAY_MS||15000));else delete t.retryAt;failures=unavailable?failures+1:0;if(failures>=3){state.paused=true;state.pauseReason='连续获取失败3次，已暂停；最近错误：'+e.message}event(t,'fetch_failed')}
 finally{if(ownsTask()){delete t.fetchToken;dirty=true}}
 }finally{running=false}}
 const timer=setInterval(()=>{try{if(dirty)save()}catch(e){console.error('[image queue save]',e.message);return}tick().catch(e=>console.error('[image queue]',e.message))},Number(process.env.IMAGE_TICK_MS||3000));timer.unref();
 function restore(s){
  if(!Object.keys(state.tasks).length&&typeof s.paused==='boolean'){state.paused=s.paused;state.pauseReason=s.pauseReason;state.nextNetworkAt=s.nextNetworkAt}
  for(const t of values(s)){
   if(typeof t?.id!=='string')continue;const old=state.tasks[t.id];
   if(!old){state.tasks[t.id]=normalize(t);dirty=true;continue}
   if(old.meaning!==t.meaning)continue;
   // A backup supplements the live queue. It must not replace a newer rejection,
   // a reviewer lease, download ownership or the accumulated review history.
   const reviewKey=r=>r.requestId||JSON.stringify([r.sha256,r.decision,r.reviewedAt]);
   const mergedReviews=[...new Map([...(t.reviews||[]),...(old.reviews||[])].map(r=>[reviewKey(r),r])).values()];
   const rejectedSources=[...new Set([...(t.rejectedSources||[]),...(old.rejectedSources||[])].map(canonical))];
   const rejectedHashes=[...new Set([...(t.rejectedHashes||[]),...(old.rejectedHashes||[])])];
   for(const [key,value]of Object.entries({reviews:mergedReviews,rejectedSources,rejectedHashes}))if(JSON.stringify(old[key]||[])!==JSON.stringify(value)){old[key]=value;dirty=true}
   const incoming=normalizeImage(t.image),source=incoming?.sourceUrl||incoming?.source;
   let rejected=!!incoming?.sha256&&rejectedHashes.includes(incoming.sha256)||!!source&&rejectedSources.includes(canonical(source));
   if(!rejected&&incoming?.data?.includes(';base64,')&&rejectedHashes.length){const hash=crypto.createHash('sha256').update(Buffer.from(incoming.data.split(';base64,')[1],'base64')).digest('hex');rejected=rejectedHashes.includes(hash)}
   const selected=chooseImage(old.image,rejected?undefined:incoming,old.id);
   if(hasImage(selected,old.id)&&(selected!==old.image||old.status!=='complete')){old.image=stampLegacyUpload(selected);old.status='complete';old.reason=null;delete old.retryAt;delete old.fetchToken;delete old.reviewLease;dirty=true}
  }
 }
 function configureSearch(plans){
  if(!Array.isArray(plans)||plans.length>300)throw Object.assign(Error('检索计划数量无效'),{httpStatus:400});
  for(const p of plans)if(!state.tasks[p.id]||state.tasks[p.id].meaning!==p.meaning||!Array.isArray(p.queries)||!p.queries.length||p.queries.length>4||p.queries.some(s=>typeof s!=='string'||!s.trim()||s.length>160)||!p.reason)throw Object.assign(Error('检索计划缺少准确义项、关键词或依据'),{httpStatus:400});
  let updated=0;const skipped=[];
  for(const p of plans){const t=state.tasks[p.id],key=crypto.createHash('sha256').update(JSON.stringify([p.meaning,p.queries])).digest('hex');
   if(['complete','fetching','review'].includes(t.status)||t.reviewLease?.expiresAt>Date.now()||t.searchPlan?.key===key){skipped.push({id:t.id,status:t.status,reason:'已完成、正在执行、候选尚待查看或相同计划已保存'});continue}
   t.searchHistory=[...(t.searchHistory||[]),{at:new Date().toISOString(),previousStatus:t.status,previousReason:t.reason,previousCandidate:t.candidate,previousPlan:t.searchPlan}];
   t.searchPlan={key,queries:p.queries.map(s=>s.trim()),meaning:p.meaning,pos:t.pos,reason:p.reason,index:0,createdAt:new Date().toISOString()};t.status='waiting';t.reason='已按当前义项调整检索，等待限流调度';t.attempts=0;t.retryAt=Math.max(Date.now(),state.nextNetworkAt||0);t.priority=Date.now()+(Number(p.priority)||0);delete t.reviewLease;updated++;
  }save();return {saved:true,updated,skipped};
 }
 async function api(req,res){const send=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(v))};
 const requested=new URL(req.url,'http://localhost');if(req.method==='GET'&&requested.searchParams.has('candidate')){if(req.headers['sec-fetch-site']==='cross-site'||req.headers.origin&&req.headers.origin!=='http://'+req.headers.host)return send(403,{error:'仅允许本站访问'});return reviewer.serveCandidate(requested.searchParams.get('candidate'),res)}
 if(req.headers['x-local-backup']!=='1'||req.headers.origin&&req.headers.origin!=='http://'+req.headers.host||req.headers['sec-fetch-site']==='cross-site')return send(403,{error:'仅允许本站访问'});
 try{const url=new URL(req.url,'http://localhost');if(req.method==='GET'){if(url.searchParams.has('review'))return send(200,reviewer.list(url.searchParams.get('review')==='manual'?'manual':'review'));const ids=url.searchParams.getAll('id');return send(200,{paused:state.paused,pauseReason:state.pauseReason,blockedReason:state.blockedReason,storageError,reviewCapability:reviewer.capability,tasks:ids.length?ids.map(id=>state.tasks[id]).filter(Boolean):Object.values(state.tasks)})}
 if(req.method!=='POST')return send(405,{});let parts=[],n=0;for await(const chunk of req){n+=chunk.length;if(n>12000000)return send(413,{error:'请求过大'});parts.push(chunk)}const body=JSON.parse(Buffer.concat(parts));if(['review','claim-review','release-review'].includes(body.action))return send(200,reviewer.act(body));
 if(body.action==='set-search')return send(200,configureSearch(body.plans));
 if(body.action==='pause'){state.paused=true;state.pauseReason='用户暂停获取'}if(body.action==='resume'||body.action==='retry'){state.paused=false;failures=0;state.pauseReason=null;if(body.action==='retry')for(const t of Object.values(state.tasks))if(['failed','waiting'].includes(t.status)&&!t.image){t.status='waiting';t.attempts=0;delete t.retryAt}}
 if(body.entries)sync(body.entries,!!body.priority);if(body.focusId&&state.tasks[body.focusId])state.tasks[body.focusId].priority=Date.now()+1000;if(body.restore)restore(body.restore);save();send(200,{saved:true,paused:state.paused,pauseReason:state.pauseReason,count:Object.keys(state.tasks).length});
 }catch(e){send(e.httpStatus||500,{code:e.code||'QUEUE_REQUEST',error:e.message})}}
 return {sync,enrich,api,save,close:()=>clearInterval(timer),snapshot:()=>state,restore};
};
