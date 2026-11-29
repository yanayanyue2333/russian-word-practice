(function(root){
const norm=s=>String(s??'').normalize('NFC').trim().replace(/\s+/g,' ');
const ru=s=>norm(s).normalize('NFD').replace(/\u0301/g,'').normalize('NFC').toLowerCase().replace(/ё/g,'е');
const POS_VERSION=2;
const posAliases={名词:'名词',n:'名词',noun:'名词','сущ':'名词',существительное:'名词',动词:'动词',v:'动词',verb:'动词',глагол:'动词','гл':'动词',形容词:'形容词',adj:'形容词',adjective:'形容词','прил':'形容词',прилагательное:'形容词',副词:'副词',adv:'副词',adverb:'副词','нареч':'副词',наречие:'副词',代词:'代词',pron:'代词',местоимение:'代词',数词:'数词',numeral:'数词',числительное:'数词',前置词:'前置词',介词:'前置词',prep:'前置词',предлог:'前置词',连词:'连词',conj:'连词',союз:'连词',语气词:'语气词',助词:'语气词',particle:'语气词',частица:'语气词',感叹词:'感叹词',interjection:'感叹词',междометие:'感叹词',状态词:'状态词',предикатив:'状态词',形动词:'形动词',причастие:'形动词',副动词:'副动词',деепричастие:'副动词',名词性短语:'名词',动词性短语:'动词',形容词性短语:'形容词',副词性短语:'副词'};
function parsePos(value){return posAliases[norm(value).toLowerCase().replace(/\.$/,'')]||null}
function inferPos(raw){
 const explicit=norm(raw['词性']);
 if(explicit){const pos=parsePos(explicit);return {pos,source:'原表词性列',reason:pos?'':'词性列未明确单一词性，请按当前义项核对'}}
 // Only grammatical declarations at the beginning are evidence. Never infer from a suffix or Chinese 的/地.
 const lead=norm(raw['用法']).split(/[；;。\n]/)[0];let pos=null;
 if(/^(名词化形容词|名词|通性名词|[阳阴中]性名词)/.test(lead))pos='名词';
 else if(/^(形容词|关系形容词|性质形容词|物主形容词)/.test(lead))pos='形容词';
 else if(/^(?:[是否否定时间地点方式程度比较]+)?副词/.test(lead)||/^固定(?:方式|时间|地点)状语/.test(lead))pos='副词';
 else if(/^(未完成体|完成体|双体动词|动词)/.test(lead))pos='动词';
 else if(/^[阳阴中]性(?:$|[，,、（(]|有生|无生)/.test(lead)||/^(?:仅|只用)复数(?:$|[，,、（(])/.test(lead))pos='名词';
 else if(/^(无人称谓语|状态词)/.test(lead))pos='状态词';
 else for(const label of ['前置词','连词','语气词','感叹词','形动词','副动词'])if(lead.startsWith(label))pos=label;
 if(!pos&&/^(?:疑问|关系|指示|物主|反身|不定|否定|限定|人称|代词)[^；。]*代词/.test(lead))pos='代词';
 if(!pos&&/^(代词)/.test(lead))pos='代词';
 if(!pos&&/^(基数词|序数词|集合数词|数词)/.test(lead))pos='数词';
 if(/^(副词|形容词|名词|前置词|连词|语气词).*(?:兼|或|／|\/|、)(?:副词|形容词|名词|前置词|连词|语气词)/.test(lead))pos=null;
 return {pos,source:pos?'用法中的明确语法标注':'未确定',reason:pos?'':'缺少当前义项的明确词性；不依据词尾猜测'};
}
// Reject clear Chinese category conflicts; keep original wording. Unknown / mixed explicit labels fail closed.
const chineseKnown={经常:'副词',偶尔:'副词',从不:'副词',总是:'副词',永远:'副词',随时:'副词',不常:'副词',很少:'副词',频率:'名词',频繁:'形容词',频繁的:'形容词',频繁地:'副词',发生:'动词',病人:'名词',患者:'名词',患病的:'形容词',有病的:'形容词',工人:'名词',工作的:'形容词'};
function chineseIssue(answer,pos,raw){const label=norm(raw['中文选项词性']);if(label&&parsePos(label)!==pos)return '中文选项词性标注与俄语词性不一致或不明确';
 const chunks=norm(answer).replace(/[（(][^）)]*[）)]/g,'').split(/[；;，,、\/①②③④⑤⑥⑦⑧\n]/).map(norm).filter(Boolean);
 for(const chunk of chunks){const known=chineseKnown[chunk];if(known&&known!==pos)return '中文释义与词性存在明显冲突，请核对自然表达';if(pos==='副词'&&/的$/.test(chunk)||['名词','动词'].includes(pos)&&/[的地]$/.test(chunk)||pos==='形容词'&&/地$/.test(chunk))return '中文释义的表达形式与词性冲突，请核对';}
 return chunks.length?'':'缺少可用的中文表达';
}
function classify(e){const info=inferPos(e.raw);e.pos=info.pos;e.posSource=info.source;e.reviewReason=info.reason||(info.pos?chineseIssue(e.answer,info.pos,e.raw):'词性待核对');e.eligible=!!info.pos&&!e.reviewReason;e.posVersion=POS_VERSION;e.raw={...e.raw};if(!norm(e.raw['词性']))e.raw['词性']=info.pos||'待核对';e.raw['出题词性']=e.pos||'待核对';e.raw['词性来源']=info.source;e.raw['词性核对说明']=e.reviewReason||'依据当前义项的语法标注；中文原释义未改写';return e}
function baseId(e){return JSON.stringify([ru(e.word),norm(e.answer),ru(e.lemma),norm(e.raw['接格关系'])])}
const synonyms=[['帮助','协助','援助','救助','帮忙'],['信赖','信任','相信'],['高兴','快乐','喜悦','愉快'],['悲伤','难过','伤心'],['漂亮','美丽','好看'],['开始','开端','起始'],['结束','终止','终结'],['工作','劳动'],['购买','买入'],['照顾','照料','护理'],['迅速','快速','飞快'],['害怕','恐惧','畏惧'],['忠诚','忠实'],['共同','一起','合力'],['看见','看到','瞧见']];
const partsCache=new Map();
function parts(s){const key=String(s);if(partsCache.has(key))return partsCache.get(key);s=norm(s).replace(/[（(][^）)]*[）)]/g,'');for(const group of synonyms)for(const term of group)s=s.split(term).join(group[0]);const result=s.split(/[；;，,、\/①②③④⑤⑥⑦⑧\n]/).map(x=>x.replace(/[^\p{L}\p{N}]/gu,'')).filter(Boolean);if(partsCache.size>50000)partsCache.clear();partsCache.set(key,result);return result}
function overlap(a,b){const x=parts(a),y=parts(b);return !x.length||!y.length||x.some(u=>y.some(v=>u.includes(v)||v.includes(u)||(u.length>2&&v.length>2&&new Set([...u].filter(c=>v.includes(c))).size/Math.min(new Set(u).size,new Set(v).size)>.72)))}
function shuffle(a,r=Math.random){a=[...a];for(let i=a.length-1;i>0;i--){let j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
function makeEntry(raw,wordKey,answerKey){const word=norm(raw[wordKey]),answer=norm(raw[answerKey]);if(!word||!answer)return null;const lemma=norm(raw['原型']||word);const e=classify({word,answer,lemma,primary:norm(raw['一级主题']),secondary:norm(raw['二级主题']),raw,wordKey,answerKey,mastered:false,errors:0,unknown:0,attempts:0});e.id=JSON.stringify([...JSON.parse(baseId(e)),e.pos||'待核对']);return e}
function merge(existing,incoming){const key=e=>baseId(e)+'\u0000'+(e.pos||'待核对');const map=new Map(existing.map(e=>[key(e),e]));let added=0,duplicates=0;for(const e of incoming){const k=key(e);if(map.has(k)){duplicates++;const old=map.get(k);map.set(k,{...old,...e,id:old.id,mastered:old.mastered,errors:old.errors,unknown:old.unknown||0,attempts:old.attempts,raw:{...old.raw,...e.raw}})}else{map.set(k,e);added++}}return {entries:[...map.values()],added,duplicates}}
function index(entries){const groups=new Map();groups.byPos=new Map();for(const e of entries){if(e.eligible){if(!groups.byPos.has(e.pos))groups.byPos.set(e.pos,[]);groups.byPos.get(e.pos).push(e)}for(const key of new Set([ru(e.word),ru(e.lemma)])){if(!groups.has(key))groups.set(key,[]);groups.get(key).push(e)}}return groups}
function question(target,pool,groups,r=Math.random){if(!target.eligible)return {options:null,reason:'词性或中文表达待核对：'+target.reviewReason};const related=new Set(),keys=[ru(target.word),ru(target.lemma)],seen=new Set();while(keys.length){const key=keys.pop();if(seen.has(key))continue;seen.add(key);for(const e of groups.get(key)||[]){related.add(e);keys.push(ru(e.word),ru(e.lemma))}}
 const valid=[target];const allowed=new Set(pool.map(e=>e.id));const candidates=shuffle((groups.byPos.get(target.pos)||[]).filter(e=>allowed.has(e.id)),r);
 const length=s=>[...norm(s)].length,shape=s=>norm(s).split(/[；;①②③④⑤]/).filter(Boolean).length;
 const targetLength=length(target.answer),targetShape=shape(target.answer),scores=new Map(candidates.map(e=>[e.id,Math.abs(length(e.answer)-targetLength)+5*Math.abs(shape(e.answer)-targetShape)]));
 candidates.sort((a,b)=>scores.get(a.id)-scores.get(b.id));
 for(const e of candidates){if(related.has(e)||valid.some(x=>overlap(x.answer,e.answer))||[...related].some(x=>overlap(x.answer,e.answer)))continue;valid.push(e);if(valid.length===4){const choices=shuffle(valid,r);return {options:choices.map(e=>e.answer),optionIds:choices.map(e=>e.id),optionPos:choices.map(e=>e.pos),pos:target.pos,reason:null}}}return {options:null,reason:'当前词性的可用选项不足'};
}
function options(target,pool,groups,r=Math.random){return question(target,pool,groups,r).options}
function grade(entry,question,choice){if(question.selected!==null||(choice!=='unknown'&&(!Number.isInteger(choice)||choice<0||choice>3)))return false;question.selected=choice;entry.attempts++;if(choice==='unknown'){entry.unknown=(entry.unknown||0)+1;question.correct=false;question.outcome='unknown';return true}const correct=question.options[choice]===entry.answer;if(correct)entry.mastered=true;else entry.errors++;question.correct=correct;question.outcome=correct?'correct':'wrong';return true}

const api={POS_VERSION,parsePos,inferPos,classify,chineseIssue,baseId,norm,ru,parts,overlap,shuffle,makeEntry,merge,index,question,options,grade};root.QuizCore=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
