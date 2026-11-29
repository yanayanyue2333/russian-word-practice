const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
module.exports=function(base,dir,state,save){
 const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
 const canonical=u=>{try{const v=new URL(u);v.search='';v.hash='';return v.href}catch{return u}};
 const capability={mode:'manual',automatic:false,reason:'未配置后台视觉审核服务；可人工审核。AI辅助查看结果会单独注明，不计作人工审核。'};
 function fail(message,code=409){throw Object.assign(Error(message),{httpStatus:code})}
 function candidate(t){if(!t?.candidate)fail('没有可审核候选');const c=t.candidate;const file=c.file?path.resolve(dir,'image-candidates',c.file):t.legacyEvidence;
  if(!file||!fs.existsSync(file))fail('候选文件缺失',404);const allowed=[path.resolve(dir,'image-candidates')+path.sep,path.resolve(base,'batch/candidates')+path.sep];if(!allowed.some(p=>file.startsWith(p)))fail('候选路径不合法',403);
  const bytes=fs.readFileSync(file);return {bytes,sha256:hash(bytes),file,mime:c.mime||'image/jpeg'};
 }
 function describe(t){let sha256=t.candidate?.sha256;try{sha256=candidate(t).sha256}catch{}let pos=t.pos;try{const parts=JSON.parse(t.id);pos=pos||''}catch{}return {...t,image:undefined,candidate:{...t.candidate,sha256},reviewLease:t.reviewLease&&t.reviewLease.expiresAt>Date.now()?{expiresAt:t.reviewLease.expiresAt}:undefined};}
 function counts(){const c={waiting:0,fetching:0,review:0,manual:0,complete:0,failed:0,load_failed:0};for(const t of Object.values(state.tasks))c[t.status]=(c[t.status]||0)+1;return c}
 function list(status){return {tasks:Object.values(state.tasks).filter(t=>t.status===status).sort((a,b)=>b.priority-a.priority).map(describe),counts:counts(),reviewCapability:capability}}
 function act(body){const t=state.tasks[body.id];if(!t)fail('词条不存在',404);
  const previous=t.reviews?.find(r=>r.requestId===body.requestId&&body.requestId);if(body.action==='review'&&previous)return {saved:true,duplicate:true,decision:previous.decision,status:t.status};
  if(body.action==='release-review'){if(t.reviewLease?.token===body.leaseToken){delete t.reviewLease;save()}return {saved:true}}
  if(!['review','manual'].includes(t.status))fail('候选已处理，请刷新列表');
  const c=candidate(t);if(body.candidateHash!==c.sha256)fail('候选已变化，必须重新查看图片');const now=Date.now();
  if(body.action==='claim-review'){if(t.reviewLease?.expiresAt>now&&t.reviewLease.owner!==body.owner)fail('此候选正在由其他会话审核');if(typeof body.owner!=='string'||!body.owner)fail('缺少审核会话标识',400);const old=t.reviewLease;t.reviewLease=t.reviewLease?.expiresAt>now?t.reviewLease:{owner:body.owner,token:crypto.randomUUID(),startedAt:new Date().toISOString(),expiresAt:now+600000};try{save()}catch(e){t.reviewLease=old;throw e}return {saved:true,leaseToken:t.reviewLease.token,expiresAt:t.reviewLease.expiresAt}}
  if(body.action!=='review')fail('未知审核操作',400);
  if(!t.reviewLease||t.reviewLease.token!==body.leaseToken||t.reviewLease.expiresAt<=now)fail('审核租约失效，请重新打开候选');
  if(!['approve','reject','manual'].includes(body.decision)||!['human','ai_assisted'].includes(body.actorType)||!body.reason?.trim()||!body.method?.trim()||!body.requestId)fail('请填写审核结果、方式及判断依据',400);
  const prior=structuredClone(t),record={requestId:body.requestId,sha256:c.sha256,decision:body.decision,reason:body.reason.trim(),observations:body.observations||body.reason,coveredMeaning:body.coveredMeaning||null,evidencePath:body.evidencePath||null,actorType:body.actorType,method:body.method,reviewedAt:new Date().toISOString(),observedAt:body.reviewedAt||null,candidate:{...t.candidate,sha256:c.sha256}};
  try{if(body.decision==='approve'){
    const license=t.candidate.extmetadata?.LicenseShortName?.value||'';if(!/CC0|CC BY|Public domain/i.test(license))fail('许可信息尚不明确，不能发布',400);
    const ext=c.mime==='image/png'?'.png':'.jpg',asset='assets/photos/review-'+c.sha256+ext,assetFile=path.join(base,asset);fs.mkdirSync(path.dirname(assetFile),{recursive:true});if(!fs.existsSync(assetFile))fs.copyFileSync(c.file,assetFile);
    t.image={data:'data:'+c.mime+';base64,'+c.bytes.toString('base64'),asset,sha256:c.sha256,entryId:t.id,senseId:t.id,meaning:t.meaning,origin:'reviewed_candidate',updatedAt:record.reviewedAt,version:record.requestId,source:t.candidate.descriptionurl,sourceUrl:t.candidate.descriptionurl,author:t.candidate.extmetadata?.Artist?.value||'',license,licenseURL:t.candidate.extmetadata?.LicenseUrl?.value||'',review:{status:'verified',...record,candidate:undefined}};
    const escape=s=>String(s||'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    const creditFile=path.join(base,'assets/credits.html'),existing=fs.existsSync(creditFile)?fs.readFileSync(creditFile,'utf8'):'<!doctype html><meta charset="utf-8"><h1>素材许可</h1>';
    if(!existing.includes('data-review-sha="'+c.sha256+'"')){const credit='<p data-review-sha="'+c.sha256+'">'+escape(asset)+' — '+escape(t.image.author)+' — '+escape(t.image.source)+' — '+escape(license)+' '+escape(t.image.licenseURL)+'</p>';fs.writeFileSync(creditFile+'.tmp',existing.replace(/<\/html>\s*$/i,'')+credit+'</html>');fs.renameSync(creditFile+'.tmp',creditFile)}
    t.status='complete';t.reason=null;delete t.retryAt;
   }else if(body.decision==='reject'){
    t.rejectedSources=[...new Set([...(t.rejectedSources||[]),t.candidate.descriptionurl,t.candidate.url,t.candidate.thumburl].filter(Boolean).map(canonical))];t.rejectedHashes=[...new Set([...(t.rejectedHashes||[]),c.sha256])];t.status='waiting';t.reason='上张候选不匹配，等待其他候选：'+body.reason;t.attempts=0;t.retryAt=Math.max(now,state.nextNetworkAt||0);delete t.candidate;
   }else{t.status='manual';t.reason=body.reason;delete t.retryAt}
   t.reviews=[...(t.reviews||[]),record];delete t.reviewLease;save();
  }catch(e){for(const key of Object.keys(t))delete t[key];Object.assign(t,prior);throw e}
  try{fs.appendFileSync(path.join(dir,'image-review-events.jsonl'),JSON.stringify({at:record.reviewedAt,id:t.id,...record,status:t.status})+'\n')}catch(e){console.error('[review audit log]',e.message)}
  return {saved:true,id:t.id,decision:body.decision,status:t.status,reviewedAt:record.reviewedAt,counts:counts()};
 }
 function serveCandidate(id,res){try{const c=candidate(state.tasks[id]);res.writeHead(200,{'Content-Type':c.mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(c.bytes)}catch(e){res.writeHead(e.httpStatus||500,{'Content-Type':'text/plain; charset=utf-8'});res.end(e.message)}}
 return {list,act,serveCandidate,capability};
};
