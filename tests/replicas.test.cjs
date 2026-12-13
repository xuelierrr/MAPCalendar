const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const core=require('../src/sync-core');
const {CalendarSyncService}=require('../src/sync-service');
const {CalendarSyncClient}=require('../src/sync-client');
const {MemoryStorage}=require('./helpers.cjs');
const folder='MAPcalender/sync-v3',localFolder='.obsidian/plugins/map-calendar';
const empty=()=>({version:2,cases:[],events:[],series:[],supervisionEvents:[],supervisionSeries:[],customEvents:[],customSeries:[]});
class FileAdapter {
 constructor(root){this.root=root;this.fail=null;}
 full(p){assert(!p.split('/').includes('..'));return path.join(this.root,p);}
 async exists(p){try{await fs.stat(this.full(p));return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
 async mkdir(p){await fs.mkdir(this.full(p));}
 async read(p){if(this.fail?.('read',p))throw Error('disk read failed');return fs.readFile(this.full(p),'utf8');}
 async write(p,data){if(this.fail?.('write',p))throw Error('disk write failed');await fs.writeFile(this.full(p),data);}
 async rename(a,b){if(this.fail?.('rename',b))throw Error('disk rename failed');await fs.rename(this.full(a),this.full(b));}
 async remove(p){await fs.unlink(this.full(p));}
 async list(p){const entries=await fs.readdir(this.full(p),{withFileTypes:true});return {files:entries.filter(e=>e.isFile()).map(e=>p+'/'+e.name),folders:entries.filter(e=>e.isDirectory()).map(e=>p+'/'+e.name)};}
}
async function device(t,name,now){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'map-replica-'+name+'-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const adapter=new FileAdapter(root);
 const d={name,root,adapter};d.restart=()=>d.service=new CalendarSyncService({adapter,folder,localFolder,core,uuid:randomUUID,now,ensureSharedFolder:p=>fs.mkdir(adapter.full(p),{recursive:true}),publish:async(p,v)=>{if(adapter.fail?.('publish',p))throw Error('Vault create failed');await adapter.write(p,v);}});d.restart();return d;
}
async function sharedFiles(d){const out=[];for(const dir of ['bootstrap','ops']){if(await d.adapter.exists(folder+'/'+dir)){for(const p of (await d.adapter.list(folder+'/'+dir)).files.sort())if(p.endsWith('.json')&&!path.basename(p).startsWith('.'))out.push([p,await d.adapter.read(p)]);}}return out;}
async function deliver(from,to,filter=()=>true,reverse=false){let entries=(await sharedFiles(from)).filter(([p,v])=>filter(p,JSON.parse(v)));if(reverse)entries.reverse();for(const [p,v] of entries){await fs.mkdir(path.dirname(to.adapter.full(p)),{recursive:true});if(await to.adapter.exists(p))assert.equal(await to.adapter.read(p),v,'Immutable shared file overwritten');else await fs.writeFile(to.adapter.full(p),v);}}
async function converge(devices){for(let round=0;round<3;round++){for(const a of devices)for(const b of devices)if(a!==b)await deliver(a,b,()=>true,round%2===0);for(const d of devices)await d.service.tick();}const states=devices.map(d=>d.service.snapshot());for(const s of states.slice(1)){assert(core.equal(s.data,states[0].data));assert(core.equal(s.conflicts,states[0].conflicts));assert.deepEqual(s.heads,states[0].heads);}return states;}
async function seed(d,data=empty()){await d.service.open({data,hasLocal:true});return d.service.migrate('current');}
async function commit(d,id,mutations){const s=d.service.snapshot();return d.service.commit({opId:id,datasetId:s.datasetId,parents:s.heads,mutations});}
const add=(id,extra={})=>({collection:'events',id,value:{id,...extra}});
test('separate filesystem Vaults sync only shared JSON and preserve all calendar collections after restart',async t=>{
 const a=await device(t,'A'),b=await device(t,'B'),c=await device(t,'C');await seed(a);await deliver(a,b);await deliver(a,c);await b.service.open({data:empty()});await c.service.open({data:empty()});
 await commit(a,'case-event',[{collection:'cases',id:'case',value:{id:'case',name:'Example'}},add('consultation',{caseId:'case',kind:'consultation'})]);
 await commit(b,'supervision',[{collection:'supervisionSeries',id:'ss',value:{id:'ss'}},{collection:'supervisionEvents',id:'se',value:{id:'se',seriesId:'ss'}}]);
 await commit(c,'custom',[{collection:'customSeries',id:'cs',value:{id:'cs'}},{collection:'customEvents',id:'ce',value:{id:'ce',seriesId:'cs'}},{key:'preferences',value:{theme:'dark'}},{key:'noteSettings',value:{rootFolder:'Notes'}}]);
 b.restart();await b.service.tick();const [state]=await converge([a,b,c]);assert.equal(state.data.events.length,1);assert.equal(state.data.supervisionEvents.length,1);assert.equal(state.data.customEvents.length,1);assert.equal(state.data.preferences.theme,'dark');
 assert.notEqual(a.service.state.deviceId,b.service.state.deviceId);assert.equal(state.conflicts.length,0);
});
test('late bootstrap never replaces a locally edited initialization draft',async t=>{
 const a=await device(t,'A'),b=await device(t,'B');await seed(a,{...empty(),events:[{id:'remote'}]});await b.service.open({data:empty()});await commit(b,'draft',[add('local')]);await deliver(a,b);
 const state=await b.service.tick();assert(state.needsChoice);assert.deepEqual(state.data.events.map(e=>e.id),['local']);
 await b.service.migrate('current');const [synced]=await converge([a,b]);assert.deepEqual(synced.data.events.map(e=>e.id).sort(),['local','remote']);
});
test('simultaneous migration choices share one anchor and merge distinct records without deletion',async t=>{
 const a=await device(t,'A'),b=await device(t,'B');await seed(a,{...empty(),events:[{id:'A'}]});await seed(b,{...empty(),events:[{id:'B'}]});const aSource='bootstrap:'+a.service.state.selected,bSource='bootstrap:'+b.service.state.selected;
 await deliver(a,b);await deliver(b,a);await a.service.tick();await b.service.tick();await a.service.migrate(aSource);await b.service.migrate(bSource);
 assert.equal(a.service.state.selected,b.service.state.selected);
 const [state]=await converge([a,b]);assert.equal(state.conflicts.length,0);assert.deepEqual(state.data.events.map(e=>e.id).sort(),['A','B']);
 while(a.service.snapshot().conflicts.length){const c=a.service.snapshot().conflicts[0],v=c.versions.find(v=>!v.mutation.deleted);await a.service.resolve({key:c.key,opId:v.opId,expectedVersions:c.versions.map(x=>x.opId)});}
 const [resolved]=await converge([a,b]);assert.deepEqual(resolved.data.events.map(e=>e.id).sort(),['A','B']);assert.equal(resolved.conflicts.length,0);
});
test('child arriving before parent waits; device clock skew does not reverse edits',async t=>{
 const a=await device(t,'A',()=> '2099-01-01'),b=await device(t,'B',()=> '2000-01-01'),c=await device(t,'C');await seed(a);for(const d of [b,c]){await deliver(a,d);await d.service.open({data:empty()});}
 await commit(a,'parent',[add('e',{title:'old'})]);await deliver(a,b);await b.service.tick();await commit(b,'child',[add('e',{title:'new'})]);await deliver(b,c,(p,op)=>op.opId==='child');
 const waiting=await c.service.tick();assert.deepEqual(waiting.pendingDependencies,['child']);assert.equal(waiting.data.events.length,0);
 const [resolved]=await converge([a,b,c]);assert.equal(resolved.data.events[0].title,'new');assert.equal(resolved.conflicts.length,0);
});
test('new device receiving operation files before bootstrap restores the complete state later',async t=>{
 const a=await device(t,'A'),b=await device(t,'B');await seed(a);await commit(a,'event',[add('e')]);await b.service.open({data:empty()});await deliver(a,b,p=>p.includes('/ops/'));assert((await b.service.tick()).needsChoice);await deliver(a,b);const restored=await b.service.tick();assert(!restored.needsChoice);assert.equal(restored.data.events[0].id,'e');
});
test('failed publish leaves only hidden staging files; restart retries the immutable operation',async t=>{
 const a=await device(t,'A'),b=await device(t,'B');await seed(a);a.adapter.fail=(action,p)=>action==='publish'&&p.includes('/ops/');const failed=await commit(a,'retry',[add('e')]);assert.equal(failed.pendingWrites,1);assert(!(await sharedFiles(a)).some(([p])=>p.endsWith('/retry.json')));
 a.adapter.fail=null;a.restart();await a.service.tick();await deliver(a,b);const restored=await b.service.open({data:empty()});assert.equal(restored.data.events[0].id,'e');assert.equal(restored.pendingWrites,0);
});
test('UI unacknowledged edit survives both panel and host restart with a real disk failure',async t=>{
 const a=await device(t,'A');await seed(a);const storage=new MemoryStorage();let data=empty();
 const bridge={calendarOpen:p=>a.service.open(p),calendarStatus:()=>a.service.tick(),calendarCommit:p=>a.service.commit(p)};
 const create=()=>new CalendarSyncClient({bridge,core,data:empty(),normalize:x=>x,onData:x=>{data=x;},onStatus:()=>{},storage,key:'panel',uuid:randomUUID});
 const client=create();await client.start({data:empty()});a.adapter.fail=(action,p)=>action==='write'&&p.includes('sync-local');client.change({...empty(),events:[{id:'pending'}]});await client.pump();while(client.busy)await new Promise(r=>setImmediate(r));assert.equal(client.queue.length,1);client.stop();
 a.adapter.fail=null;a.restart();const recovered=create();await recovered.start({data:empty()});assert.equal(recovered.queue.length,0);assert.equal(data.events[0].id,'pending');assert.equal(a.service.state.ops.length,1);
});
test('many independently shuffled and duplicated deliveries converge across three disk replicas',async t=>{
 const devices=await Promise.all(['A','B','C'].map(name=>device(t,name)));await seed(devices[0]);for(const d of devices.slice(1)){await deliver(devices[0],d);await d.service.open({data:empty()});}
 for(let i=0;i<30;i++){const d=devices[i%3];await commit(d,'random-'+i,[add('record-'+(i%7),{value:i})]);if(i%4===0){const target=devices[(i+1)%3];await deliver(d,target,(p,op)=>!op.opId||op.opId.length%2===i%2,i%2===0);await target.service.tick();}}
 const states=await converge(devices);assert.equal(states[0].data.events.length,7);assert(states[0].conflicts.length>0);for(const d of devices){d.restart();await d.service.tick();}await converge(devices);
});
test('saving a form after a remote update exposes a real conflict instead of hiding the remote edit',async t=>{
 const a=await device(t,'A'),b=await device(t,'B');await seed(a,{...empty(),events:[{id:'e',title:'initial'}]});await deliver(a,b);await b.service.open({data:empty()});
 let displayed;const client=new CalendarSyncClient({bridge:{calendarOpen:p=>a.service.open(p),calendarStatus:()=>a.service.tick(),calendarCommit:p=>a.service.commit(p)},core,data:empty(),normalize:x=>x,onData:x=>{displayed=x;},onStatus:()=>{},storage:new MemoryStorage(),key:'form',uuid:randomUUID});
 await client.start({data:empty()});client.setPaused(true);await commit(b,'remote-form',[add('e',{title:'remote'})]);await deliver(b,a);await client.pump();assert.equal(displayed.events[0].title,'initial');
 client.change({...displayed,events:[{id:'e',title:'local'}]});while(client.busy)await new Promise(r=>setImmediate(r));client.setPaused(false);assert.equal(a.service.snapshot().conflicts.length,1);
 const [state]=await converge([a,b]);assert.equal(state.conflicts.length,1);
});
