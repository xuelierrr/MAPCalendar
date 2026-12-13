(function (root) {
  'use strict';
  class BrowserStorageAdapter {
    constructor(storage, prefix = 'map-calendar:v3-files:') { Object.assign(this, { storage, prefix }); }
    keys() { return Array.from({ length: this.storage.length }, (_, i) => this.storage.key(i)).filter(k => k && k.startsWith(this.prefix)).map(k => k.slice(this.prefix.length)); }
    async exists(p) { return this.storage.getItem(this.prefix + p) !== null || this.keys().some(k => k.startsWith(p + '/')); }
    async mkdir(p) { if (!await this.exists(p)) this.storage.setItem(this.prefix + p, ''); }
    async read(p) { const v = this.storage.getItem(this.prefix + p); if (v === null) throw Error('Missing local file: ' + p); return v; }
    async write(p, v) { this.storage.setItem(this.prefix + p, v); }
    async remove(p) { this.storage.removeItem(this.prefix + p); }
    async rename(a, b) { await this.write(b, await this.read(a)); await this.remove(a); }
    async list(p) { return { files: this.keys().filter(k => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/') && this.storage.getItem(this.prefix + k) !== '') }; }
  }
  class VaultDirectoryAdapter {
    constructor(handle, local) { Object.assign(this, { handle, local }); }
    parts(p) {
      const parts = p.split('/');
      if (parts.some(v => !v || v === '.' || v === '..' || /[\\:]/.test(v))) throw Error('Invalid Vault path');
      return parts;
    }
    async parent(p, create = false) {
      const parts = this.parts(p), name = parts.pop(); let dir = this.handle;
      for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
      return { dir, name };
    }
    private(p) { return p === '@local' || p.startsWith('@local/'); }
    async exists(p) {
      if (this.private(p)) return this.local.exists(p);
      try {
        const { dir, name } = await this.parent(p);
        for await (const key of dir.keys()) if (key === name) return true;
        return false;
      } catch (e) { if (e.name === 'NotFoundError') return false; throw e; }
    }
    async mkdir(p) {
      if (this.private(p)) return this.local.mkdir(p);
      let dir = this.handle; for (const name of this.parts(p)) dir = await dir.getDirectoryHandle(name, { create: true });
    }
    async read(p) {
      if (this.private(p)) return this.local.read(p);
      const { dir, name } = await this.parent(p); return (await (await dir.getFileHandle(name)).getFile()).text();
    }
    async write(p, value) {
      if (this.private(p)) return this.local.write(p, value);
      const { dir, name } = await this.parent(p);
      const file = await dir.getFileHandle(name, { create: true }); const stream = await file.createWritable();
      try { await stream.write(value); await stream.close(); }
      catch (error) { try { await stream.abort(); } catch (_) {} throw error; }
    }
    async remove(p) {
      if (this.private(p)) return this.local.remove(p);
      const { dir, name } = await this.parent(p); await dir.removeEntry(name);
    }
    async list(p) {
      if (this.private(p)) return this.local.list(p);
      let dir = this.handle; for (const part of this.parts(p)) dir = await dir.getDirectoryHandle(part);
      const files = []; for await (const [name, entry] of dir.entries()) if (entry.kind === 'file') files.push(p + '/' + name);
      return { files };
    }
  }
  // Remember only the directory identity, never auto-request permission or reconnect on load.
  // Re-selecting the same Vault recovers exactly its private journal/outbox after interruption.
  async function vaultIdentity(handle, indexedDB, uuid) {
    if (!indexedDB) throw Error('无法持久保存 Vault 恢复身份；请使用导出 / 合并导入');
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('map-calendar-vaults', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('handles');
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    try {
      const entries = await new Promise((resolve, reject) => {
        const req = db.transaction('handles').objectStore('handles').getAll();
        req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
      });
      for (const entry of entries) if (await handle.isSameEntry(entry.handle)) return entry.id;
      const id = uuid();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('handles', 'readwrite'); tx.objectStore('handles').put({ id, handle }, id);
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || Error('Identity storage aborted'));
      });
      return id;
    } finally { db.close(); }
  }
  async function createBrowserBridge({ core, Service, Client = root.CalendarSyncClient, storage, sessionStorage, indexedDB, locks = root.navigator?.locks }) {
    const local = new BrowserStorageAdapter(storage);
    // One local journal per tab; immutable operations are shared by all standalone tabs.
    let tabId = sessionStorage.getItem('map-calendar:tab');
    if (!tabId) { tabId = core.uuid(); sessionStorage.setItem('map-calendar:tab', tabId); }
    if (locks) {
      // Browsers copy sessionStorage when duplicating a tab. Do not share mutable journals.
      const claim = id => new Promise((resolve, reject) => {
        locks.request('map-calendar:tab:' + id, { ifAvailable: true }, async lock => {
          resolve(Boolean(lock));
          // The browser releases this lock when the document is destroyed.
          if (lock) await new Promise(() => {});
        }).catch(reject);
      });
      if (!await claim(tabId)) {
        tabId = core.uuid(); sessionStorage.setItem('map-calendar:tab', tabId);
        sessionStorage.removeItem('map-calendar:vault');
        if (!await claim(tabId)) throw Error('无法取得本地日志锁，请重新打开页面');
      }
    }
    let mode = 'standalone', service;
    const recoveryNotices = [];
    const make = (adapter, localFolder, backupFolder, publish) => new Service({ adapter,
      folder: 'MAPcalender/sync-v3', localFolder, backupFolder, core, uuid: core.uuid, publish });
    const recoverOrphans = async (adapter, prefix, backupFolder, publish) => {
      if (!locks) return;
      const identities = new Set(local.keys().filter(k => k.startsWith(prefix + '/') && /\/sync-local-[ab]\.json$/.test(k)).map(k => k.slice(prefix.length + 1).split('/')[0]));
      for (const previous of identities) {
        if (previous === tabId) continue;
        await locks.request('map-calendar:tab:' + previous, { ifAvailable: true }, async lock => {
          if (!lock) return; // Never acknowledge or rewrite a live tab's journal.
          const recovered = make(adapter, prefix + '/' + previous, backupFolder, publish);
          const snapshot = await recovered.tick();
          if (Client) {
            const client = new Client({ bridge: {
              calendarOpen: () => recovered.tick(), calendarStatus: () => recovered.tick(),
              calendarCommit: p => recovered.commit(p),
            }, core, data: snapshot.data || { cases: [], events: [] }, normalize: x => x,
            onData: () => {}, onStatus: () => {}, storage,
            key: 'map-calendar:pending:browser-' + previous, uuid: core.uuid });
            try {
              // A tab may have connected a different dataset after using this local journal.
              // Only its matching queue belongs here; keep all unmatched commands intact.
              if (client.recoveryError) throw client.recoveryError;
              if (client.queue.every(c => !c.datasetId || c.datasetId === snapshot.datasetId)) {
                await client.start({});
                if (client.queue.length) throw Error('旧页面存在尚未恢复的修改，请保留浏览器存储并导出恢复备份');
              } else recoveryNotices.push({ path: 'map-calendar:pending:browser-' + previous,
                error: '旧页面存在另一数据集的未确认修改，已保留原队列。请重新授权原 Vault；若仍无法恢复，请导出原始浏览器恢复材料后核对。' });
            } finally { client.stop(); }
          }
          if (recovered.snapshot().needsChoice) await recovered.migrate('current');
        });
      }
    };
    service = make(local, 'standalone-local/' + tabId);
    let connectedId = sessionStorage.getItem('map-calendar:vault'), activeHandle = null;
    if (connectedId) {
      mode = 'vault-disconnected';
      service = make(new VaultDirectoryAdapter(null, local), '@local/' + connectedId + '/' + tabId, 'MAPcalender/browser-backups');
    }
    const tag = result => ({ ...result, storageMode: mode,
      ...(recoveryNotices.length ? { status: 'error', errors: [...(result.errors || []), ...recoveryNotices] } : {}) });
    const offline = () => service.serial(async () => ({ ...service.snapshot(), status: 'error',
      errors: [{ error: 'Vault 尚未重新授权；本地修改保留，请重新选择同一 Vault。' }] }));
    const requireAccess = async () => {
      if (mode === 'vault' && activeHandle?.queryPermission) {
        try { if (await activeHandle.queryPermission({ mode: 'readwrite' }) !== 'granted') mode = 'vault-disconnected'; }
        catch (_) { mode = 'vault-disconnected'; }
      }
      if (mode === 'vault-disconnected') {
        const error = Error('请重新授权同一 Vault；未保存的修改仍保留在本机队列');
        error.storageMode = mode; throw error;
      }
    };
    return {
      browser: true, key: 'browser-' + tabId,
      calendarRecovery: () => {
        const values = {};
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key && (key.startsWith('map-calendar:') || key.startsWith('dsh.consultation-schedule.'))) values[key] = storage.getItem(key);
        }
        return { format: 'map-calendar-browser-recovery-v1', createdAt: new Date().toISOString(), values };
      },
      calendarOpen: async payload => {
        if (root.__MAPCALENDER_LOAD_ERROR__) throw Error(root.__MAPCALENDER_LOAD_ERROR__);
        if (mode === 'vault-disconnected') return tag(await offline());
        await recoverOrphans(local, 'standalone-local');
        let result = await service.open({ ...payload, hasLocal: false, legacyWhenEmpty: true });
        if (!result.counts.bootstrap) {
          result = await service.migrate('current');
        }
        return tag(result);
      },
      calendarStatus: async () => {
        try { await requireAccess(); } catch (_) { return tag(await offline()); }
        return tag(await service.tick());
      },
      calendarCommit: async p => {
        await requireAccess();
        return tag(await service.commit(p));
      },
      calendarSource: async p => tag(await service.preview(p.sourceId)),
      calendarMigrate: async p => { await requireAccess(); return tag(await service.migrate(p.sourceId)); },
      calendarResolve: async p => { await requireAccess(); return tag(await service.resolve(p)); },
      calendarImport: async p => { await requireAccess(); return tag(await service.importData(p)); },
      calendarConnect: async ({ handle, data }) => {
        // Refuse a switch until every standalone operation has reached its local transport.
        const before = connectedId ? await offline() : await service.tick();
        if (!connectedId && (before.status !== 'saved' || before.conflicts.length)) throw Error('请先保存本地修改并处理冲突后连接 Vault');
        await handle.getDirectoryHandle('.obsidian'); // Require the Vault ROOT, not the plugin folder.
        const id = await vaultIdentity(handle, indexedDB, core.uuid);
        if (connectedId && connectedId !== id) throw Error('请重新选择之前连接的同一 Vault；切换前请导出备份');
        recoveryNotices.length = 0;
        const adapter = new VaultDirectoryAdapter(handle, local);
        await recoverOrphans(adapter, '@local/' + id, 'MAPcalender/browser-backups', (p, v) => adapter.write(p, v));
        // Journals are private localStorage; verified migration backups are real Vault files.
        const next = make(adapter, '@local/' + id + '/' + tabId, 'MAPcalender/browser-backups', (p, v) => adapter.write(p, v));
        let result = await next.open({ data, hasLocal: true });
        // Connecting retains both sources. Any failure leaves the old service active.
        if (connectedId !== id) {
          if (result.needsChoice) result = await next.migrate('current');
          else result = await next.importData({ data });
        }
        sessionStorage.setItem('map-calendar:vault', id);
        connectedId = id;
        service = next; mode = 'vault'; activeHandle = handle;
        return tag(result);
      },
    };
  }
  const exports = { BrowserStorageAdapter, VaultDirectoryAdapter, createBrowserBridge, vaultIdentity };
  if (typeof module !== 'undefined' && module.exports) module.exports = exports;
  else root.MapCalendarBrowser = exports;
})(typeof window === 'undefined' ? globalThis : window);
