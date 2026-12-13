// Generate a self-contained browser harness with an injected in-memory Vault adapter.
// Usage: node scripts/browser-smoke.mjs /tmp/map-calendar-smoke.html
import fs from 'node:fs';
const source = fs.readFileSync('main.js','utf8');
let html = Buffer.from(source.match(/const CALENDAR_HTML_BASE64 = '([^']+)'/)[1],'base64').toString();
html = html.replace('</head>', '<script>window.__MAPCALENDER_SYNC_KEY__="smoke-vault";window.addEventListener("error", e => parent.smokeErrors.push(e.message));</script></head>');
const core=fs.readFileSync('src/sync-core.js','utf8'),service=fs.readFileSync('src/sync-service.js','utf8');
const harness=`<!doctype html><meta charset="utf-8"><pre id="result">RUNNING</pre><iframe id="calendar" sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups" style="width:1200px;height:900px"></iframe><script>
window.smokeErrors=[];
const core=(()=>{const module={exports:{}};${core}\nreturn module.exports;})();
const Service=(()=>{const module={exports:{}};${service}\nreturn module.exports.CalendarSyncService;})();
const files=new Map();const adapter={exists:async p=>files.has(p)||[...files.keys()].some(k=>k.startsWith(p+'/')),mkdir:async p=>files.set(p,null),read:async p=>files.get(p),write:async(p,v)=>files.set(p,v),rename:async(a,b)=>{files.set(b,files.get(a));files.delete(a);},remove:async p=>files.delete(p),list:async p=>({files:[...files.keys()].filter(k=>k.startsWith(p+'/')&&k.endsWith('.json'))})};
const host=new Service({adapter,publish:(p,v)=>adapter.write(p,v),folder:'MAPcalender/sync-v3',localFolder:'plugin',core,uuid:()=>crypto.randomUUID()});
window.addEventListener('message',async e=>{const d=e.data;if(d?.type!=='consultation-calendar:notes-request')return;try{let data;if(d.action==='calendarOpen')data=await host.open(d.payload);else if(d.action==='calendarStatus')data=await host.tick();else if(d.action==='calendarSource')data=await host.preview(d.payload.sourceId);else if(d.action==='calendarMigrate')data=await host.migrate(d.payload.sourceId);else if(d.action==='calendarCommit')data=await host.commit(d.payload);else if(d.action==='calendarResolve')data=await host.resolve(d.payload);else data={paths:[]};e.source.postMessage({type:'consultation-calendar:notes-result',id:d.id,ok:true,data},'*');}catch(error){smokeErrors.push(error.stack);e.source.postMessage({type:'consultation-calendar:notes-result',id:d.id,ok:false,error:String(error)},'*');}});
const frame=document.getElementById('calendar');frame.srcdoc=${JSON.stringify(html).replaceAll('</script','<\\/script')};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test){for(let i=0;i<100;i++){const value=test();if(value)return value;await wait(50);}throw Error('Timed out waiting for UI');}
async function run(){
 await until(()=>frame.contentDocument.querySelector('.cs-root'));
 const doc=frame.contentDocument;
 await until(()=>doc.querySelector('.cs-alert'));
 const findButton=text=>[...doc.querySelectorAll('button')].find(b=>b.textContent.includes(text));
 const settings=findButton('打开设置')||findButton('Open settings');if(!settings)throw Error('Settings entry missing');settings.click();
 await until(()=>[...doc.querySelectorAll('button')].some(b=>b.textContent.trim()==='数据'||b.textContent.trim()==='Data'));
 ([...doc.querySelectorAll('button')].find(b=>b.textContent.trim()==='数据'||b.textContent.trim()==='Data')).click();
 const radio=await until(()=>doc.querySelector('input[name="sync-source"]'));radio.click();await wait(100);
 frame.contentWindow.confirm=()=>true;
 const migrate=findButton('备份并合并')||findButton('Back up and merge');if(!migrate||migrate.disabled)throw Error('Migration action missing');migrate.click();
 await until(()=>host.state?.selected);await wait(200);
 if(smokeErrors.length)throw Error(smokeErrors.join('\\n'));
 if(!doc.querySelector('.cs-syncv3')) { (findButton('设置')||findButton('Settings')).click(); await until(()=>[...doc.querySelectorAll('button')].some(b=>b.textContent.trim()==='数据'||b.textContent.trim()==='Data')); ([...doc.querySelectorAll('button')].find(b=>b.textContent.trim()==='数据'||b.textContent.trim()==='Data')).click(); await wait(100); }
 if(!doc.body.textContent.includes('已保存到本地')&&!doc.body.textContent.includes('Saved locally'))throw Error('Saved state missing');
 const datasetId=host.state.selected;
 for(const [id,rootFolder] of [['smoke-A','Notes A'],['smoke-B','Notes B']]) files.set('MAPcalender/sync-v3/ops/'+id+'.json',JSON.stringify({protocolVersion:3,opId:id,datasetId,deviceId:id,parents:[],mutations:[{key:'noteSettings',value:{rootFolder,folderPerCase:true,useCaseNameTag:true,useModeTag:true,customTags:[]}}]}));
 (findButton('检查同步')||findButton('Check sync')).click();
 const details=await until(()=>doc.querySelector('.cs-syncv3 details'));details.open=true;
 const choose=await until(()=>findButton('使用此版本')||findButton('Use this version'));choose.click();
 await until(()=>host.snapshot().conflicts.length===0);await wait(200);
 if(smokeErrors.length)throw Error(smokeErrors.join('\\n'));
 document.getElementById('result').textContent='PASS: embedded React UI rendered; settings, migration with backup, concurrent-version review, and conflict resolution completed through host bridge.';
}
run().catch(e=>document.getElementById('result').textContent='FAIL: '+e.stack+'\\n'+smokeErrors.join('\\n'));
</script>`;
fs.writeFileSync(process.argv[2] || '/tmp/map-calendar-smoke.html',harness);
console.log(process.argv[2] || '/tmp/map-calendar-smoke.html');
