// src/loom.js — 三级归纳语境织机（独立实现；生成器可注入；离线可测）
// 流程：楼层切分 → L1 段摘要 → L2 阶段归并 → L3 全局概览
// 规则：逐段指纹校验（失效只重算失效段）；有效覆盖率达标才裁剪；不足则 keep_raw 无损回退；
//       摘要按预算截断；缓存按 聊天+预设 隔离；apply() 同步注入、warm() 异步补生成。

import { resolveManager } from "./host.js";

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
  // FNV-1a 覆盖全文：同长度、首 32 字之外改动同样判为漂移（旧版只看前 32 字会误复用）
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
  return { ...DEFAULTS, ...(opts && typeof opts === "object" ? opts : {}) };
}

export function fitBudget(text, budget) {
  const max = Math.max(2, budget | 0);
  const arr = Array.from(String(text == null ? "" : text));
  if (arr.length <= max) return arr.join("");
  return arr.slice(0, Math.max(1, max - 1)).join("") + "…";
}

function lastUserIndex(chat) {
  for (let i = chat.length - 1; i >= 0; i--) {
    const kind = floorsOf([chat[i]])[0]?.kind;
    if (kind === "user") return i;
  }
  return -1;
}

export function createLoom(config) {
  const cfg = config && typeof config === "object" ? config : {};
  let generate = cfg.generate;
  let o = mergeOpts(cfg.opts);
  const store = cfg.store instanceof Map ? cfg.store : new Map();
  const pending = new Map();
  let calls = 0;

  const keyOf = (chatId, presetName) => String(chatId == null ? "default" : chatId) + "::" + String(presetName || "ny");

  function bucketFor(key) {
    let b = store.get(key);
    if (!b) { b = { chatFp: null, l1: new Map(), l2: new Map(), l3: new Map(), calls: 0 }; store.set(key, b); }
    return b;
  }

  // 只读快照：不做任何生成，供同步注入使用
  function snapshot(chat, key) {
    const b = bucketFor(key);
    const floors = floorsOf(chat);
    const segs = segmentsOf(floors);
    b.chatFp = fingerprint(floors);
    return { key, bucket: b, floors, segs, plan: planLevels(segs, o) };
  }

  // 逐段补生成；已存在且指纹一致的分段直接复用（失效只重算失效段）
  async function fill(state) {
    if (typeof generate !== "function") return state;
    const { bucket: b, segs, plan } = state;
    await Promise.all(segs.map(async s => {
      const old = b.l1.get(s.id);
      if (old && !isStale(old, s.floors)) return;
      calls++; b.calls++;
      let text = "";
      try { text = await generate(promptFor(1, s.floors, o), { level: 1, segmentId: s.id, floors: s.floors }); } catch { text = ""; }
      if (typeof text === "string" && text.trim()) b.l1.set(s.id, { text: text.trim(), fp: fingerprint(s.floors), level: 1, count: s.count });
      else b.l1.delete(s.id);
    }));
    if (plan.levels >= 2) {
      for (const n of plan.l2) {
        const parts = n.children.map(id => b.l1.get(id)).filter(Boolean);
        if (parts.length !== n.children.length) { b.l2.delete(n.id); continue; }
        const sig = sigOf(n.children, parts);
        const old = b.l2.get(n.id);
        if (old && old.sig === sig) continue;
        calls++; b.calls++;
        let text = "";
        try { text = await generate(promptFor(2, parts.map((p, i) => ({ index: i, section: i + 1, kind: "ai", text: p.text })), o), { level: 2, node: n, floors: parts }); } catch { text = ""; }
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
          calls++; b.calls++;
          let text = "";
          try { text = await generate(promptFor(3, parts.map((p, i) => ({ index: i, section: i + 1, kind: "ai", text: p.text })), o), { level: 3, node: n, floors: parts }); } catch { text = ""; }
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
    for (const s of segs) {
      const hit = b.l1.get(s.id);
      if (hit && !isStale(hit, s.floors)) l1.set(s.id, hit);
    }
    const l2 = new Map();
    for (const n of plan.l2) {
      const parts = n.children.map(id => l1.get(id));
      if (parts.some(p => !p)) continue;
      const hit = b.l2.get(n.id);
      if (hit && hit.sig === sigOf(n.children, parts)) l2.set(n.id, hit);
    }
    const l3 = new Map();
    for (const n of plan.l3) {
      const parts = n.children.map(id => l2.get(id));
      if (parts.some(p => !p)) continue;
      const hit = b.l3.get(n.id);
      if (hit && hit.sig === sigOf(n.children, parts)) l3.set(n.id, hit);
    }
    return { l1, l2, l3 };
  }

  function decide(state) {
    const { segs, plan, floors } = state;
    const aiFloors = floors.filter(f => f.kind === "ai");
    const keepIdx = new Set();
    aiFloors.slice(aiFloors.length - Math.max(0, o.keepLastAi | 0)).forEach(f => keepIdx.add(f.index));
    floors.slice(0, Math.max(0, o.keepFirst | 0)).forEach(f => keepIdx.add(f.index));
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
    const totalAi = aiFloors.length;
    const ratio = totalAi ? coveredFloors.length / totalAi : 0;
    const ok = level > 0 && packed.full.length > 0 && ratio >= o.coverageMin;
    return {
      level, ratio, covered: coveredFloors.length, total: totalAi,
      trimmed: ok ? coveredFloors : [],
      text: packed.text, partial: packed.partial, truncated: packed.truncated, entries: packed.full.length,
      fallback: ok ? null : "keep_raw",
      keep: floors.filter(fl => keepIdx.has(fl.index)),
    };
  }

  function peek(chat, meta) {
    const info = meta && typeof meta === "object" ? meta : {};
    const key = keyOf(info.chatId, info.presetName);
    return { ...decide(snapshot(chat, key)), key };
  }

  function warm(chat, meta) {
    const info = meta && typeof meta === "object" ? meta : {};
    const key = keyOf(info.chatId, info.presetName);
    if (typeof generate !== "function") return Promise.resolve(null);
    if (pending.has(key)) return pending.get(key);
    const job = (async () => {
      try { await fill(snapshot(chat, key)); } catch { /* 生成失败保持无摘要，下一轮重试 */ }
      finally { pending.delete(key); }
      return null;
    })();
    pending.set(key, job);
    return job;
  }

  async function analyze(chat, meta) {
    const info = meta && typeof meta === "object" ? meta : {};
    const key = keyOf(info.chatId, info.presetName);
    const state = await fill(snapshot(chat, key));
    return { ...decide(state), key, segs: state.segs.length };
  }

  async function run(chat, meta, profile) {
    if (!o.enabled || typeof generate !== "function") return null;
    const info = profile && typeof profile === "object" ? profile : meta && typeof meta === "object" && !Array.isArray(meta) ? meta : {};
    const r = await analyze(chat, info);
    if (r.fallback) return null;
    return o.wrapOpen + "\n" + fitBudget(r.text, o.budget) + "\n" + o.wrapClose;
  }

  function setOpts(patch) { o = mergeOpts({ ...o, ...(patch && typeof patch === "object" ? patch : {}) }); return o; }
  function useGenerate(fn) { generate = typeof fn === "function" ? fn : undefined; return api; }
  function invalidate(chatId, presetName) { if (chatId == null && presetName == null) store.clear(); else store.delete(keyOf(chatId, presetName)); }
  function stats() { return { calls, keys: store.size, pending: pending.size, opts: { ...o } }; }

  // 把持久化存储（dump 产物、loadStore 结果或任意同形 Map）合并进内部 store：只补缺失 key，绝不覆盖内存中已有条目；桶做浅拷贝隔离外部引用。
  function hydrate(saved) {
    let src = null;
    if (saved instanceof Map) src = saved;
    else if (saved && typeof saved === "object") src = loadStore(saved);
    if (!src) return api;
    const asMap = (v) => (v instanceof Map ? new Map(v) : Array.isArray(v) ? new Map(v) : new Map());
    for (const [k, raw] of src) {
      if (store.has(k) || !raw || typeof raw !== "object") continue;
      store.set(k, { chatFp: raw.chatFp ?? null, calls: Number(raw.calls) || 0, l1: asMap(raw.l1), l2: asMap(raw.l2), l3: asMap(raw.l3) });
    }
    return api;
  }

  const api = {
    run, analyze, peek, warm, decide, fill, snapshot, invalidate, stats, setOpts, useGenerate,
    hydrate,
    apply: (chat, ctx, overrides) => applyCore(api, chat, ctx, overrides),
    floorsOf, segmentsOf, planLevels, fingerprint, promptFor, fitBudget, coverage, keyOf, _store: store,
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
    };
  }
  return out;
}

export function loadStore(json, store) {
  const target = store instanceof Map ? store : new Map();
  const src = json && typeof json === "object" ? json : {};
  for (const [k, b] of Object.entries(src)) {
    if (!b || typeof b !== "object") continue;
    target.set(k, {
      chatFp: b.chatFp ?? null,
      calls: Number(b.calls) || 0,
      l1: new Map(Array.isArray(b.l1) ? b.l1 : []),
      l2: new Map(Array.isArray(b.l2) ? b.l2 : []),
      l3: new Map(Array.isArray(b.l3) ? b.l3 : []),
    });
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
  let profile = name && applied[name] ? applied[name] : null;
  let key = name;
  // 兼容 index.js 的库结构：没有 applied 条目时按 presets[] 里的预算/开关推导
  if (!profile && Array.isArray(lib.presets) && lib.presets.length) {
    const nameOf = (p) => "Ny · " + String(p?.name ?? "").replace(/\.json$/i, "");
    const item = lib.presets.find((p) => p && p.id === lib.selectedId) || lib.presets.find((p) => p && name && nameOf(p) === name) || lib.presets[0];
    if (item) {
      key = name || nameOf(item);
      profile = { mode: item.localMode === false ? "none" : "preset", budget: item.budget, trim: item.trim, levels: item.levels, coverageMin: item.coverageMin, keepLastAi: item.keepLastAi };
    }
  }
  if (profile && lib.loomEnabled === false) profile = { ...profile, enabled: false };
  return { name: key, profile };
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

/**
 * 同步注入钩子，签名对齐 context.js：apply(chat, ctx, overrides)
 * 只使用已缓存的摘要；不足则保持原文并把补生成排到后台（warm）。
 */
function applyCore(loom, chat, ctx, overrides) {
  const result = { injected: false, level: 0, ratio: 0, trimmed: 0, reason: "no-chat" };
  if (!Array.isArray(chat) || chat.length === 0) return result;
  const { name, profile } = profileOf(ctx);
  if (!profile) { result.reason = "no-profile"; return result; }
  if (profile.mode === "none" || profile.enabled === false) { result.reason = "off"; return result; }
  loom.setOpts({
    levels: profile.levels ?? loom.opts.levels,
    keepLastAi: profile.keepLastAi ?? loom.opts.keepLastAi,
    mergeEvery: profile.mergeEvery ?? loom.opts.mergeEvery,
    l2Every: profile.l2Every ?? loom.opts.l2Every,
    coverageMin: profile.coverageMin ?? loom.opts.coverageMin,
    budget: profile.budget ?? loom.opts.budget,
  });
  const meta = { chatId: ctx?.chatId ?? ctx?.getCurrentChatId?.() ?? "default", presetName: name || "ny" };
  const snapshotChat = chat.slice();
  const d = loom.peek(chat, meta, overrides);
  result.level = d.level;
  result.ratio = d.ratio;
  if (d.fallback) { result.reason = d.fallback; loom.warm(snapshotChat, meta); return result; }
  const block = {
    role: "system",
    content: loom.opts.wrapOpen + "\n" + fitBudget(d.text, loom.opts.budget) + "\n" + loom.opts.wrapClose,
    nyLoom: true,
  };
  if (loom.opts.trim !== false && d.trimmed.length) {
    for (const idx of [...d.trimmed].sort((a, b) => b - a)) {
      if (idx >= 0 && idx < chat.length && !chat[idx]?.nyLoom) { chat.splice(idx, 1); result.trimmed++; }
    }
  }
  const at = lastUserIndex(chat);
  chat.splice(at < 0 ? chat.length : at, 0, block);
  result.injected = true;
  result.reason = "ok";
  loom.warm(snapshotChat, meta);
  return result;
}

/**
 * 同步注入钩子，签名对齐 context.js：apply(chat, ctx, overrides)
 * 只使用已缓存的摘要；不足则保持原文并把补生成排到后台（warm）。
 * 同时作为 createLoom() 实例方法暴露，便于 index.js 只传 generate 的旧接法直接上线。
 */
export function apply(chat, ctx, overrides) {
  return applyCore(getLoom(), chat, ctx, overrides);
}
