// Create empty content manifests without replacing a user's existing data.
const fs=require('node:fs'),path=require('node:path');
const seeds={
 'assets/batch-content.json':{records:[]},
 'assets/photo-batches.json':{records:[]},
 'assets/batch-status.json':{},
 'batch/progress.json':{version:1,tasks:{}},
};
for(const [name,value] of Object.entries(seeds)){
 const file=path.join(__dirname,name);fs.mkdirSync(path.dirname(file),{recursive:true});
 try{fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'})}catch(e){if(e.code!=='EEXIST')throw e}
}
const credits=path.join(__dirname,'assets/credits.html');
try{fs.writeFileSync(credits,'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>素材说明</title><h1>素材说明</h1><p>此公开版本不附带第三方照片或个人词库。后续审核发布的图片将在此记录来源与许可。</p><p>Excel 解析使用 SheetJS CE，许可见 <a href="../vendor/LICENSE-SheetJS.txt">随附许可证</a>。</p></html>',{flag:'wx'})}catch(e){if(e.code!=='EEXIST')throw e}

