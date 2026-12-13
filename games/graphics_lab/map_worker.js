/* GRAPHICS LAB — 01 架空地図: off-main-thread generation (V3.4.2b, SPEC_V3 §10 / §11.1).
   One file, two roles (picked by the worker's name):
   · 'mapsim-gen' (generation worker, created by scene_map.js): runs Lab.MapSim.generateSteps (L0 → … → L5). At the
     two 12-month sections of L2 (SST advection, moisture / precipitation) the pipeline yields { kind, K, KM }; the
     months are split into min(4, hardwareConcurrency) contiguous chunks: one runs here, the others on a pool of
     'mapsim-sub' workers (nested workers); the results are handed back in month order. Without a pool (no nested Worker support, pool error) the months run
     inline here. Every month is the same pure kernel on the same inputs in every path → bit-identical output.
     When done, D (functions stripped) is posted to the main thread with all its ArrayBuffers transferred (zero copy).
   · 'mapsim-sub': runs Lab.MapSim.runMonths for the months it is given and transfers the results back.
   Only postMessage + Transferable ArrayBuffers are used (no SharedArrayBuffer). Cancelling a generation = the main
   thread terminates the generation worker (its nested pool dies with it) and starts a fresh one. */
'use strict';
self.window = self;
const VQ = self.location.search || '';
importScripts('./common.js' + VQ, './map_sim.js' + VQ);
const S = self.Lab.MapSim;

// unique ArrayBuffers under v (typed arrays only; no SharedArrayBuffer is ever created) → transfer list
function buffers(v, set, seen) {
  if (v == null || typeof v !== 'object') return set;
  if (ArrayBuffer.isView(v)) { set.add(v.buffer); return set; }
  if (v instanceof ArrayBuffer) { set.add(v); return set; }
  if (seen.has(v)) return set;
  seen.add(v);
  if (v instanceof Map) { for (const [k, x] of v) { buffers(k, set, seen); buffers(x, set, seen); } return set; }
  if (v instanceof Set) { for (const x of v) buffers(x, set, seen); return set; }
  for (const k in v) buffers(v[k], set, seen);
  return set;
}
// functions (D.rng, D.Uat, D.tect.pairOf, D.names.*) are not structured-cloneable and unused after generation
function stripFns(v, seen) {
  if (v == null || typeof v !== 'object' || ArrayBuffer.isView(v) || seen.has(v)) return;
  seen.add(v);
  for (const k in v) { if (typeof v[k] === 'function') delete v[k]; else stripFns(v[k], seen); }
}

if (self.name === 'mapsim-sub') {
  /* ---------------- month kernel worker ---------------- */
  self.onmessage = (e) => {
    const q = e.data;
    if (q.type !== 'run') return;
    try {
      const out = S.runMonths(q, q.months);
      self.postMessage({ type: 'res', jid: q.jid, out }, [...buffers(out, new Set(), new Set())]);
    } catch (err) {
      self.postMessage({ type: 'err', jid: q.jid, msg: String(err && err.message || err) });
    }
  };
} else {
  /* ---------------- generation worker ---------------- */
  let pool = null, poolSize = 0, jid = 0;
  const waits = new Map(); // jid → { res, rej }
  function killPool() {
    if (pool) for (const w of pool) { try { w.terminate(); } catch (_) {} }
    pool = null;
    for (const [, c] of waits) c.rej(new Error('pool down'));
    waits.clear();
  }
  function makePool(n) {
    poolSize = n;
    if (pool || n < 1 || typeof Worker === 'undefined') return;
    try {
      pool = [];
      for (let k = 0; k < n; k++) {
        const w = new Worker('./map_worker.js' + VQ, { name: 'mapsim-sub' });
        w.onmessage = (e) => {
          const d = e.data, c = waits.get(d.jid);
          if (!c) return;
          waits.delete(d.jid);
          if (d.type === 'res') c.res(d.out); else c.rej(new Error(d.msg));
        };
        w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); killPool(); };
        pool.push(w);
      }
    } catch (_) { killPool(); }
  }
  const allMonths = (req) => req.KM.map((_, m) => m);
  // the 12 months of one request: contiguous chunks on the pool, inline fallback for any chunk that fails
  async function months(req) {
    const ms = allMonths(req);
    if (!pool) return S.runMonths(req, ms);
    // chunk 0 runs here (this worker would only wait otherwise), chunks 1… on the sub-workers
    const n = pool.length + 1, per = Math.ceil(ms.length / n), res = new Array(ms.length), tasks = [];
    for (let k = 1; k < n; k++) {
      const ch = ms.slice(k * per, (k + 1) * per);
      if (!ch.length) continue;
      const KM = new Array(req.KM.length);
      for (const m of ch) KM[m] = req.KM[m];
      const id = ++jid, w = pool[k - 1];
      tasks.push(new Promise((ok, no) => {
        waits.set(id, { res: ok, rej: no });
        w.postMessage({ type: 'run', jid: id, kind: req.kind, K: req.K, KM, months: ch });
      }).then(
        (out) => { ch.forEach((m, j) => { res[m] = out[j]; }); },
        () => { const out = S.runMonths(req, ch); ch.forEach((m, j) => { res[m] = out[j]; }); }
      ));
    }
    const ch0 = ms.slice(0, per), out0 = S.runMonths(req, ch0);
    ch0.forEach((m, j) => { res[m] = out0[j]; });
    await Promise.all(tasks);
    return res;
  }
  async function generate(seed, opt) {
    const g = S.generateSteps(seed, opt);
    let r = g.next();
    while (!r.done) r = g.next(await months(r.value));
    return r.value;
  }
  self.onmessage = async (e) => {
    const q = e.data;
    if (q.type === 'init') { makePool(q.nsub | 0); self.postMessage({ type: 'ready', pool: pool ? pool.length : 0 }); return; }
    if (q.type !== 'gen') return;
    if (!pool && poolSize === 0) makePool(q.nsub | 0);
    try {
      const t0 = performance.now();
      const D = await generate(q.seed, q.opt);
      const genMs = performance.now() - t0;
      // the first bake on the main thread needs this month's appearance (L6 input, a pure map_sim function): computed
      // here with the same code on the same D → the same Float32Array, transferred with D
      if (q.month >= 0 && q.month <= 12) D._appPre = { m: q.month, app: S.appearance(D, q.month) };
      stripFns(D, new Set());
      const tr = [...buffers(D, new Set(), new Set())];
      self.postMessage({ type: 'done', id: q.id, D, genMs, totMs: performance.now() - t0, pool: pool ? pool.length : 0 }, tr);
    } catch (err) {
      self.postMessage({ type: 'error', id: q.id, msg: String(err && err.stack || err) });
    }
  };
}
