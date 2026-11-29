require('./init-data.cjs');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const request=http.get('http://127.0.0.1:4173/api/backup',{headers:{'X-Local-Backup':'1'},timeout:3000},response=>{
  response.resume();
  console.log(response.statusCode===200?'服务已运行：http://127.0.0.1:4173':'4173 端口已有服务，但备份接口异常。请查看 data/server-error.log。');
});
request.on('timeout',()=>request.destroy(Error('现有服务响应超时，请查看 data/server-error.log，不重复启动。')));
request.on('error',error=>{
  if(error.code!=='ECONNREFUSED'){console.error(error.message);process.exitCode=1;return}
  const data=path.join(__dirname,'data');fs.mkdirSync(data,{recursive:true});
  const out=fs.openSync(path.join(data,'server.log'),'a'),err=fs.openSync(path.join(data,'server-error.log'),'a');
  const child=spawn(process.execPath,[path.join(__dirname,'server.cjs')],{cwd:__dirname,detached:true,windowsHide:true,stdio:['ignore',out,err]});child.on('error',console.error);child.unref();fs.closeSync(out);fs.closeSync(err);
  console.log('服务在后台启动，关闭此窗口不会停止服务。请打开 http://127.0.0.1:4173\n旧日志恢复可能需要一些时间。诊断日志：data/server-error.log');
});
