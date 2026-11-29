const assert=require('node:assert/strict'),C=require('../core.js');
const entry=(w,a,more={})=>C.makeEntry({'单词':w,'中文翻译':a,'词性':w==='доверять'?'动词':'名词',...more},'单词','中文翻译');
let e=entry('доверять','信任'),q={options:['信任','苹果','道路','月亮'],selected:null};assert(C.grade(e,q,0));assert.equal(e.mastered,true);assert(!C.grade(e,q,1));assert.equal(e.attempts,1);
e=entry('доверять','信任');q={options:['信任','苹果','道路','月亮'],selected:null};C.grade(e,q,2);assert(!e.mastered);assert.equal(e.errors,1);C.grade(e,q,0);assert(!e.mastered);q={...q,selected:null};C.grade(e,q,0);assert(e.mastered);assert.equal(e.errors,1);
assert.equal(entry('','解释'),null);assert.equal(entry('词',''),null);assert.notEqual(entry('лук','洋葱').id,entry('лук','弓').id);assert.equal(entry('до́м','住宅').id,entry('дом','住宅').id);
const merged=C.merge([e],[entry('доверять','信任'),entry('лук','洋葱')]);assert.equal(merged.added,1);assert(merged.entries[0].mastered);
const bank=[entry('лук','洋葱'),entry('лук','弓'),entry('яблоко','苹果'),entry('дорога','道路'),entry('луна','月亮')];const opts=C.options(bank[0],bank,C.index(bank));assert.equal(opts.length,4);assert(!opts.includes('弓'));assert.equal(C.options(bank[0],bank.slice(0,3),C.index(bank)),null);assert(C.overlap('帮助；协助','援助'));assert(C.overlap('照料病人','护理病人'));assert(C.overlap('开始；开端','开始'));
console.log('PASS: first answer, repeat clicks, retry, stable IDs, empty rows, merge, polysemy and synonym guards, insufficient options.');
