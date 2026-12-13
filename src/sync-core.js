'use strict';
// Transport-independent protocol. Never use wall-clock time to order edits.
const COLLECTIONS = ['cases', 'events', 'series', 'supervisionEvents', 'supervisionSeries', 'customEvents', 'customSeries'];
const SINGLETONS = ['settings', 'noteSettings', 'supervisionSettings', 'customSettings', 'semesterSettings', 'preferences', 'callTemplates'];
const clone = value => JSON.parse(JSON.stringify(value));
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  return JSON.stringify(value);
}
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2);
}
const equal = (a, b) => canonical(a) === canonical(b);
function validateData(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.cases) || !Array.isArray(data.events)) throw new Error('Invalid calendar data');
  for (const key of COLLECTIONS) {
    if (data[key] !== undefined && !Array.isArray(data[key])) throw new Error('Invalid collection: ' + key);
    const ids = new Set();
    for (const item of data[key] || []) {
      if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id)) throw new Error('Invalid or duplicate record ID: ' + key);
      ids.add(item.id);
    }
  }
  return data;
}
function diff(before, after) {
  validateData(after);
  const mutations = [];
  for (const collection of COLLECTIONS) {
    const oldMap = new Map(((before || {})[collection] || []).map(x => [x.id, x]));
    const newMap = new Map((after[collection] || []).map(x => [x.id, x]));
    for (const [id, value] of newMap) if (!equal(oldMap.get(id), value)) mutations.push({ collection, id, value: clone(value) });
    for (const id of oldMap.keys()) if (!newMap.has(id)) mutations.push({ collection, id, deleted: true });
  }
  for (const key of SINGLETONS) if (!equal((before || {})[key], after[key]) && after[key] !== undefined) mutations.push({ key, value: clone(after[key]) });
  return mutations;
}
function snapshotMutations(data, knownSnapshots) {
  validateData(data);
  const mutations = diff({}, data);
  for (const collection of COLLECTIONS) {
    const selected = new Set((data[collection] || []).map(item => item.id));
    const known = new Set(knownSnapshots.flatMap(snapshot => (snapshot[collection] || []).map(item => item.id)));
    for (const id of [...known].sort()) if (!selected.has(id)) mutations.push({ collection, id, deleted: true });
  }
  return mutations;
}
function validateMutation(m) {
  if (!m || typeof m !== 'object') throw new Error('Invalid mutation');
  if (m.key) {
    if (!SINGLETONS.includes(m.key) || m.value === undefined) throw new Error('Invalid setting mutation');
  } else if (!COLLECTIONS.includes(m.collection) || typeof m.id !== 'string' || !m.id ||
    (!m.deleted && (!m.value || m.value.id !== m.id))) throw new Error('Invalid record mutation');
  return m;
}
function apply(data, mutations) {
  const result = clone(data), collections = new Map();
  for (const m of mutations) {
    validateMutation(m);
    if (m.key) result[m.key] = clone(m.value);
    else {
      if (!collections.has(m.collection)) collections.set(m.collection, new Map((result[m.collection] || []).map(item => [item.id, item])));
      const map = collections.get(m.collection);
      if (m.deleted) map.delete(m.id);
      else map.set(m.id, clone(m.value));
    }
  }
  for (const [key, map] of collections) result[key] = [...map.values()];
  return result;
}
function validateOp(op) {
  if (!op || op.protocolVersion !== 3 || typeof op.opId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(op.opId) ||
    !Array.isArray(op.parents) || !op.parents.every(p => typeof p === 'string') || !Array.isArray(op.mutations) || !op.mutations.length) throw new Error('Invalid operation');
  if (op.parents.includes(op.opId)) throw new Error('Operation depends on itself');
  const keys = new Set();
  for (const m of op.mutations) {
    validateMutation(m);
    const key = m.key || m.collection + ':' + m.id;
    if (keys.has(key)) throw new Error('Duplicate mutation in operation');
    keys.add(key);
  }
  return op;
}
function reduce(bootstrap, input) {
  if (!bootstrap || bootstrap.protocolVersion !== 3 || typeof bootstrap.bootstrapId !== 'string') throw new Error('Missing valid bootstrap');
  validateData(bootstrap.data);
  const datasetId = bootstrap.datasetId || bootstrap.bootstrapId;
  const map = new Map();
  for (const op of input) {
    validateOp(op);
    if (op.datasetId && op.datasetId !== datasetId) throw new Error('Operation belongs to another dataset: ' + op.opId);
    if (map.has(op.opId) && !equal(map.get(op.opId), op)) throw new Error('Conflicting operation ID: ' + op.opId);
    map.set(op.opId, op);
  }
  // Kahn ordering; ID is only a deterministic tie break between concurrent operations.
  const children = new Map(), indegree = new Map();
  for (const op of map.values()) {
    indegree.set(op.opId, new Set(op.parents).size);
    for (const p of new Set(op.parents)) {
      if (!children.has(p)) children.set(p, []);
      children.get(p).push(op.opId);
    }
  }
  const ready = [...map.keys()].filter(id => indegree.get(id) === 0).sort();
  const ordered = [], appliedIds = new Set(), writers = new Map();
  function descendsFrom(op, ancestor) {
    const stack = [...op.parents], visited = new Set();
    while (stack.length) {
      const id = stack.pop();
      if (id === ancestor) return true;
      if (visited.has(id)) continue;
      visited.add(id);
      for (const parent of map.get(id)?.parents || []) stack.push(parent);
    }
    return false;
  }
  while (ready.length) {
    const id = ready.shift(), op = map.get(id);
    appliedIds.add(id);
    ordered.push(op);
    for (const child of children.get(id) || []) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) { ready.push(child); ready.sort(); }
    }
    for (const m of op.mutations) {
      const key = m.key || m.collection + ':' + m.id;
      const previous = (writers.get(key) || []).filter(w => !descendsFrom(op, w.opId));
      previous.push({ opId: id, deviceId: op.deviceId || '', mutation: clone(m), ...(op.imported === true ? { imported: true } : {}) });
      writers.set(key, previous);
    }
  }
  const pending = [...map.keys()].filter(id => !appliedIds.has(id)).sort();
  // A dependency cycle is malformed, whereas missing parents can arrive later.
  const pendingIds = new Set(pending), degrees = new Map(), roots = [];
  for (const id of pending) {
    const degree = new Set(map.get(id).parents.filter(p => pendingIds.has(p))).size;
    degrees.set(id, degree);
    if (degree === 0) roots.push(id);
  }
  let checked = 0;
  while (roots.length) {
    const id = roots.pop(); checked++;
    for (const child of children.get(id) || []) {
      degrees.set(child, degrees.get(child) - 1);
      if (degrees.get(child) === 0) roots.push(child);
    }
  }
  if (checked !== pending.length) throw new Error('Operation dependency cycle');
  let data = clone(bootstrap.data);
  const conflicts = [], finalMutations = [];
  for (const [key, versions] of [...writers.entries()].sort(([a], [b]) => compare(a, b))) {
    // Keep a stable preview and retain every concurrent version for explicit resolution.
    versions.sort((a, b) => compare(a.opId, b.opId));
    const existing = versions.filter(v => !v.imported);
    finalMutations.push((existing.length ? existing[existing.length - 1] : versions[versions.length - 1]).mutation);
    if (versions.length > 1 && !versions.every(v => equal(v.mutation, versions[0].mutation))) conflicts.push({ key, versions });
  }
  data = apply(data, finalMutations);
  const parentIds = new Set(ordered.flatMap(op => op.parents));
  const heads = ordered.map(op => op.opId).filter(id => !parentIds.has(id)).sort();
  return { data, heads, conflicts, pending, applied: ordered.length, datasetId,
    registers: [...writers.entries()].map(([key, versions]) => ({ key, versions })) };
}
// Import only what is present. Absence in a backup never means deletion.
// Different values become concurrent v3 branches, including edits against tombstones.
function mergePlan(current, incoming, registers = []) {
  validateData(current); validateData(incoming);
  const versions = new Map(registers.map(r => [r.key, r.versions.map(v => v.mutation)]));
  const additions = [], retained = [], contested = [];
  for (const mutation of diff({}, incoming)) {
    const key = mutation.key || mutation.collection + ':' + mutation.id;
    const value = mutation.key ? current[mutation.key] : (current[mutation.collection] || []).find(v => v.id === mutation.id);
    const baseline = value === undefined ? (mutation.key ? null : { collection: mutation.collection, id: mutation.id, deleted: true }) :
      mutation.key ? { key: mutation.key, value: clone(value) } : { collection: mutation.collection, id: mutation.id, value: clone(value) };
    const known = versions.get(key) || (value === undefined ? [] : [baseline]);
    if (known.some(v => equal(v, mutation))) continue;
    if (!known.length && value === undefined) additions.push(mutation);
    else {
      contested.push(mutation);
      // Existing conflict branches must remain concurrent; never collapse them on import.
      if (!versions.has(key) && baseline) retained.push(baseline);
    }
  }
  return { additions, retained, contested };
}
module.exports = { compare, uuid, COLLECTIONS, SINGLETONS, clone, canonical, equal, diff, snapshotMutations, apply, validateData, validateMutation, validateOp, reduce, mergePlan };
