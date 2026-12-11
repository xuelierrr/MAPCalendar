const {test} = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/sync-core');
const { CalendarSyncService } = require('../src/sync-service');
const empty = () => ({ version:2, cases:[], events:[] });
const boot = (data = empty(), id = 'seed') => ({protocolVersion:3,bootstrapId:id,datasetId:id,data});
const edit = (id, parents, title, extra = {}) => ({protocolVersion:3,opId:id,parents,mutations:[{collection:'events',id:'e',value:{id:'e',title}}],...extra});
class MemoryAdapter {
  constructor(files = new Map()) { this.files=files; this.fail=null; }
  async exists(p) { if(this.fail?.('exists',p)) throw Error('offline'); return this.files.has(p) || [...this.files.keys()].some(k=>k.startsWith(p+'/')); }
  async mkdir(p) { this.files.set(p, null); }
  async read(p) { if(this.fail?.('read',p)) throw Error('read failure'); if(!this.files.has(p)) throw Error('missing');return this.files.get(p); }
  async write(p,v) { if(this.fail?.('write',p)) throw Error('write failure');this.files.set(p,v); }
  async rename(from,to) { if(this.fail?.('write',to)) throw Error('write failure');this.files.set(to,this.files.get(from));this.files.delete(from); }
  async remove(p) { this.files.delete(p); }
  async list(p) { if(this.fail?.('list',p)) throw Error('list failure');return {files:[...this.files].filter(([k,v])=>v!==null&&k.startsWith(p+'/')&&!k.slice(p.length+1).includes('/')).map(([k])=>k)}; }
}
let counter=0;
const service = (adapter, localFolder='plugin-A') => new CalendarSyncService({adapter,folder:'MAPcalender/sync-v3',localFolder,core,uuid:()=>`id-${++counter}`});
async function initialized(adapter = new MemoryAdapter()) {
 const s=service(adapter); await s.open({data:empty()}); await s.migrate('current'); return {s,adapter};
}
test('bootstrap is the replay base, independent of local data',()=>assert.deepEqual(core.reduce(boot({cases:[],events:[{id:'a'}]}),[]).data.events,[{id:'a'}]));
test('causal ordering survives clock skew and input reordering',()=>{
 const a=edit('z-parent',[],'old',{createdAt:'2099'}), b=edit('a-child',['z-parent'],'new',{createdAt:'2000'});
 for(const ops of [[a,b],[b,a]]) assert.equal(core.reduce(boot(),ops).data.events[0].title,'new');
});
test('concurrent records merge and concurrent changes retain both versions',()=>{
 const a=edit('a',[],'A'),b=edit('b',[],'B');const r=core.reduce(boot(),[a,b]);
 assert.equal(r.conflicts.length,1); assert.equal(r.conflicts[0].versions.length,2);assert.deepEqual(r.heads,['a','b']);
 const resolved=edit('c',['a','b'],'chosen');assert.equal(core.reduce(boot(),[resolved,b,a]).conflicts.length,0);
});
test('missing parents wait and do not partially apply',()=>{
 const r=core.reduce(boot(),[edit('child',['missing'],'new')]);assert.equal(r.data.events.length,0);assert.deepEqual(r.pending,['child']);
});
test('cycles and invalid mutations are rejected',()=>{
 assert.throws(()=>core.reduce(boot(),[edit('a',['b'],'A'),edit('b',['a'],'B')]),/cycle/);
 assert.throws(()=>core.apply(empty(),[{key:'__proto__',value:{}}]),/Invalid/);
});
test('delete/edit is a conflict; resolving deletion prevents resurrection',()=>{
 const a=edit('a',[],'A'), b={...edit('b',[],'B'),mutations:[{collection:'events',id:'e',deleted:true}]};
 assert.equal(core.reduce(boot(),[a,b]).conflicts.length,1);
 assert.equal(core.reduce(boot(),[a,b,{...b,opId:'c',parents:['a','b']}]).data.events.length,0);
});
test('fresh second device restores bootstrap automatically',async()=>{
 const {adapter}=await initialized();const b=service(adapter,'plugin-B');const state=await b.open({data:empty()});assert.equal(state.needsChoice,false);assert.equal(state.status,'saved');
});
test('failed transport is durable and retried after restart with the same op ID',async()=>{
 const {s,adapter}=await initialized();adapter.fail=(action,path)=>action==='write'&&path.includes('/ops/');
 let state=await s.commit({opId:'offline-edit',parents:[],mutations:core.diff(empty(),{cases:[],events:[{id:'e'}]})});assert.equal(state.pendingWrites,1);assert.equal(state.data.events.length,1);
 adapter.fail=null;const restarted=service(adapter);state=await restarted.tick();assert.equal(state.pendingWrites,0);assert.equal(state.data.events.length,1);
 assert(adapter.files.has('MAPcalender/sync-v3/ops/offline-edit.json'));
});
test('journal failure is not acknowledged and retry is safe',async()=>{
 const {s,adapter}=await initialized();const command={opId:'retry',parents:[],mutations:core.diff(empty(),{cases:[],events:[{id:'e'}]})};
 adapter.fail=(a,p)=>a==='write'&&p.includes('sync-local');await assert.rejects(s.commit(command),/write failure/);
 adapter.fail=null;await s.commit(command);await s.commit(command);assert.equal(s.state.ops.length,1);
});
test('two offline devices preserve edits after transport and restart',async()=>{
 const {s:a,adapter}=await initialized();const b=service(adapter,'plugin-B');await b.open({data:empty()});
 adapter.fail=(action,path)=>action==='write'&&path.includes('/ops/');
 await a.commit({opId:'A',parents:[],mutations:[{collection:'events',id:'A',value:{id:'A'}}]});
 await b.commit({opId:'B',parents:[],mutations:[{collection:'events',id:'B',value:{id:'B'}}]});
 adapter.fail=null;await a.tick();await b.tick();const state=await a.tick();assert.deepEqual(state.data.events.map(e=>e.id).sort(),['A','B']);
});
test('legacy snapshot requires explicit selection and gets backed up',async()=>{
 const adapter=new MemoryAdapter(new Map([['MAPcalender/同步数据.json',JSON.stringify({data:{cases:[],events:[{id:'legacy'}]}})]]));
 const s=service(adapter);let state=await s.open({data:empty()});assert(state.needsChoice);
 const source=state.sources.find(x=>x.id.startsWith('legacy-snapshot'));state=await s.migrate(source.id);assert.equal(state.data.events[0].id,'legacy');assert(adapter.files.has(state.backupPath));
});
test('multiple bootstraps require choice instead of newest timestamp wins',async()=>{
 const adapter=new MemoryAdapter(new Map([['MAPcalender/sync-v3/bootstrap/a.json',JSON.stringify(boot(empty(),'a'))],['MAPcalender/sync-v3/bootstrap/b.json',JSON.stringify(boot({cases:[],events:[{id:'B'}]},'b'))]]));
 const s=service(adapter);let state=await s.open({data:empty()});assert(state.needsChoice);state=await s.migrate('bootstrap:b');assert.equal(state.data.events[0].id,'B');assert(!state.needsChoice);
});
test('malformed remote file is reported and retained, not treated as empty',async()=>{
 const {s,adapter}=await initialized();adapter.files.set('MAPcalender/sync-v3/ops/bad.json','{');const state=await s.tick();assert.equal(state.status,'error');assert.equal(state.errors.length,1);assert.equal(adapter.files.get('MAPcalender/sync-v3/ops/bad.json'),'{');
});
test('conflict resolution acknowledges both parents and survives replay',async()=>{
 const {s,adapter}=await initialized();for(const op of [edit('A',[],'A',{datasetId:s.state.selected}),edit('B',[],'B',{datasetId:s.state.selected})]) adapter.files.set('MAPcalender/sync-v3/ops/'+op.opId+'.json',JSON.stringify(op));
 const state=await s.tick();const c=state.conflicts[0];const resolved=await s.resolve({key:c.key,opId:'A',expectedVersions:c.versions.map(v=>v.opId)});assert.equal(resolved.conflicts.length,0);assert.equal(resolved.data.events[0].title,'A');
});
test('damaged newest local slot recovers previous verified journal',async()=>{
 const {s,adapter}=await initialized();await s.tick();const newest=s.state.generation;adapter.files.set('plugin-A/sync-local-'+(newest%2?'a':'b')+'.json','bad');const b=service(adapter);await b.load();assert.equal(b.state.generation,newest-1);assert(b.errors.length);
});
test('retry after local receipt rollback recognizes a remotely written command',async()=>{
 const {s}=await initialized();const command={opId:'ack-recovered',parents:[],mutations:[{collection:'events',id:'e',value:{id:'e'}}]};
 await s.commit(command);delete s.state.receipts[command.opId];const result=await s.commit(command);assert.equal(result.data.events.length,1);assert.equal(s.state.ops.length,1);
});
test('custom merge is limited to its conflict record',async()=>{
 const {s,adapter}=await initialized();for(const op of [edit('A',[],'A',{datasetId:s.state.selected}),edit('B',[],'B',{datasetId:s.state.selected})])adapter.files.set('MAPcalender/sync-v3/ops/'+op.opId+'.json',JSON.stringify(op));
 let state=await s.tick();const c=state.conflicts[0];const command={key:c.key,opId:'A',expectedVersions:['A','B']};
 await assert.rejects(s.resolve({...command,mutation:{collection:'events',id:'other',value:{id:'other'}}}),/当前冲突记录/);
 state=await s.resolve({...command,mutation:{collection:'events',id:'e',value:{id:'e',title:'merged'}}});assert.equal(state.conflicts.length,0);assert.equal(state.data.events[0].title,'merged');
});
test('folder listing failure is not a missing-folder success',async()=>{
 const {s,adapter}=await initialized();adapter.fail=(a,p)=>a==='list'&&p.endsWith('bootstrap');const result=await s.tick();assert.equal(result.status,'error');assert.equal(result.errors[0].path,'MAPcalender/sync-v3/bootstrap');
});
test('new edits during initialization choice remain durable',async()=>{
 const {s,adapter}=await initialized();adapter.files.set('MAPcalender/sync-v3/bootstrap/other.json',JSON.stringify(boot(empty(),'other')));await s.tick();
 const result=await s.commit({opId:'during-choice',parents:[],mutations:[{collection:'events',id:'e',value:{id:'e'}}]});assert.equal(result.data.events.length,1);assert(result.needsChoice);assert.equal(result.pendingWrites,1);
});
test('old one-entry queue is incorporated into the migration candidate',async()=>{
 const adapter=new MemoryAdapter();const s=service(adapter);const result=await s.open({data:empty(),queuedOp:edit('old-queue',[],'pending')});assert.equal(result.data.events[0].title,'pending');
 const migrated=await s.migrate('current');assert.equal(migrated.data.events[0].title,'pending');
});
test('exporting a source returns complete data without changing the selected dataset',async()=>{
 const {s}=await initialized();const before=s.state.selected;const preview=await s.preview('bootstrap:'+before);assert.deepEqual(preview.previewData,empty());assert.equal(s.state.selected,before);
});
test('backup verification failure prevents migration',async()=>{
 const s=service(new MemoryAdapter());await s.open({data:empty()});const read=s.adapter.read.bind(s.adapter);s.adapter.read=async path=>path.includes('sync-backups')?'truncated':read(path);
 await assert.rejects(s.migrate('current'),/备份校验失败/);assert.equal(s.state.selected,'');assert.equal(s.state.bootstraps.length,0);
});
test('commands from a previous dataset are kept out of the active dataset',async()=>{
 const {s,adapter}=await initialized();const previous=s.state.selected;adapter.files.set('MAPcalender/sync-v3/bootstrap/new.json',JSON.stringify(boot(empty(),'0-new')));await s.tick();await s.migrate('bootstrap:0-new');
 await assert.rejects(s.commit({opId:'stale',datasetId:previous,parents:[],mutations:[{collection:'events',id:'e',value:{id:'e'}}]}),/数据集已切换/);
 assert.equal(s.snapshot().data.events.length,0);
});
test('ten thousand causal operations replay without quadratic ancestry storage',()=>{
 const ops=[];for(let i=0;i<10000;i++)ops.push(edit('op-'+i,i?['op-'+(i-1)]:[],String(i)));
 const result=core.reduce(boot(),ops.reverse());assert.equal(result.applied,10000);assert.equal(result.data.events[0].title,'9999');assert.equal(result.conflicts.length,0);
});
test('a missing-root chain of ten thousand operations waits without recursive stack overflow',()=>{
 const ops=[];for(let i=0;i<10000;i++)ops.push(edit('op-'+i,[i?'op-'+(i-1):'missing'],String(i)));
 const result=core.reduce(boot(),ops);assert.equal(result.pending.length,10000);assert.equal(result.applied,0);
});
