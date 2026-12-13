'use strict';
// All I/O is injected so the same service runs on desktop, mobile, and in tests.
class CalendarSyncService {
  constructor({ adapter, folder, localFolder, backupFolder, core, uuid, publish, ensureSharedFolder, now = () => new Date().toISOString() }) {
    Object.assign(this, { adapter, folder, localFolder, backupFolder, core, uuid, publish, ensureSharedFolder, now });
    this.chain = Promise.resolve();
    this.state = null;
    this.errors = [];
  }
  serial(work) {
    const result = this.chain.then(async () => {
      await this.load();
      const before = this.core.clone(this.state);
      try { return await work(); }
      catch (error) { this.state = before; throw error; }
    });
    this.chain = result.catch(() => {});
    return result;
  }
  async mkdir(path) {
    let current = '';
    for (const part of path.split('/')) {
      current = current ? current + '/' + part : part;
      if (!await this.adapter.exists(current)) {
        try { await this.adapter.mkdir(current); }
        catch (error) { if (!await this.adapter.exists(current)) throw error; }
      }
    }
  }
  checksum(text) {
    let n = 2166136261;
    for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619);
    return (n >>> 0).toString(16) + '-' + text.length;
  }
  async load() {
    if (this.state) return;
    const states = [], errors = [];
    for (const slot of ['a', 'b']) {
      const path = this.localFolder + '/sync-local-' + slot + '.json';
      if (!await this.adapter.exists(path)) continue;
      try {
        const envelope = JSON.parse(await this.adapter.read(path));
        if (this.checksum(envelope.payload) !== envelope.checksum) throw new Error('Checksum mismatch');
        const state = JSON.parse(envelope.payload);
        if (state.format !== 'map-calendar-local-v1' || !Number.isSafeInteger(state.generation)) throw new Error('Invalid local journal');
        states.push(state);
      } catch (error) { errors.push({ path, error: String(error.message || error) }); }
    }
    if (!states.length && errors.length) throw new Error('本地同步日志损坏，请先恢复备份；不会用空数据覆盖。');
    this.state = states.sort((a, b) => b.generation - a.generation)[0] || {
      format: 'map-calendar-local-v1', generation: 0, deviceId: this.uuid(),
      bootstraps: [], ops: [], outbox: [], candidates: [], draft: null,
      selected: '', acknowledged: [], seeded: false, receipts: {},
    };
    this.errors = errors;
    this.localErrors = errors;
    this.recoveryWarnings = errors;
  }
  async persist() {
    await this.mkdir(this.localFolder);
    const next = { ...this.state, generation: this.state.generation + 1 };
    const payload = JSON.stringify(next);
    const path = this.localFolder + '/sync-local-' + (next.generation % 2 ? 'a' : 'b') + '.json';
    const envelope = JSON.stringify({ checksum: this.checksum(payload), payload });
    await this.adapter.write(path, envelope);
    if (await this.adapter.read(path) !== envelope) throw new Error('Local journal verification failed');
    this.state = next;
    const repaired = new Set((this.localErrors || []).map(e => e.path));
    this.localErrors = [];
    this.errors = this.errors.filter(e => !repaired.has(e.path));
  }
  addCandidate(id, label, data) {
    this.core.validateData(data);
    if (!this.state.candidates.some(x => x.id === id)) this.state.candidates.push({ id, label, data: this.core.clone(data) });
  }
  async open({ data, hasLocal = false, queuedOp = null, parentLegacy = null, legacySources = [], legacyWhenEmpty = false } = {}) {
    return this.serial(async () => {
      if (!this.state.seeded) {
        // Browser origins may already contain shared v3 files from another tab.
        // Seed legacy candidates only for the first migration; persist ALL sources
        // before attempting it, so a failure cannot silently skip a later source.
        if (legacyWhenEmpty) {
          await this.refresh();
          if (this.state.bootstraps.length) legacySources = [];
        }
        this.core.validateData(data);
        this.state.draft = this.core.clone(data);
        if (parentLegacy) this.addCandidate('parent-cache', '桌面旧缓存 / Desktop legacy cache', parentLegacy);
        if (hasLocal) this.addCandidate('browser-cache', '本设备旧缓存 / Device cache', data);
        for (const [index, source] of legacySources.entries()) this.addCandidate('browser-legacy-' + index, '浏览器旧缓存 / Browser legacy ' + (index + 1), source);
        // Recover the previous release's one-entry queue before any remote data can replace the UI.
        if (queuedOp) {
          this.core.validateOp(queuedOp);
          this.state.recoveredQueue = this.core.clone(queuedOp);
          this.state.draft = this.core.apply(this.state.draft, queuedOp.mutations);
          this.addCandidate('recovered-queue', '旧版未发送修改 / Recovered pending edit', this.state.draft);
        }
        this.state.seeded = true;
        await this.persist();
      }
      await this.refresh();
      await this.flush();
      return this.snapshot();
    });
  }
  async readLegacy() {
    for (const [id, label, path] of [
      ['legacy-snapshot', '旧同步文件 / Legacy snapshot', this.folder.replace(/\/sync-v3$/, '') + '/同步数据.json'],
      ['plugin-data', '插件 data.json / Plugin data.json', this.localFolder + '/data.json'],
    ]) {
      if (!await this.adapter.exists(path)) continue;
      try {
        const parsed = JSON.parse(await this.adapter.read(path));
        const data = parsed.data || parsed;
        this.addCandidate(id + '-' + this.checksum(this.core.canonical(data)), label, data);
      } catch (error) { this.errors.push({ path, error: String(error.message || error) }); }
    }
  }
  mergeRecord(list, value, idKey) {
    const existing = list.find(x => x[idKey] === value[idKey]);
    if (existing && !this.core.equal(existing, value)) throw new Error('同一标识存在不同内容: ' + value[idKey]);
    if (!existing) list.push(value);
  }
  async refresh() {
    const before = this.core.canonical(this.state);
    this.errors = [...(this.localErrors || [])];
    await this.readLegacy();
    for (const [kind, directory] of [['bootstrap', 'bootstrap'], ['op', 'ops']]) {
      const folder = this.folder + '/' + directory;
      try {
        if (!await this.adapter.exists(folder)) continue;
        const paths = (await this.adapter.list(folder)).files.filter(p => p.endsWith('.json')).sort();
        for (const path of paths) {
          try {
            const record = JSON.parse(await this.adapter.read(path));
            if (kind === 'bootstrap') {
              if (record.protocolVersion !== 3 || !/^[a-zA-Z0-9_-]+$/.test(record.bootstrapId || '')) throw new Error('Invalid bootstrap');
              this.core.validateData(record.data);
              this.mergeRecord(this.state.bootstraps, record, 'bootstrapId');
            } else {
              this.core.validateOp(record);
              this.mergeRecord(this.state.ops, record, 'opId');
            }
          } catch (error) { this.errors.push({ path, error: String(error.message || error) }); }
        }
      } catch (error) { this.errors.push({ path: folder, error: String(error.message || error) }); }
    }
    if (this.state.seeded && !this.state.selected && this.state.bootstraps.length === 1 && !this.errors.length) {
      const bootstrap = this.state.bootstraps[0];
      let remote;
      try { remote = this.reduce(bootstrap); }
      catch (error) { this.errors.push({ path: this.folder, error: String(error.message || error) }); }
      const different = !remote || (this.state.draftDirty && !this.core.equal(this.state.draft, remote.data)) || this.state.candidates.some(c => !this.core.equal(c.data, remote.data));
      if (!different) {
        this.state.selected = bootstrap.bootstrapId;
        this.state.acknowledged = [bootstrap.bootstrapId];
        this.state.draft = null;
      }
    }
    if (this.core.canonical(this.state) !== before) await this.persist();
  }
  reduce(bootstrap = this.state.bootstraps.find(b => b.bootstrapId === this.state.selected)) {
    if (!bootstrap) return null;
    const id = bootstrap.datasetId || bootstrap.bootstrapId;
    // Legacy operations did not carry a dataset ID. Keep them on the selected legacy bootstrap.
    const ops = this.state.ops.filter(op => op.datasetId === id || (!op.datasetId && !bootstrap.datasetId));
    return this.core.reduce(bootstrap, ops);
  }
  needsChoice() {
    const anchor = this.state.bootstraps.map(b => b.bootstrapId).sort()[0];
    return !this.state.selected || this.state.selected !== anchor || this.state.bootstraps.some(b => !this.state.acknowledged.includes(b.bootstrapId));
  }
  snapshot() {
    let reduced = null, reductionError = null;
    try { reduced = this.reduce(); } catch (error) { reductionError = String(error.message || error); }
    const errors = [...this.errors];
    if (reductionError) errors.push({ path: this.folder, error: reductionError });
    return {
      data: this.core.clone((reduced && reduced.data) || this.state.draft),
      deviceId: this.state.deviceId, heads: reduced ? reduced.heads : [],
      datasetId: reduced ? reduced.datasetId : '',
      status: errors.length ? 'error' : this.needsChoice() ? 'waiting' : reduced.pending.length ? 'dependencies' : this.state.outbox.length ? 'saving' : 'saved',
      needsChoice: this.needsChoice(), errors, warnings: this.recoveryWarnings || [], pendingWrites: this.state.outbox.length,
      counts: { ops: this.state.ops.length, bootstrap: this.state.bootstraps.length, conflicts: reduced ? reduced.conflicts.length : 0 },
      conflicts: reduced ? reduced.conflicts : [], pendingDependencies: reduced ? reduced.pending : [],
      sources: [
        ...(this.state.draft ? [{ id: 'current', label: '本设备当前数据 / Current device', data: this.state.draft }] : []),
        ...this.state.candidates,
        ...this.state.bootstraps.map(b => {
          let data = b.data;
          try { data = this.reduce(b).data; } catch (_) { /* Show the preserved baseline when dependencies are malformed. */ }
          return { id: 'bootstrap:' + b.bootstrapId, label: '同步数据集 / Synced dataset: ' + b.bootstrapId, data };
        }),
      ].map(s => ({ id: s.id, label: s.label, counts: Object.fromEntries(this.core.COLLECTIONS.map(k => [k, (s.data[k] || []).length])) })),
      revision: this.state.generation,
    };
  }
  async put(kind, value) {
    const id = kind === 'op' ? value.opId : value.bootstrapId;
    const folder = this.folder + '/' + (kind === 'op' ? 'ops' : 'bootstrap');
    if (this.ensureSharedFolder) await this.ensureSharedFolder(folder);
    else await this.mkdir(folder);
    const path = folder + '/' + id + '.json';
    if (await this.adapter.exists(path)) {
      if (!this.core.equal(JSON.parse(await this.adapter.read(path)), value)) throw new Error('Immutable sync file collision: ' + id);
      return;
    }
    // Hidden staging files are excluded from Obsidian Sync; publish only complete JSON.
    const temporary = folder + '/.' + id + '.' + this.state.deviceId + '.tmp';
    await this.adapter.write(temporary, JSON.stringify(value));
    if (!this.core.equal(JSON.parse(await this.adapter.read(temporary)), value)) throw new Error('Sync write verification failed: ' + id);
    if (await this.adapter.exists(path)) {
      if (!this.core.equal(JSON.parse(await this.adapter.read(path)), value)) throw new Error('Immutable sync file collision: ' + id);
      await this.adapter.remove(temporary);
    } else if (this.publish) {
      // Use the public Vault API for visible shared files so mobile and Sync receive create events.
      try { await this.publish(path, JSON.stringify(value)); }
      catch (error) {
        if (!await this.adapter.exists(path)) throw error;
        if (!this.core.equal(JSON.parse(await this.adapter.read(path)), value)) throw error;
      }
      await this.adapter.remove(temporary);
    } else await this.adapter.rename(temporary, path);
    if (!this.core.equal(JSON.parse(await this.adapter.read(path)), value)) throw new Error('Sync write verification failed: ' + id);
  }
  async flush() {
    if (this.errors.length || this.needsChoice()) return;
    while (this.state.outbox.length) {
      const entry = this.state.outbox[0];
      try {
        await this.put(entry.kind, entry.value);
        this.state.outbox.shift();
        await this.persist();
      } catch (error) {
        this.errors.push({ path: this.folder, error: String(error.message || error) });
        return;
      }
    }
  }
  tick() { return this.serial(async () => { await this.refresh(); await this.flush(); return this.snapshot(); }); }
  commit(command) {
    return this.serial(async () => {
      const { opId, mutations, parents = [] } = command;
      const receipt = this.core.canonical({ opId, datasetId: command.datasetId || '', mutations, parents });
      if (command.datasetId && this.state.selected && command.datasetId !== this.reduce().datasetId) throw new Error('数据集已切换，请先导出本地数据并重新确认来源');
      if (Object.prototype.hasOwnProperty.call(this.state.receipts, opId)) {
        if (this.state.receipts[opId] !== receipt) throw new Error('Command ID collision');
        return this.snapshot();
      }
      const existing = this.state.ops.find(op => op.opId === opId);
      if (existing) {
        if (!this.core.equal(existing.parents, parents) || !this.core.equal(existing.mutations, mutations)) throw new Error('Command ID collision');
        this.state.receipts[opId] = receipt;
        await this.persist();
        return this.snapshot();
      }
      const op = { protocolVersion: 3, opId, parents, mutations, deviceId: this.state.deviceId, createdAt: this.now() };
      this.core.validateOp(op);
      if (this.state.selected) {
        const reduced = this.reduce();
        const bootstrap = this.state.bootstraps.find(b => b.bootstrapId === this.state.selected);
        const known = new Set(this.state.ops.filter(o => o.datasetId === reduced.datasetId || (!o.datasetId && !bootstrap.datasetId)).map(o => o.opId));
        if (parents.some(p => !known.has(p))) throw new Error('Unknown edit base');
        op.datasetId = reduced.datasetId;
        this.mergeRecord(this.state.ops, op, 'opId');
        this.state.outbox.push({ kind: 'op', value: op });
      } else {
        this.state.draft = this.core.apply(this.state.draft, mutations);
        this.state.draftDirty = true;
      }
      this.state.receipts[opId] = receipt;
      await this.persist(); // Acknowledgement happens only after the local journal is verified.
      await this.flush();
      return this.snapshot();
    });
  }
  async backup(reason, incoming = null) {
    const folder = this.backupFolder || this.localFolder + '/sync-backups';
    await this.mkdir(folder);
    const path = folder + '/' + this.uuid() + '.json';
    const content = JSON.stringify({ reason, createdAt: this.now(), incoming, state: this.state });
    await this.adapter.write(path, content);
    if (await this.adapter.read(path) !== content) throw new Error('备份校验失败，操作未执行');
    return path;
  }
  sourceData(sourceId) {
    if (sourceId === 'current') return this.state.draft || this.reduce()?.data;
    if (sourceId.startsWith('bootstrap:')) {
      const b = this.state.bootstraps.find(x => 'bootstrap:' + x.bootstrapId === sourceId);
      return b ? this.reduce(b).data : null;
    }
    return this.state.candidates.find(c => c.id === sourceId)?.data;
  }
  preview(sourceId) {
    return this.serial(async () => {
      const data = this.sourceData(sourceId);
      this.core.validateData(data);
      return { ...this.snapshot(), previewData: this.core.clone(data) };
    });
  }
  migrate(sourceId) {
    return this.serial(() => this.migrateData(sourceId));
  }
  async migrateData(sourceId, incoming = null) {
      await this.refresh();
      if (this.errors.length) throw new Error('请先处理同步读取错误，迁移未执行');
      const selectedData = this.sourceData(sourceId);
      this.core.validateData(selectedData);
      const backupPath = await this.backup('before-migration', incoming);
      const sources = [selectedData, this.state.draft, ...this.state.candidates.map(c => c.data),
        ...this.state.bootstraps.map(b => {
          const r = this.reduce(b);
          if (r.pending.length || r.conflicts.length) throw new Error('请先处理来源中的依赖或冲突，原数据已保留');
          return r.data;
        })].filter(Boolean);
      if (!this.state.bootstraps.length) {
        const id = 'bootstrap-' + this.uuid();
        const bootstrap = { protocolVersion: 3, bootstrapId: id, datasetId: id, deviceId: this.state.deviceId, createdAt: this.now(), data: this.core.clone(selectedData) };
        this.state.bootstraps.push(bootstrap);
        this.state.selected = id;
        this.state.outbox.push({ kind: 'bootstrap', value: bootstrap });
      } else {
        // All devices must use the same anchor after discovering the same initializations.
        // The anchor is shared; content from every known source is merged below.
        const chosen = [...this.state.bootstraps].sort((a, b) => this.core.compare(a.bootstrapId, b.bootstrapId))[0];
        this.state.selected = chosen.bootstrapId;
        const base = this.reduce(chosen);
        if (base.pending.length) throw new Error('初始化依赖尚未到齐，请稍后重试');
        const histories = this.state.bootstraps.map(b => this.reduce(b));
        if (histories.some(r => r.pending.length)) throw new Error('初始化依赖尚未到齐，请稍后重试');
      }
      for (const data of sources) this.mergeData(data);
      const restoreSummary = incoming ? this.mergeData(incoming) : null;
      // Keep unselected datasets and their queued writes locally for recovery; do not send
      // unbound legacy operations into a new, unrelated dataset.
      const datasetId = this.reduce().datasetId;
      const active = this.state.bootstraps.find(b => b.bootstrapId === this.state.selected);
      this.state.outbox = this.state.outbox.filter(entry => entry.kind === 'bootstrap' || entry.value.datasetId === datasetId || (!entry.value.datasetId && !active.datasetId));
      this.state.acknowledged = this.state.bootstraps.map(b => b.bootstrapId);
      this.state.draft = null;
      this.state.draftDirty = false;
      await this.persist();
      await this.flush();
      return { ...this.snapshot(), backupPath, ...(restoreSummary ? { restoreSummary } : {}) };
  }
  mergeData(data) {
    const reduced = this.reduce();
    const plan = this.core.mergePlan(reduced.data, data, reduced.registers);
    for (const [mutations, parents] of [[plan.additions, reduced.heads], [plan.retained, []], [plan.contested, []]]) {
      if (!mutations.length) continue;
      const op = { protocolVersion: 3, opId: this.uuid(), datasetId: reduced.datasetId,
        parents, mutations, deviceId: this.state.deviceId, createdAt: this.now(),
        ...(mutations === plan.contested ? { imported: true } : {}) };
      this.core.validateOp(op);
      this.state.ops.push(op); this.state.outbox.push({ kind: 'op', value: op });
    }
    const added = plan.additions.filter(m => m.collection).length;
    const different = plan.contested.filter(m => m.collection).length;
    const total = this.core.COLLECTIONS.reduce((n, key) => n + (data[key] || []).length, 0);
    return { added, duplicates: total - added - different, different };
  }
  importData({ data, initialize = false }) {
    return this.serial(async () => {
      this.core.validateData(data);
      await this.refresh();
      if (initialize && this.needsChoice()) {
        const sourceId = this.sourceData('current') ? 'current' : 'bootstrap:' + this.state.bootstraps[0]?.bootstrapId;
        return this.migrateData(sourceId, data);
      }
      const reduced = this.reduce();
      if (this.errors.length || this.needsChoice() || !reduced || reduced.pending.length) throw new Error('请先完成初始化并处理同步读取错误或缺失依赖');
      const backupPath = await this.backup('before-merge-import', data);
      const restoreSummary = this.mergeData(data);
      await this.persist(); await this.flush();
      return { ...this.snapshot(), backupPath, restoreSummary };
    });
  }
  resolve({ key, opId, expectedVersions, mutation }) {
    return this.serial(async () => {
      await this.refresh();
      const reduced = this.reduce();
      const conflict = reduced?.conflicts.find(c => c.key === key);
      if (!conflict || !this.core.equal(conflict.versions.map(v => v.opId).sort(), [...expectedVersions].sort())) throw new Error('冲突已变化，请重新检查');
      const chosen = conflict.versions.find(v => v.opId === opId);
      if (!chosen) throw new Error('Unknown conflict version');
      const resolution = mutation || chosen.mutation;
      this.core.validateMutation(resolution);
      if ((resolution.key || resolution.collection + ':' + resolution.id) !== key) throw new Error('合并只能修改当前冲突记录');
      await this.backup('before-conflict-resolution');
      const op = { protocolVersion: 3, opId: this.uuid(), datasetId: reduced.datasetId, parents: reduced.heads, mutations: [resolution], deviceId: this.state.deviceId, createdAt: this.now() };
      this.state.ops.push(op);
      this.state.outbox.push({ kind: 'op', value: op });
      await this.persist(); await this.flush();
      return this.snapshot();
    });
  }
}
module.exports = { CalendarSyncService };
