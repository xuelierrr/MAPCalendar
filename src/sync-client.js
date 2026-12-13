(function (root) {
  'use strict';
  class CalendarSyncClient {
    constructor({ bridge, core, data, normalize, onData, onStatus, storage, key, uuid }) {
      Object.assign(this, { bridge, core, normalize, onData, onStatus, storage, key, uuid });
      this.displayed = core.clone(data);
      this.queue = [];
      this.heads = [];
      this.snapshot = null;
      this.started = false;
      this.closed = false;
      this.busy = false;
      this.opening = true;
      try {
        this.recoverRebases();
        const pending = new Map();
        const prefix = this.key + ':';
        for (let i = 0; i < this.storage.length; i++) {
          const key = this.storage.key(i);
          if (key && key.startsWith(prefix) && !key.startsWith(prefix + 'rebase:')) {
            const command = JSON.parse(this.storage.getItem(key));
            if (key !== prefix + command.opId) throw new Error('Invalid pending edit identity');
            pending.set(command.opId, command);
          }
        }
        // Upgrade the previous aggregate queue only after every entry is durably copied.
        const saved = this.storage.getItem(this.key);
        if (saved) {
          const old = JSON.parse(saved);
          if (!Array.isArray(old)) throw new Error('Invalid pending edits');
          for (const command of old) {
            if (pending.has(command.opId) && !this.core.equal(pending.get(command.opId), command)) throw new Error('Conflicting pending edit');
            pending.set(command.opId, command);
          }
        }
        for (const command of pending.values()) this.core.validateOp({ ...command, protocolVersion: 3 });
        // Recover in dependency order, including commands left by other calendar panels.
        const remaining = new Map(pending);
        while (remaining.size) {
          const ready = [...remaining.values()].filter(command => !command.parents.some(id => remaining.has(id))).sort((a, b) => core.compare(a.opId, b.opId));
          if (!ready.length) throw new Error('Pending edit dependency cycle');
          for (const command of ready) { this.queue.push(command); remaining.delete(command.opId); }
        }
        this.persist();
        if (saved) this.storage.removeItem(this.key);
      } catch (error) { this.recoveryError = error; }
    }
    applyRebase(planKey, plan) {
      if (!Array.isArray(plan.originals) || !Array.isArray(plan.replacements)) throw new Error('Invalid migration recovery plan');
      for (const command of plan.replacements) {
        this.core.validateOp({ ...command, protocolVersion: 3 });
        if (plan.originals.includes(command.opId)) throw new Error('Invalid migration command identity');
        this.storage.setItem(this.key + ':' + command.opId, JSON.stringify(command));
      }
      for (const id of plan.originals) {
        if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid migration recovery identity');
        this.storage.removeItem(this.key + ':' + id);
      }
      this.storage.removeItem(planKey);
    }
    recoverRebases() {
      const prefix = this.key + ':rebase:';
      const keys = [];
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i);
        if (key && key.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys.sort()) this.applyRebase(key, JSON.parse(this.storage.getItem(key)));
    }
    persist() {
      // Each command owns its key. One panel must never overwrite or clear another panel's edits.
      for (const command of this.queue) this.storage.setItem(this.key + ':' + command.opId, JSON.stringify(command));
    }
    acknowledge(command) { this.storage.removeItem(this.key + ':' + command.opId); }
    reportError(error) {
      if (error.storageMode && this.snapshot) this.snapshot = { ...this.snapshot, storageMode: error.storageMode };
      this.onStatus({ ...(this.snapshot || {}), status: 'writeError', clientError: String(error.message || error), pendingClient: this.queue.length });
    }
    setPaused(value) {
      this.paused = value;
      if (!value && this.deferredSnapshot) {
        const snapshot = this.deferredSnapshot;
        this.deferredSnapshot = null;
        this.accept(snapshot);
      }
    }
    accept(snapshot, force = false) {
      if (this.paused && this.snapshot && !force) {
        this.deferredSnapshot = snapshot;
        if (!this.closed) this.onStatus({ ...snapshot, pendingClient: this.queue.length });
        return;
      }
      this.snapshot = snapshot;
      this.heads = snapshot.heads || [];
      let data = snapshot.data;
      if (!data) { if (!this.closed) this.onStatus({ ...snapshot, pendingClient: this.queue.length }); return; }
      for (const command of this.queue) data = this.core.apply(data, command.mutations);
      data = this.normalize(data);
      this.displayed = this.core.clone(data);
      if (!this.closed) { this.onData(data); this.onStatus({ ...snapshot, pendingClient: this.queue.length }); }
    }
    async start(payload) {
      if (this.started) return;
      this.started = true;
      this.openPayload = payload;
      try {
        if (this.recoveryError) throw this.recoveryError;
        const result = await this.bridge.calendarOpen(payload);
        this.opening = false;
        this.accept(result);
        await this.pump();
      } catch (error) { this.opening = false; this.reportError(error); }
    }
    exportData() {
      let data = this.core.clone(this.snapshot?.data || this.displayed);
      for (const command of this.queue) data = this.core.apply(data, command.mutations);
      return data;
    }
    change(data) {
      if (this.core.equal(this.displayed, data)) return;
      const mutations = this.core.diff(this.displayed, data);
      this.displayed = this.core.clone(data);
      if (!mutations.length) return;
      let parents = this.snapshot?.datasetId ? this.heads : [];
      if (this.snapshot?.datasetId && this.queue.length) parents = [this.queue[this.queue.length - 1].opId];
      this.queue.push({ opId: this.uuid(), datasetId: this.snapshot?.datasetId || '', parents: [...parents], mutations });
      try { this.persist(); } catch (error) { this.reportError(error); return; }
      void this.pump();
    }
    async pump() {
      if (this.busy || this.opening || this.closed || this.recoveryError) return;
      this.busy = true;
      try {
        this.recoverRebases();
        if (!this.snapshot) { this.accept(await this.bridge.calendarOpen(this.openPayload)); }
        while (this.queue.length && !this.closed) {
          // Persist a command before handing it to the host; retries keep exactly this ID.
          this.persist();
          const result = await this.bridge.calendarCommit(this.queue[0]);
          const acknowledged = this.queue[0];
          this.acknowledge(acknowledged);
          this.queue.shift();
          if (this.paused && result.datasetId) this.heads = [...new Set([...this.heads.filter(id => !acknowledged.parents.includes(id)), acknowledged.opId])];
          this.accept(result);
        }
        if (!this.closed) this.accept(await this.bridge.calendarStatus());
      } catch (error) { this.reportError(error); }
      finally { this.busy = false; }
    }
    async action(name, payload) {
      await this.pump();
      const reconnect = name === 'calendarConnect' && this.snapshot?.storageMode?.startsWith('vault');
      if (this.busy || (this.queue.length && !reconnect) || !this.snapshot) throw new Error('请等待本地修改保存后重试');
      this.busy = true;
      try {
        const previousDataset = this.snapshot.datasetId || '';
        const result = await this.bridge[name](payload);
        if (['calendarMigrate', 'calendarConnect', 'calendarImport'].includes(name) && result.datasetId !== previousDataset) {
          // Edits created while this explicit migration was in flight have never been sent.
          // Rebase them onto the chosen source, keeping their recovery IDs and values.
          let parents = result.heads || [];
          const replacements = this.queue.map(command => {
            const replacement = { ...command, opId: this.uuid(), datasetId: result.datasetId, parents: [...parents] };
            parents = [replacement.opId];
            return replacement;
          });
          if (replacements.length) {
            const plan = { originals: this.queue.map(command => command.opId), replacements };
            const planKey = this.key + ':rebase:' + this.uuid();
            // One durable plan makes a multi-command migration recoverable at every interruption.
            this.storage.setItem(planKey, JSON.stringify(plan));
            this.queue = replacements;
            this.applyRebase(planKey, plan);
          }
        }
        if (['calendarMigrate', 'calendarConnect', 'calendarImport', 'calendarResolve'].includes(name)) this.deferredSnapshot = null;
        this.accept(result, ['calendarMigrate', 'calendarConnect', 'calendarImport', 'calendarResolve'].includes(name));
        return result;
      }
      finally { this.busy = false; }
    }
    stop() { this.closed = true; }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { CalendarSyncClient };
  else root.CalendarSyncClient = CalendarSyncClient;
})(typeof window === 'undefined' ? globalThis : window);
