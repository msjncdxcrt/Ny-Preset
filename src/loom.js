// src/loom.js — 三级归纳语境织机（独立实现；生成器可注入；离线可测）
// 流程：楼层切分 → L1 段摘要 → L2 阶段归并 → L3 全局概览
// 规则：逐段指纹校验（失效只重算失效段）；有效覆盖率达标才裁剪；不足则 keep_raw 无损回退；
//       摘要按预算截断；缓存按 聊天+预设 隔离；apply() 同步注入、warm() 异步补生成。
// P1.1：快照栈（undo/redo/restore 只移动指针不删快照）、只读预览、首次/裁剪前原文捕获与还原、injectAt、auto。

import { resolveManager } from "./host.js";

export const INJECT_POSITIONS = Object.freeze(["system-start", "system-end"]);
export const DEFAULTS = Object.freeze({
  enabled: true,
  levels: 3,
  keepLastAi: 4,
  keepFirst: 1,
  mergeEvery: 4,
  l2Every: 2,
  budget: 1200,
  coverageMin: 0.6,
  trim: true,
  injectAt: "system-end",
  auto: true,
  wrapOpen: "<前情提要>",
  wrapClose: "</前情提要>",
});

export function textOf(m) {
  if (typeof m === "string") return m;
  if (!m || typeof m !== "object") return "";
  if (typeof m.content === "string") return m.content;
  if (Array.isArray(m.content)) return m.content.map(p => (typeof p === "string" ? p : (p && p.text) || "")).join("");
  if (typeof m.mes === "string") return m.mes;
  return "";
}

export function floorsOf(chat) {
  const list = Array.isArray(chat) ? chat : [];
  const out = [];
  list.forEach((m, i) => {
    const text = textOf(m).trim();
    if (!text) return;
    const role = (m && m.role) || (m && m.is_user ? "user" : m && m.is_system ? "system" : "assistant");
    const kind = role === "assistant" ? "ai" : role === "user" ? "user" : "system";
    out.push({ index: i, role, kind, text, section: i + 1 });
  });
  return out;
}

export function segmentsOf(floors) {
  const segs = [];
  let cur = null;
  for (const f of Array.isArray(floors) ? floors : []) {
    if (f.kind === "ai") {
      if (!cur) { cur = { floors: [], start: f.index, end: f.index }; segs.push(cur); }
      cur.floors.push(f); cur.end = f.index;
    } else cur = null;
  }
  return segs.map((s, i) => ({ id: i + 1, floors: s.floors, start: s.start, end: s.end, count: s.floors.length, chars: s.floors.reduce((a, f) => a + f.text.length, 0) }));
}

export function fingerprint(floors) {
  // FNV-1a 覆盖全文：同长度、首 32 字之外改动同样判为漂移
  let h = 2166136261;
  const feed = (s) => {
    const str = String(s);
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  };
  for (const f of Array.isArray(floors) ? floors : []) {
    feed(f && f.index);
    feed(":");
    feed(f && f.text ? f.text.length : 0);
    feed(":");
    feed((f && f.text) || "");
    feed("\u0001");
  }
  return (h >>> 0).toString(36);
}

export function isStale(summary, floors) {
  return !summary || summary.fp !== fingerprint(floors);
}

export function chunk(list, size) {
  const n = Math.max(1, size | 0), out = [];
  const arr = Array.isArray(list) ? list : [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export function planLevels(segments, opts) {
  const o = mergeOpts(opts);
  const l1 = segments.map(s => ({ level: 1, id: s.id, from: s.id, to: s.id, count: s.count, chars: s.chars, children: [s.id] }));
  const l2 = chunk(l1, o.mergeEvery).map((part, i) => ({
    level: 2, id: "L2-" + i, from: part[0].id, to: part[part.length - 1].id,
    count: part.reduce((a, x) => a + x.count, 0), children: part.map(x => x.id),
  }));
  const l3 = chunk(l2, o.l2Every).map((part, i) => ({
    level: 3, id: "L3-" + i, from: part[0].from, to: part[part.length - 1].to,
    count: part.reduce((a, x) => a + x.count, 0), children: part.map(x => x.id),
  }));
  return { levels: Math.min(3, Math.max(1, o.levels | 0)), l1, l2, l3 };
}

export function coverage(summaries, segments) {
  let covered = 0, total = 0;
  for (const s of segments) {
    total += s.count;
    const hit = summaries instanceof Map ? summaries.get(s.id) : summaries && summaries[s.id];
    if (hit && !hit.stale) covered += s.count;
  }
  return total ? covered / total : 0;
}

/** 归并节点签名：子节点 id 序列 + 子摘要全文指纹，任何子摘要改动都会换签名。 */
export function sigOf(children, entries) {
  const ids = (Array.isArray(children) ? children : []).join(",");
  const texts = (Array.isArray(entries) ? entries : []).map((e, i) => ({ index: i, text: e && e.text ? e.text : "" }));
  return ids + "|" + fingerprint(texts);
}

/**
 * 预算打包：按顺序整条纳入摘要，任一摘要放不下就停（绝不留半截摘要去支撑裁剪）。
 * 一条都放不下时给一个截断预览用于「只注入不裁剪」的降级展示。
 */
export function packBudget(items, budget) {
  const max = Math.max(2, budget | 0);
  const list = (Array.isArray(items) ? items : []).filter((it) => it && typeof it.text === "string" && it.text.trim());
  const full = [];
  let used = 0;
  for (const it of list) {
    const len = Array.from(it.text).length;
    const cost = len + (full.length ? 1 : 0);
    if (used + cost > max) break;
    full.push(it);
    used += cost;
  }
  const partial = full.length === 0 && list.length > 0;
  const text = full.length ? full.map((it) => it.text).join("\n") : partial ? fitBudget(list[0].text, max) : "";
  return { text, full, partial, truncated: full.length < list.length, used };
}

export function promptFor(level, floors, opts) {
  const o = mergeOpts(opts);
  const body = (Array.isArray(floors) ? floors : []).map(f => "[#" + (f.section || f.index || 0) + " " + f.kind + "] " + String(f.text || "").slice(0, 2000)).join("\n");
  const head = level === 1
    ? "为这段连续剧情写摘要：保留人物、地点、事件与未决线索，不超过 120 字。"
    : level === 2
      ? "把多段剧情摘要归并为阶段总结：按时间线合并，保留转折与人物关系，不超过 160 字。"
      : "把多个阶段总结归纳为全局概览：只留主线、人物关系与关键转折，不超过 240 字。";
  const tail = level >= 2 ? "\n要求：覆盖全部输入段落，不新增未出现的信息。" : "";
  return head + "\n" + body + tail + "\n预算约 " + (o.budget | 0) + " 字符。";
}

function mergeOpts(opts) {
  const r = { ...DEFAULTS, ...(opts && typeof opts === "object" ? opts : {}) };
  const int = (v, d, lo) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.floor(n)) : d; };
  r.levels = Math.min(3, Math.max(1, int(r.levels, DEFAULTS.levels, 1)));
  r.mergeEvery = int(r.mergeEvery, DEFAULTS.mergeEvery, 1);
  r.l2Every = int(r.l2Every, DEFAULTS.l2Every, 1);
  r.keepLastAi = int(r.keepLastAi, DEFAULTS.keepLastAi, 0);
  r.keepFirst = int(r.keepFirst, DEFAULTS.keepFirst, 0);
  r.budget = int(r.budget, DEFAULTS.budget, 2);
  const c = Number(r.coverageMin);
  r.coverageMin = Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : DEFAULTS.coverageMin;
  r.injectAt = r.injectAt === "system-start" ? "system-start" : "system-end";
  r.auto = r.auto !== false && r.auto !== 0 && r.auto !== "false";
  r.trim = r.trim !== false;
  r.enabled = r.enabled !== false;
  return r;
}

export function fitBudget(text, budget) {
  const max = Math.max(2, budget | 0);
  const arr = Array.from(String(text == null ? "" : text));
  if (arr.length <= max) return arr.join("");
  return arr.slice(0, Math.max(1, max - 1)).join("") + "…";
}

/** 轻量 token 估计（不依赖 tokenizer）：CJK/全角每码点约 1 token，其余非空白约 4 字符 1 token。 */
export function estimateTokens(text) {
  let tokens = 0, run = 0;
  for (const ch of String(text == null ? "" : text)) {
    const cp = ch.codePointAt(0);
    if (/\s/.test(ch)) { tokens += Math.ceil(run / 4); run = 0; }
    else if (cp >= 0x2E80 || (cp >= 0x1100 && cp <= 0x11FF)) { tokens += Math.ceil(run / 4) + 1; run = 0; }
    else run++;
  }
  return tokens + Math.ceil(run / 4);
}

function lastUserIndex(chat) {
  for (let i = chat.length - 1; i >= 0; i--) {
    const kind = floorsOf([chat[i]])[0]?.kind;
    if (kind === "user") return i;
  }
  return -1;
}

// system-start：插到消息列首（首条 system 之前）；system-end：旧行为，插在最后一条非空 user 楼层之前（无 user 时追加末尾）。
function injectionFloor(chat, opts) {
  if (opts.injectAt === "system-start") return 0;
  const at = lastUserIndex(chat);
  return at < 0 ? chat.length : at;
}

function cloneData(v) {
  if (v === undefined) return undefined;
  return JSON.parse(JSON.stringify(v));
}

function asMap(v) { return v instanceof Map ? new Map(v) : Array.isArray(v) ? new Map(v) : new Map(); }
function cloneMap(v) { const m = asMap(v); return new Map(Array.from(m, ([k, x]) => [k, x === undefined ? x : cloneData(x)])); }
function dumpLayers(b) {
  return { l1: new Map(b.l1 || []), l2: new Map(b.l2 || []), l3: new Map(b.l3 || []) };
}
function checkpointToJSON(cp) {
  return { l1: Array.from(cp?.l1 || []), l2: Array.from(cp?.l2 || []), l3: Array.from(cp?.l3 || []) };
}
function checkpointMapFrom(src) {
  const out = new Map();
  let entries = [];
  if (src instanceof Map) entries = Array.from(src.entries());
  else if (Array.isArray(src)) entries = src;
  else if (src && typeof src === "object") entries = Object.entries(src);
  for (const pair of entries) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const seq = Number(pair[0]), cp = pair[1];
    if (!Number.isFinite(seq) || !cp) continue;
    out.set(seq, { l1: cloneMap(cp.l1), l2: cloneMap(cp.l2), l3: cloneMap(cp.l3) });
  }
  return out;
}
function normalizeSnapshot(s) {
  if (!s || typeof s !== "object") return null;
  const entries = (Array.isArray(s.entries) ? s.entries : []).map(e => ({ level: Number(e.level) || 1, text: String(e.text ?? ""), fp: String(e.fp ?? ""), covers: (Array.isArray(e.covers) ? e.covers : []).map(Number).filter(Number.isInteger) }));
  const inj = s.injected && typeof s.injected === "object" ? s.injected : {};
  return {
    v: 1, chatKey: String(s.chatKey ?? ""), seq: Number(s.seq) || 0, at: Number(s.at) || 0, floor: Number(s.floor) || 0,
    entries, injected: { floor: Number.isInteger(Number(inj.floor)) ? Number(inj.floor) : 0, level: Number(inj.level) || 0, text: String(inj.text ?? "") },
  };
}
function normalizeBucket(raw) {
  if (!raw || typeof raw !== "object") return null;
  const snapshots = (Array.isArray(raw.snapshots) ? raw.snapshots : []).map(normalizeSnapshot).filter(Boolean);
  let snapIndex = Number.isInteger(raw.snapIndex) && raw.snapIndex >= 0 && raw.snapIndex < snapshots.length ? raw.snapIndex : (snapshots.length ? -1 : -1);
  snapshots.forEach((s, i) => { if (!s.seq) s.seq = i + 1; });
  const maxSeq = snapshots.reduce((m, s) => Math.max(m, s.seq), 0);
  const b = {
    chatFp: raw.chatFp ?? null, calls: Number(raw.calls) || 0,
    l1: cloneMap(raw.l1), l2: cloneMap(raw.l2), l3: cloneMap(raw.l3),
    snapshots, snapIndex, nextSeq: Math.max(Number(raw.nextSeq) || 1, maxSeq + 1),
    injected: raw.injected && typeof raw.injected === "object" ? cloneData(raw.injected) : null,
    original: Array.isArray(raw.original) ? cloneData(raw.original) : null, originalAt: Number(raw.originalAt) || 0,
    checkpoints: checkpointMapFrom(raw.checkpoints), pinned: null, pinnedSeq: null, warmAt: Number(raw.warmAt) || 0,
  };
  const ps = raw.pinnedSeq;
  if (ps != null) {
    const snap = snapshots.find(s => s.seq === Number(ps));
    if (snap) { b.pinned = { seq: snap.seq, entries: cloneData(snap.entries), injected: cloneData(snap.injected) }; b.pinnedSeq = snap.seq; }
  }
  return b;
}

export function createLoom(config) {
  const cfg = config && typeof config === "object" ? config : {};
  let generate = cfg.generate;
  let o = mergeOpts(cfg.opts);
  const store = cfg.store instanceof Map ? cfg.store : new Map();
  const pending = new Map();
  let calls = 0;
  let lastWarmAt = null;
  let lastKey = null;

  const keyOf = (chatId, presetName) => String(chatId == null ? "default" : chatId) + "::" + String(presetName || "ny");
  const infoOf = (meta) => (meta && typeof meta === "object" ? meta : {});
  const keyOfInfo = (meta) => typeof meta === "string" ? meta : infoOf(meta).chatKey || keyOf(infoOf(meta).chatId, infoOf(meta).presetName);

  function bucketFor(key) {
    let b = store.get(key);
    if (!b) {
      b = {
        chatFp: null, l1: new Map(), l2: new Map(), l3: new Map(), calls: 0,
        snapshots: [], snapIndex: -1, nextSeq: 1, injected: null, original: null, originalAt: 0,
        checkpoints: new Map(), pinned: null, pinnedSeq: null, warmAt: 0,
      };
      store.set(key, b);
    } else {
      if (!Array.isArray(b.snapshots)) b.snapshots = [];
      if (!Number.isInteger(b.snapIndex)) b.snapIndex = -1;
      if (!Number.isInteger(b.nextSeq)) b.nextSeq = b.snapshots.reduce((m, s) => Math.max(m, Number(s.seq) || 0), 0) + 1;
      if (!(b.checkpoints instanceof Map)) b.checkpoints = checkpointMapFrom(b.checkpoints);
      if (!(b.l1 instanceof Map)) b.l1 = cloneMap(b.l1);
      if (!(b.l2 instanceof Map)) b.l2 = cloneMap(b.l2);
      if (!(b.l3 instanceof Map)) b.l3 = cloneMap(b.l3);
      if (b.injected === undefined) b.injected = null;
      if (b.original === undefined) b.original = null;
      if (!Number.isFinite(b.warmAt)) b.warmAt = 0;
    }
    return b;
  }

  // 只读快照：不做任何生成，供同步注入使用（写入 chatFp 与 lastKey）
  function snapshot(chat, key) {
    const b = bucketFor(key);
    const floors = floorsOf(chat);
    const segs = segmentsOf(floors);
    b.chatFp = fingerprint(floors);
    lastKey = key;
    return { key, bucket: b, floors, segs, plan: planLevels(segs, o) };
  }
  // 只读状态：不创建桶、不写 chatFp、不改任何缓存（preview / inspect 用）
  function readState(chat, key) {
    const b = store.get(key) || null;
    const floors = floorsOf(chat);
    const segs = segmentsOf(floors);
    return { key, bucket: b, floors, segs, plan: planLevels(segs, o) };
  }

  // 逐段补生成；已存在且指纹一致的分段直接复用（失效只重算失效段）
  async function fill(state) {
    state.touched = false; state.failed = false;
    if (typeof generate !== "function") return state;
    const { bucket: b, segs, plan } = state;
    await Promise.all(segs.map(async s => {
      const old = b.l1.get(s.id);
      if (old && !isStale(old, s.floors)) return;
      calls++; b.calls++; state.touched = true;
      let text = "";
      try { text = await generate(promptFor(1, s.floors, o), { level: 1, segmentId: s.id, floors: s.floors }); } catch { text = ""; state.failed = true; }
      if (typeof text === "string" && text.trim()) b.l1.set(s.id, { text: text.trim(), fp: fingerprint(s.floors), level: 1, count: s.count });
      else b.l1.delete(s.id); // 空结果按缺失处理（保留其它成功层），只有 throw/异常才整批回滚
    }));
    if (plan.levels >= 2) {
      for (const n of plan.l2) {
        const parts = n.children.map(id => b.l1.get(id)).filter(Boolean);
        if (parts.length !== n.children.length) { b.l2.delete(n.id); continue; }
        const sig = sigOf(n.children, parts);
        const old = b.l2.get(n.id);
        if (old && old.sig === sig) continue;
        calls++; b.calls++; state.touched = true;
        let text = "";
        try { text = await generate(promptFor(2, parts.map((p, i) => ({ index: i, section: i + 1, kind: "ai", text: p.text })), o), { level: 2, node: n, floors: parts }); } catch { text = ""; state.failed = true; }
        if (typeof text === "string" && text.trim()) b.l2.set(n.id, { text: text.trim(), level: 2, node: n, sig });
        else b.l2.delete(n.id);
      }
      if (plan.levels >= 3) {
        for (const n of plan.l3) {
          const parts = n.children.map(id => b.l2.get(id)).filter(Boolean);
          if (parts.length !== n.children.length) { b.l3.delete(n.id); continue; }
          const sig = sigOf(n.children, parts);
          const old = b.l3.get(n.id);
          if (old && old.sig === sig) continue;
          calls++; b.calls++; state.touched = true;
          let text = "";
          try { text = await generate(promptFor(3, parts.map((p, i) => ({ index: i, section: i + 1, kind: "ai", text: p.text })), o), { level: 3, node: n, floors: parts }); } catch { text = ""; state.failed = true; }
          if (typeof text === "string" && text.trim()) b.l3.set(n.id, { text: text.trim(), level: 3, node: n, sig });
          else b.l3.delete(n.id);
        }
      }
    }
    return state;
  }

  // 只认「新鲜」的缓存条目：指纹/签名不符的一律不参与覆盖统计，更不参与裁剪
  function fresh(state) {
    const b = state.bucket, segs = state.segs, plan = state.plan;
    const l1 = new Map();
    if (b) for (const s of segs) {
      const hit = b.l1.get(s.id);
      if (hit && !isStale(hit, s.floors)) l1.set(s.id, hit);
    }
    const l2 = new Map();
    if (b) for (const n of plan.l2) {
      const parts = n.children.map(id => l1.get(id));
      if (parts.some(p => !p)) continue;
      const hit = b.l2.get(n.id);
      if (hit && hit.sig === sigOf(n.children, parts)) l2.set(n.id, hit);
    }
    const l3 = new Map();
    if (b) for (const n of plan.l3) {
      const parts = n.children.map(id => l2.get(id));
      if (parts.some(p => !p)) continue;
      const hit = b.l3.get(n.id);
      if (hit && hit.sig === sigOf(n.children, parts)) l3.set(n.id, hit);
    }
    return { l1, l2, l3 };
  }

  function keepIndexes(floors) {
    const aiFloors = floors.filter(f => f.kind === "ai");
    const keepIdx = new Set();
    aiFloors.slice(aiFloors.length - Math.max(0, o.keepLastAi | 0)).forEach(f => keepIdx.add(f.index));
    floors.slice(0, Math.max(0, o.keepFirst | 0)).forEach(f => keepIdx.add(f.index));
    return { keepIdx, aiFloors };
  }

  function decide(state) {
    const { segs, plan, floors, bucket: b } = state;
    const { keepIdx, aiFloors } = keepIndexes(floors);
    const totalAi = aiFloors.length;
    // 回滚后的固定视图：注入该快照记录的内容与位置；覆盖率按当前聊天重新计算，不足仍 keep_raw。
    if (b && b.pinned) {
      const pin = b.pinned;
      const floorMap = new Map(floors.map(fl => [fl.index, fl]));
      const covered = new Set();
      for (const e of pin.entries || []) for (const idx of e.covers || []) {
        const fl = floorMap.get(idx);
        if (fl && fl.kind === "ai" && !keepIdx.has(idx)) covered.add(idx);
      }
      const coveredFloors = Array.from(covered).sort((a, c2) => a - c2);
      const ratio = totalAi ? coveredFloors.length / totalAi : 0;
      const ok = Array.isArray(pin.entries) && pin.entries.length > 0 && typeof pin.injected?.text === "string" && pin.injected.text.length > 0 && totalAi > 0 && ratio >= o.coverageMin;
      const entries = (pin.entries || []).map(e => ({ ...cloneData(e), covers: e.covers.slice(), text: e.text }));
      return {
        level: pin.injected.level || pin.entries[0]?.level || 0, ratio, covered: coveredFloors.length, total: totalAi,
        trimmed: ok ? coveredFloors : [], text: entries.map(e => e.text).join("\n"), partial: false, truncated: false, entries: entries.length,
        fallback: ok ? null : "keep_raw", keep: floors.filter(fl => keepIdx.has(fl.index)),
        snapshotEntries: ok ? entries : [], restored: true, snapshotSeq: pin.seq,
        injectedText: ok ? pin.injected.text : null, injectedFloor: pin.injected.floor,
      };
    }
    const f = fresh(state);
    const byId = new Map(segs.map(s => [s.id, s]));
    let level = 0;
    let entries = [];
    if (plan.levels >= 3 && plan.l3.length > 0 && f.l3.size === plan.l3.length) {
      level = 3;
      entries = plan.l3.map(n => ({ key: n.id, text: f.l3.get(n.id).text, segIds: segs.filter(s => s.id >= n.from && s.id <= n.to).map(s => s.id) }));
    } else if (plan.levels >= 2 && f.l2.size > 0) {
      level = 2;
      entries = plan.l2.filter(n => f.l2.has(n.id)).map(n => ({ key: n.id, text: f.l2.get(n.id).text, segIds: n.children.filter(id => byId.has(id)) }));
    } else if (f.l1.size > 0) {
      level = 1;
      entries = segs.filter(s => f.l1.has(s.id)).map(s => ({ key: s.id, text: f.l1.get(s.id).text, segIds: [s.id] }));
    }
    // 预算内整条纳入的摘要才具备裁剪资格；半截摘要只做展示，不动原文
    const packed = packBudget(entries, o.budget);
    const coveredIds = new Set(packed.full.flatMap(e => e.segIds));
    const coveredFloors = [];
    for (const s of segs) {
      if (!coveredIds.has(s.id)) continue;
      for (const fl of s.floors) if (!keepIdx.has(fl.index)) coveredFloors.push(fl.index);
    }
    const ratio = totalAi ? coveredFloors.length / totalAi : 0;
    const ok = level > 0 && packed.full.length > 0 && ratio >= o.coverageMin;
    const segById = new Map(segs.map(s => [s.id, s]));
    const snapshotEntries = packed.full.map(e => {
      const src = e.segIds.flatMap(id => segById.get(id)?.floors || []);
      const covers = src.filter(fl => !keepIdx.has(fl.index)).map(fl => fl.index);
      return { level, text: e.text, fp: fingerprint(src), covers };
    });
    return {
      level, ratio, covered: coveredFloors.length, total: totalAi,
      trimmed: ok ? coveredFloors : [],
      text: packed.text, partial: packed.partial, truncated: packed.truncated, entries: packed.full.length,
      fallback: ok ? null : "keep_raw",
      keep: floors.filter(fl => keepIdx.has(fl.index)),
      snapshotEntries: ok ? snapshotEntries : [],
    };
  }

  function composeInjected(d) {
    if (typeof d.injectedText === "string") {
      const pre = o.wrapOpen + "\n", suf = "\n" + o.wrapClose;
      const body = d.injectedText.startsWith(pre) && d.injectedText.endsWith(suf) ? d.injectedText.slice(pre.length, d.injectedText.length - suf.length) : fitBudget(d.text, o.budget);
      return { text: d.injectedText, body };
    }
    const body = fitBudget(d.text, o.budget);
    return { text: o.wrapOpen + "\n" + body + "\n" + o.wrapClose, body };
  }

  function sameSnapshot(s, entries, injected) {
    return !!s && JSON.stringify(s.entries) === JSON.stringify(entries) && JSON.stringify(s.injected) === JSON.stringify(injected);
  }

  // 捕获快照：只读当前决策结果，不改 chat；seq 单调递增；追加后指针指向最新。
  function captureSnapshot(b, key, rawChat, d) {
    if (!b || !d || d.fallback) return null;
    const entries = cloneData(d.snapshotEntries || []);
    if (!entries.length) return null;
    const composed = composeInjected(d);
    if (!composed.text) return null;
    const target = Number.isInteger(d.injectedFloor) ? d.injectedFloor : injectionFloor(rawChat, o);
    const injected = { floor: target, level: d.level, text: composed.text };
    const active = b.snapIndex >= 0 ? b.snapshots[b.snapIndex] : null;
    if (sameSnapshot(active, entries, injected)) return active;
    let seq = b.nextSeq++;
    while (b.snapshots.some(s => s.seq === seq)) seq = b.nextSeq++;
    const snap = { v: 1, chatKey: String(key), seq, at: Date.now(), floor: Array.isArray(rawChat) ? rawChat.length : 0, entries, injected };
    b.snapshots.push(snap);
    b.snapIndex = b.snapshots.length - 1;
    b.injected = cloneData(injected);
    b.checkpoints.set(seq, dumpLayers(b));
    lastKey = key;
    return snap;
  }

  function listSnapshots(key) {
    const k = key == null ? lastKey : String(key);
    const b = k != null ? store.get(k) : null;
    if (!b || !Array.isArray(b.snapshots)) return [];
    return b.snapshots.map((s, i) => ({ ...cloneData(s), index: i, active: i === b.snapIndex }));
  }
  function snapshotState(key) {
    const k = key == null ? lastKey : String(key);
    const b = k != null ? store.get(k) : null;
    const snaps = listSnapshots(k);
    const index = b && Number.isInteger(b.snapIndex) ? b.snapIndex : -1;
    return { chatKey: k ?? null, snapshots: snaps, index, total: snaps.length, seq: index >= 0 ? snaps[index].seq : null, canUndo: index > 0, canRedo: index >= 0 && index < snaps.length - 1 };
  }
  function resolvedKey(key) {
    if (key != null) return String(key);
    const k = lastKey;
    if (k != null && store.has(k)) return k;
    let found = null;
    for (const [kk, b] of store) if (b && Array.isArray(b.snapshots) && b.snapshots.length) { if (found != null) return null; found = kk; }
    return found;
  }
  function restoreResult(b, key, snap) {
    return { ok: true, chatKey: key, snapshot: cloneData(snap), index: b.snapIndex, total: b.snapshots.length, seq: snap.seq, canUndo: b.snapIndex > 0, canRedo: b.snapIndex < b.snapshots.length - 1, injected: cloneData(snap.injected) };
  }
  function applyPointer(b, key, index) {
    const snap = b.snapshots[index];
    if (!snap) return { ok: false, reason: "no-snapshot", chatKey: key };
    b.snapIndex = index;
    b.pinned = { seq: snap.seq, entries: cloneData(snap.entries), injected: cloneData(snap.injected) };
    b.pinnedSeq = snap.seq;
    b.injected = cloneData(snap.injected);
    const cp = b.checkpoints instanceof Map ? b.checkpoints.get(snap.seq) : null;
    if (cp) { b.l1 = cloneMap(cp.l1); b.l2 = cloneMap(cp.l2); b.l3 = cloneMap(cp.l3); }
    lastKey = key;
    return restoreResult(b, key, snap);
  }
  function restore(chatKey, seq) {
    if (chatKey == null) return { ok: false, reason: "no-chat-key" };
    const k = String(chatKey);
    const b = store.get(k);
    if (!b || !Array.isArray(b.snapshots)) return { ok: false, reason: "no-chat-key", chatKey: k };
    const idx = b.snapshots.findIndex(s => s.seq === Number(seq));
    if (idx < 0) return { ok: false, reason: "no-snapshot", chatKey: k };
    return applyPointer(b, k, idx);
  }
  function undo(chatKey) {
    const k = resolvedKey(chatKey);
    const b = k != null ? store.get(k) : null;
    if (!b || !Array.isArray(b.snapshots) || !b.snapshots.length) return { ok: false, reason: "no-snapshots", chatKey: k ?? null };
    if (b.snapIndex <= 0) return { ok: false, reason: "no-undo", chatKey: k, index: b.snapIndex, total: b.snapshots.length, canUndo: false, canRedo: b.snapIndex >= 0 && b.snapIndex < b.snapshots.length - 1 };
    return applyPointer(b, k, b.snapIndex - 1);
  }
  function redo(chatKey) {
    const k = resolvedKey(chatKey);
    const b = k != null ? store.get(k) : null;
    if (!b || !Array.isArray(b.snapshots) || !b.snapshots.length) return { ok: false, reason: "no-snapshots", chatKey: k ?? null };
    if (b.snapIndex < 0 || b.snapIndex >= b.snapshots.length - 1) return { ok: false, reason: "no-redo", chatKey: k, index: b.snapIndex, total: b.snapshots.length, canUndo: b.snapIndex > 0, canRedo: false };
    return applyPointer(b, k, b.snapIndex + 1);
  }

  // 首次捕获或每次成功注入前记录“未裁剪原文”；已经带 nyLoom 注入块的 chat 不覆盖已有原文。
  function rememberRaw(key, rawChat) {
    if (!Array.isArray(rawChat)) return null;
    const b = bucketFor(key);
    if (rawChat.some(m => m && m.nyLoom)) return b.original;
    b.original = cloneData(rawChat);
    b.originalAt = Date.now();
    return b.original;
  }
  function captureOriginal(chat, chatKey) {
    if (chatKey == null) return { ok: false, captured: false, count: 0, reason: "no-chat-key" };
    if (!Array.isArray(chat)) return { ok: false, captured: false, count: 0, reason: "no-chat" };
    const k = String(chatKey);
    const b = bucketFor(k);
    if (Array.isArray(b.original)) return { ok: true, captured: false, count: b.original.length, chatKey: k, reason: "already" };
    b.original = cloneData(chat);
    b.originalAt = Date.now();
    return { ok: true, captured: true, count: b.original.length, chatKey: k };
  }
  function revertRaw(chatKey, chat) {
    if (chatKey == null) return { ok: false, restored: false, changed: false, count: 0, reason: "no-chat-key" };
    const k = String(chatKey);
    const b = store.get(k);
    if (!b || !Array.isArray(b.original)) return { ok: false, restored: false, changed: false, count: 0, reason: "no-original", chatKey: k };
    const orig = cloneData(b.original);
    const out = { ok: true, restored: false, changed: false, count: orig.length, chatKey: k };
    if (chat !== undefined) {
      if (!Array.isArray(chat)) return { ok: false, restored: false, changed: false, count: 0, reason: "no-chat", chatKey: k };
      out.changed = JSON.stringify(chat) !== JSON.stringify(orig);
      chat.splice(0, chat.length, ...cloneData(orig));
      out.restored = true;
      b.injected = null; b.pinned = null; b.pinnedSeq = null; b.chatFp = null;
    } else out.chat = orig;
    return out;
  }

  function layerStatus(state) {
    const f = fresh(state), plan = state.plan;
    return {
      l1: { fresh: f.l1.size, total: state.segs.length },
      l2: { fresh: f.l2.size, total: plan.levels >= 2 ? plan.l2.length : 0 },
      l3: { fresh: f.l3.size, total: plan.levels >= 3 && plan.l3.length > 0 ? plan.l3.length : 0 },
    };
  }

  // 只读预览：不改 chat、不创建桶、不写 chatFp/缓存/最后时间。
  function previewInjection(chat, meta) {
    if (!Array.isArray(chat)) return { ok: false, inject: false, text: "", body: "", tokens: 0, bodyTokens: 0, chars: 0, reason: "no-chat" };
    const key = meta === undefined || meta === null ? (lastKey ?? keyOf(undefined, undefined)) : keyOfInfo(meta);
    const state = readState(chat, key);
    const d = decide(state);
    const layers = layerStatus(state);
    const b = state.bucket;
    const freshEnough = !d.fallback;
    if (d.fallback) return {
      ok: true, inject: false, key, text: "", body: "", tokens: 0, bodyTokens: 0, chars: 0, budget: o.budget,
      level: d.level, ratio: d.ratio, covered: d.covered, total: d.total, at: null, floor: null, entries: [],
      trimmed: [], reason: "keep_raw", fallback: "keep_raw", partial: d.partial, truncated: d.truncated,
      restored: !!d.restored, snapshotSeq: d.snapshotSeq ?? null, layers, cacheFresh: false, fresh: false, warmAt: b?.warmAt || null,
    };
  const composed = composeInjected(d);
    const floor = Number.isInteger(d.injectedFloor) ? d.injectedFloor : injectionFloor(chat, o);
    const removedBefore = d.trimmed.filter(idx => idx < floor).length;
    const at = Math.max(0, Math.min(chat.length - d.trimmed.length, floor - removedBefore));
    return {
      ok: true, inject: true, key, text: composed.text, body: composed.body, tokens: estimateTokens(composed.text), bodyTokens: estimateTokens(composed.body),
      chars: Array.from(composed.text).length, budget: o.budget, level: d.level, ratio: d.ratio, covered: d.covered, total: d.total,
      at, floor, entries: cloneData(d.snapshotEntries || []), trimmed: d.trimmed.slice(), reason: "ok", fallback: null,
      partial: d.partial, truncated: d.truncated, restored: !!d.restored, snapshotSeq: d.snapshotSeq ?? null,
      layers, cacheFresh: freshEnough, fresh: freshEnough, warmAt: b?.warmAt || null,
    };
  }
  function inspect(chat, meta) { return previewInjection(chat, meta); }

  function peek(chat, meta) {
    const info = infoOf(meta);
    const key = typeof meta === "string" ? meta : keyOf(info.chatId, info.presetName);
    return { ...decide(snapshot(chat, key)), key };
  }

  function warm(chat, meta) {
    const info = infoOf(meta);
    const key = typeof meta === "string" ? meta : keyOf(info.chatId, info.presetName);
    if (typeof generate !== "function") return Promise.resolve(null);
    if (pending.has(key)) return pending.get(key);
    const job = (async () => {
      try {
        const b = bucketFor(key);
        const backup = { l1: new Map(b.l1), l2: new Map(b.l2), l3: new Map(b.l3), calls: b.calls, chatFp: b.chatFp };
        const state = snapshot(chat, key); // 会写 b.chatFp，所以在备份之后
        await fill(state);
        // 生成失败：整批回滚摘要层/桶计数，旧缓存逐字保留；全命中新鲜缓存则只读不动（不改 warmAt、不追加快照）。
        if (state.failed) { b.l1 = backup.l1; b.l2 = backup.l2; b.l3 = backup.l3; b.calls = backup.calls; b.chatFp = backup.chatFp; return null; }
        if (state.touched && !state.failed) {
          state.bucket.warmAt = Date.now(); lastWarmAt = state.bucket.warmAt;
          try { captureSnapshot(state.bucket, key, Array.isArray(chat) ? chat : [], decide(state)); } catch { /* 快照失败不影响缓存 */ }
        }
      } catch { /* 生成失败保持无摘要，下一轮重试 */ }
      finally { pending.delete(key); }
      return null;
    })();
    pending.set(key, job);
    return job;
  }

  async function analyze(chat, meta) {
    const info = infoOf(meta);
    const key = typeof meta === "string" ? meta : keyOf(info.chatId, info.presetName);
    const b = bucketFor(key);
    b.pinned = null; b.pinnedSeq = null; // 显式整理：采用当前缓存/新生成结果，解除回滚视图
    lastKey = key;
    const backup = { l1: new Map(b.l1), l2: new Map(b.l2), l3: new Map(b.l3), calls: b.calls, chatFp: b.chatFp };
    const pre = snapshot(chat, key); // 会写 b.chatFp，所以在备份之后
    const state = await fill(pre);
    if (state.failed) { b.l1 = backup.l1; b.l2 = backup.l2; b.l3 = backup.l3; b.calls = backup.calls; b.chatFp = backup.chatFp; }
    else { b.warmAt = Date.now(); lastWarmAt = b.warmAt; }
    const d = decide(state);
    if (!state.failed) try { captureSnapshot(b, key, Array.isArray(chat) ? chat : [], d); } catch { /* 快照失败不影响整理结果 */ }
    return { ...d, key, segs: state.segs.length };
  }

  async function run(chat, meta, profile) {
    if (!o.enabled || typeof generate !== "function") return null;
    const info = profile && typeof profile === "object" ? profile : meta && typeof meta === "object" && !Array.isArray(meta) ? meta : {};
    const r = await analyze(chat, info);
    if (r.fallback) return null;
    if (typeof r.injectedText === "string") return r.injectedText;
    return o.wrapOpen + "\n" + fitBudget(r.text, o.budget) + "\n" + o.wrapClose;
  }

  function setOpts(patch) { o = mergeOpts({ ...o, ...(patch && typeof patch === "object" ? patch : {}) }); return o; }
  function useGenerate(fn) { generate = typeof fn === "function" ? fn : undefined; return api; }
  function invalidate(chatId, presetName) {
    if (chatId == null && presetName == null) { store.clear(); lastKey = null; }
    else { const k = keyOf(chatId, presetName); store.delete(k); if (lastKey === k) lastKey = null; }
  }
  function stats() {
    let snapshots = 0; for (const b of store.values()) snapshots += Array.isArray(b?.snapshots) ? b.snapshots.length : 0;
    return { calls, keys: store.size, pending: pending.size, opts: { ...o }, warmAt: lastWarmAt, lastWarmAt, lastKey, snapshots };
  }

  // 把持久化存储（dump 产物、loadStore 结果或任意同形 Map）合并进内部 store：只补缺失 key，绝不覆盖内存中已有条目。
  function hydrate(saved) {
    let src = null;
    if (saved instanceof Map) src = saved;
    else if (saved && typeof saved === "object") src = loadStore(saved);
    if (!src) return api;
    for (const [k, raw] of src) {
      if (store.has(k) || !raw || typeof raw !== "object") continue;
      const b = normalizeBucket(raw);
      if (b) store.set(k, b);
    }
    return api;
  }

  const api = {
    run, analyze, peek, warm, decide, fill, snapshot, invalidate, stats, setOpts, useGenerate, hydrate,
    apply: (chat, ctx, overrides) => applyCore(api, chat, ctx, overrides),
    listSnapshots, snapshotState, restore, undo, redo, previewInjection, inspect, captureOriginal, revertRaw,
    floorsOf, segmentsOf, planLevels, fingerprint, promptFor, fitBudget, coverage, estimateTokens, keyOf, _store: store,
    _rawFor: (key) => { const b = store.get(key); return b && Array.isArray(b.original) ? b.original : null; },
    _rememberRaw: rememberRaw, _recordSnapshot: (key, rawChat, d) => captureSnapshot(bucketFor(key), key, rawChat, d),
    _noteKey: (key) => { lastKey = key; }, _clearInjected: (key) => { const b = store.get(key); if (b) b.injected = null; },
  };
  Object.defineProperty(api, "opts", { get: () => o });
  return api;
}

export function dumpStore(store) {
  const out = {};
  if (!(store instanceof Map)) return out;
  for (const [k, b] of store) {
    if (!b) continue;
    out[k] = {
      chatFp: b.chatFp ?? null, calls: Number(b.calls) || 0,
      l1: Array.from(b.l1 || []), l2: Array.from(b.l2 || []), l3: Array.from(b.l3 || []),
      snapshots: Array.isArray(b.snapshots) ? b.snapshots : [], snapIndex: Number.isInteger(b.snapIndex) ? b.snapIndex : -1,
      nextSeq: Number(b.nextSeq) || 1, injected: b.injected ?? null, pinnedSeq: b.pinned?.seq ?? null,
      original: Array.isArray(b.original) ? b.original : null, originalAt: Number(b.originalAt) || 0,
      checkpoints: b.checkpoints instanceof Map ? Array.from(b.checkpoints, ([seq, cp]) => [seq, checkpointToJSON(cp)]) : [],
      warmAt: Number(b.warmAt) || 0,
    };
  }
  return out;
}

export function loadStore(json, store) {
  const target = store instanceof Map ? store : new Map();
  const src = json && typeof json === "object" ? json : {};
  for (const [k, raw] of Object.entries(src)) {
    if (!raw || typeof raw !== "object") continue;
    const b = normalizeBucket(raw);
    if (b) target.set(k, b);
  }
  return target;
}

export function attach(preset, script) {
  const out = preset && typeof preset === "object" ? JSON.parse(JSON.stringify(preset)) : {};
  out.extensions = out.extensions && typeof out.extensions === "object" ? out.extensions : {};
  const th = out.extensions.tavern_helper && typeof out.extensions.tavern_helper === "object" ? out.extensions.tavern_helper : {};
  const scripts = Array.isArray(th.scripts) ? th.scripts.slice() : [];
  const item = script && typeof script === "object" ? JSON.parse(JSON.stringify(script)) : { type: "script", enabled: false, name: "语境织机", content: "" };
  if (!item.id) item.id = "ny-loom-1";
  item.enabled = false;
  if (!scripts.some(s => s && s.id === item.id)) scripts.push(item);
  out.extensions.tavern_helper = { ...th, scripts };
  return out;
}

// ── 单例与宿主适配 ─────────────────────────────────────────────
let singleton = null;
let moduleGenerator = null;
let moduleOpts = {};

function profileOf(ctx) {
  const raw = ctx?.extensionSettings?.nyPreset;
  const lib = raw && typeof raw === "object" ? raw : {};
  const name = resolveManager(null, ctx)?.getSelectedPresetName?.() ?? ctx?.presetName ?? null;
  const applied = lib.applied && typeof lib.applied === "object" ? lib.applied : {};
  let key = name;
  // 先取库条目里的持久化配置，再让 applied[name]（运行态/面板写入）覆盖；两者字段都可生效。
  let base = null;
  if (Array.isArray(lib.presets) && lib.presets.length) {
    const nameOf = (p) => "Ny · " + String(p?.name ?? "").replace(/\.json$/i, "");
    const item = lib.presets.find((p) => p && p.id === lib.selectedId) || lib.presets.find((p) => p && name && nameOf(p) === name) || (name ? null : lib.presets[0]);
    if (item) {
      if (!name) key = nameOf(item);
      base = { mode: item.localMode === false ? "none" : "preset" };
      for (const k of ["levels", "mergeEvery", "l2Every", "keepLastAi", "keepFirst", "coverageMin", "budget", "trim", "injectAt", "auto", "enabled"]) if (item[k] !== undefined) base[k] = item[k];
      if (item.loomEnabled === false) base.enabled = false;
    }
  }
  const runtime = name && applied[name] && typeof applied[name] === "object" ? applied[name] : null;
  let profile = runtime || base ? { mode: "preset", ...(base || {}), ...(runtime || {}) } : null;
  if (profile && (lib.loomEnabled === false || lib.enabled === false || runtime?.loomEnabled === false)) profile = { ...profile, enabled: false };
  return { name: key, profile };
}

/** 当前上下文对应的存储键：与 apply()/peek()/warm() 内部 keyOf 完全一致。 */
export function keyForCtx(ctx) {
  const { name } = profileOf(ctx);
  const chatId = ctx?.chatId ?? ctx?.getCurrentChatId?.() ?? "default";
  return String(chatId) + "::" + String(name || "ny");
}

export function setGenerator(fn) {
  moduleGenerator = typeof fn === "function" ? fn : null;
  if (singleton) singleton.useGenerate(moduleGenerator);
  return moduleGenerator;
}

export function configure(patch) {
  moduleOpts = { ...moduleOpts, ...(patch && typeof patch === "object" ? patch : {}) };
  if (singleton) singleton.setOpts(moduleOpts);
  return { ...moduleOpts };
}

export function getLoom(store) {
  if (!singleton) singleton = createLoom({ generate: moduleGenerator, opts: moduleOpts, store: store instanceof Map ? store : undefined });
  else {
    singleton.useGenerate(moduleGenerator);
    singleton.setOpts(moduleOpts);
  }
  // 跨会话恢复：单例已存在时也把外部存储里的缺失条目补进来（不覆盖内存中更新条目）。
  if (store != null) singleton.hydrate(store);
  return singleton;
}

export function resetLoom() { singleton = null; return true; }

export function listSnapshots(chatKey) { return getLoom().listSnapshots(chatKey); }
export function snapshotState(chatKey) { return getLoom().snapshotState(chatKey); }
export function restore(chatKey, seq) { return getLoom().restore(chatKey, seq); }
export function undo(chatKey) { return getLoom().undo(chatKey); }
export function redo(chatKey) { return getLoom().redo(chatKey); }
export function previewInjection(chat, meta) { return getLoom().previewInjection(chat, meta); }
export function inspect(chat, meta) { return getLoom().inspect(chat, meta); }
export function captureOriginal(chat, chatKey) { return getLoom().captureOriginal(chat, chatKey); }
export function revertRaw(chatKey, chat) { return getLoom().revertRaw(chatKey, chat); }

/**
 * 同步注入钩子，签名对齐 context.js：apply(chat, ctx, overrides)
 * 只使用已缓存/已恢复的摘要；不足则保持原文，auto!==false 时把补生成排到后台（warm）。
 */
function applyCore(loom, chat, ctx, overrides) {
  const result = { injected: false, level: 0, ratio: 0, trimmed: 0, reason: "no-chat" };
  if (!Array.isArray(chat) || chat.length === 0) return result;
  const { name, profile } = profileOf(ctx);
  if (!profile) { result.reason = "no-profile"; return result; }
  if (profile.mode === "none" || profile.enabled === false || profile.loomEnabled === false) { result.reason = "off"; return result; }
  const cur = loom.opts;
  const patch = {
    levels: profile.levels ?? cur.levels,
    keepLastAi: profile.keepLastAi ?? cur.keepLastAi,
    mergeEvery: profile.mergeEvery ?? cur.mergeEvery,
    l2Every: profile.l2Every ?? cur.l2Every,
    coverageMin: profile.coverageMin ?? cur.coverageMin,
    budget: profile.budget ?? cur.budget,
    injectAt: profile.injectAt ?? cur.injectAt,
    auto: profile.auto ?? cur.auto,
  };
  if (profile.trim !== undefined) patch.trim = profile.trim;
  if (profile.keepFirst !== undefined) patch.keepFirst = profile.keepFirst;
  loom.setOpts(patch);
  const opts = loom.opts;
  const meta = { chatId: ctx?.chatId ?? ctx?.getCurrentChatId?.() ?? "default", presetName: name || "ny" };
  const key = loom.keyOf(meta.chatId, meta.presetName);
  loom._noteKey(key);
  // 幂等：若入参是已注入/已裁剪的同一 chat 数组，优先取裁剪前保存的原文重建；否则剥离旧 nyLoom 块。
  let rawChat;
  if (chat.some(m => m && m.nyLoom)) {
    const savedRaw = typeof loom._rawFor === "function" ? loom._rawFor(key) : null;
    rawChat = Array.isArray(savedRaw) ? savedRaw.slice() : chat.filter(m => !(m && m.nyLoom));
  } else rawChat = chat.filter(m => !(m && m.nyLoom));
  const d = loom.peek(rawChat, meta, overrides);
  result.key = key;
  result.level = d.level;
  result.ratio = d.ratio;
  if (d.fallback) {
    result.reason = d.fallback;
    try { loom._clearInjected(key); } catch {}
    if (opts.auto !== false) loom.warm(rawChat.slice(), meta);
    return result;
  }
  const composed = typeof d.injectedText === "string" ? { text: d.injectedText } : null;
  const blockText = composed ? composed.text : opts.wrapOpen + "\n" + fitBudget(d.text, opts.budget) + "\n" + opts.wrapClose;
  const block = { role: "system", content: blockText, nyLoom: true };
  const target = Number.isInteger(d.injectedFloor) ? d.injectedFloor : injectionFloor(rawChat, opts);
  // 保存未裁剪原文（包含刚插入的注入块之前的全部消息）；在同一次 apply 内先于裁剪。
  try { loom._rememberRaw(key, rawChat); } catch {}
  const trimmedSet = new Set();
  if (opts.trim !== false && d.trimmed.length) {
    for (const idx of d.trimmed) {
      if (idx >= 0 && idx < rawChat.length && !rawChat[idx]?.nyLoom) { trimmedSet.add(idx); result.trimmed++; }
    }
  }
  const out = [];
  let pos = 0;
  for (let i = 0; i < rawChat.length; i++) {
    if (trimmedSet.has(i)) continue;
    if (i < target) pos++;
    out.push(rawChat[i]);
  }
  const insertAt = Math.max(0, Math.min(out.length, pos));
  out.splice(insertAt, 0, block);
  chat.splice(0, chat.length, ...out);
  let snap = null;
  try { snap = loom._recordSnapshot(key, rawChat, d); } catch {}
  result.injected = true;
  result.reason = "ok";
  result.floor = target;
  result.at = insertAt;
  result.tokens = estimateTokens(blockText);
  if (snap) result.seq = snap.seq;
  if (opts.auto !== false) loom.warm(rawChat, meta);
  return result;
}

/**
 * 同步注入钩子，签名对齐 context.js：apply(chat, ctx, overrides)
 * 同时作为 createLoom() 实例方法暴露，便于 index.js 只传 generate 的旧接法直接上线。
 */
export function apply(chat, ctx, overrides) {
  return applyCore(getLoom(), chat, ctx, overrides);
}
