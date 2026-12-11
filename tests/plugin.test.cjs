const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const {webcrypto}=require('node:crypto');
function plugin() {
 const files=new Map(), callbacks=[];
 let failTransport=false;const creates=[];
 const adapter={
 exists:async p=>files.has(p)||[...files.keys()].some(k=>k.startsWith(p+'/')),
 mkdir:async p=>files.set(p,null),read:async p=>{if(!files.has(p))throw Error('missing');return files.get(p);},
 write:async(p,v)=>{if(failTransport&&p.includes('/ops/'))throw Error('offline');files.set(p,v);},
 rename:async(a,b)=>{files.set(b,files.get(a));files.delete(a);},remove:async p=>files.delete(p),
 list:async p=>({files:[...files.keys()].filter(k=>k.startsWith(p+'/')&&k.endsWith('.json'))})};
 class Plugin { registerView(){} addRibbonIcon(){} addSettingTab(){} addCommand(){} registerInterval(){} registerEvent(){} registerDomEvent(){} }
 class Placeholder {}
 const app={vault:{adapter,on:()=>({}),getName:()=> 'test-vault',getAbstractFileByPath:p=>files.has(p)?{path:p}:null,createFolder:async p=>adapter.mkdir(p),create:async(p,v)=>{await adapter.write(p,v);creates.push(p);return {path:p};}},workspace:{onLayoutReady:()=>{}}};
 const context={module:{exports:{}},require:name=>{assert.equal(name,'obsidian');return {Plugin,ItemView:Placeholder,Platform:{isMobile:true},PluginSettingTab:Placeholder,Setting:Placeholder,Notice:Placeholder};},console,TextDecoder,atob,crypto:webcrypto,window:{setInterval:fn=>{callbacks.push(fn);return 1;}},document:{hidden:false}};
 vm.runInNewContext(fs.readFileSync('main.js','utf8'),context);
 const p=new context.module.exports();p.app=app;p.manifest={dir:'.obsidian/plugins/map-calendar'};
 return {p,files,callbacks,creates,setOffline:v=>{failTransport=v;}};
}
test('shipped bundle starts host service and injects a per-vault queue identity',async()=>{
 const {p}=plugin();await p.onload();const html=await p.getCalendarHtml();assert(html.includes('window.__MAPCALENDER_SYNC_KEY__='));assert(!html.includes('window.__MAPCALENDER_INITIAL_DATA__='));assert(html.includes('class CalendarSyncClient'));
});
test('host interval retries durable edits while no calendar view is open',async()=>{
 const {p,callbacks,files,setOffline}=plugin();await p.onload();await p.handleNoteRequest('calendarOpen',{data:{cases:[],events:[]}});await p.handleNoteRequest('calendarMigrate',{sourceId:'current'});
 setOffline(true);let result=await p.handleNoteRequest('calendarCommit',{opId:'closed-view-edit',parents:[],mutations:[{collection:'events',id:'e',value:{id:'e'}}]});assert.equal(result.pendingWrites,1);
 setOffline(false);callbacks[0]();await p.syncRefreshPending;result=await p.handleNoteRequest('calendarStatus',{});assert.equal(result.pendingWrites,0);assert(files.has('MAPcalender/sync-v3/ops/closed-view-edit.json'));
});
test('production shared-file publication uses Vault.create for Sync visibility',async()=>{
 const {p,creates,files}=plugin();await p.onload();await p.handleNoteRequest('calendarOpen',{data:{cases:[],events:[]}});await p.handleNoteRequest('calendarMigrate',{sourceId:'current'});
 await p.handleNoteRequest('calendarCommit',{opId:'visible-event',parents:[],mutations:[{collection:'events',id:'e',value:{id:'e'}}]});
 assert(creates.some(p=>p.includes('/bootstrap/')));assert(creates.includes('MAPcalender/sync-v3/ops/visible-event.json'));assert(![...files.keys()].some(p=>p.endsWith('.tmp')));
});
