const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const sandbox={console,Date,defaultIntervals:null};vm.createContext(sandbox);vm.runInContext(fs.readFileSync(require('path').join(__dirname,'../learning.js'),'utf8'),sandbox);
vm.runInContext(`
 const e={};schedule(e,'learned',1000);if(e.learning.next!==601000)throw Error('first');
 schedule(e,'correct',2000);if(e.learning.next!==86402000)throw Error('day');
 schedule(e,'correct',3000);if(e.learning.next!==259203000)throw Error('three days');
 schedule(e,'hinted',4000);if(e.learning.stage!==1||e.learning.next!==604000)throw Error('hint');
 schedule(e,'unknown',5000);if(e.learning.stage!==-1||e.learning.next!==605000)throw Error('unknown');
 schedule(e,'wrong',6000);if(e.learning.next!==606000)throw Error('wrong');
 for(let i=0;i<8;i++)schedule(e,'correct',7000);if(e.learning.stage!==4||e.learning.next!==2592007000)throw Error('long term');
 const copy=JSON.parse(JSON.stringify(e));if(copy.learning.history.length!==14||copy.learning.next!==e.learning.next)throw Error('serialization');
 `,sandbox);console.log('PASS learning schedule: initial, correct, hinted, unknown, wrong, long-term repeat, JSON persistence.');
