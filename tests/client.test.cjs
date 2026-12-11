const {test}=require('node:test');const assert=require('node:assert/strict');
const core=require('../src/sync-core');const {CalendarSyncClient}=require('../src/sync-client');
const empty=()=>({cases:[],events:[]});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const pause=()=>new Promise(r=>setImmediate(r));
function fixture(overrides={}) {
 let id=0;const values=new Map();let server=empty();let heads=[];const receipts=new Set();let count=0;const commits=[];
 const snapshot=()=>({data:core.clone(server),heads:[...heads],datasetId:'seed',status:'saved',counts:{ops:count,bootstrap:1,conflicts:0},conflicts:[]});
 const bridge={calendarOpen:async()=>snapshot(),calendarStatus:async()=>snapshot(),calendarCommit:async command=>{commits.push(command);if(!receipts.has(command.opId)){server=core.apply(server,command.mutations);heads=[command.opId];receipts.add(command.opId);count++;}return snapshot();},...overrides};
 let displayed=empty(),status;
 const client=new CalendarSyncClient({bridge,core,data:empty(),normalize:x=>x,onData:x=>{displayed=x;},onStatus:x=>{status=x;},storage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},key:'test',uuid:()=>`edit-${++id}`});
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
 const restored=new CalendarSyncClient({bridge:{calendarOpen:async()=>snapshot(),calendarStatus:async()=>snapshot(),calendarCommit:async command=>{server=core.apply(server,command.mutations);return snapshot();}},core,data:empty(),normalize:x=>x,onData:x=>{recovered=x;},onStatus:()=>{},storage:{getItem:k=>f.values.get(k),setItem:(k,v)=>f.values.set(k,v)},key:'test',uuid:()=> 'new'});
 await restored.start({data:empty()});assert.equal(restored.queue.length,0);
 assert.equal(recovered.events[0].id,'e');assert.equal(JSON.parse(f.values.get('test')).length,0);
});
test('malformed UI recovery queue is reported and not overwritten',async()=>{
 const f=fixture();f.values.set('bad','{');let status;
 const c=new CalendarSyncClient({bridge:f.bridge,core,data:empty(),normalize:x=>x,onData:()=>{},onStatus:x=>{status=x;},storage:{getItem:k=>f.values.get(k),setItem:(k,v)=>f.values.set(k,v)},key:'bad',uuid:()=> 'x'});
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
