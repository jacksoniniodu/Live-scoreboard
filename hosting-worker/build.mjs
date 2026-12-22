import fs from 'node:fs/promises';
import path from 'node:path';
const web=process.argv[2] || '../server/web';
const files={'index.html':'text/html','style.css':'text/css','app.js':'text/javascript','commands.js':'text/javascript','sw.js':'text/javascript'};
const assets={};
for(const [file,type] of Object.entries(files)){
  let body=await fs.readFile(path.join(web,file),'utf8');
  if (file==='index.html') body=body.replace('<details id="pair"', '<details style="display:none" id="pair"');
  assets[file==='index.html'?'/':'/'+file]=[type+'; charset=utf-8',body];
}
const code=await fs.readFile('worker.mjs','utf8');
const wrapper=`const assets=${JSON.stringify(assets)};
export default {async fetch(request,env){
  try{return await handle(request,env,assets);}catch(error){console.error(error.message);return message(500,'Unable to access this game.');}
}};
`;
await fs.mkdir('dist/server',{recursive:true});
await fs.writeFile('dist/server/index.js',code+'\n'+wrapper);
