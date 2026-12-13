const {test}=require('node:test');const assert=require('node:assert/strict');
const {MemoryStorage}=require('./helpers.cjs');
const core=require('../src/sync-core');const {CalendarSyncClient}=require('../src/sync-client');
const empty=()=>({cases:[],events:[]});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const pause=()=>new Promise(r=>setImmediate(r));
function fixture(overrides={}) {
 let id=0;const values=new Map();let server=empty();let heads=[];const receipts=new Set();let count=0;const commits=[];
 const snapshot=()=>({data:core.clone(server),heads:[...heads],datasetId:'seed',status:'saved',counts:{ops:count,bootstrap:1,conflicts:0},conflicts:[]});
 const bridge={calendarOpen:async()=>snapshot(),calendarStatus:async()=>snapshot(),calendarCommit:async command=>{commits.push(command);if(!receipts.has(command.opId)){server=core.apply(server,command.mutations);heads=[command.opId];receipts.add(command.opId);count++;}return snapshot();},...overrides};
 let displayed=empty(),status;
 const client=new CalendarSyncClient({bridge,core,data:empty(),normalize:x=>x,onData:x=>{displayed=x;},onStatus:x=>{status=x;},storage:new MemoryStorage(values),key:'test',uuid:()=>`edit-${++id}`});
 return {client,bridge,values,commits,snapshot,setServer:data=>{server=data;},get data(){return displayed;},get status(){return status;}};
}
test('local edit during remote pull is rebased, never replaced',async()=>{
 const f=fixture();await f.client.start({data:empty()});const gate=deferred();f.bridge.calendarStatus=()=>gate.promise;
 const pumping=f.client.pump();await pause();f.client.change({cases:[],events:[{id:'local'}]});
 gate.resolve({...f.snapshot(),data:{cases:[],events:[{id:'remote'}]}});await pumping;
 assert.deepEqual(f.data.events.map(e=>e.id).sort(),['local','remote']);assert.equal(f.client.queue.length,1);
 f.bridge.calendarStatus=async()=>f.snapshot();await f.client.pump();assert.equal(f.client.queue.length,0);
});
test('edit while write is in flight remains queued and causally follows it',async()=>{
 const f=fixture();await f.client.start({data:empty()});const gate=deferred(), original=f.bridge.calendarCommit;let first=true;
 f.bridge.calendarCommit=async command=>{if(first){first=false;await gate.promise;}return original(command);};
 f.client.change({cases:[],events:[{id:'e',title:'first'}]});await pause();f.client.change({cases:[],events:[{id:'e',title:'second'}]});gate.resolve();await pause();await pause();
 assert.equal(f.client.queue.length,0);assert.equal(f.data.events[0].title,'second');assert.deepEqual(f.commits[1].parents,[f.commits[0].opId]);
});
test('bridge acknowledgement lost: retry uses the original immutable command',async()=>{
 const f=fixture();await f.client.start({data:empty()});const original=f.bridge.calendarCommit;let once=true;
 f.bridge.calendarCommit=async command=>{const result=await original(command);if(once){once=false;throw Error('lost reply');}return result;};
 f.client.change({cases:[],events:[{id:'e'}]});await pause();assert.equal(f.client.queue.length,1);await f.client.pump();
 assert.equal(f.client.queue.length,0);assert.equal(f.commits[0].opId,f.commits[1].opId);assert.equal(f.data.events.length,1);
});
test('pending UI queue is restored after panel recreation',async()=>{
 const f=fixture();await f.client.start({data:empty()});f.bridge.calendarCommit=async()=>{throw Error('unavailable');};f.client.change({cases:[],events:[{id:'e'}]});await pause();f.client.stop();
 let recovered, server=empty();
 const snapshot=()=>({...f.snapshot(),data:server});
 const restored=new CalendarSyncClient({bridge:{calendarOpen:async()=>snapshot(),calendarStatus:async()=>snapshot(),calendarCommit:async command=>{server=core.apply(server,command.mutations);return snapshot();}},core,data:empty(),normalize:x=>x,onData:x=>{recovered=x;},onStatus:()=>{},storage:new MemoryStorage(f.values),key:'test',uuid:()=> 'new'});
 await restored.start({data:empty()});assert.equal(restored.queue.length,0);
 assert.equal(recovered.events[0].id,'e');assert.equal([...f.values.keys()].filter(k=>k.startsWith('test:')).length,0);
});
test('malformed UI recovery queue is reported and not overwritten',async()=>{
 const f=fixture();f.values.set('bad','{');let status;
 const c=new CalendarSyncClient({bridge:f.bridge,core,data:empty(),normalize:x=>x,onData:()=>{},onStatus:x=>{status=x;},storage:new MemoryStorage(f.values),key:'bad',uuid:()=> 'x'});
 await c.start({data:empty()});assert.equal(status.status,'writeError');assert.equal(f.values.get('bad'),'{');
});
test('error status is visible even when the host cannot produce a valid data snapshot',async()=>{
 const f=fixture();await f.client.start({data:empty()});f.bridge.calendarStatus=async()=>({data:null,status:'error',errors:[{error:'cycle'}]});await f.client.pump();assert.equal(f.status.status,'error');assert.deepEqual(f.data,empty());
});
test('edits made during explicit source migration rebase onto the new dataset',async()=>{
 const f=fixture();await f.client.start({data:empty()});const gate=deferred();f.bridge.calendarMigrate=()=>gate.promise;
 const work=f.client.action('calendarMigrate',{sourceId:'new'});await pause();f.client.change({cases:[],events:[{id:'local'}]});
 gate.resolve({...f.snapshot(),datasetId:'new',heads:['new-base'],data:{cases:[],events:[{id:'remote'}]}});await work;
 assert.equal(f.client.queue[0].datasetId,'new');assert.deepEqual(f.client.queue[0].parents,['new-base']);assert.deepEqual(f.data.events.map(e=>e.id).sort(),['local','remote']);
});
test('independent panels cannot erase each other’s unacknowledged edits',async()=>{
 const f=fixture();await f.client.start({data:empty()});f.bridge.calendarCommit=async()=>{throw Error('bridge unavailable');};
 const sharedStorage=new MemoryStorage(f.values);let restored;
 const second=new CalendarSyncClient({bridge:f.bridge,core,data:empty(),normalize:x=>x,onData:()=>{},onStatus:()=>{},storage:sharedStorage,key:'test',uuid:()=> 'panel-B'});
 await second.start({data:empty()});f.client.change({cases:[],events:[{id:'A'}]});second.change({cases:[],events:[{id:'B'}]});await pause();
 assert.equal([...f.values.keys()].filter(k=>k.startsWith('test:')).length,2);
 const third=new CalendarSyncClient({bridge:f.bridge,core,data:empty(),normalize:x=>x,onData:x=>{restored=x;},onStatus:()=>{},storage:sharedStorage,key:'test',uuid:()=> 'panel-C'});
 await third.start({data:empty()});assert.equal(third.queue.length,2);assert.deepEqual(restored.events.map(e=>e.id).sort(),['A','B']);
});
test('acknowledging one panel command preserves another pending command',async()=>{
 const f=fixture();await f.client.start({data:empty()});f.bridge.calendarCommit=async()=>{throw Error('bridge unavailable');};f.client.change({cases:[],events:[{id:'A'}]});await pause();
 const other={opId:'other',datasetId:'seed',parents:[],mutations:[{collection:'events',id:'B',value:{id:'B'}}]};f.values.set('test:other',JSON.stringify(other));
 f.bridge.calendarCommit=async command=>({...f.snapshot(),data:core.apply(empty(),command.mutations)});await f.client.pump();assert(f.values.has('test:other'));assert(!f.values.has('test:edit-1'));
});
test('aggregate queue upgrade keeps dependency order and removes only the old aggregate',async()=>{
 const f=fixture();const a={opId:'z-parent',parents:[],mutations:[{collection:'events',id:'e',value:{id:'e',title:'old'}}]},b={opId:'a-child',parents:['z-parent'],mutations:[{collection:'events',id:'e',value:{id:'e',title:'new'}}]};
 f.values.set('legacy',JSON.stringify([b,a]));const c=new CalendarSyncClient({bridge:f.bridge,core,data:empty(),normalize:x=>x,onData:()=>{},onStatus:()=>{},storage:new MemoryStorage(f.values),key:'legacy',uuid:()=> 'unused'});
 assert.deepEqual(c.queue.map(x=>x.opId),['z-parent','a-child']);assert(!f.values.has('legacy'));assert(f.values.has('legacy:z-parent'));assert(f.values.has('legacy:a-child'));
});
test('an interrupted migration plan recovers every replacement before removing old commands',async()=>{
 const values=new Map(),storage=new MemoryStorage(values),old={opId:'old',datasetId:'previous',parents:[],mutations:[{collection:'events',id:'e',value:{id:'e'}}]},replacement={...old,opId:'new',datasetId:'current',parents:['base']};
 storage.setItem('queue:old',JSON.stringify(old));storage.setItem('queue:rebase:plan',JSON.stringify({originals:['old'],replacements:[replacement]}));
 const f=fixture();const c=new CalendarSyncClient({bridge:f.bridge,core,data:empty(),normalize:x=>x,onData:()=>{},onStatus:()=>{},storage,key:'queue',uuid:()=> 'unused'});
 assert.deepEqual(c.queue,[replacement]);assert(!values.has('queue:old'));assert(!values.has('queue:rebase:plan'));assert(values.has('queue:new'));
});
test('a crash after replacements were copied is safe to replay',async()=>{
 const storage=new MemoryStorage(),replacement={opId:'new',datasetId:'current',parents:[],mutations:[{collection:'events',id:'e',value:{id:'e'}}]};storage.setItem('queue:new',JSON.stringify(replacement));storage.setItem('queue:rebase:plan',JSON.stringify({originals:['old'],replacements:[replacement]}));
 const f=fixture();const c=new CalendarSyncClient({bridge:f.bridge,core,data:empty(),normalize:x=>x,onData:()=>{},onStatus:()=>{},storage,key:'queue',uuid:()=> 'unused'});assert.equal(c.queue.length,1);assert.equal(c.queue[0].opId,'new');
});
test('remote polling while a form is open preserves the edit base until the user saves',async()=>{
 const f=fixture();await f.client.start({data:empty()});f.client.setPaused(true);f.setServer({cases:[],events:[{id:'remote'}]});f.bridge.calendarStatus=async()=>({...f.snapshot(),heads:['remote-head']});await f.client.pump();
 assert.deepEqual(f.data.events,[]);assert.deepEqual(f.client.heads,[]);
 f.client.change({cases:[],events:[{id:'local'}]});await pause();assert.deepEqual(f.commits[0].parents,[]);f.client.setPaused(false);assert(f.data.events.some(e=>e.id==='local'));
});
test('consecutive edits while remote display is paused retain their own causal dependency',async()=>{
 const f=fixture();await f.client.start({data:empty()});f.client.setPaused(true);f.client.change({cases:[],events:[{id:'e',title:'first'}]});await pause();f.client.change({cases:[],events:[{id:'e',title:'second'}]});await pause();assert.deepEqual(f.commits[1].parents,[f.commits[0].opId]);
});

test('exports preserve original values beyond the normalized UI and include pending edits',async()=>{
 const f=fixture();await f.client.start({});
 const raw={cases:[],events:[{id:'e',note:'x'.repeat(800),unknown:'preserve'}]};
 f.client.normalize=data=>({...data,events:data.events.map(e=>({...e,note:e.note?.slice(0,500)}))});
 f.client.accept({...f.snapshot(),data:raw});
 assert.equal(f.client.displayed.events[0].note.length,500);
 assert.equal(f.client.exportData().events[0].note.length,800);
 f.bridge.calendarCommit=async()=>{throw Error('offline');};
 f.client.change({...f.client.displayed,events:[...f.client.displayed.events,{id:'pending'}]});await pause();
 assert.deepEqual(f.client.exportData().events.map(e=>e.id),['e','pending']);
 assert.equal(f.client.exportData().events[0].unknown,'preserve');
});

test('Vault reauthorization is possible with a durable pending queue and retains original command IDs',async()=>{
 const f=fixture();await f.client.start({});
 f.bridge.calendarCommit=async()=>{const error=Error('permission revoked');error.storageMode='vault-disconnected';throw error;};
 f.client.change({cases:[],events:[{id:'pending'}]});await pause();
 assert.equal(f.status.storageMode,'vault-disconnected');const command=core.clone(f.client.queue[0]);
 f.bridge.calendarConnect=async()=>({...f.snapshot(),storageMode:'vault'});
 await f.client.action('calendarConnect',{});
 assert.deepEqual(f.client.queue[0],command);assert.equal(f.client.exportData().events[0].id,'pending');
});

test('guided import rebases edits made during first initialization',async()=>{
 const f=fixture();await f.client.start({});const gate=deferred();f.bridge.calendarImport=()=>gate.promise;
 const work=f.client.action('calendarImport',{initialize:true});await pause();
 f.client.change({cases:[],events:[{id:'local'}]});
 gate.resolve({...f.snapshot(),datasetId:'initialized',heads:['initial-base'],data:{cases:[],events:[{id:'browser'}]}});await work;
 assert.equal(f.client.queue[0].datasetId,'initialized');assert.deepEqual(f.client.queue[0].parents,['initial-base']);
 assert.deepEqual(f.data.events.map(v=>v.id).sort(),['browser','local']);
});
