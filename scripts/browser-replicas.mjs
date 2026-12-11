// Two actual embedded UIs, separate host stores, shared-file transport, and a real React form save.
import fs from 'node:fs';
const source=fs.readFileSync('main.js','utf8');
const html=Buffer.from(source.match(/const CALENDAR_HTML_BASE64 = '([^']+)'/)[1],'base64').toString();
const core=fs.readFileSync('src/sync-core.js','utf8'),service=fs.readFileSync('src/sync-service.js','utf8');
const harness=`<!doctype html><meta charset="utf-8"><pre id="result">RUNNING</pre><div id="frames"></div><script>
const errors=[];
const core=(()=>{const module={exports:{}};${core}\nreturn module.exports;})();
const Service=(()=>{const module={exports:{}};${service}\nreturn module.exports.CalendarSyncService;})();
const html=${JSON.stringify(html).replaceAll('</script','<\\/script')};
const devices=['A','B'].map(name=>{const frame=document.createElement('iframe');frame.style='width:1000px;height:900px';frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms allow-modals allow-popups');document.getElementById('frames').append(frame);const files=new Map();const adapter={exists:async p=>files.has(p)||[...files.keys()].some(k=>k.startsWith(p+'/')),mkdir:async p=>files.set(p,null),read:async p=>files.get(p),write:async(p,v)=>files.set(p,v),rename:async(a,b)=>{files.set(b,files.get(a));files.delete(a);},remove:async p=>files.delete(p),list:async p=>({files:[...files.keys()].filter(k=>k.startsWith(p+'/')&&k.endsWith('.json'))})};const host=new Service({adapter,folder:'MAPcalender/sync-v3',localFolder:'plugin',core,uuid:()=>crypto.randomUUID(),publish:(p,v)=>adapter.write(p,v)});frame.srcdoc=html.replace('</head>','<script>window.__MAPCALENDER_SYNC_KEY__="browser-'+name+'";window.addEventListener("error",e=>parent.postMessage({smokeError:e.message},"*"));<'+ '/script></head>');return {name,frame,files,host};});
window.addEventListener('message',async e=>{if(e.data?.smokeError){errors.push(e.data.smokeError);return;}const d=e.data;if(d?.type!=='consultation-calendar:notes-request')return;const device=devices.find(x=>x.frame.contentWindow===e.source);if(!device)return;try{const h=device.host;let data;if(d.action==='calendarOpen')data=await h.open(d.payload);else if(d.action==='calendarStatus')data=await h.tick();else if(d.action==='calendarCommit')data=await h.commit(d.payload);else data={paths:[]};e.source.postMessage({type:'consultation-calendar:notes-result',id:d.id,ok:true,data},'*');}catch(error){errors.push(String(error.stack));e.source.postMessage({type:'consultation-calendar:notes-result',id:d.id,ok:false,error:String(error)},'*');}});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test){for(let i=0;i<220;i++){const result=test();if(result)return result;await wait(100);}throw Error('Timed out; '+errors.join(' | '));}
function transfer(){for(const a of devices)for(const b of devices)if(a!==b)for(const [p,v] of a.files)if(p.startsWith('MAPcalender/sync-v3/')&&p.endsWith('.json')&&!p.split('/').pop().startsWith('.')&&!b.files.has(p))b.files.set(p,v);}
async function run(){
 const [a,b]=devices;await until(()=>devices.every(d=>d.host.state?.seeded&&d.frame.contentDocument.querySelector('.cs-root')));
 await a.host.migrate('current');const clock=new Date(),date=clock.getFullYear()+'-'+String(clock.getMonth()+1).padStart(2,'0')+'-'+String(clock.getDate()).padStart(2,'0');
 let state=a.host.snapshot();await a.host.commit({opId:'browser-create',datasetId:state.datasetId,parents:state.heads,mutations:[{collection:'customEvents',id:'browser-event',value:{id:'browser-event',kind:'custom',title:'Created from A',date,start:'09:00',minutes:60,participants:[],location:'',note:'',status:'scheduled'}}]});
 transfer();await b.host.tick();const transport=setInterval(transfer,150);
 await until(()=>devices.every(d=>d.frame.contentDocument.querySelector('article[data-event-id="browser-event"]')));
 const doc=b.frame.contentDocument,row=doc.querySelector('article[data-event-id="browser-event"]');row.querySelector('button[title="编辑日程"],button[title="Edit session"]').click();
 const input=await until(()=>doc.querySelector('.cs-overlay input[maxlength="120"]'));Object.getOwnPropertyDescriptor(b.frame.contentWindow.HTMLInputElement.prototype,'value').set.call(input,'Edited from B');input.dispatchEvent(new b.frame.contentWindow.Event('input',{bubbles:true}));await wait(100);
 const form=doc.querySelector('.cs-overlay form');if(!form)throw Error('Edit form missing');form.dispatchEvent(new b.frame.contentWindow.Event('submit',{bubbles:true,cancelable:true}));
 await until(()=>b.host.snapshot().data.customEvents[0]?.title==='Edited from B');
 await until(()=>a.frame.contentDocument.querySelector('article[data-event-id="browser-event"]')?.textContent.includes('Edited from B'));clearInterval(transport);
 if(errors.length)throw Error(errors.join(' | '));if(!core.equal(a.host.snapshot().data,b.host.snapshot().data))throw Error('Replica data differs');
 document.getElementById('result').textContent='PASS: two sandboxed embedded React UIs exchanged a custom event through separate Vault stores; a real edit form on B saved and appeared on A with identical data.';
}
run().catch(e=>document.getElementById('result').textContent='FAIL: '+e.stack);
</script>`;
fs.writeFileSync(process.argv[2]||'/tmp/map-calendar-browser-replicas.html',harness);
console.log(process.argv[2]||'/tmp/map-calendar-browser-replicas.html');
