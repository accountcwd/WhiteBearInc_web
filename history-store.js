(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.WhiteBearHistory = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const kind = (value) => Array.isArray(value) ? "array" : value === null ? "null" : typeof value;

  function createPatch(from, to) {
    const operations = [];
    const walk = (left, right, path) => {
      if (Object.is(left, right)) return;
      if (kind(left) !== kind(right) || left === null || right === null || typeof left !== "object") {
        operations.push({ op: "set", path, value: clone(right) });
        return;
      }
      if (Array.isArray(left)) {
        const shared = Math.min(left.length, right.length);
        for (let index = 0; index < shared; index += 1) walk(left[index], right[index], path.concat(index));
        if (right.length < left.length) operations.push({ op: "truncate", path, length: right.length });
        else for (let index = left.length; index < right.length; index += 1) operations.push({ op: "set", path: path.concat(index), value: clone(right[index]) });
        return;
      }
      const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
      for (const key of keys) {
        if (!hasOwn(right, key)) operations.push({ op: "delete", path: path.concat(key) });
        else if (!hasOwn(left, key)) operations.push({ op: "set", path: path.concat(key), value: clone(right[key]) });
        else walk(left[key], right[key], path.concat(key));
      }
    };
    walk(from, to, []);
    return operations;
  }

  function applyPatch(source, operations) {
    let result = clone(source);
    for (const operation of operations || []) {
      if (!operation.path.length) {
        if (operation.op === "set") result = clone(operation.value);
        else if (operation.op === "truncate" && Array.isArray(result)) result.length = operation.length;
        continue;
      }
      let parent = result;
      for (let index = 0; index < operation.path.length - 1; index += 1) parent = parent[operation.path[index]];
      const key = operation.path[operation.path.length - 1];
      if (operation.op === "set") parent[key] = clone(operation.value);
      else if (operation.op === "delete") delete parent[key];
      else if (operation.op === "truncate" && Array.isArray(parent[key])) parent[key].length = operation.length;
    }
    return result;
  }

  function createEntry(label, before, after, at) {
    return {
      schema: "white-bear-history-delta",
      version: 1,
      label,
      at: at || new Date().toISOString(),
      undoPatch: createPatch(after, before),
      redoPatch: createPatch(before, after)
    };
  }

  function undoState(state, entry) {
    if (entry && Array.isArray(entry.undoPatch)) return applyPatch(state, entry.undoPatch);
    if (entry && entry.state) return clone(entry.state);
    throw new Error("历史节点缺少可撤销数据");
  }

  function redoState(state, entry) {
    if (entry && Array.isArray(entry.redoPatch)) return applyPatch(state, entry.redoPatch);
    if (entry && entry.state) return clone(entry.state);
    throw new Error("历史节点缺少可重做数据");
  }

  function stateFromFuture(state, future) {
    let endpoint = clone(state);
    for (let index = future.length - 1; index >= 0; index -= 1) endpoint = redoState(endpoint, future[index]);
    return endpoint;
  }

  function branchFromFuture(state, future, from) {
    return {
      id: `branch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      from,
      steps: future.length,
      endpoint: {
        label: "分支末端",
        at: new Date().toISOString(),
        state: stateFromFuture(state, future)
      }
    };
  }

  function stateBranch(state, from, label) {
    return {
      id: `branch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      from,
      steps: 1,
      endpoint: { label: label || "恢复前", at: new Date().toISOString(), state: clone(state) }
    };
  }

  function branchEndpoint(branch) {
    if (branch && branch.endpoint && branch.endpoint.state) return clone(branch.endpoint.state);
    if (branch && Array.isArray(branch.snapshots) && branch.snapshots.length && branch.snapshots[0].state) return clone(branch.snapshots[0].state);
    if (branch && branch.state) return clone(branch.state);
    return null;
  }

  function restoreBefore(state, past, index) {
    let restored = clone(state);
    for (let cursor = past.length - 1; cursor >= index; cursor -= 1) restored = undoState(restored, past[cursor]);
    return restored;
  }

  function normalizeAppData(data) {
    const target = data || { state: null, past: [], future: [], branches: [] };
    target.past = Array.isArray(target.past) ? target.past : [];
    target.future = Array.isArray(target.future) ? target.future : [];
    target.branches = Array.isArray(target.branches) ? target.branches : [];
    if (target.state && target.past.some((entry) => entry && entry.state)) {
      const legacy = target.past;
      target.past = legacy.map((entry, index) => createEntry(
        entry.label || "历史操作",
        entry.state,
        index + 1 < legacy.length ? legacy[index + 1].state : target.state,
        entry.at
      ));
    }
    if (target.state && target.future.some((entry) => entry && entry.state)) {
      const chronological = target.future.slice().reverse();
      let cursor = clone(target.state);
      const converted = chronological.map((entry) => {
        const result = createEntry(String(entry.label || "重做操作").replace(/^重做：/, ""), cursor, entry.state, entry.at);
        cursor = clone(entry.state);
        return result;
      });
      target.future = converted.reverse();
    }
    target.branches = target.branches.map((branch) => {
      if (branch.endpoint && branch.endpoint.state) return branch;
      const endpoint = branchEndpoint(branch);
      return Object.assign({}, branch, {
        steps: Number(branch.steps || (branch.snapshots && branch.snapshots.length) || 1),
        endpoint: endpoint ? { label: "旧分支末端", at: branch.createdAt || new Date().toISOString(), state: endpoint } : null,
        snapshots: undefined
      });
    }).filter((branch) => branch.endpoint && branch.endpoint.state);
    target.historyVersion = 2;
    return target;
  }

  function serializedBytes(value) {
    const text = JSON.stringify(value);
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).length;
    if (typeof Buffer !== "undefined") return Buffer.byteLength(text);
    return text.length * 2;
  }

  function pruneToBudget(data, maxBytes, minimumPast) {
    const budget = Number(maxBytes) || 3600000;
    const keepPast = Number.isInteger(minimumPast) ? minimumPast : 24;
    const removed = { past: 0, branches: 0, future: 0 };
    while (serializedBytes(data) > budget && data.past.length > keepPast) {
      data.past.shift();
      removed.past += 1;
    }
    while (serializedBytes(data) > budget && data.branches.length > 2) {
      data.branches.shift();
      removed.branches += 1;
    }
    while (serializedBytes(data) > budget && data.future.length > keepPast) {
      data.future.shift();
      removed.future += 1;
    }
    return Object.assign(removed, { bytes: serializedBytes(data), withinBudget: serializedBytes(data) <= budget });
  }

  return {
    clone,
    createPatch,
    applyPatch,
    createEntry,
    undoState,
    redoState,
    stateFromFuture,
    branchFromFuture,
    stateBranch,
    branchEndpoint,
    restoreBefore,
    normalizeAppData,
    serializedBytes,
    pruneToBudget
  };
});
