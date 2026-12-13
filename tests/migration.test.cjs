const { test } = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/sync-core');
const { CalendarSyncService: Service } = require('../src/sync-service');
const { BrowserStorageAdapter, VaultDirectoryAdapter, createBrowserBridge } = require('../src/sync-browser');
const { MemoryStorage } = require('./helpers.cjs');
const { CalendarSyncClient: Client } = require('../src/sync-client');
const empty = () => ({ cases: [], events: [] });
let id = 0;
const make = (adapter, localFolder = 'private-A') => new Service({ adapter, folder: 'MAPcalender/sync-v3', localFolder, core, uuid: () => 'migration-' + ++id });
async function fixture(data = empty()) {
  const storage = new MemoryStorage(), adapter = new BrowserStorageAdapter(storage), service = make(adapter);
  await service.open({ data }); await service.migrate('current');
  return { storage, adapter, service };
}
const mutation = (id, value) => ({ collection: 'events', id, value: { id, title: value } });
async function edit(service, opId, mutations) {
  const s = service.snapshot();
  return service.commit({ opId, datasetId: s.datasetId, parents: s.heads, mutations });
}
test('complete legacy payload merges all seven collections and seven settings without deleting local data', async () => {
  const incoming = empty();
  for (const collection of core.COLLECTIONS) incoming[collection] = [{ id: collection, exact: { text: '原始内容', values: [1, 2] } }];
  for (const key of core.SINGLETONS) incoming[key] = key === 'callTemplates' ? [{ id: 'template', text: '原始模板' }] : { exact: key };
  const { service, adapter } = await fixture({ ...empty(), events: [{ id: 'local' }] });
  const result = await service.importData({ data: incoming });
  for (const collection of core.COLLECTIONS) assert.deepEqual(result.data[collection].find(v => v.id === collection), incoming[collection][0]);
  for (const key of core.SINGLETONS) assert.deepEqual(result.data[key], incoming[key]);
  assert(result.data.events.some(v => v.id === 'local'));
  const backup = JSON.parse(await adapter.read(result.backupPath));
  assert.deepEqual(backup.incoming, incoming); assert(backup.state.bootstraps[0].data.events.some(v => v.id === 'local'));
  const count = service.state.ops.length;
  await service.importData({ data: incoming }); assert.equal(service.state.ops.length, count);
  const restarted = make(adapter); await restarted.tick(); assert.deepEqual(restarted.snapshot().data, result.data);
});
test('bootstrap record and settings differences keep both versions; repeated import adds no operation', async () => {
  const { service } = await fixture({ ...empty(), events: [{ id: 'same', title: 'Vault' }], preferences: { theme: 'local' } });
  const data = { ...empty(), events: [{ id: 'same', title: 'Browser' }], preferences: { theme: 'incoming' } };
  const result = await service.importData({ data }); assert.equal(result.conflicts.length, 2);
  assert.deepEqual(result.conflicts.find(v => v.key === 'events:same').versions.map(v => v.mutation.value.title).sort(), ['Browser', 'Vault']);
  const before = service.state.ops.length; await service.importData({ data }); assert.equal(service.state.ops.length, before);
});
test('import does not collapse any branch of an existing conflict', async () => {
  const { service } = await fixture();
  await service.commit({ opId: 'A', parents: [], mutations: [mutation('e', 'A')] });
  await service.commit({ opId: 'B', parents: [], mutations: [mutation('e', 'B')] });
  const result = await service.importData({ data: { ...empty(), events: [{ id: 'e', title: 'C' }] } });
  assert.deepEqual(result.conflicts[0].versions.map(v => v.mutation.value.title).sort(), ['A', 'B', 'C']);
  await service.importData({ data: { ...empty(), events: [{ id: 'e', title: 'A' }] } });
  assert.equal(service.snapshot().conflicts[0].versions.length, 3);
});
test('previous deletion versus imported record is an explicit conflict', async () => {
  const { service } = await fixture({ ...empty(), events: [{ id: 'e', title: 'old' }] });
  await edit(service, 'deleted', [{ collection: 'events', id: 'e', deleted: true }]);
  const result = await service.importData({ data: { ...empty(), events: [{ id: 'e', title: 'old' }] } });
  assert.equal(result.conflicts.length, 1); assert(result.conflicts[0].versions.some(v => v.mutation.deleted));
});
test('an edit arriving during import cannot be silently overwritten', async () => {
  const { service, adapter } = await fixture();
  const peer = make(adapter, 'private-B'); await peer.open({ data: empty() });
  const staleHeads = peer.snapshot().heads;
  await service.importData({ data: { ...empty(), events: [{ id: 'e', title: 'import' }] } });
  await peer.commit({ opId: 'concurrent-edit', parents: staleHeads, mutations: [mutation('e', 'peer')] });
  const result = await service.tick(); assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.conflicts[0].versions.map(v => v.mutation.value.title).sort(), ['import', 'peer']);
});
test('backup corruption or quota failure aborts import before changing original records', async () => {
  for (const type of ['corrupt-backup', 'quota']) {
    const { service, adapter } = await fixture({ ...empty(), events: [{ id: 'original' }] });
    const before = core.clone(service.state), write = adapter.write.bind(adapter), read = adapter.read.bind(adapter);
    if (type === 'quota') adapter.write = async p => { throw Error('quota full: ' + p); };
    else adapter.read = async p => p.includes('sync-backups/') ? 'truncated' : read(p);
    await assert.rejects(service.importData({ data: { ...empty(), events: [{ id: 'import' }] } }));
    assert.deepEqual(service.state, before); adapter.write = write; adapter.read = read;
    const restarted = make(adapter); assert.deepEqual((await restarted.tick()).data.events, [{ id: 'original' }]);
  }
});
test('each import write interruption preserves originals and is recoverable without duplicate records', async () => {
  const incoming = { ...empty(), events: [{ id: 'import' }] };
  const probe = await fixture(); let writes = 0;
  const original = probe.adapter.write.bind(probe.adapter);
  probe.adapter.write = async (...args) => { writes++; return original(...args); };
  await probe.service.importData({ data: incoming });
  for (let boundary = 1; boundary <= writes; boundary++) {
    const { service, adapter } = await fixture({ ...empty(), events: [{ id: 'original' }] });
    const write = adapter.write.bind(adapter); let current = 0;
    adapter.write = async (...args) => { if (++current === boundary) throw Error('injected interruption'); return write(...args); };
    try { await service.importData({ data: incoming }); } catch (_) {}
    adapter.write = write;
    const restarted = make(adapter); await restarted.tick(); await restarted.importData({ data: incoming });
    assert.deepEqual(restarted.snapshot().data.events.map(v => v.id).sort(), ['import', 'original'], 'write boundary ' + boundary);
  }
});
test('migration unions all candidates and multiple bootstraps without dropping settings or plans', async () => {
  const { service, adapter } = await fixture({ ...empty(), events: [{ id: 'vault' }] });
  await adapter.write('MAPcalender/sync-v3/bootstrap/other.json', JSON.stringify({ protocolVersion: 3, bootstrapId: 'other', datasetId: 'other', data: { ...empty(), series: [{ id: 'dormant' }], events: [{ id: 'peer' }] } }));
  service.state.draft = { ...empty(), events: [{ id: 'browser' }] };
  service.addCandidate('legacy', 'legacy', { ...empty(), supervisionEvents: [{ id: 'supervision' }], callTemplates: [{ id: 'template' }] });
  const result = await service.migrate('current');
  assert.deepEqual(result.data.events.map(v => v.id).sort(), ['browser', 'peer', 'vault']);
  assert.equal(result.data.series[0].id, 'dormant'); assert.equal(result.data.callTemplates[0].id, 'template');
  const peer = make(adapter, 'other-device'); const restored = await peer.open({ data: empty() });
  // Multiple bootstraps require explicit acknowledgement on the other device, with all content retained.
  const migrated = restored.needsChoice ? await peer.migrate(restored.sources[0].id) : restored;
  assert.deepEqual(migrated.data.events.map(v => v.id).sort(), ['browser', 'peer', 'vault']);
});
test('malformed imports and missing dependencies block import without mutation', async () => {
  const { service, adapter } = await fixture(); const before = core.clone(service.state);
  await assert.rejects(service.importData({ data: { cases: [], events: [{ id: 'x' }, { id: 'x' }] } }));
  assert.deepEqual(service.state, before);
  await adapter.write('MAPcalender/sync-v3/ops/child.json', JSON.stringify({ protocolVersion: 3, opId: 'child', datasetId: service.snapshot().datasetId, parents: ['missing'], mutations: [mutation('e', 'later')] }));
  await assert.rejects(service.importData({ data: empty() }), /缺失依赖/);
});
test('directory permission errors never masquerade as a missing Vault', async () => {
  const denied = Object.assign(Error('denied'), { name: 'NotAllowedError' });
  const adapter = new VaultDirectoryAdapter({ getDirectoryHandle: async () => { throw denied; } }, new BrowserStorageAdapter(new MemoryStorage()));
  await assert.rejects(adapter.exists('MAPcalender/sync-v3'), /denied/);
  await assert.rejects(adapter.read('MAPcalender/sync-v3/data.json'), /denied/);
  await assert.rejects(adapter.write('../escape', 'x'), /Invalid Vault path/);
  assert.equal(await adapter.exists('@local/device'), false);
});
test('standalone bridge uses v3, reports standalone mode, and restores data across reload', async () => {
  const storage = new MemoryStorage(), sessionStorage = new MemoryStorage();
  const makeBridge = () => createBrowserBridge({ core, Service, storage, sessionStorage });
  let bridge = await makeBridge(); const first = await bridge.calendarOpen({ data: { ...empty(), events: [{ id: 'legacy' }] } });
  assert.equal(first.storageMode, 'standalone'); assert.equal(first.status, 'saved');
  await bridge.calendarCommit({ opId: 'browser-edit', datasetId: first.datasetId, parents: first.heads, mutations: [mutation('new', 'browser')] });
  bridge = await makeBridge(); const result = await bridge.calendarOpen({ data: empty() });
  assert.equal(result.storageMode, 'standalone'); assert.deepEqual(result.data.events.map(v => v.id).sort(), ['legacy', 'new']);
});

test('closing a tab with unsent edits recovers its journal and pending commands in a new tab', async () => {
  const storage = new MemoryStorage(), firstSession = new MemoryStorage();
  const first = await createBrowserBridge({ core, Service, Client, storage, sessionStorage: firstSession });
  const snapshot = await first.calendarOpen({ data: { ...empty(), events: [{ id: 'old' }] } });
  const command = { opId: 'orphan-ui-edit', datasetId: snapshot.datasetId, parents: snapshot.heads, mutations: [mutation('pending', 'never sent')] };
  storage.setItem('map-calendar:pending:' + first.key + ':' + command.opId, JSON.stringify(command));
  // The original document has terminated; all its Web Locks have been released.
  const locks = { request: async (_name, _options, work) => work({}) };
  const second = await createBrowserBridge({ core, Service, Client, storage, sessionStorage: new MemoryStorage(), locks });
  const recovered = await second.calendarOpen({ data: empty() });
  assert.deepEqual(recovered.data.events.map(e => e.id).sort(), ['old', 'pending']);
  assert.equal(storage.getItem('map-calendar:pending:' + first.key + ':' + command.opId), null);
});

test('duplicated tab identity cannot share the mutable journal of a live tab', async () => {
  const storage = new MemoryStorage(), sessionStorage = new MemoryStorage();sessionStorage.setItem('map-calendar:tab','copied-tab');
  const locks = { request: async (name, _options, work) => work(name.endsWith('copied-tab') ? null : {}) };
  const bridge = await createBrowserBridge({ core, Service, storage, sessionStorage, locks });
  assert.notEqual(bridge.key,'browser-copied-tab');
  const state = await bridge.calendarOpen({data:empty()});assert.equal(state.storageMode,'standalone');
});

test('browser recovery export preserves raw journals and unmatched queues without unrelated site storage', async () => {
  const storage = new MemoryStorage();
  storage.setItem('map-calendar:pending:browser-old:edit','{"original":"unmatched"}');
  storage.setItem('dsh.consultation-schedule.v1','invalid-but-preserved');
  storage.setItem('unrelated-secret','must-not-export');
  const bridge = await createBrowserBridge({core,Service,storage,sessionStorage:new MemoryStorage()});
  const archive = bridge.calendarRecovery();assert.equal(archive.format,'map-calendar-browser-recovery-v1');
  assert.equal(archive.values['map-calendar:pending:browser-old:edit'],'{"original":"unmatched"}');
  assert.equal(archive.values['dsh.consultation-schedule.v1'],'invalid-but-preserved');
  assert(!Object.hasOwn(archive.values,'unrelated-secret'));
});

test('guided restore initializes and merges all sources in one backed-up transaction', async () => {
  const adapter = new BrowserStorageAdapter(new MemoryStorage()), service = make(adapter);
  await service.open({ data: { ...empty(), events: [{ id: 'local' }] } });
  service.addCandidate('old', 'old', { ...empty(), events: [{ id: 'legacy' }] });
  const incoming = { ...empty(), events: [{ id: 'browser' }, { id: 'local' }] };
  const result = await service.importData({ data: incoming, initialize: true });
  assert.equal(result.needsChoice, false);
  assert.deepEqual(result.data.events.map(v => v.id).sort(), ['browser', 'legacy', 'local']);
  assert.deepEqual(result.restoreSummary, { added: 1, duplicates: 1, different: 0 });
  assert.deepEqual(JSON.parse(await adapter.read(result.backupPath)).incoming, incoming);
  const repeat = await service.importData({ data: incoming, initialize: true });
  assert.deepEqual(repeat.restoreSummary, { added: 0, duplicates: 2, different: 0 });
});

test('guided initialization interrupted at each write boundary retains all original and incoming records', async () => {
  const incoming = { ...empty(), events: [{ id: 'browser' }] };
  async function fresh() {
    const adapter = new BrowserStorageAdapter(new MemoryStorage()), service = make(adapter);
    await service.open({ data: { ...empty(), events: [{ id: 'local' }] } });
    return { adapter, service };
  }
  const probe = await fresh(); let writes = 0; const probeWrite = probe.adapter.write.bind(probe.adapter);
  probe.adapter.write = async (...args) => { writes++; return probeWrite(...args); };
  await probe.service.importData({ data: incoming, initialize: true });
  for (let boundary = 1; boundary <= writes; boundary++) {
    const { adapter, service } = await fresh(); let count = 0; const write = adapter.write.bind(adapter);
    adapter.write = async (...args) => { if (++count === boundary) throw Error('interrupted'); return write(...args); };
    try { await service.importData({ data: incoming, initialize: true }); } catch (_) {}
    adapter.write = write; const restarted = make(adapter); await restarted.tick();
    const result = await restarted.importData({ data: incoming, initialize: true });
    assert.deepEqual(result.data.events.map(v => v.id).sort(), ['browser', 'local'], 'boundary ' + boundary);
  }
});

test('imported conflicts keep the existing preview including deletion until explicitly resolved', async () => {
  const { service } = await fixture({ ...empty(), events: [{ id: 'e', title: 'existing' }] });
  let result = await service.importData({ data: { ...empty(), events: [{ id: 'e', title: 'browser' }] } });
  assert.equal(result.data.events[0].title, 'existing');
  const conflict = result.conflicts[0], browser = conflict.versions.find(v => v.imported);
  assert.equal(browser.mutation.value.title, 'browser');
  result = await service.resolve({ key: conflict.key, opId: browser.opId, expectedVersions: conflict.versions.map(v => v.opId) });
  assert.equal(result.data.events[0].title, 'browser'); assert.equal(result.conflicts.length, 0);
  await edit(service, 'delete-preview', [{ collection: 'events', id: 'e', deleted: true }]);
  result = await service.importData({ data: { ...empty(), events: [{ id: 'e', title: 'browser' }] } });
  assert.equal(result.data.events.length, 0); assert.equal(result.conflicts.length, 1);
});

test('guided initialization backup verification failure leaves the complete draft unchanged', async () => {
  const adapter = new BrowserStorageAdapter(new MemoryStorage()), service = make(adapter);
  await service.open({ data: { ...empty(), events: [{ id: 'local' }] } });
  const before = core.clone(service.state), read = adapter.read.bind(adapter);
  adapter.read = async p => p.includes('/sync-backups/') ? 'bad backup' : read(p);
  await assert.rejects(service.importData({ data: { ...empty(), events: [{ id: 'browser' }] }, initialize: true }), /备份/);
  assert.deepEqual(service.state, before);
});
