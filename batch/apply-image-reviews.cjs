// Apply decisions already made by viewing the exact candidate. This is not a vision service.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const inputs=process.argv.slice(2);if(!inputs.length)throw Error('Usage: node batch/apply-image-reviews.cjs <decisions.json> [...]');
const origin=process.env.REVIEW_ORIGIN||'http://127.0.0.1:4173',owner='review-batch-'+crypto.randomUUID();
async function post(body){const r=await fetch(origin+'/api/images',{method:'POST',headers:{'Content-Type':'application/json','X-Local-Backup':'1'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});const data=await r.json();if(!r.ok)throw Error('HTTP '+r.status+': '+data.error);return data}
async function existing(id,requestId){
 const r=await fetch(origin+'/api/images?'+new URLSearchParams({id}),{headers:{'X-Local-Backup':'1'},signal:AbortSignal.timeout(30000)});
 const data=await r.json();if(!r.ok)throw Error('HTTP '+r.status+': '+data.error);
 const task=data.tasks?.find(t=>t.id===id),record=task?.reviews?.find(r=>r.requestId===requestId);
 return record?{saved:true,duplicate:true,id,decision:record.decision,status:task.status,reviewedAt:record.reviewedAt}:null;
}
(async()=>{
 let failed=0;
 for(const input of inputs){
  const file=path.resolve(input),decisions=JSON.parse(fs.readFileSync(file,'utf8')).decisions,receipt=file+'.receipts.json';
  let receipts=fs.existsSync(receipt)?JSON.parse(fs.readFileSync(receipt)):[];
  for(const d of decisions){
   if(d.actorType!=='ai_assisted'||!d.observations||!d.method||!d.sha256)throw Error('Incomplete visual decision: '+d.id);
   const requestId='visual-'+crypto.createHash('sha256').update(JSON.stringify([d.id,d.sha256,d.decision])).digest('hex');
   if(receipts.some(r=>r.requestId===requestId&&r.saved))continue;
   let lease;const lemma=d.lemma||JSON.parse(d.id)[0];
   try{
    // Recover a response lost after a durable commit before attempting a new claim.
    let result=await existing(d.id,requestId);
    if(!result){lease=await post({action:'claim-review',id:d.id,candidateHash:d.sha256,owner});result=await post({...d,evidencePath:d.evidencePath||d.evidence?.contactSheet,action:'review',candidateHash:d.sha256,leaseToken:lease.leaseToken,requestId})}
    receipts.push({requestId,id:d.id,lemma,decision:d.decision,...result});console.log(d.decision+': '+lemma);
   }catch(e){failed++;receipts.push({requestId,id:d.id,lemma,decision:d.decision,saved:false,error:e.message,at:new Date().toISOString()});console.error(lemma+': '+e.message)}
   finally{
    if(lease?.leaseToken)await post({action:'release-review',id:d.id,leaseToken:lease.leaseToken}).catch(console.error);
    fs.writeFileSync(receipt+'.tmp',JSON.stringify(receipts,null,2));fs.renameSync(receipt+'.tmp',receipt);
   }
  }
 }
 if(failed)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
