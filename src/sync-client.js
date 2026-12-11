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
        const saved = this.storage.getItem(this.key);
        if (saved) this.queue = JSON.parse(saved);
        if (!Array.isArray(this.queue)) throw new Error('Invalid pending edits');
        for (const command of this.queue) this.core.validateOp({ ...command, protocolVersion: 3 });
      } catch (error) { this.recoveryError = error; }
    }
    persist() { this.storage.setItem(this.key, JSON.stringify(this.queue)); }
    reportError(error) {
      this.onStatus({ ...(this.snapshot || {}), status: 'writeError', clientError: String(error.message || error), pendingClient: this.queue.length });
    }
    accept(snapshot) {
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
        if (!this.snapshot) { this.accept(await this.bridge.calendarOpen(this.openPayload)); }
        while (this.queue.length && !this.closed) {
          // Persist a command before handing it to the host; retries keep exactly this ID.
          this.persist();
          const result = await this.bridge.calendarCommit(this.queue[0]);
          this.queue.shift();
          this.persist();
          this.accept(result);
        }
        if (!this.closed) this.accept(await this.bridge.calendarStatus());
      } catch (error) { this.reportError(error); }
      finally { this.busy = false; }
    }
    async action(name, payload) {
      await this.pump();
      if (this.busy || this.queue.length || !this.snapshot) throw new Error('请等待本地修改保存后重试');
      this.busy = true;
      try {
        const previousDataset = this.snapshot.datasetId || '';
        const result = await this.bridge[name](payload);
        if (name === 'calendarMigrate' && result.datasetId !== previousDataset) {
          // Edits created while this explicit migration was in flight have never been sent.
          // Rebase them onto the chosen source, keeping their recovery IDs and values.
          let parents = result.heads || [];
          for (const command of this.queue) {
            command.datasetId = result.datasetId;
            command.parents = [...parents];
            parents = [command.opId];
          }
          this.persist();
        }
        this.accept(result);
        return result;
      }
      finally { this.busy = false; }
    }
    stop() { this.closed = true; }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { CalendarSyncClient };
  else root.CalendarSyncClient = CalendarSyncClient;
})(typeof window === 'undefined' ? globalThis : window);
