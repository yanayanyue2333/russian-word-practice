const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../live-images.js'),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(){
 const a={id:'sense-a',lemma:'винегрет',answer:'俄式蔬菜沙拉',errors:2,learning:{stage:2,next:123,history:[{result:'wrong'}]}},b={id:'sense-b',lemma:'арбуз',answer:'西瓜'};
 const records=[],requests=[],replaced=[],hints=[],timers=new Map();let timerId=0;
 const image={data:'data:image/png;base64,fixture',entryId:a.id,senseId:a.id,meaning:a.answer};
 const state={decode:()=>Promise.resolve(),response:{paused:false,tasks:[{id:a.id,meaning:a.answer,status:'complete',image}]},request:null,persist:null,slots:[]};
 const context={URLSearchParams,AbortSignal,TextEncoder,Date,JSON,Map,Set,Promise,Image:class{naturalWidth=320;naturalHeight=240;decode(){return state.decode()}},structuredClone,
  busy:false,db:{},round:null,entries:[a,b],byId:id=>context.entries.find(e=>e.id===id),
  document:{querySelectorAll:selector=>selector==='.picture-slot'?state.slots:[]},
  $:()=>({querySelector:selector=>selector==='.options'?{before:n=>hints.push(n)}:null}),
  button:(text,callback,cls)=>({text,callback,cls}),showImageHint:()=>{},entryPicture:e=>({id:e.id,image:e.image}),
  setInterval:()=>0,setTimeout:(callback,delay)=>{timers.set(++timerId,{callback,delay});return timerId},clearTimeout:id=>timers.delete(id),queueMicrotask,
  console:{error:()=>{}},failure:()=>{},persist:async rows=>{if(state.persist)await state.persist(rows);records.push(structuredClone(rows))},
  fetch:async(url,opts)=>{requests.push({url,...opts,body:opts.body?JSON.parse(opts.body):null});if(state.request)return state.request(url,opts);return {ok:true,status:200,json:async()=>state.response}}
 };
 vm.createContext(context);vm.runInContext(source,context);vm.runInContext("watchedImageIds.add('sense-a')",context);
 return {a,b,image,state,records,requests,replaced,hints,timers,c:context,run:code=>vm.runInContext(code,context)};
}
test('decoding during an answer does not mutate or lose pending image state; next poll commits current learning state',async()=>{
 const f=fixture(),d=deferred();f.state.decode=()=>d.promise;const pending=f.c.pollImages();await tick();
 assert.equal(f.a.imageTask,undefined);f.c.busy=true;f.a.errors=3;d.resolve();await pending;
 assert.equal(f.a.image,undefined);assert.equal(f.a.imageTask,undefined);assert.equal(f.records.length,0);
 f.c.busy=false;f.state.decode=()=>Promise.resolve();await f.c.pollImages();
 assert.equal(f.a.image.data,f.image.data);assert.equal(f.records.length,1);assert.equal(f.records[0][0].errors,3);assert.equal(f.a.learning.stage,2);
});
test('browser write failure restores image fields and next poll retries',async()=>{
 const f=fixture();f.state.persist=()=>{throw Error('QuotaExceededError')};await f.c.pollImages();
 assert.equal(f.a.image,undefined);assert.equal(f.a.imageTask,undefined);assert.equal(f.c.busy,false);
 f.state.persist=null;await f.c.pollImages();assert.equal(f.a.image.data,f.image.data);assert.equal(f.records.length,1);
});
test('late image results cannot overwrite a new user image or a changed sense',async()=>{
 const f=fixture(),d=deferred();f.state.decode=()=>d.promise;const p=f.c.pollImages();await tick();
 const uploaded={data:'user-upload',meaning:f.a.answer};f.a.image=uploaded;d.resolve();await p;assert.equal(f.a.image,uploaded);
 const g=fixture(),later=deferred();g.state.decode=()=>later.promise;const q=g.c.pollImages();await tick();g.a.answer='另一义项';later.resolve();await q;
 assert.equal(g.a.image,undefined);assert.equal(g.records.length,0);
});
test('a current different card never receives a previous card image',async()=>{
 const f=fixture();f.state.slots=[{dataset:{entryId:f.b.id},replaceWith:n=>f.replaced.push(n)}];await f.c.pollImages();assert.equal(f.replaced.length,0);
 f.state.slots=[{dataset:{entryId:f.a.id},replaceWith:n=>f.replaced.push(n)}];f.a.imageTask.status='waiting';await f.c.pollImages();assert.equal(f.replaced[0].id,f.a.id);
});
test('image arrival in a test provides a hint button without showing the photo',async()=>{
 const f=fixture();f.c.round={current:{id:f.a.id,selected:null,hinted:false}};await f.c.pollImages();
 assert.equal(f.hints.length,1);assert.equal(f.hints[0].cls,'picture-hint');assert.equal(f.replaced.length,0);
});
test('returning to an already watched word refreshes its priority without duplicate tasks',async()=>{
 const f=fixture();f.c.watchImages([f.a,f.b]);await tick();f.c.watchImages([f.b]);await tick();f.c.watchImages([f.a]);await tick();
 const calls=f.requests.filter(r=>r.body?.priority);assert.equal(calls.length,3);assert.equal(calls[2].body.focusId,f.a.id);
 f.c.watchImages([f.a]);await tick();assert.equal(f.requests.filter(r=>r.body?.priority).length,3);
});
test('priority enqueue failures remain queued and stop after three attempts',async()=>{
 const f=fixture();f.state.request=()=>{throw Error('offline')};f.c.watchImages([f.a]);await tick();
 assert.equal(f.run('imagePriorityPending.size'),1);assert.equal(f.run('imagePriorityFailures'),1);
 for(let i=0;i<4;i++){f.run('imagePriorityRetryAt=0');await f.c.flushImagePriorities()}
 assert.equal(f.requests.length,3);assert.equal(f.run('imagePriorityPending.size'),1);
});
test('batch enqueue is serial, retains updates arriving in flight, and includes real image data',async()=>{
 const f=fixture(),d=deferred();f.state.request=()=>d.promise;f.a.image=f.image;f.c.enqueueChangedImages([f.a]);const first=f.c.flushImageEnqueues();await tick();
 f.a.lemma='updated';f.c.enqueueChangedImages([f.a,f.b]);await f.c.flushImageEnqueues();assert.equal(f.requests.length,1);
 assert.equal(f.requests[0].body.entries[0].image.data,f.image.data);d.resolve({ok:true,status:200,json:async()=>({})});await first;
 assert.equal(f.run('imageEnqueuePending.size'),2);f.state.request=null;await f.c.flushImageEnqueues();assert.equal(f.run('imageEnqueuePending.size'),0);
 assert.equal(f.requests[1].body.entries[0].lemma,'updated');
});
test('wrong associations and decoding failures are not marked complete; pause is visible',async()=>{
 const f=fixture();f.image.senseId='wrong-id';await f.c.pollImages();assert.equal(f.a.imageTask.status,'association_failed');assert.equal(f.a.image,undefined);
 const g=fixture();g.state.decode=()=>Promise.reject(Error('invalid image'));await g.c.pollImages();assert.equal(g.a.imageTask.status,'load_failed');assert.equal(g.a.image,undefined);
 g.a.imageTask={status:'waiting',paused:true};assert.match(g.c.imageQueueMessage(g.a),/暂停/);
});
test('verified stable IDs support old descriptive image meanings without confusing senses',async()=>{
 const f=fixture();f.image.meaning='甜菜、土豆、腌黄瓜组成的俄式蔬菜沙拉情境';await f.c.pollImages();
 assert.equal(f.a.imageTask.status,'complete');assert.equal(f.a.image.data,f.image.data);
});
test('queue disk errors and HTTP error details remain visible in task management',async()=>{
 const f=fixture(),summary={textContent:''};f.c.document.querySelectorAll=selector=>selector==='.image-queue-summary'?[summary]:[];
 f.c.updateImageQueueState({paused:true,pauseReason:'HTTP 429',storageError:'ENOSPC: disk full'});
 assert.match(summary.textContent,/ENOSPC/);
 f.state.request=()=>({ok:false,status:500,json:async()=>({error:'queue write failed: EACCES'})});
 await assert.rejects(f.c.imageAPI('POST',{action:'resume'}),/HTTP 500.*EACCES/);
});
test('large image imports split by actual UTF-8 byte size and isolate oversized records',async()=>{
 const f=fixture();f.a.image={data:'a'.repeat(5*1024*1024)};f.b.image={data:'b'.repeat(5*1024*1024)};
 f.c.enqueueChangedImages([f.a,f.b]);await f.c.flushImageEnqueues();assert.equal(f.requests[0].body.entries.length,1);assert.equal(f.run('imageEnqueuePending.size'),1);
 await f.c.flushImageEnqueues();assert.equal(f.requests[1].body.entries.length,1);assert.equal(f.run('imageEnqueuePending.size'),0);
 for(const request of f.requests)assert(Buffer.byteLength(JSON.stringify(request.body),'utf8')<8*1024*1024);
 const g=fixture();g.a.image={data:'x'.repeat(9*1024*1024)};g.c.enqueueChangedImages([g.a,g.b]);await g.c.flushImageEnqueues();
 assert.equal(g.requests.length,1);assert.equal(g.requests[0].body.entries[0].id,g.b.id);assert.equal(g.run('imageEnqueueBlocked.size'),1);assert.equal(g.run('enqueueFailures'),0);assert.equal(g.a.image.data.length,9*1024*1024);
 await g.c.flushImageEnqueues();assert.equal(g.requests.length,1);
});
function versioned(image,version,updatedAt,origin='reviewed_candidate'){return {...image,origin,version,updatedAt}}
test('a newly reviewed server revision replaces an older local photo and preserves learning history',async()=>{
 const f=fixture();f.a.image=versioned({...f.image,data:'old-photo'},'review-1','2026-11-28T10:00:00.000Z');f.a.imageTask={status:'complete'};
 f.state.response.tasks[0].image=versioned(f.image,'review-2','2026-11-29T10:00:00.000Z');const learning=structuredClone(f.a.learning);await f.c.pollImages();
 assert.equal(f.a.image.version,'review-2');assert.equal(f.a.image.origin,'reviewed_candidate');assert.deepEqual(f.a.learning,learning);assert.equal(f.a.errors,2);assert.equal(f.records.length,1);
});
test('older server revisions and legacy unversioned files never roll back a newer local image',async()=>{
 const f=fixture();f.a.image=versioned({...f.image,data:'new-photo'},'review-2','2026-11-29T10:00:00.000Z');f.a.imageTask={status:'complete',reason:'new review'};const old=f.a.image;
 f.state.response.tasks[0].image=versioned(f.image,'review-1','2026-11-28T10:00:00.000Z');await f.c.pollImages();assert.equal(f.a.image,old);assert.equal(f.records.length,0);
 f.state.response.tasks[0].image=f.image;await f.c.pollImages();assert.equal(f.a.image,old);assert.equal(f.a.imageTask.reason,'new review');assert.equal(f.records.length,0);
});
test('reviewed revisions migrate unversioned local library photos but preserve legacy and versioned user uploads',async()=>{
 const f=fixture();f.a.image={...f.image,data:'old-library-photo'};f.state.response.tasks[0].image=versioned(f.image,'review-2','2026-11-29T10:00:00.000Z');await f.c.pollImages();assert.equal(f.a.image.version,'review-2');
 for(const userImage of [{...f.image,data:'legacy-upload',source:'用户自行上传：my.png'},versioned({...f.image,data:'user-file'},'user-1','2026-11-27T10:00:00.000Z','user_upload')]){
  const g=fixture();g.a.image=userImage;g.a.imageTask={status:'complete',reason:'user choice'};g.state.response.tasks[0].image=versioned(g.image,'review-later','2026-11-29T10:00:00.000Z');await g.c.pollImages();assert.equal(g.a.image,userImage);assert.equal(g.a.imageTask.reason,'user choice');assert.equal(g.records.length,0);
  g.state.response.tasks[0].status='failed';await g.c.pollImages();assert.equal(g.a.imageTask.status,'complete');
 }
});
test('a newer server user-upload revision synchronizes, but an older user upload does not',async()=>{
 const f=fixture();f.a.image=versioned({...f.image,data:'user-old'},'user-1','2026-11-27T10:00:00.000Z','user_upload');f.state.response.tasks[0].image=versioned(f.image,'user-2','2026-11-29T10:00:00.000Z','user_upload');await f.c.pollImages();assert.equal(f.a.image.version,'user-2');
 const saved=f.a.image;f.state.response.tasks[0].image=versioned({...f.image,data:'user-old'},'user-1','2026-11-27T10:00:00.000Z','user_upload');await f.c.pollImages();assert.equal(f.a.image,saved);
});
test('an in-place upload version change during decoding protects both the photo and task state',async()=>{
 const f=fixture(),d=deferred();f.a.image=versioned({...f.image,data:'old-review'},'review-1','2026-11-27T10:00:00.000Z');f.state.response.tasks[0].image=versioned(f.image,'review-2','2026-11-29T10:00:00.000Z');f.state.decode=()=>d.promise;
 const p=f.c.pollImages();await tick();Object.assign(f.a.image,{data:'fresh-upload',origin:'user_upload',version:'user-now',updatedAt:'2026-11-29T12:00:00.000Z'});f.a.imageTask={status:'complete',reason:'fresh upload'};d.resolve();await p;
 assert.equal(f.a.image.version,'user-now');assert.equal(f.a.image.data,'fresh-upload');assert.equal(f.a.imageTask.reason,'fresh upload');assert.equal(f.records.length,0);
});
test('load-failure recovery can retry the same revision but cannot restore an older version',async()=>{
 const f=fixture();f.a.image=versioned(f.image,'review-2','2026-11-29T10:00:00.000Z');f.a.imageTask={status:'load_failed'};f.state.response.tasks[0].image={...f.a.image};await f.c.pollImages();assert.equal(f.a.imageTask.status,'complete');assert.equal(f.records.length,1);
 f.a.imageTask={status:'load_failed'};f.state.response.tasks[0].image=versioned({...f.image,data:'stale-photo'},'review-1','2026-11-28T10:00:00.000Z');await f.c.pollImages();assert.equal(f.a.image.version,'review-2');assert.equal(f.a.imageTask.status,'load_failed');
 f.state.response.tasks[0].image={...f.image};await f.c.pollImages();assert.equal(f.a.imageTask.status,'load_failed');assert.equal(f.records.length,1);
});
test('a complete queue record without actual image bytes remains an association failure',async()=>{
 const f=fixture();delete f.state.response.tasks[0].image;await f.c.pollImages();assert.equal(f.a.image,undefined);assert.equal(f.a.imageTask.status,'association_failed');
});
