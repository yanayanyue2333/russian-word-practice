const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net'),{spawn}=require('node:child_process');
require('../init-data.cjs');
const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'word-practice-public-'));
let child,origin,port;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function start(){
 child=spawn(process.execPath,[path.join(root,'server.cjs')],{cwd:root,env:{...process.env,PORT:String(port),WORD_PRACTICE_DATA_DIR:dir,IMAGE_TICK_MS:'600000'},stdio:'pipe',windowsHide:true});
 let errors='';child.stderr.on('data',b=>errors+=b);child.stdout.resume();
 for(let i=0;i<100;i++){try{const r=await fetch(origin+'/');if(r.ok)return}catch{}if(child.exitCode!==null)throw Error(errors||'Server exited');await wait(50)}throw Error('Server startup timed out: '+errors);
}
async function stop(){if(child&&child.exitCode===null)await new Promise(resolve=>{child.once('exit',resolve);child.kill()})}
const headers={'X-Local-Backup':'1','Content-Type':'application/json'};
(async()=>{
 const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));port=probe.address().port;await new Promise(r=>probe.close(r));origin='http://127.0.0.1:'+port;
 try{
  await start();const html=await (await fetch(origin+'/')).text();
  for(const [,asset] of html.matchAll(/(?:src|href)="([^"#]+\.(?:js|css|html))"/g))assert.equal((await fetch(origin+'/'+asset)).status,200,asset);
  for(const file of ['examples/demo.csv','assets/batch-content.json','assets/photo-batches.json','batch/progress.json'])assert.equal((await fetch(origin+'/'+file)).status,200,file);
  assert.equal((await fetch(origin+'/data/progress.json')).status,403);
  assert.equal((await fetch(origin+'/.git/config')).status,403);
  assert.equal((await fetch(origin+'/.env')).status,403);
  let r=await fetch(origin+'/api/backup',{headers});assert.equal(r.status,200);assert.equal((await r.json()).entries.length,0);
  r=await fetch(origin+'/api/images',{method:'POST',headers,body:JSON.stringify({action:'pause'})});assert.equal(r.status,200);
  const e=require('../core.js').makeEntry({'单词':'книга','中文翻译':'书','词性':'名词'},'单词','中文翻译');
  const payload={storeId:'public-smoke-fixture',entries:[e],meta:{scope:{}},replace:true};
  r=await fetch(origin+'/api/backup',{method:'POST',headers,body:JSON.stringify(payload)});assert.equal(r.status,200,await r.text());
  await stop();await start();
  const restored=await (await fetch(origin+'/api/backup',{headers})).json();assert.equal(restored.entries.length,1);assert.equal(restored.entries[0].id,e.id);
  r=await fetch(origin+'/api/backup',{headers:{...headers,Origin:'https://example.invalid'}});assert.equal(r.status,403);
  console.log('PASS public clean-start: assets, example import data, private-path protection, isolated save, restart restore, origin check.');
 }finally{await stop()}
})().catch(e=>{console.error(e);process.exitCode=1});

