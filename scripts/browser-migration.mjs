// Generate a real Chromium regression page. Uses native OPFS handles to exercise the
// browser adapter; OS directory-picker authorization and Obsidian Sync remain manual.
import fs from 'node:fs';
let html = fs.readFileSync('calendar.browser.html', 'utf8');
html = html.replace('module.apply(fakeCtx);', 'window.migrationHelpers = module.__test; module.apply(fakeCtx);');
html = html.replace('</head>', `<script>
window.migrationErrors=[];addEventListener('error',e=>migrationErrors.push(e.message));
window.testLegacy={version:2,cases:[{id:'case-a',name:'同名个案'},{id:'case-b',name:'同名个案'}],events:[{id:'event-a',caseId:'case-a',caseName:'同名个案',date:'2026-12-13',start:'10:00',kind:'consultation',mode:'online',note:'历史咨询'}],series:[{id:'dormant',caseId:'case-b',caseName:'同名个案',startDate:'2026-12-14',startTime:'11:00',endDate:'2026-12-21'}],supervisionEvents:[{id:'supervision',date:'2026-12-13',start:'14:00',durationMinutes:60,supervisionType:'individual',supervisor:'督导'}],supervisionSeries:[],customEvents:[{id:'custom',date:'2026-12-13',start:'16:00',durationMinutes:60,title:'自定义活动'}],customSeries:[],callTemplates:[{id:'template',text:'原始模板'}],noteSettings:{rootFolder:'原始笔记',customTags:['标签']},preferences:{closureEffectMode:'none'}};
localStorage.setItem('dsh.consultation-schedule.v2',JSON.stringify(testLegacy));
localStorage.setItem('dsh.consultation-schedule.v1',JSON.stringify({cases:[],events:[],customEvents:[{id:'legacy-v1',date:'2026-12-12',start:'09:00',title:'v1 preserved'}]}));
window.originalLegacy=localStorage.getItem('dsh.consultation-schedule.v2');
</script></head>`);
const test = async function () {
  const results = [];
  const check = (condition, message) => { if (!condition) throw Error(message); results.push(message); };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async predicate => { for (let i = 0; i < 200; i++) { if (predicate()) return; await wait(25); } throw Error('Timed out waiting for UI'); };
  try {
    await until(() => document.querySelector('.cs-root'));
    await until(() => [...Object.keys(localStorage)].some(k => k.includes('/bootstrap/')));
    const { MapCalendarSyncCore: core, MapCalendarSyncService: Service, MapCalendarBrowser: browser } = window;
    await until(() => Object.keys(localStorage).some(k => k.includes('/ops/') && localStorage.getItem(k).includes('legacy-v1')));
    check(true, 'Both v1 and v2 browser storage histories are migrated without clearing either key');
    check(!migrationErrors.length, 'Real React renders without uncaught errors');
    check(document.body.textContent.includes('Standalone storage') || document.body.textContent.includes('独立存储模式'), 'Standalone mode is visibly identified');
    check(localStorage.getItem('dsh.consultation-schedule.v2') === originalLegacy, 'Legacy storage remains byte-for-byte unchanged');
    const legacyKeys = Object.keys(localStorage).filter(k => k.startsWith('map-calendar:legacy-backup:'));
    check(legacyKeys.some(k => JSON.parse(localStorage.getItem(k)).v2 === originalLegacy), 'Original browser history has a verified pre-normalization backup');
    const raw = migrationHelpers.prepareImport(testLegacy);
    check(raw.cases.length === 2 && raw.series.length === 1, 'Same-name cases and dormant recurring plans survive normalization');
    check(JSON.stringify(raw) === JSON.stringify(testLegacy), 'Import preparation preserves every original value and setting');
    let blocked = false;
    try { migrationHelpers.prepareImport({ cases: [], events: [{ id: 'invalid', date: 'bad' }] }); } catch (_) { blocked = true; }
    check(blocked, 'Lossy or malformed normalization is rejected before import');
    const settings = [...document.querySelectorAll('button')].find(b => ['Settings', '设置', '打开设置', 'Open settings'].includes(b.textContent.trim()));
    check(Boolean(settings), 'Settings action exists'); settings.click();
    await until(() => [...document.querySelectorAll('button')].some(b => ['Data', '数据'].includes(b.textContent.trim())));
    [...document.querySelectorAll('button')].find(b => ['Data', '数据'].includes(b.textContent.trim())).click();
    await until(() => document.querySelector('.cs-syncv3'));
    check(document.querySelector('.cs-syncv3').textContent.includes('Migration:') || document.querySelector('.cs-syncv3').textContent.includes('迁移向导'), 'Migration guide is visible in Settings → Data');
    check([...document.querySelectorAll('button')].some(b => b.textContent.includes('Vault root') || b.textContent.includes('Vault 根目录')), 'Vault authorization entry exists');
    // Exercise the actual input/change handler, not only service helpers.
    const created = document.createElement.bind(document); let input;
    document.createElement = (...args) => { const el = created(...args); if (args[0] === 'input') { input = el; el.click = () => {}; } return el; };
    const imported = { cases: [], events: [], customEvents: [{ id: 'ui-import', date: '2026-12-14', start: '15:00', title: 'UI import', durationMinutes: 60 }], customSeries: [] };
    const beforePreview = Object.keys(localStorage).filter(k => k.includes('/ops/')).length;
    [...document.querySelectorAll('button')].find(b => ['Restore browser data', '恢复浏览器数据'].includes(b.textContent.trim())).click();
    await until(() => document.querySelector('[data-recovery-choose]'));
    document.querySelector('[data-recovery-choose]').click();
    document.createElement = created;
    check(Boolean(input), 'Import button creates a file input');
    const transfer = new DataTransfer(); transfer.items.add(new File([JSON.stringify(imported)], 'data.json', { type: 'application/json' }));
    input.files = transfer.files; input.dispatchEvent(new Event('change'));
    await until(() => document.querySelector('[data-recovery-phase="preview"]'));
    check(Object.keys(localStorage).filter(k => k.includes('/ops/')).length === beforePreview, 'Wizard previews file counts without writing any data');
    document.querySelector('[data-recovery-confirm]').click();
    await until(() => [...Object.keys(localStorage)].some(k => k.includes('/ops/') && localStorage.getItem(k).includes('ui-import')));
    await until(() => document.querySelector('[data-recovery-phase="success"]'));
    check(true, 'Choose export → preview → backup and restore → complete works in the actual React dialog');
    check(localStorage.getItem('dsh.consultation-schedule.v2') === originalLegacy, 'UI merge-import preserves the historical source');
    check(Object.keys(localStorage).some(k => k.includes('/sync-backups/') && localStorage.getItem(k).includes('before-merge-import')), 'UI merge-import creates a verified backup');
    // Native filesystem handle APIs, backed by OPFS. No permissions or cloud service simulated here.
    const root = await navigator.storage.getDirectory(); const handle = await root.getDirectoryHandle('migration-vault', { create: true });
    await handle.getDirectoryHandle('.obsidian', { create: true });
    const local = new browser.BrowserStorageAdapter(localStorage, 'test-native:');
    const adapter = new browser.VaultDirectoryAdapter(handle, local);
    const host = new Service({ adapter, folder: 'MAPcalender/sync-v3', localFolder: '@local/host', backupFolder: 'MAPcalender/native-backups', core, uuid: core.uuid, publish: (p, v) => adapter.write(p, v) });
    await host.open({ data: { cases: [], events: [], customEvents: [{ id: 'native-vault', title: 'Vault original', date: '2026-12-14', start: '15:00' }] } });
    await host.migrate('current');
    const sessions = new Map(); const session = { getItem: k => sessions.get(k) ?? null, setItem: (k, v) => sessions.set(k, v), removeItem: k => sessions.delete(k) };
    let bridge = await browser.createBrowserBridge({ core, Service, storage: localStorage, sessionStorage: session, indexedDB, locks: null });
    await bridge.calendarOpen({ data: testLegacy });
    let connected = await bridge.calendarConnect({ handle, data: testLegacy });
    check(connected.storageMode === 'vault', 'Native directory connection is reported only after verified backup and merge');
    check(connected.data.events.some(v => v.id === 'event-a') && connected.data.customEvents.some(v => v.id === 'native-vault'), 'Browser and Vault histories merge through real FileSystemDirectoryHandle APIs');
    const backups = await adapter.list('MAPcalender/browser-backups');
    check(backups.files.length > 0 && JSON.parse(await adapter.read(backups.files[0])).state, 'Connection backup is a real verified filesystem file');
    const op = { opId: core.uuid(), datasetId: connected.datasetId, parents: connected.heads, mutations: [{ collection: 'events', id: 'browser-native', value: { id: 'browser-native', title: 'Browser native' } }] };
    await bridge.calendarCommit(op);
    check((await host.tick()).data.events.some(v => v.id === 'browser-native'), 'Independent host reads browser v3 operations from native filesystem');
    const before = (await host.tick()).heads;
    await host.commit({ opId: core.uuid(), datasetId: connected.datasetId, parents: before, mutations: [{ collection: 'events', id: 'conflict', value: { id: 'conflict', title: 'host' } }] });
    await bridge.calendarCommit({ opId: core.uuid(), datasetId: connected.datasetId, parents: before, mutations: [{ collection: 'events', id: 'conflict', value: { id: 'conflict', title: 'browser' } }] });
    const result = await bridge.calendarStatus();
    check(result.conflicts.some(c => c.key === 'events:conflict' && c.versions.length === 2), 'Concurrent native filesystem edits retain both conflict versions');
    bridge = await browser.createBrowserBridge({ core, Service, storage: localStorage, sessionStorage: session, indexedDB, locks: null });
    const offline = await bridge.calendarOpen({ data: { cases: [], events: [] } });
    check(offline.storageMode === 'vault-disconnected' && offline.status === 'error' && offline.data.events.some(v => v.id === 'browser-native'), 'Reload retains Vault data and explicitly requires reauthorization');
    let denied = false; try { await bridge.calendarCommit(op); } catch (_) { denied = true; }
    check(denied, 'Disconnected Vault writes are rejected, never reported as saved');
    connected = await bridge.calendarConnect({ handle, data: offline.data });
    check(connected.storageMode === 'vault' && connected.conflicts.some(c => c.key === 'events:conflict'), 'Reauthorization restores the original journal and unresolved conflicts');
    const id2 = await browser.vaultIdentity(handle, indexedDB, core.uuid);
    check(id2 === sessions.get('map-calendar:vault'), 'IndexedDB persists the directory identity for exact journal recovery');
    check(!migrationErrors.length, 'No uncaught errors after import, connection, replay or reauthorization');
    window.migrationResult = { status: 'PASS', checks: results, errors: migrationErrors };
  } catch (error) { window.migrationResult = { status: 'FAIL', checks: results, error: error.stack, errors: migrationErrors }; }
  const out = document.createElement('pre'); out.id = 'migration-result'; out.textContent = JSON.stringify(window.migrationResult, null, 2); document.body.prepend(out);
};
html = html.replace('</body>', '<script>(' + test.toString() + ')();</script></body>');
fs.writeFileSync(process.argv[2] || 'artifacts/browser-migration.html', html);
const fallback = async function () {
  try {
    const until = async f => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise(r => setTimeout(r, 25)); } throw Error('Fallback UI timeout: ' + document.body.textContent.slice(-600)); };
    await until(() => document.querySelector('.cs-root'));
    const button = labels => [...document.querySelectorAll('button')].find(b => labels.some(v => b.textContent.includes(v)));
    button(['Open settings', '打开设置', 'Settings', '设置']).click();
    await until(() => button(['Data', '数据']));button(['Data', '数据']).click();
    await until(() => button(['Vault root', 'Vault 根目录']));button(['Vault root', 'Vault 根目录']).click();
    await until(() => document.querySelector('.cs-flash'));
    const text = document.body.textContent;
    if (!text.includes('Directory authorization is unsupported') && !text.includes('不支持目录授权')) throw Error('Missing unsupported API guidance');
    if (!text.includes('Standalone storage') && !text.includes('独立存储模式')) throw Error('Missing independent storage status');
    window.fallbackResult = {status:'PASS',checks:['file:// build renders real React UI','Unsupported showDirectoryPicker displays JSON migration guidance','Independent storage remains visibly identified'],capabilities:{secureContext:isSecureContext,webLocks:Boolean(navigator.locks),indexedDB:Boolean(indexedDB)}};
  } catch (e) { window.fallbackResult = {status:'FAIL',error:e.stack}; }
};
let fallbackHtml = fs.readFileSync('calendar.browser.html', 'utf8');
fallbackHtml = fallbackHtml.replace('</head>', '<script>window.showDirectoryPicker=undefined;</script></head>');
fallbackHtml = fallbackHtml.replace('</body>', '<script>(' + fallback.toString() + ')();</script></body>');
fs.writeFileSync('artifacts/browser-fallback.html', fallbackHtml);
