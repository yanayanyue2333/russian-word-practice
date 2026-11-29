// Read-only liveness check. An old processing flag alone is not proof of a running worker.
const fs=require('node:fs/promises'),path=require('node:path');
module.exports=function(base){let cached=null,readAt=0;
 return async function(req,res){const send=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body))};
  if(req.method!=='GET')return send(405,{error:'Method not allowed'});
  if(req.headers['x-local-backup']!=='1'||req.headers.origin&&req.headers.origin!=='http://'+req.headers.host||req.headers['sec-fetch-site']==='cross-site')return send(403,{error:'仅允许本站访问'});
  const id=new URL(req.url,'http://localhost').searchParams.get('id');if(!id)return send(400,{error:'缺少词条标识'});
  try{if(!cached||Date.now()-readAt>1500){cached=JSON.parse(await fs.readFile(path.join(base,'batch/progress.json'),'utf8'));readAt=Date.now()}
   const task=cached.tasks?.['morphology:'+id];let workerRunning=false;
   if(task?.status==='processing')try{const pid=Number((await fs.readFile(path.join(base,'batch/worker.lock'),'utf8')).trim());if(Number.isSafeInteger(pid)&&pid>0){process.kill(pid,0);workerRunning=true}}catch{}
   const active=workerRunning&&Date.now()-Date.parse(task.updatedAt)<90000;
   return send(200,{id,status:task?.status||'pending',active,reason:task?.reason||null,updatedAt:task?.updatedAt||null});
  }catch(e){return send(503,{id,error:'无法读取构词任务记录：'+e.message})}
 };
};
