// Ny 小白任务运行时：只解析声明式字段（名称、间隔、触发时机、scaffold 模板、LittleWhiteBox 配置），不执行预设里的 commands 代码。
// 变量命名对齐原件：主程序写 NY-Sigon主程序 / NY-Sogon主程序 / NY-档案馆主程序，汇总写 NY-Sigon 等 .All。
import { CLEAN_FALLBACK, cleanLwb, extractWith, parseTagRegex, regexOf, renderHistory, textOfMessage, toHostRequest as mapHostRequest } from "./lwb.js";
import { resolveManager } from "./host.js";

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

export const SLOT_KEYS = [
  "Sigon.summary",
  "Sogon.summary",
  "Sigon.剧情建议",
  "Sigon.WritingStyle",
  "Sogon.角色补丁",
  "Sogon.状态贴片",
  "Sogon.关系进展",
];

export const ROLES = ["sigon", "sogon", "archive"];

export const SPECS = {
  sigon: {
    label: "Ny-Sigon",
    main: /^NY-Sigon主程序$/,
    button: /^NY-Sigon$/,
    vars: "NY-Sigon主程序",
    all: "NY-Sigon",
    outputs: ["summary", "剧情建议", "WritingStyle", "Matrix"],
    final: "剧情建议",
    maxRounds: 1,
    slots: { summary: "Sigon.summary", "剧情建议": "Sigon.剧情建议", WritingStyle: "Sigon.WritingStyle" },
  },
  sogon: {
    label: "Ny-Sogon",
    main: /^NY-Sogon主程序$/,
    button: /^NY-Sogon$/,
    vars: "NY-Sogon主程序",
    all: "NY-Sogon",
    outputs: ["summary", "角色补丁", "状态贴片", "关系进展"],
    final: "关系进展",
    maxRounds: 3,
    slots: { summary: "Sogon.summary", "角色补丁": "Sogon.角色补丁", "状态贴片": "Sogon.状态贴片", "关系进展": "Sogon.关系进展" },
  },
  archive: {
    label: "Ny-档案馆",
    main: /^NY-档案馆主程序$/,
    button: /^NY-档案馆$/,
    vars: "NY-档案馆主程序",
    all: "NY-档案馆",
    outputs: ["世界观全书", "同人角色卡集", "标签"],
    final: "标签",
    maxRounds: 2,
    slots: {},
  },
};

const DEFAULT_SCAFFOLD = {
  sigon: "你是 Ny-Sigon：读取互动文本，输出 [summary]、[Matrix]、[WritingStyle]、[剧情建议]。",
  sogon: "你是 Ny-Sogon：读取互动文本，输出 [summary]、[角色补丁]、[状态贴片]、[关系进展]。",
  archive: "你是 Ny-档案馆：读取互动文本，输出 [世界观全书]、[同人角色卡集]、[标签]。",
};

function roleOf(name) {
  for (const role of ROLES) {
    if (SPECS[role].main.test(name)) return { role, kind: "main" };
    if (SPECS[role].button.test(name)) return { role, kind: "button" };
  }
  return null;
}

function collect(preset) {
  const out = [];
  for (const group of preset ? preset.prompt_order || [] : []) {
    const list = group && group.xiaobai_ext && Array.isArray(group.xiaobai_ext.scheduledTasks) ? group.xiaobai_ext.scheduledTasks : [];
    for (const task of list) {
      if (!task || typeof task.name !== "string") continue;
      if (out.some((item) => item.task === task)) continue;
      out.push({ task, name: task.name.trim() });
    }
  }
  return out;
}

function scaffoldOf(task) {
  const tpl = task && task.x && task.x.LittleWhiteBox && task.x.LittleWhiteBox.tpl;
  const list = tpl && Array.isArray(tpl.scaffold) ? tpl.scaffold : [];
  return clone(list.filter((item) => item && typeof item.text === "string"));
}

function toNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function pickOverride(overrides, key, name) {
  if (!overrides || typeof overrides !== "object") return null;
  for (const candidate of [key, name]) {
    const hit = candidate ? overrides[candidate] : null;
    if (hit && typeof hit === "object") return hit;
  }
  return null;
}

function buildEntry(role, mainTask, buttonTask, overrides) {
  const spec = SPECS[role];
  const ns = mainTask && mainTask.x && mainTask.x.LittleWhiteBox && typeof mainTask.x.LittleWhiteBox === "object" ? mainTask.x.LittleWhiteBox : null;
  const tpl = ns && ns.tpl && typeof ns.tpl === "object" ? ns.tpl : {};
  const rawWhitelist = ns && typeof ns.outputWhitelist === "string" ? ns.outputWhitelist : "";
  const whitelist = rawWhitelist.split(",").map((item) => item.trim()).filter(Boolean);
  const entry = {
    role,
    label: spec.label,
    vars: spec.vars,
    all: spec.all,
    outputs: spec.outputs.slice(),
    final: spec.final,
    maxRounds: spec.maxRounds,
    id: mainTask ? String(mainTask.id || "") : "",
    name: mainTask ? mainTask.name : "",
    interval: mainTask ? Math.max(0, toNumber(mainTask.interval, 0)) : 0,
    timing: mainTask ? String(mainTask.triggerTiming || "any_message") : "any_message",
    floorType: mainTask ? String(mainTask.floorType || "all") : "all",
    // enabled 表示任务可用（保留原覆盖语义）；auto 单独表示是否允许定时自动调度。
    enabled: mainTask ? mainTask.disabled !== true : false,
    auto: mainTask ? mainTask.disabled !== true && !(ns && ns.autoEnabled === false) : false,
    buttonId: buttonTask ? String(buttonTask.id || "") : "",
    buttonName: buttonTask ? buttonTask.name : "",
    buttonEnabled: buttonTask ? buttonTask.disabled !== true : false,
    hasMain: !!mainTask,
    hasButton: !!buttonTask,
    scaffold: mainTask ? scaffoldOf(mainTask) : [],
    // ── LittleWhiteBox 声明式配置（原样读取；运行时按语义使用）。 ──
    clean: ns && ns.clean && typeof ns.clean === "object" ? clone(ns.clean) : null,
    extractRegex: ns && typeof ns.extractRegex === "string" && ns.extractRegex.trim() ? ns.extractRegex : null,
    gen: ns && ns.gen && typeof ns.gen === "object" ? clone(ns.gen) : {},
    api: ns && ns.api && typeof ns.api === "object" ? clone(ns.api) : {},
    userPref: ns && ns.userPref && typeof ns.userPref === "object" ? clone(ns.userPref) : null,
    autoEnabled: ns && typeof ns.autoEnabled === "boolean" ? ns.autoEnabled : undefined,
    specialIndex: Number.isInteger(tpl.specialIndex) ? tpl.specialIndex : null,
    specialRoleType: typeof tpl.specialRoleType === "string" && tpl.specialRoleType ? tpl.specialRoleType : "system",
    historyDepth: Number.isFinite(Number(tpl.historyDepth)) ? Number(tpl.historyDepth) : 12,
    includeWorldInfo: tpl.includeWorldInfo === true,
    outputWhitelist: whitelist.length ? whitelist : null,
    archiveCall: ns && ns.archiveCall && typeof ns.archiveCall === "object" ? clone(ns.archiveCall) : null,
  };
  const override = pickOverride(overrides, role, entry.id) || pickOverride(overrides, role, entry.name);
  if (override) {
    if (typeof override.enabled === "boolean") { entry.enabled = override.enabled; entry.auto = override.enabled && entry.enabled; }
    if (typeof override.buttonEnabled === "boolean") entry.buttonEnabled = override.buttonEnabled;
    if (override.interval !== undefined) entry.interval = Math.max(0, toNumber(override.interval, entry.interval));
    if (typeof override.timing === "string" && override.timing) entry.timing = override.timing;
  }
  return entry;
}

export function compileTasks(preset, overrides = {}) {
  const grouped = { sigon: {}, sogon: {}, archive: {} };
  const other = [];
  for (const item of collect(preset)) {
    const hit = roleOf(item.name);
    if (!hit) {
      other.push({
        id: String(item.task.id || ""),
        name: item.name,
        interval: Math.max(0, toNumber(item.task.interval, 0)),
        timing: String(item.task.triggerTiming || "any_message"),
        enabled: item.task.disabled !== true,
      });
      continue;
    }
    grouped[hit.role][hit.kind] = item.task;
  }
  const result = { order: ROLES.slice(), other };
  for (const role of ROLES) {
    result[role] = buildEntry(role, grouped[role].main || null, grouped[role].button || null, overrides);
  }
  return result;
}

export function applyTasks(preset, overrides = {}) {
  const out = clone(preset);
  const entries = compileTasks(preset, overrides);
  const seen = new Set();
  for (const group of out && out.prompt_order ? out.prompt_order : []) {
    const list = group && group.xiaobai_ext && Array.isArray(group.xiaobai_ext.scheduledTasks) ? group.xiaobai_ext.scheduledTasks : [];
    for (const task of list) {
      if (!task || typeof task.name !== "string" || seen.has(task.name)) continue;
      seen.add(task.name);
      const hit = roleOf(task.name.trim());
      if (!hit) continue;
      const entry = entries[hit.role];
      if (hit.kind === "main") {
        task.disabled = !entry.enabled;
        task.interval = entry.interval;
      } else {
        task.disabled = !entry.buttonEnabled;
      }
    }
  }
  return out;
}

export function stateKey(chatId, presetName) {
  return String(chatId || "chat") + "::" + String(presetName || "Ny");
}

export function hash(text) {
  let h = 0x811c9dc5;
  const input = String(text || "");
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

function lastText(history) {
  const last = Array.isArray(history) ? history[history.length - 1] : null;
  return String((last && (last.mes ?? last.content)) || "");
}

export function signatureOf(history) {
  const list = Array.isArray(history) ? history : [];
  return hash(String(list.length) + "|" + lastText(list));
}

export function emptyState(presetName) {
  return { v: 1, preset: String(presetName || ""), roles: {}, floors: {}, vars: {} };
}

function stateBucket(ctx) {
  const meta = ctx && typeof ctx === "object" ? ctx.chatMetadata : null;
  if (!meta || typeof meta !== "object") return null;
  if (!meta.nyRuntime || typeof meta.nyRuntime !== "object") meta.nyRuntime = { v: 2, presets: {} };
  const bucket = meta.nyRuntime;
  if (!bucket.presets || typeof bucket.presets !== "object") bucket.presets = {};
  return bucket;
}

export function loadState(ctx, presetName) {
  const name = String(presetName || "");
  const bucket = stateBucket(ctx);
  if (!bucket) return emptyState(name);
  const scoped = bucket.presets[name];
  const legacy = bucket.preset !== undefined && String(bucket.preset) === name ? bucket : null;
  const source = scoped && typeof scoped === "object" ? scoped : legacy;
  if (!source) return emptyState(name);
  const state = emptyState(name);
  if (source.roles && typeof source.roles === "object") state.roles = clone(source.roles);
  if (source.floors && typeof source.floors === "object") state.floors = clone(source.floors);
  if (source.vars && typeof source.vars === "object") state.vars = clone(source.vars);
  return state;
}

export function saveState(ctx, presetName, state) {
  const name = String(presetName || "");
  if (!ctx || typeof ctx !== "object") return false;
  if (!ctx.chatMetadata || typeof ctx.chatMetadata !== "object") return false;
  const bucket = stateBucket(ctx);
  bucket.v = 2;
  bucket.presets[name] = {
    preset: name,
    roles: clone(state.roles) || {},
    floors: clone(state.floors) || {},
    vars: clone(state.vars) || {},
  };
  try {
    if (typeof ctx.saveMetadata === "function") ctx.saveMetadata();
    else if (typeof ctx.saveSettingsDebounced === "function") ctx.saveSettingsDebounced();
  } catch (error) {
    return false;
  }
  return true;
}

export function planRuns(state, tasks, info = {}) {
  const out = [];
  for (const role of ROLES) {
    const entry = tasks ? tasks[role] : null;
    if (!entry || !entry.enabled) continue;
    if (entry.auto === false && info.force !== true && String(info.kind || "message") !== "manual") continue;
    const record = state && state.roles ? state.roles[role] : null;
    const lastFloor = record && Number.isFinite(record.lastFloor) ? record.lastFloor : null;
    const floor = Number.isInteger(info.floor) ? info.floor : 0;
    const kind = String(info.kind || "message");
    if (kind === "manual" || info.force === true) { out.push(role); continue; }
    if (entry.timing === "chat_changed") { if (kind !== "chat_changed") continue; }
    else if (kind === "chat_changed") continue;
    if (entry.timing === "after_ai" && info.role && info.role !== "assistant" && !info.regenerate) continue;
    if (entry.floorType === "user" && info.role !== "user") continue;
    if (entry.floorType === "ai" && info.role !== "assistant") continue;
    if (info.regenerate && lastFloor === floor) { out.push(role); continue; }
    if (lastFloor === null) { out.push(role); continue; }
    const gap = floor - lastFloor;
    const interval = Math.max(0, Number(entry.interval) || 0);
    if (interval === 0 ? gap > 0 : gap >= interval) out.push(role);
  }
  return out;
}

export function parseTags(text) {
  return parseTagsWith(text, null);
}

/** 带 LWB 配置的标签抽取：entry 可提供 extractRegex 与 clean；缺省回退旧行为。 */
export function parseTagsWith(text, entry) {
  const regex = entry && entry.extractRegex ? entry.extractRegex : null;
  const cfg = entry && entry.clean ? entry.clean : null;
  return extractWith(text, regex, cfg, cleanText);
}

export function cleanText(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/^```[\s\S]*$/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function mergeTags(base, extra) {
  const out = { ...base };
  for (const [key, value] of Object.entries(extra || {})) out[key] = out[key] ? out[key] + "\n" + value : value;
  return out;
}

function pickTag(tags, key, spec) {
  const label = String((spec && spec.label) || "").replace("Ny-", "");
  const candidates = [key, label ? label + "." + key : "", spec && spec.vars ? spec.vars + "." + key : ""];
  for (const candidate of candidates) {
    if (candidate && tags[candidate]) return tags[candidate];
  }
  return "";
}

function hasFinal(tags, spec) {
  return Boolean(pickTag(tags, spec.final, spec));
}

export function renderAll(tags, spec, includeExtras = false) {
  const parts = [];
  const keys = includeExtras && tags ? [...new Set([...spec.outputs, ...Object.keys(tags)])] : spec.outputs;
  for (const key of keys) {
    const value = tags && tags[key];
    if (value) parts.push("[" + key + "]\n" + value + "\n[/" + key + "]");
  }
  return parts.join("\n");
}

export function flattenVars(state, tasks) {
  const out = {};
  for (const role of ROLES) {
    const entry = tasks ? tasks[role] : null;
    if (entry && entry.enabled === false) continue;
    const spec = SPECS[role];
    const bag = state && state.vars ? state.vars[spec.vars] : null;
    if (!bag || typeof bag !== "object") continue;
    for (const [key, value] of Object.entries(bag)) {
      if (!value) continue;
      out[spec.vars + "." + key] = String(value);
    }
    const all = state.vars[spec.all] && state.vars[spec.all].All;
    if (all) {
      out[spec.vars + ".All"] = String(all);
      out[spec.all + ".All"] = String(all);
    }
  }
  return out;
}

export function substituteVars(text, vars) {
  return String(text || "").replace(/\{\{xbgetvar::([^}]+)\}\}/g, (raw, key) => {
    const name = String(key || "").trim();
    if (name.endsWith(".")) {
      const ns = name.slice(0, -1);
      const parts = [];
      const all = [];
      for (const [k, v] of Object.entries(vars || {})) {
        if (k === ns + ".All") { all.push(v); continue; }
        if (k.startsWith(ns + "主程序.")) { parts.push(k.slice((ns + "主程序.").length) + ": " + v); continue; }
        if (k.startsWith(ns + ".")) parts.push(k.slice(ns.length + 1) + ": " + v);
      }
      parts.push(...all);
      return parts.join("\n") || raw;
    }
    const value = vars ? vars[name] : "";
    return value === undefined ? raw : String(value);
  });
}

function substitute(text, ctx, vars) {
  const map = {
    "{{user}}": String((ctx && (ctx.name1 || ctx.userName)) || "用户"),
    "{{char}}": String((ctx && (ctx.name2 || ctx.charName)) || "角色"),
    "{{persona}}": String((ctx && (ctx.persona || ctx.userPersona)) || ""),
    "{{description}}": String((ctx && ctx.description) || ""),
    "{{personality}}": String((ctx && ctx.personality) || ""),
  };
  let out = String(text || "");
  for (const [token, value] of Object.entries(map)) out = out.split(token).join(value);
  return substituteVars(out, vars);
}

function buildMessages(ctx, entry, spec, info) {
  const messages = [];
  const scaffold = Array.isArray(entry.scaffold) ? entry.scaffold : [];
  const history = Array.isArray(info.history) ? info.history : [];
  const hasSpecial = Number.isInteger(entry.specialIndex);
  // scaffold 段落与原件一致：specialIndex 处插入历史段（specialRoleType），其余段落原样替换宏。
  for (const block of scaffold) {
    if (!block || typeof block.text !== "string") continue;
    const role = block.role === "assistant" ? "assistant" : block.role === "system" ? "system" : "user";
    messages.push({ role, text: substitute(block.text, ctx, info.vars) });
  }
  if (!messages.length) messages.push({ role: "user", text: substitute(DEFAULT_SCAFFOLD[entry.role] || "读取互动文本并按标签输出。", ctx, info.vars) });
  const roleMap = { assistant: "assistant", system: "system", user: "user" };
  const special = roleMap[entry.specialRoleType] || "system";
  const historyText = renderHistory(ctx, history, entry.historyDepth, entry.clean || CLEAN_FALLBACK, cleanText);
  let out = messages;
  if (hasSpecial) {
    const idx = Math.max(0, Math.min(out.length, entry.specialIndex));
    // specialIndex 指向 scaffold 原始位置；若位于末尾之后则夹到末尾。
    out = out.slice(0, idx).concat([{ role: special, text: historyText }], out.slice(idx));
  } else {
    const tail = history.slice(-12).map((m) => (m && m.is_user ? "【用户】" : "【角色】") + String((m && (m.mes ?? m.content)) || "")).join("\n");
    out = out.concat([{ role: "user", text: "<互动文本>\n" + tail + "\n</互动文本>" }]);
  }
  // 用户偏好段：enabled 且偏好正文非空才插入 before+text+after（insertAt 相对 scaffold 段），空正文不产生噪声段。
  const pref = entry.userPref;
  if (pref && pref.enabled === true) {
    const body = String(pref.text || "").trim();
    if (body) {
      const text = String(pref.before || "") + body + String(pref.after || "");
      const at = Math.max(0, Math.min(out.length, Number.isFinite(Number(pref.insertAt)) ? Number(pref.insertAt) : out.length));
      const prefRole = roleMap[pref.role] || "user";
      out = out.slice(0, at).concat([{ role: prefRole, text: substitute(text, ctx, info.vars) }], out.slice(at));
    }
  }
  return out;
}

function continuePrompt(spec, tags, entry) {
  return "上一轮输出缺少 [" + spec.final + "] 闭合标签，请补齐剩余部分，不要重复已完成内容。\n当前累计：\n" + renderAll(tags, spec).slice(-4000);
}

function trimFloors(floors) {
  const keys = Object.keys(floors || {}).map(Number).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (keys.length <= 400) return;
  for (const key of keys.slice(0, keys.length - 400)) delete floors[String(key)];
}

/** 从 entry 组装一次生成请求的附加字段（gen/api/model），保留 0 值。 */
function requestFields(entry) {
  const fields = {};
  if (entry.gen && typeof entry.gen === "object") {
    for (const [key, value] of Object.entries(entry.gen)) {
      if (value !== undefined && value !== null) fields[key] = value;
    }
  }
  if (entry.api && typeof entry.api === "object") {
    fields.api = { ...entry.api };
    for (const key of ["provider", "url", "model"]) {
      if (entry.api[key] !== undefined && entry.api[key] !== null) fields[key] = entry.api[key];
    }
  }
  return fields;
}

/** 把运行时请求对象映射为宿主参数（供 index.guardedGenerate / 测试调用）。 */
export function toHostRequest(req, defaults) {
  return mapHostRequest(req, defaults);
}

// ── 原生任务控制面（0.7.0 P0）：状态记录 / 防重入 / 取消 / 历史 ─────────────────────────
// 每次 runTask 都产生一条任务记录（按宿主上下文隔离，同一角色最多一个在途运行）：
//   { role, status:'idle'|'running'|'ok'|'error'|'cancelled', id, startedAt, endedAt, error, rounds, output:{text,tags}, history:[…] }
// 历史只保留最近 50 条（成功 / 失败 / 取消都记），清空历史不影响当前状态与最近一次成功输出。
const FALLBACK_CTX = {};
const taskBoards = new WeakMap();
const activeRuns = new WeakMap();
const latestRuns = new WeakMap();
const boardListeners = new WeakMap();
// 每次注册的稳定订阅 channel，以及按「聊天 + 预设」生成的任务板 token（不随 getContext() 新包装对象漂移）。
const boardChannels = new WeakMap();
const scopedTokens = new Map();
let runSeq = 0;

const ctxObject = (ctx) => (ctx && typeof ctx === "object" ? ctx : FALLBACK_CTX);

export function emptyTaskRecord(role) {
  return { role, status: "idle", id: null, startedAt: null, endedAt: null, error: null, rounds: 0, output: null, history: [] };
}

function boardOf(ctx) {
  const key = ctxObject(ctx);
  let board = taskBoards.get(key);
  if (!board) { board = new Map(); taskBoards.set(key, board); }
  return board;
}

function activeMapOf(ctx) {
  const key = ctxObject(ctx);
  let map = activeRuns.get(key);
  if (!map) { map = new Map(); activeRuns.set(key, map); }
  return map;
}

function latestMapOf(ctx) {
  const key = ctxObject(ctx);
  let map = latestRuns.get(key);
  if (!map) { map = new Map(); latestRuns.set(key, map); }
  return map;
}

function notifyBoard(ctx) {
  const key = ctxObject(ctx);
  const fns = new Set(boardListeners.get(key) || []);
  for (const channel of boardChannels.get(key) || []) for (const fn of boardListeners.get(channel) || []) fns.add(fn);
  for (const fn of fns) { try { fn(); } catch (e) {} }
}

function abortError() {
  const error = new Error("任务已取消");
  error.name = "AbortError";
  return error;
}

function raceAbort(promise, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortError()); return; }
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => { signal.removeEventListener("abort", onAbort); resolve(value); },
      (error) => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

/** 读取某角色的任务状态（浅拷贝；ctx 省略时取最近一次运行任务或注册运行时的上下文）。 */
export function getTaskStatus(role, ctx = lastTaskContext) {
  const board = taskBoards.get(ctxObject(ctx));
  const record = board && board.get(role);
  return clone(record || emptyTaskRecord(role));
}

/** 读取某角色的任务历史（旧 → 新）。 */
export function getTaskHistory(role, ctx = lastTaskContext) {
  const record = getTaskStatus(role, ctx);
  return Array.isArray(record.history) ? record.history : [];
}

/** 清空某角色的历史记录；当前状态与最近输出保留。 */
export function clearTaskHistory(role, ctx = lastTaskContext) {
  // ctx 可由 registerRuntime 传入注册时的稳定 boardKey；mock 宿主每次 getContext() 返回新对象时状态仍能对应。
  const target = ctxObject(ctx);
  const board = boardOf(target);
  const record = board.get(role) || emptyTaskRecord(role);
  if (!record.history || !record.history.length) return false;
  board.set(role, { ...record, history: [] });
  notifyBoard(target);
  return true;
}

/** 取消某角色在途的手动/自动任务；已结束或无在途任务返回 false。迟到结果会按 runId 丢弃。 */
export function cancelTask(role, ctx = lastTaskContext) {
  const target = ctxObject(ctx);
  const active = activeMapOf(target);
  const flight = active.get(role);
  if (!flight) return false;
  active.delete(role);
  try { flight.controller.abort(); } catch (e) {}
  return true;
}

export function listTaskStatuses(ctx = lastTaskContext) {
  return ROLES.map((role) => getTaskStatus(role, ctx));
}

/** 重置某上下文的全部任务状态（测试 / 重载用）。 */
export function resetTaskBoard(ctx = lastTaskContext) {
  const target = ctxObject(ctx);
  if (scopedTokens.size) resetAllTaskBoards();
  for (const flight of activeMapOf(target).values()) { try { flight.controller.abort(); } catch (e) {} }
  activeMapOf(target).clear();
  latestMapOf(target).clear();
  taskBoards.delete(target);
  notifyBoard(target);
}

/** 清空所有按聊天/预设作用域注册的任务板（测试/重载用）；只动本模块内存，不触碰持久化设置。 */
export function resetAllTaskBoards() {
  for (const target of new Set(scopedTokens.values())) {
    for (const flight of activeMapOf(target).values()) { try { flight.controller.abort(); } catch (e) {} }
    activeMapOf(target).clear();
    latestMapOf(target).clear();
    taskBoards.delete(target);
    boardChannels.delete(target);
  }
  scopedTokens.clear();
  lastTaskContext = FALLBACK_CTX;
}

let lastTaskContext = FALLBACK_CTX;

/** 手动编辑并保存最近输出：重新解析标签、更新运行时变量和任务板（不触发模型）。 */
export function saveOutput(ctx, presetName, tasks, role, text) {
  const spec = SPECS[role];
  if (!spec) return { ok: false, error: "未知的任务角色" };
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "输出内容为空，未保存" };
  const entry = tasks ? tasks[role] : null;
  if (!entry) return { ok: false, error: "当前预设没有该角色任务" };
  try {
    const raw = parseTagsWith(text, entry);
    const picked = {};
    for (const key of spec.outputs) { const value = pickTag(raw, key, spec); if (value) picked[key] = value; }
    if (entry.role === "archive" && Array.isArray(entry.outputWhitelist)) for (const key of entry.outputWhitelist) { if (picked[key]) continue; const value = pickTag(raw, key, spec); if (value) picked[key] = value; }
    if (!Object.keys(picked).length) return { ok: false, error: "没有找到可保存的标签（需要 [字段]…[/字段] 格式）" };
    const state = loadState(ctx, presetName);
    const now = Date.now();
    const history = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const prior = state.roles[role];
    const all = renderAll(picked, spec, true);
    state.roles[role] = { ...(prior || {}), lastFloor: prior?.lastFloor ?? history.length, signature: prior?.signature ?? signatureOf(history), at: now, tags: picked };
    state.vars[spec.vars] = { ...(state.vars[spec.vars] || {}), ...picked };
    state.vars[spec.all] = { All: all };
    if (role === "archive" && Array.isArray(entry.outputWhitelist)) {
      state.vars["NY-档案馆.__TagStatus"] = { staleTags: entry.outputWhitelist.filter((key) => !picked[key] && state.vars[spec.vars]?.[key]), protected: [], updatedAt: now };
    }
    const saved = saveState(ctx, presetName, state);
    return { ok: true, role, saved, output: { text: all, tags: picked }, at: now };
  } catch (error) { return { ok: false, error: String(error?.message || error) }; }
}

/** 将已保存的编辑结果写回任务板（仅在运行时当前上下文中调用）。 */
export function publishSavedOutput(ctx, role, result) {
  if (!result || result.ok !== true) return result;
  const target = ctxObject(ctx);
  const board = boardOf(target);
  const previous = board.get(role) || emptyTaskRecord(role);
  const now = result.at || Date.now();
  // 人工修订已提交完整槽位：最近结果恢复为已完成，运行历史仍保留原先的 partial 记录供追溯。
  board.set(role, { ...previous, role, status: "ok", error: null, partial: false, notice: null, endedAt: now, output: result.output });
  notifyBoard(target);
  return result;
}
export async function runTask(ctx, presetName, tasks, role, options = {}) {
  const spec = SPECS[role];
  if (!spec) return null;
  const entry = tasks ? tasks[role] : null;
  if (!entry) return null;
  if (options.auto === true) {
    if (!entry.enabled || entry.auto === false) return null;
  } else if (!entry.enabled && !entry.buttonEnabled && !options.force) return null;
  const generate = options.generate;
  if (typeof generate !== "function") return { role, floor: 0, skipped: "no-generator" };
  // registerRuntime 传入注册时的稳定 boardKey：mock/部分宿主的 getContext() 每次返回新包装对象。
  const target = options.boardKey && typeof options.boardKey === "object" ? options.boardKey : ctxObject(ctx);
  lastTaskContext = target;
  const active = activeMapOf(target);
  const existing = active.get(role);
  if (existing) return { role, runId: existing.runId, skipped: "running", status: "running" };
  const board = boardOf(target);
  const previous = board.get(role) || emptyTaskRecord(role);
  const priorHistory = Array.isArray(previous.history) ? previous.history : [];
  const runId = role + "-" + Date.now().toString(36) + "-" + (++runSeq);
  const controller = new AbortController();
  const external = options.signal;
  const onExternalAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", onExternalAbort, { once: true });
  }
  const signal = controller.signal;
  const startedAt = Date.now();
  const flight = { runId, controller, startedAt, role };
  active.set(role, flight);
  latestMapOf(target).set(role, runId);
  board.set(role, { ...previous, role, status: "running", id: runId, startedAt, endedAt: null, error: null, rounds: 0, history: priorHistory });
  notifyBoard(target);
  let rounds = 0;
  let lastPicked = null;
  try {
    if (signal.aborted) throw abortError();
    const history = Array.isArray(ctx && ctx.chat) ? ctx.chat : [];
    const floor = Number.isInteger(options.floor) ? options.floor : history.length;
    const state = loadState(ctx, presetName);
    const vars = flattenVars(state, tasks);
    const messages = buildMessages(ctx, entry, spec, { history, vars });
    const fields = requestFields(entry);
    const parse = (text) => parseTagsWith(text, entry);
    const normalize = (raw) => {
      const picked = {};
      for (const key of spec.outputs) {
        const value = pickTag(raw, key, spec);
        if (value) picked[key] = value;
      }
      // 档案馆输出白名单（原件 outputWhitelist）：额外保留同名标签（如 main_char/support_chars…）。
      if (entry.role === "archive" && Array.isArray(entry.outputWhitelist)) {
        for (const key of entry.outputWhitelist) {
          if (picked[key]) continue;
          const value = pickTag(raw, key, spec);
          if (value) picked[key] = value;
        }
      }
      return picked;
    };
    const callGenerate = async (request) => {
      if (signal.aborted) throw abortError();
      let pending;
      try { pending = generate({ ...request, signal }); } catch (error) { throw error; }
      const value = await raceAbort(pending, signal);
      if (signal.aborted) throw abortError();
      return value;
    };
    const firstRaw = await callGenerate({ role, floor, name: entry.name, preset: String(presetName || ""), round: 1, messages, ...fields });
    if (firstRaw == null) throw new Error("生成器返回空响应");
    let answer = String(firstRaw);
    if (!answer.trim()) throw new Error("生成器返回空响应");
    rounds = 1;
    let tags = normalize(parse(answer));
    lastPicked = normalize(tags);
    const maxRounds = Math.max(1, Math.min(5, Number(entry.maxRounds) || 1));
    while (rounds < maxRounds && !hasFinal(tags, spec)) {
      if (signal.aborted) throw abortError();
      const next = messages.concat([
        { role: "assistant", text: answer },
        { role: "user", text: continuePrompt(spec, tags, entry) },
      ]);
      const moreRaw = await callGenerate({ role, floor, name: entry.name, preset: String(presetName || ""), round: rounds + 1, messages: next, ...fields });
      if (signal.aborted) throw abortError();
      if (moreRaw == null) break;
      const more = String(moreRaw);
      if (!more.trim()) break;
      answer = answer + "\n" + more;
      tags = normalize(mergeTags(tags, parse(more)));
      lastPicked = normalize(tags);
      rounds += 1;
    }
    if (signal.aborted) throw abortError();
    const picked = lastPicked || normalize(tags);
    // 成功必须有非空输出；若只拿到部分字段（例如 Sogon 未到最终「关系进展」），保存已有字段并明确标 partial。
    if (!Object.keys(picked).length) throw new Error("生成结果不包含可解析的 Ny 输出字段");
    const partial = !hasFinal(picked, spec);
    const now = Number.isFinite(options.now) ? options.now : Date.now();
    const signature = signatureOf(history);
    const all = renderAll(picked, spec, true);
    state.roles[role] = { lastFloor: floor, signature, at: now, tags: picked };
    state.floors[role] = state.floors[role] || {};
    state.floors[role][String(floor)] = { tags: picked, signature, at: now };
    trimFloors(state.floors[role]);
    if (entry.role === "archive" && Array.isArray(entry.outputWhitelist)) {
      const whitelist = entry.outputWhitelist;
      const staleTags = whitelist.filter((key) => !picked[key] && state.vars[spec.vars]?.[key]);
      state.vars["NY-档案馆.__TagStatus"] = { staleTags, protected: [], updatedAt: now };
    }
    state.vars[spec.vars] = { ...(state.vars[spec.vars] || {}), ...picked };
    state.vars[spec.all] = { All: all };
    const saved = saveState(ctx, presetName, state);
    const endedAt = Date.now();
    // 只有仍是该角色最新一次运行的结果才允许写回任务板；被取消/被新运行取代的迟到结果直接丢弃。
    if (latestMapOf(target).get(role) === runId) {
      const entryRecord = { id: runId, status: "ok", partial, startedAt, endedAt, error: null, rounds, floor, preset: String(presetName || ""), output: { text: all, tags: picked } };
      board.set(role, { role, status: "ok", id: runId, startedAt, endedAt, error: null, rounds, partial, output: { text: all, tags: picked }, history: [...priorHistory, entryRecord].slice(-50) });
      notifyBoard(target);
    }
    return { role, floor, rounds, tags: picked, all, saved, runId, status: "ok", partial, ...(partial ? { notice: "分析未完全完成至[" + spec.final + "]，已保存当前结果" } : {}) };
  } catch (error) {
    const cancelled = signal.aborted || (error && error.name === "AbortError");
    const endedAt = Date.now();
    const message = cancelled ? "已取消" : String((error && error.message) || error || "任务失败");
    if (latestMapOf(target).get(role) === runId) {
      const entryRecord = { id: runId, status: cancelled ? "cancelled" : "error", startedAt, endedAt, error: cancelled ? null : message, rounds, floor: Number.isInteger(options.floor) ? options.floor : (ctx && ctx.chat ? ctx.chat.length : 0), preset: String(presetName || ""), output: null };
      board.set(role, { role, status: cancelled ? "cancelled" : "error", id: runId, startedAt, endedAt, error: cancelled ? null : message, rounds, output: lastPicked ? { text: renderAll(lastPicked, spec), tags: lastPicked } : previous.output || null, history: [...priorHistory, entryRecord].slice(-50) });
      notifyBoard(target);
    }
    return { role, runId, status: cancelled ? "cancelled" : "error", cancelled, error: cancelled ? undefined : message, rounds };
  } finally {
    if (external) { try { external.removeEventListener("abort", onExternalAbort); } catch (e) {} }
    if (active.get(role) && active.get(role).runId === runId) active.delete(role);
  }
}

function scanHistory(history) {
  const out = {};
  for (const message of Array.isArray(history) ? history.slice(-40) : []) {
    if (!message || message.is_user || message.is_system || typeof message.mes !== "string") continue;
    const text = message.mes.slice(-32000);
    for (const key of SLOT_KEYS) {
      const short = key.split(".").slice(1).join(".");
      for (const tag of new Set([key, short])) {
        const open = "[" + tag + "]";
        const close = "[/" + tag + "]";
        const end = text.lastIndexOf(close);
        if (end < 0) continue;
        const start = text.lastIndexOf(open, end);
        if (start < 0) continue;
        out[key] = text.slice(start + open.length, end).trim().slice(0, 1800);
      }
    }
  }
  return out;
}

export function readRuntime(ctx, presetName, tasks) {
  const state = loadState(ctx, presetName);
  const fallback = scanHistory(ctx && ctx.chat);
  const slots = SLOT_KEYS.map((key) => {
    const role = key.split(".")[0].toLowerCase();
    const field = key.split(".").slice(1).join(".");
    const entry = tasks ? tasks[role] : null;
    if (entry && entry.enabled === false) return "";
    const bag = state.vars[SPECS[role].vars] || {};
    const value = bag[field];
    return String((value || fallback[key] || "")).trim();
  });
  const archiveBag = state.vars[SPECS.archive.vars] || {};
  return {
    slots,
    slotsByName: Object.fromEntries(SLOT_KEYS.map((key, index) => [key, slots[index]])),
    archive: renderAll(archiveBag, SPECS.archive),
    vars: flattenVars(state, tasks),
    state,
  };
}

export function registerRuntime(getContext, options = {}) {
  const handlers = [];
  const subscriptions = new Set();
  let disposed = false;
  const profile = typeof options.profile === "function" ? options.profile : () => options.tasks || null;
  const generate = options.generate;
  const nameFor = (ctx) => String((options.name && options.name(ctx)) || resolveManager(null, ctx)?.getSelectedPresetName?.() || "");
  const passesGuard = (name, ctx) => {
    const guard = options.guard === undefined ? /ny/i : options.guard;
    if (guard instanceof RegExp) return guard.test(name);
    if (typeof guard === "function") return !!guard(name, ctx);
    return true;
  };
  // 每次注册有独立的稳定订阅 channel；状态/历史按当前「聊天 + 预设」作用域 token 隔离。
  const channel = {};
  const myTokens = new Set();
  let activeBoardKey = null;
  const tokenFor = (ctxValue, presetNameValue) => {
    const chatId = ctxValue && typeof ctxValue === "object" ? (ctxValue.chatId ?? ctxValue.getCurrentChatId?.() ?? ctxValue.chatId) : undefined;
    const scope = String(chatId == null ? "chat" : chatId) + "::" + String(presetNameValue || "");
    let token = scopedTokens.get(scope);
    if (!token) { token = {}; scopedTokens.set(scope, token); }
    let channels = boardChannels.get(token);
    if (!channels) { channels = new Set(); boardChannels.set(token, channels); }
    channels.add(channel);
    myTokens.add(token);
    return token;
  };
  const resolveActive = () => {
    const value = getContext();
    let name = "";
    try { name = nameFor(value); } catch (e) {}
    const key = tokenFor(value, name);
    const changed = activeBoardKey !== key;
    activeBoardKey = key;
    lastTaskContext = key;
    if (changed) notifyBoard(key);
    return { ctx: value, name, key };
  };
  const ctx = getContext();
  activeBoardKey = tokenFor(ctx, nameFor(ctx));
  lastTaskContext = activeBoardKey;
  const run = async (info) => {
    if (disposed) return [];
    const current = resolveActive();
    const ctx = current.ctx;
    const tasks = profile(ctx);
    if (!tasks) return [];
    const name = current.name;
    if (!passesGuard(name, ctx)) return [];
    const state = loadState(ctx, name);
    const history = Array.isArray(ctx && ctx.chat) ? ctx.chat : [];
    const last = history[history.length - 1];
    const role = last && last.is_user ? "user" : "assistant";
    const signature = signatureOf(history);
    const record = state.roles;
    const regenerate = ROLES.some((key) => record[key] && record[key].lastFloor === history.length && record[key].signature !== signature);
    const dueList = planRuns(state, tasks, { floor: history.length, role, kind: info && info.kind ? info.kind : "message", regenerate });
    const results = [];
    for (const key of dueList) {
      const outcome = await runTask(ctx, name, tasks, key, { generate, floor: history.length, auto: true, boardKey: current.key });
      if (outcome) results.push(outcome);
    }
    return results;
  };
  // 手动运行：绕过间隔与启用开关（force），但仍保持同角色防重入、取消与历史记录。
  const runManual = async (role) => {
    if (disposed) return { role, skipped: "disposed" };
    const current = resolveActive();
    const ctx = current.ctx;
    const tasks = profile(ctx);
    if (!tasks) return { role, skipped: "no-profile" };
    const entry = tasks[role];
    if (!entry || !(entry.hasMain || entry.hasButton)) return { role, skipped: "no-task" };
    const name = current.name;
    if (!passesGuard(name, ctx)) return { role, skipped: "guard" };
    const history = Array.isArray(ctx && ctx.chat) ? ctx.chat : [];
    return runTask(ctx, name, tasks, role, { generate, floor: history.length, force: true, auto: false, boardKey: current.key });
  };
  const subscribe = (fn) => {
    if (typeof fn !== "function") return () => {};
    let set = boardListeners.get(channel);
    if (!set) { set = new Set(); boardListeners.set(channel, set); }
    set.add(fn);
    subscriptions.add(channel);
    return () => { set.delete(fn); };
  };
  const bus = ctx && ctx.eventSource;
  const types = (ctx && ctx.eventTypes) || {};
  const bind = (eventName, kind) => {
    if (!eventName || !bus || typeof bus.on !== "function") return;
    const handler = () => { run({ kind }).catch(() => {}); };
    bus.on(eventName, handler);
    handlers.push({ eventName, handler });
  };
  bind(types.MESSAGE_RECEIVED, "message");
  bind(types.MESSAGE_SENT, "message");
  bind(types.GENERATION_ENDED, "message");
  bind(types.CHAT_CHANGED, "chat_changed");
  return {
    run,
    async tick(info) { return run(info || {}); },
    runManual,
    cancel(role) { return cancelTask(role, resolveActive().key); },
    saveOutput(role, text) {
      if (disposed) return { ok: false, error: "任务运行时已释放" };
      const current = resolveActive();
      let tasks = null; try { tasks = profile(current.ctx); } catch (error) {}
      const result = saveOutput(current.ctx, current.name, tasks, role, text);
      if (result.ok) {
        // 当前作用域的引用由 resolveActive 得到，可安全通知对应 channel。
        const token = current.key;
        publishSavedOutput(token, role, result);
      }
      return result;
    },
    status(role) { return getTaskStatus(role, resolveActive().key); },
    history(role) { return getTaskHistory(role, resolveActive().key); },
    clearHistory(role) { return clearTaskHistory(role, resolveActive().key); },
    statuses() { const key = resolveActive().key; return ROLES.map((role) => getTaskStatus(role, key)); },
    available() {
      try {
        const tasks = profile(getContext());
        if (!tasks) return [];
        return ROLES.filter((role) => { const entry = tasks[role]; return !!(entry && (entry.hasMain || entry.hasButton)); });
      } catch (error) { return []; }
    },
    subscribe,
    dispose() {
      disposed = true;
      for (const token of myTokens) {
        for (const role of ROLES) { try { cancelTask(role, token); } catch (error) {} }
        const channels = boardChannels.get(token);
        if (channels) channels.delete(channel);
      }
      for (const item of handlers) {
        try { bus && typeof bus.removeListener === "function" ? bus.removeListener(item.eventName, item.handler) : null; } catch (error) {}
      }
      handlers.length = 0;
      for (const key of subscriptions) {
        const set = boardListeners.get(key);
        if (set) { for (const fn of [...set]) set.delete(fn); }
      }
      subscriptions.clear();
    },
  };
}
