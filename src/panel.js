// Ny Preset · AP 式面板（挂载于 ST 的 #left-nav-panel 抽屉，覆盖其内容；抽屉缺失时退化为 body 居中安全层）
// 由 index.js 调用 createPanel().open()；除 DOM 外不直接依赖 SillyTavern。
import { optionGroups, applyChoicePreset, bounds, changeRange, parsePreset, detectModel, makeHelperScript, attachHelperScripts, applyLength, samplingOf } from "./model.js";
import { tasks, compilePreset, compileRules, defaults } from "./options.js";
import { slots, convert, extract } from "./context.js";
import { archive, weave } from "./memory.js";
import { activate, announce, loadLibrary, resolveManager, saveLibrary, st, undoActivate } from "./host.js";
import { compileTasks, applyTasks, readRuntime } from "./runtime.js";
import * as loomNs from "./loom.js";
import { META_POSITIONS, SAMPLING_KEYS, SAMPLING_LABELS, mergeTuning, parseCustomParams, stringifyCustomParams } from "./tuning.js";
import { getOriginalEngineState, inspectOriginalEngine } from "./legacy-engine.js";

const bundled = ["Ny-Gemini-1.4.5_SogonSigon_1.json", "Ny-Claude-1.6.8_SogonSigon.json"];
const labels = { none: "不设置", approx: "约等于", atLeast: "不小于", atMost: "不大于" };
const APOS = String.fromCharCode(39), QUOT = String.fromCharCode(34);
const esc = (v) => String(v).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])).replaceAll(QUOT, "&quot;").replaceAll(APOS, "&#39;");
const $ = (sel, root = document) => (root || document).querySelector(sel);
const TASK_ROLES = ["sigon", "sogon", "archive"];
const DRAWER_ID = "left-nav-panel";
export const PANEL_TABS = ["presets", "config", "tasks", "memory", "loom", "rules", "debug"];
const modelLabel = (m) => ({ gemini: "Gemini", claude: "Claude", custom: "自定义" }[m] || m || "未识别");
const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const icons = {
  layers: svg(`<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>`),
  package: svg(`<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>`),
  sliders: svg(`<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>`),
  tasks: svg(`<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>`),
  memory: svg(`<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M12 5v13"/>`),
  loom: svg(`<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>`),
  pen: svg(`<path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.855z"/>`),
  bug: svg(`<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M6 13H2"/><path d="M22 13h-4"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M17.47 9c1.93-.2 3.53-1.9 3.53-4"/><path d="M6.53 17C4.6 17.2 3 18.9 3 21"/><path d="M17.47 17c1.93.2 3.53 1.9 3.53 4"/>`),
  close: svg(`<path d="M18 6 6 18"/><path d="m6 6 12 12"/>`),
};
const tabsDef = [
  { id: "presets", label: "预设", icon: icons.package },
  { id: "config", label: "配置", icon: icons.sliders },
  { id: "tasks", label: "任务", icon: icons.tasks },
  { id: "memory", label: "记忆", icon: icons.memory },
  { id: "loom", label: "织机", icon: icons.loom },
  { id: "rules", label: "去八股", icon: icons.pen },
  { id: "debug", label: "调试", icon: icons.bug },
];
const panes = {
  presets: `<section class="ny-card"><h3>预设库</h3><div class="ny-toolbar"><button type="button" id="ny-built" class="ny-btn">添加内置双预设</button><label class="ny-btn ny-action">导入 Ny JSON<input id="ny-preset-file" type="file" accept="application/json,.json" hidden></label></div><p class="ny-note">Gemini 1.4.5 与 Claude 1.6.8 各存一份；点选后在「配置 / 任务 / 记忆 / 织机 / 去八股」调整草稿，再应用。</p><div id="ny-presets" class="ny-presets"></div></section>`,
  config: `<div id="ny-options"></div><div id="ny-tuning"></div>`,
  tasks: `<div id="ny-tasks-pane"></div>`,
  memory: `<div id="ny-memory-pane"></div>`,
  loom: `<div id="ny-loom-pane"></div><section class="ny-card"><h3>附件 · 按预设勾选</h3><div class="ny-toolbar"><button type="button" id="ny-loom" class="ny-btn">添加语境织机 1.3</button><label class="ny-btn ny-action">导入语境织机 / 助手脚本<input id="ny-script-file" type="file" accept="application/json,.json" hidden></label></div><div id="ny-scripts"></div><p class="ny-note">附件只作为可选数据写入所选预设的 <code>extensions.tavern_helper.scripts</code>（默认禁用），运行时不依赖酒馆助手。</p></section><section class="ny-card" id="ny-loom-fallback-card"><h3>语境织机 · 本地回退</h3><label class="ny-field"><input type="checkbox" id="ny-loom-local">启用本插件自带的本地三级摘要（不依赖酒馆助手）</label><p class="ny-note">勾选后按段落生成一级摘要、按块生成二 / 三级摘要，覆盖不足时保留原文。摘要由本插件运行时维护，应用后下一轮生成生效。</p></section>`,
  rules: `<div id="ny-rules-pane"></div>`,
  debug: `<div id="ny-debug-pane"></div>`,
};

/** 面板任务视图：原件 tasks() 逐项经 compileTasks(overrides) 对应到角色/kind 与勾选态；不改任何输入。 */
export function taskRows(item) {
  const list = tasks(item?.preset);
  const compiled = compileTasks(item?.preset, item?.tasks && typeof item.tasks === "object" ? item.tasks : {});
  const index = new Map();
  for (const role of TASK_ROLES) {
    const entry = compiled?.[role]; if (!entry) continue;
    if (entry.id) index.set(String(entry.id), { role, kind: "main", entry });
    if (entry.buttonId) index.set(String(entry.buttonId), { role, kind: "button", entry });
  }
  return list.map((task, i) => {
    const hit = index.get(String(task.id ?? ""));
    if (!hit) return { index: i, id: String(task.id ?? ""), name: task.name, managed: false, checked: task.disabled !== true };
    return { index: i, id: String(task.id ?? ""), name: task.name, managed: true, role: hit.role, kind: hit.kind, interval: hit.entry.interval, checked: hit.kind === "main" ? hit.entry.enabled === true : hit.entry.buttonEnabled === true };
  });
}
/** 勾选任务只写 item.tasks 覆盖，原件 prompt_order 的 scheduledTasks 一字不动。 */
export function setTaskOverride(item, role, kind, checked) {
  if (!item || typeof item !== "object" || !TASK_ROLES.includes(role) || (kind !== "main" && kind !== "button")) throw Error("该任务未接入本插件运行时");
  item.tasks ??= {};
  const slot = (item.tasks[role] ??= {});
  slot[kind === "main" ? "enabled" : "buttonEnabled"] = !!checked;
  return item;
}
/** 应用成功后合并 applied 记录：保留 commit 写入的 at，仅用当前 profile 更新预算/模式。 */
export function mergeApplied(lib, name, profile, now = new Date().toISOString()) {
  const cur = (lib.applied ??= {})[name];
  lib.applied[name] = { ...(cur || {}), ...profile, at: cur?.at ?? now };
  return lib.applied[name];
}

/** 打开 ST 原生左侧抽屉（AP 1.13.0 同法）：只点击该抽屉自己的 .drawer-toggle，由宿主维护 openDrawer/closedDrawer、图标与 aria；不抢跑改宿主 class。 */
export function openDrawer(drawer = document.getElementById(DRAWER_ID)) {
  if (!drawer) return false;
  if (drawer.classList.contains("openDrawer")) return true;
  const toggle = drawer.parentElement?.querySelector(":scope > .drawer-toggle");
  try { toggle?.click?.(); } catch (e) { console.error("[Ny Preset] drawer toggle", e); }
  return drawer.classList.contains("openDrawer");
}

// ── 0.7.0 面板能力：诊断、预设管理、本地档案召回（纯函数可单测） ─────────────────
const RING_MAX = 100;
const safeText = (err) => String((err && err.stack) || (err && err.message) || err || "未知错误").slice(0, 600);
/** 进程内诊断环形缓冲：最近一次请求组装 / 最近 100 条事件 / 最近 100 条错误。不落盘、不含完整消息正文。 */
export const diag = {
  lastRequest: null, events: [], errors: [], listeners: new Set(),
  reset() { this.lastRequest = null; this.events = []; this.errors = []; this.emit(); },
  subscribe(fn) { if (typeof fn !== "function") return () => {}; this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit() { for (const fn of [...this.listeners]) { try { fn(); } catch {} } },
  event(type, detail = "", level = "info") { this.events.push({ at: Date.now(), type: String(type), detail: String(detail), level }); if (this.events.length > RING_MAX) this.events.splice(0, this.events.length - RING_MAX); this.emit(); },
  error(scope, err) { const text = safeText(err); this.errors.push({ at: Date.now(), scope: String(scope), text }); if (this.errors.length > RING_MAX) this.errors.splice(0, this.errors.length - RING_MAX); this.events.push({ at: Date.now(), type: "错误", detail: String(scope) + "：" + text.split("\n")[0], level: "error" }); if (this.events.length > RING_MAX) this.events.splice(0, this.events.length - RING_MAX); this.emit(); },
  request(request, meta = {}) { const summary = summarizeRequest(request, meta); this.lastRequest = summary; if (summary) this.event("请求", (summary.preset || "未知预设") + " · " + summary.kind + " · " + summary.messages.length + " 段 · " + summary.totalChars + " 字"); return summary; },
};
const PREVIEW_CHARS = 80;
const roleOfMessage = (m) => String((m && m.role) || (m && m.is_user ? "user" : m && m.is_system ? "system" : "?"));
const contentText = (value) => typeof value === "string" ? value : Array.isArray(value) ? value.map((p) => typeof p === "string" ? p : String((p && p.text) || "")).join("") : value == null ? "" : JSON.stringify(value);
/** 最近一次请求组装摘要：逐段角色 / 长度 / 前 80 字；不保留完整正文。 */
export function summarizeRequest(request, meta = {}) {
  if (!request || typeof request !== "object" || Array.isArray(request)) return null;
  let raw = [];
  let kind = "对象";
  if (Array.isArray(request.messages)) { kind = "messages"; raw = request.messages.map((m, i) => ({ index: i, role: roleOfMessage(m), name: String((m && m.name) || ""), text: contentText(m && m.content) })); }
  else if (Array.isArray(request.prompts)) { kind = "prompts"; raw = request.prompts.filter((p) => p && typeof p.content === "string").map((p, i) => ({ index: i, role: String(p.role || "?"), name: String(p.name || p.identifier || ""), text: p.content })); }
  else if (typeof request.prompt === "string") { kind = "prompt"; raw = [{ index: 0, role: "prompt", name: "", text: request.prompt }]; }
  const messages = raw.map((m) => ({ index: m.index, role: m.role, name: m.name, length: m.text.length, preview: Array.from(m.text).slice(0, PREVIEW_CHARS).join("") }));
  const params = {};
  for (const key of ["temperature", "top_p", "topP", "top_k", "topK", "maxTokens", "max_tokens", "presencePenalty", "frequencyPenalty", "repetitionPenalty", "stream", "model"]) if (request[key] !== undefined && typeof request[key] !== "object") params[key] = request[key];
  const tuning = meta.tuning && typeof meta.tuning === "object" ? meta.tuning : null;
  return { at: Date.now(), preset: String(meta.preset || ""), kind, totalChars: raw.reduce((n, m) => n + m.text.length, 0), messages, params, traced: tuning ? { sampling: Object.keys(tuning.sampling || {}), customParams: (tuning.customParams || []).map((p) => p.key), meta: tuning.meta?.enabled === true, history: tuning.history?.enabled === true, cache: tuning.cache?.enabled === true, twinTail: Object.keys(tuning.twinTail || {}).filter((k) => tuning.twinTail[k] === true) } : null };
}
/** 内置原件保护：内置双预设只读；导入 / 复制出的自建预设才可改名、删除。 */
export function isBuiltinPreset(item) { return item?.origin !== "custom" && bundled.includes(String(item?.filename || "")); }
const plainName = (name) => String(name ?? "").trim().replace(/\.json$/i, "").trim();
/** 复制为自建：深拷贝预设与草稿设置，使用新 id、origin=custom、filename=""（不参与内置同步，原件逐字不动）。 */
export function duplicatePreset(lib, id, stamp = Date.now()) {
  const list = lib?.presets; const src = Array.isArray(list) ? list.find((p) => p.id === id) : null;
  if (!src) throw Error("请先选择要复制的预设");
  const base = plainName(src.name) + " 副本";
  const taken = new Set(list.map((p) => plainName(p.name).toLowerCase()));
  let name = base, n = 2; while (taken.has(name.toLowerCase())) name = base + " " + (n++);
  let copy; try { copy = structuredClone(src); } catch { copy = JSON.parse(JSON.stringify(src)); }
  copy.id = String(src.model || "custom") + ":" + name + ":" + stamp.toString(36);
  let salt = 1; while (list.some((p) => p.id === copy.id)) copy.id = String(src.model || "custom") + ":" + name + ":" + (stamp + salt++).toString(36);
  copy.name = name; copy.origin = "custom"; copy.filename = ""; copy.attachments = Array.isArray(src.attachments) ? [...src.attachments] : [];
  list.push(copy); lib.selectedId = copy.id; return copy;
}
/** 重命名自建预设（仅改库内草稿显示名，id 不变；不触碰外部原件与宿主副本）。 */
export function renamePreset(lib, id, newName) {
  const item = lib?.presets?.find((p) => p.id === id); if (!item) throw Error("请先选择要重命名的预设");
  if (isBuiltinPreset(item)) throw Error("内置预设保留原件，请先复制为自建预设再重命名");
  const name = plainName(newName); if (!name) throw Error("预设名称不能为空"); if (name.length > 80) throw Error("预设名称最多 80 个字符");
  if (lib.presets.some((p) => p.id !== id && plainName(p.name).toLowerCase() === name.toLowerCase())) throw Error("已存在同名预设，请换一个名称");
  const old = item.name; item.name = name; item.origin = "custom"; return { item, old, name };
}
/** 删除自建预设：只从本插件库移除，并清理该预设下的本地档案条目；内置原件与宿主副本保持不动。 */
export function deletePreset(lib, id) {
  const list = lib?.presets; const idx = Array.isArray(list) ? list.findIndex((p) => p.id === id) : -1;
  if (idx < 0) throw Error("预设不存在或已删除");
  const item = list[idx]; if (isBuiltinPreset(item)) throw Error("内置预设保留原件；可导出或复制为自建预设后删除副本");
  const name = "Ny · " + plainName(item.name);
  list.splice(idx, 1);
  if (lib.selectedId === id) lib.selectedId = list[0]?.id || null;
  for (const field of ["archive", "archiveSeen"]) {
    const bucket = lib[field];
    if (bucket && typeof bucket === "object") for (const key of Object.keys(bucket)) if (key.startsWith(name + "::")) delete bucket[key];
  }
  return item;
}
const safeFileName = (text) => String(text || "ny-preset").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 120);
/** 当前合成预设（与「应用到酒馆」同一合成路径）→ 可下载 JSON 文本。 */
export function serializePreset(item, scripts = [], compose = null) {
  if (!item || !item.preset) throw Error("请先选择要导出的预设");
  let body;
  if (typeof compose === "function") body = compose(item, scripts);
  else { body = scripts.length ? attachHelperScripts(item.preset, scripts) : structuredClone(item.preset); body = compilePreset(body, item); if (item.tasks && typeof item.tasks === "object" && Object.keys(item.tasks).length) body = applyTasks(body, item.tasks); if (item.localMode) convert(body); }
  if (!body || !Array.isArray(body.prompts)) throw Error("合成结果无效：缺少 prompts");
  return { filename: safeFileName("Ny · " + plainName(item.name)) + ".json", text: JSON.stringify(body, null, 2), body };
}
/** 归档任务标签分包：从运行时 vars 读取 archive 三个字段；不可用时返回空。 */
export function archiveBagOf(vars) { const bag = vars && typeof vars === "object" ? vars["NY-档案馆主程序"] : null; return bag && typeof bag === "object" ? bag : {}; }
/** 拼装某个「预设::聊天」的本地档案条目（最新在前）。 */
export function archiveEntries(lib, presetNameValue, chatKeyValue) {
  const store = lib?.archive && typeof lib.archive === "object" ? lib.archive : {};
  const key = String(presetNameValue || "") + "::" + String(chatKeyValue || "local");
  const list = Array.isArray(store[key]) ? store[key] : [];
  return list.filter((e) => e && typeof e === "object" && typeof e.text === "string" && e.text.trim());
}
export const archiveKey = (presetNameValue, chatKeyValue) => String(presetNameValue || "") + "::" + String(chatKeyValue || "local");
export function chatKeyOf(ctx) { const id = ctx?.chatId ?? ctx?.getCurrentChatId?.(); return id == null || id === "" ? "local" : String(id); }
/** 简单分词：英文/数字词（≥3）+ 连续汉字二元组；用于本地档案关键词召回。 */
export function recallTerms(text) {
  const s = String(text || "").toLowerCase(); const out = new Set();
  for (const m of s.matchAll(/[a-z0-9_]{3,}/g)) out.add(m[0]);
  const cjk = s.match(/[\u3400-\u9fff]{2,}/g) || [];
  for (const run of cjk) { const chars = Array.from(run); for (let i = 0; i + 1 < chars.length; i++) out.add(chars[i] + chars[i + 1]); }
  return out;
}
/** 从本地档案条目召回：按关键词命中数降序、同分取较新；预算按字符截断。纯函数。 */
export function recallArchive(entries = [], query = "", budget = 800, mode = "atMost") {
  if (mode === "none") return [];
  const limit = Number(budget); if (!Number.isFinite(limit) || limit <= 0) return [];
  const q = recallTerms(query);
  const scored = entries.map((e, i) => { const hay = recallTerms(e.text + " " + (Array.isArray(e.tags) ? e.tags.join(" ") : "")); let score = 0; for (const t of q) if (hay.has(t)) score++; return { e, i, score }; });
  scored.sort((a, b) => b.score - a.score || b.e.at - a.e.at || a.i - b.i);
  const picked = q.size ? scored.filter((x) => x.score > 0) : [];
  const chosen = (picked.length ? picked : [...scored].sort((a, b) => b.e.at - a.e.at || a.i - b.i)).slice(0, 3);
  const lines = []; let left = Math.floor(limit);
  for (const { e } of chosen) { if (left <= 0) break; const chars = Array.from(String(e.text).replace(/\s+/g, " ").trim()); if (!chars.length) continue; const take = Math.min(chars.length, left); let body = chars.slice(0, take).join(""); if (take < chars.length) body = body.slice(0, Math.max(0, take - 1)) + "…"; lines.push(body); left -= Array.from(body).length + 1; if (lines.length >= 3) break; }
  return lines;
}
/** 真正注入前的块文本：纯函数，无条目返回空串。 */
export const ARCHIVE_MARK = "【Ny 档案馆 · 本地档案摘录】";
export function archiveRecallText(entries, query, budget, mode) { const lines = recallArchive(entries, query, budget, mode); if (!lines.length) return ""; return ARCHIVE_MARK + "\n" + lines.map((t, i) => "档案 " + (i + 1) + "：" + t).join("\n"); }
/** 自定义参数值：数字 / true / false / null / JSON 对象数组自动转类型，其余保留字符串。 */
export function typedParamValue(raw) {
  const s = String(raw ?? "").trim(); if (!s) return "";
  if (s === "true") return true; if (s === "false") return false; if (s === "null") return null;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s)) { const n = Number(s); if (Number.isFinite(n)) return n; }
  if ((s.startsWith("{") && s.endsWith("}")) || (s.startsWith("[") && s.endsWith("]"))) { try { return JSON.parse(s); } catch { return String(raw ?? ""); } }
  return String(raw ?? "");
}
const RESERVED_PARAMS = new Set(["messages", "prompts", "prompt", "extensions", "nyCache", "__proto__", "constructor", "prototype"]);
/** 自定义参数落到请求顶层：只写非保留键；结构字段（messages/prompts/prompt/extensions）永不覆盖。 */
export function applyCustomParams(request, list) {
  if (!request || typeof request !== "object" || Array.isArray(request) || !Array.isArray(list)) return request;
  for (const entry of list) { const key = String(entry?.key ?? "").trim(); if (!key || RESERVED_PARAMS.has(key)) continue; const value = typedParamValue(entry?.value); Object.defineProperty(request, key, { value, enumerable: true, configurable: true, writable: true }); }
  return request;
}

/** 去八股内置规则模板：每行「原词=>替换词」，替换词为空即删除。 */
export const RULE_TEMPLATES = [
  { id: "cliche", label: "去 AI 套话连接词", text: ["总的来说，=>","总而言之，=>","综上所述，=>","需要注意的是，=>","值得注意的是，=>","不难看出，=>","显而易见，=>"].join("\n") },
  { id: "aid", label: "去 AI 自我指涉", text: ["作为一个AI语言模型，=>","作为一个 AI 语言模型，=>","作为AI助手，=>","作为人工智能助手，=>","让我来为你=>"].join("\n") },
  { id: "repeat", label: "精简重复与堆砌修饰", text: ["非常非常=>非常","十分非常=>非常","缓缓地慢慢=>慢慢","嘴角勾起一抹=>嘴角露出","眼中闪过一丝=>眼中露出"].join("\n") },
  { id: "summary", label: "去掉复读式结尾", text: ["希望这对你有所帮助。=>","希望以上内容对你有所帮助。=>","如果你还有其他问题，请随时告诉我。=>","如果你还有其他问题，欢迎随时提问。=>"].join("\n") },
];

export function createPanel({ onApply, onImportPreset, onImportScript, getLibrary, persist, announce, compose = null, tasksOf = null, baseUrl = null, version = "0.6.0", controller = null, onRuntimeChange = null, nativeLoom = null }) {
  const asset = (path) => baseUrl ? new URL(path, baseUrl) : new URL(path, import.meta.url);
  let state = { library: getLibrary(), current: null, selections: {}, tab: "presets" };
  let root = null, layer = null, drawerObserver = null, lastFocus = null;
  let taskUnsub = null, diagUnsub = null, taskUnsubController = null, taskRenderQueued = false;

  function ensureLibrary() {
    if (!state.library || typeof state.library !== "object") state.library = { presets: [], selectedId: null, scripts: [], appliedPresetName: null };
    if (!Array.isArray(state.library.presets)) state.library.presets = [];
    if (!Array.isArray(state.library.scripts)) state.library.scripts = [];
    return state.library;
  }
  function persistNow() { persist(state.library); }
  function selectedItem() { ensureLibrary(); return state.current || state.library.presets.find(e => e.id === state.library.selectedId) || state.library.presets[0] || null; }
  const presetName = item => "Ny · " + item.name.replace(/.json$/i, "");
  // 0.8.0：默认原版路线。原版引擎/原脚本负责任务、变量与织机界面，Ny 面板只保留预设、原件参数与应用；
  // 旧的自写任务控制台/仿制织机/槽位提示词注入仅显式 engine:"legacy" 的旧库可用，绝不在原版路线并行挂载。
  const originalRoute = () => state.library?.engine !== "legacy";

  function lengthPicker(id, title, mode, n, disabled = false) {
    const lock = disabled ? "disabled" : "";
    return `<div class="ny-row ny-wrap"><label>${title} <select id="ny-${id}-mode" ${lock}>${Object.entries(labels).map(([v, s]) => `<option value="${v}" ${v === mode ? "selected" : ""}>${s}</option>`).join("")}</select></label><label><input id="ny-${id}-value" type="number" min="1" step="1" list="ny-sizes" class="ny-num" aria-label="${title}字数" value="${Number(n)}" ${lock} ${mode === "none" ? "disabled" : ""}> 字</label></div>`;
  }

  // ── 头部 ──────────────────────────────────────────────────────────────
  function renderHead() {
    if (!root) return;
    const item = selectedItem();
    const title = $("#ny-panel-title", root); if (title) title.textContent = item ? presetName(item) : "Ny Preset";
    const sub = $("#ny-panel-sub", root); if (sub) sub.textContent = `v${version} · ${item ? `${modelLabel(item.model)} · ${originalRoute() ? "原版界面 / 内嵌引擎" : (item.localMode === false ? "兼容宿主任务" : "独立运行")}` : "选择或导入一份预设"}`;
    const sw = $("#ny-enabled", root); if (sw) sw.checked = state.library.enabled !== false;
  }

  // ── 预设 tab ──────────────────────────────────────────────────────────
  function renderPresets() {
    const target = $("#ny-presets", root); if (!target) return;
    ensureLibrary();
    const item = selectedItem();
    const builtin = !!item && isBuiltinPreset(item);
    const choices = state.library.presets.length
      ? state.library.presets.map(it => `<button type="button" class="ny-preset-choice ${item?.id === it.id ? "is-selected" : ""}" data-id="${esc(it.id)}"><b>${esc(it.name)}</b><small>${esc(it.model)} · ${isBuiltinPreset(it) ? "内置原件" : "自建"}${state.library.applied?.[presetName(it)] ? " · 已应用" : ""}</small></button>`).join("")
      : `<p class="ny-note">尚未导入预设。点击「添加内置双预设」或导入自己的 Ny JSON。</p>`;
    const tools = item ? `<div class="ny-preset-tools" id="ny-preset-tools">
      <label class="ny-memory-slot"><span>预设名称 · ${builtin ? "内置原件只读" : "自建草稿可改名"}</span><input class="text_pole" id="ny-preset-name" type="text" maxlength="80" value="${esc(item.name)}" ${builtin ? "disabled" : ""}></label>
      <div class="ny-toolbar">
        <button type="button" class="ny-btn" id="ny-export" data-preset-action="export" title="导出与「应用到酒馆」同一合成路径的 JSON">导出合成 JSON</button>
        <button type="button" class="ny-btn" id="ny-copy" data-preset-action="copy">复制为自建</button>
        <button type="button" class="ny-btn" id="ny-rename" data-preset-action="rename" ${builtin ? "disabled" : ""}>重命名</button>
        <button type="button" class="ny-btn ny-btn-danger" id="ny-delete" data-preset-action="delete" ${builtin ? "disabled" : ""}>删除自建</button>
      </div>
      <p class="ny-note" id="ny-preset-origin">${builtin ? "内置原件逐字保留：可导出当前草稿为 JSON；先「复制为自建」再改名或删除副本，内置原件不受影响。" : "自建预设仅存于本插件库：改名与删除不触碰外部原件或酒馆预设；删除前会要求确认，并清理该预设的本地档案。"}</p>
    </div>` : "";
    target.innerHTML = choices + tools;
    target.querySelectorAll(".ny-preset-choice[data-id]").forEach(btn => btn.addEventListener("click", () => {
      state.current = state.library.presets.find(i => i.id === btn.dataset.id) || null;
      state.library.selectedId = state.current?.id || null;
      state.selections = {};
      persistNow(); render();
    }));
  }

  /** 预设管理动作：导出 / 复制 / 重命名 / 删除。按钮由根节点点击委托分发。 */
  async function handlePresetAction(btn) {
    const action = btn.dataset.presetAction; const item = selectedItem();
    if (!item) { renderStatus("请先选择预设"); return; }
    if (action === "export") {
      const scripts = state.library.scripts.filter(s => item.attachments?.includes(s.id));
      const { filename, text } = serializePreset(item, scripts, compose);
      if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function" || typeof document.createElement !== "function") throw Error("当前环境不支持文件下载，请直接复制导出文本");
      const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
      try { const a = document.createElement("a"); a.href = url; a.download = filename; a.style.display = "none"; document.body.append(a); a.click(); a.remove(); }
      finally { setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1000); }
      diag.event("预设导出", filename); renderStatus("已导出合成预设：" + filename + "（" + text.length + " 字符）"); return;
    }
    if (action === "copy") { const copy = duplicatePreset(state.library, item.id); state.current = copy; state.selections = {}; persistNow(); diag.event("预设复制", copy.name); render(); renderStatus("已复制为自建预设「" + copy.name + "」，可改名后应用"); return; }
    if (action === "rename") { const input = $("#ny-preset-name", root); const res = renamePreset(state.library, item.id, input?.value ?? ""); if (state.library.applied && state.library.applied["Ny · " + res.old]) { state.library.applied["Ny · " + res.name] = state.library.applied["Ny · " + res.old]; delete state.library.applied["Ny · " + res.old]; } persistNow(); diag.event("预设改名", res.old + " → " + res.name); render(); renderStatus("已重命名为「" + res.name + "」（仅本插件库草稿，点击应用后以新名称生效）"); return; }
    if (action === "delete") {
      if (isBuiltinPreset(item)) throw Error("内置预设原件保留，请改为删除自建副本");
      let ok = true; if (typeof globalThis.confirm === "function") ok = globalThis.confirm("删除自建预设「" + item.name + "」？只移除本插件库内草稿及其本地档案，外部原件不动。");
      if (!ok) return; const removed = deletePreset(state.library, item.id); state.current = null; state.selections = {}; persistNow(); diag.event("预设删除", removed.name); render(); renderStatus("已删除自建预设「" + removed.name + "」及其本地档案"); return;
    }
  }

  // ── 配置 tab：只渲染选项组与回复长度 ──────────────────────────────────
  function renderGroups() {
    const item = selectedItem(); const target = $("#ny-options", root); if (!target) return;
    if (!item) { target.innerHTML = `<p class="ny-note">先到「预设」导入或选择一份 Ny 预设。</p>`; return; }
    state.current = item;
    item.localMode ??= true;
    const b = bounds(item.preset);
    target.innerHTML = optionGroups(item.preset).map(group =>
      `<section class="ny-card ny-group" data-group="${esc(group.id)}"><h3>${esc(group.label)}</h3><div class="ny-grid">${(group.exclusive ? [...group.options, { id: "", name: "关闭", enabled: !group.options.some(o => o.enabled) }] : group.options).map(opt =>
        `<label class="ny-field"><input type="${group.exclusive ? "radio" : "checkbox"}" name="ny-${esc(group.id)}" value="${esc(opt.id)}" ${opt.enabled ? "checked" : ""}><span>${esc(opt.name)}</span></label>`).join("")}</div>${
        group.id === "length" && b ? `${lengthPicker("reply", "回复长度", item.replyMode ?? "none", item.replyValue ?? Math.round((b.min + b.max) / 2))}<div class="ny-row ny-wrap ny-range" style="${item.replyMode && item.replyMode !== "none" ? "display:none" : ""}"><label>最少 <input class="ny-num" id="ny-min" type="number" min="1" value="${b.min}"></label><label>最多 <input class="ny-num" id="ny-max" type="number" min="1" value="${b.max}"></label> 字</div>` : ""}</section>`).join("");
  }

  // ── 记忆 tab：独立上下文槽位 + 档案馆召回 ──────────────────────────────
  function renderMemory() {
    const target = $("#ny-memory-pane", root); if (!target) return;
    const item = selectedItem();
    if (!item) { target.innerHTML = `<p class="ny-note">先到「预设」导入或选择一份 Ny 预设。</p>`; return; }
    if (originalRoute()) { target.innerHTML = `<section class="ny-card" id="ny-memory-original"><h3>记忆与档案馆 · 原版运行时</h3><p class="ny-note">原版路线中，Sigon / Sogon / 档案馆的槽位变量由内嵌或外部原版任务引擎写入，继续由原始预设的变量宏读取；Ny 不在这里自造槽位编辑、档案检索或提示词注入。</p><p class="ny-note">档案馆的读取、检索与编辑归原版任务界面；若使用原件附带的酒馆助手角色脚本，由酒馆助手自己的按钮/面板提供。</p></section>`; return; }
    item.localMode ??= true;
    const was = { context: $("#ny-context", target)?.open === true, archive: $("#ny-archive", target)?.open === true };
    const context = st();
    const values = extract(context?.chat);
    const chatKeyValue = chatKeyOf(context);
    const pname = presetName(item);
    const overrides = context?.chatMetadata?.nyLocalV3?.[pname] ?? [];
    // 读取运行时真实状态（readRuntime 合并了任务写入的变量与最近 40 条的 AI 标签回退）。
    let runtime = null, rtError = "";
    try { runtime = readRuntime(context, pname, tasksOf ? tasksOf(item.preset) : null); } catch (e) { rtError = e?.message || String(e); }
    const rawBag = runtime?.state?.vars?.["NY-档案馆主程序"] ?? {};
    let ingested = 0;
    try {
      const key = archiveKey(pname, chatKeyValue);
      state.library.archive ??= {};
      if (!state.library.archiveSeen || typeof state.library.archiveSeen !== "object" || Array.isArray(state.library.archiveSeen)) state.library.archiveSeen = {};
      const seen = state.library.archiveSeen[key] && typeof state.library.archiveSeen[key] === "object" ? state.library.archiveSeen[key] : {};
      const list = Array.isArray(state.library.archive[key]) ? state.library.archive[key] : [];
      let seenChanged = false, archiveChanged = false;
      for (const field of ["世界观全书", "同人角色卡集", "标签"]) {
        const v = rawBag[field]; if (v == null) continue;
        const raw = typeof v === "string" ? v : JSON.stringify(v);
        if (typeof raw !== "string") continue;
        const text = raw.trim(); if (!text) continue;
        // seen 是「已经从运行时摄取到哪个版本」的水位，不是档案本身。删/清只动档案，
        // 水位留在原处，所以同值不会在下次渲染复活；任务产出新值时才再次入库。
        if (Object.prototype.hasOwnProperty.call(seen, field) && seen[field] === text) continue;
        if (!list.some(e => e && e.field === field && e.text === text.slice(0, 4000))) {
          list.push({ at: Date.now(), floor: 0, field, tags: [field], text: text.slice(0, 4000), source: "archive" }); ingested++; archiveChanged = true;
        }
        seen[field] = text; seenChanged = true;
      }
      if (seenChanged) state.library.archiveSeen[key] = seen;
      if (archiveChanged) state.library.archive[key] = list;
      if (seenChanged || archiveChanged) { persistNow(); if (ingested) diag.event("档案入库", pname + " · " + ingested + " 条"); }
    } catch (e) { diag.error("档案入库", e); }
    const stored = archiveEntries(state.library, pname, chatKeyValue);
    const scanned = archive(context?.chat).map(r => ({ ...r, field: "聊天摘录", storedIndex: -1, source: "chat" }));
    const allRows = [...stored.map((e, i) => ({ ...e, storedIndex: i })), ...scanned];
    const budget = item.budget || 800, mode = item.budgetMode ?? (item.budget === 0 ? "none" : "atMost");
    const liveSlot = (i, key) => { const v = runtime?.slots?.[i] ?? runtime?.slotsByName?.[key]; return v == null ? "" : typeof v === "string" ? v : JSON.stringify(v); };
    target.innerHTML = `<details class="ny-card" id="ny-context"${was.context ? " open" : ""}><summary>独立上下文 · ${item.localMode ? "开启" : "关闭"} · ${overrides.filter(v => String(v ?? "").trim()).length} 项覆盖</summary>
      <label class="ny-field"><input type="checkbox" id="ny-local" ${item.localMode ? "checked" : ""}><span>应用时替换小白盒变量，移除副本中的脚本任务</span></label>
      <p class="ny-note">上半为运行时当前生效值（只读，来自本预设的生成任务与历史标签）；下方文本框仅保存到当前聊天，留空即沿用生效值，填写后覆盖。只在相应提示词启用时生效。${runtime ? "" : "当前聊天上下文未就绪。"}</p>
      ${rtError ? `<p class="ny-note ny-error" role="alert">读取运行时槽位失败：${esc(rtError)}</p>` : ""}
      ${slots.map((key, i) => { const v = liveSlot(i, key); return `<div class="ny-memory-slot" data-slot="${i}"><span>${esc(key)}</span><pre class="ny-slot-live" id="ny-slot-live-${i}" data-slot-value="${i}" aria-label="${esc(key)} 运行时生效值">${esc(v || "（暂无运行时值）")}</pre><textarea class="text_pole" maxlength="1800" data-memory="${i}" aria-label="${esc(key)} 覆盖值" placeholder="${esc(v || values[i] || "暂无值，可填写覆盖")}">${esc(overrides[i] ?? "")}</textarea></div>`; }).join("")}</details>
      <details class="ny-card" id="ny-archive"${was.archive ? " open" : ""}><summary>档案馆 · 本地档案 ${stored.length} 条 · 聊天摘录 ${scanned.length} 条 · ${item.localMode ? (mode === "none" ? "不设置" : labels[mode] + budget + " 字") : "兼容模式"}</summary>
      <p class="ny-note">原生本地档案：原生档案馆任务产出（世界观全书 / 同人角色卡集 / 标签）在本页自动归入当前「预设 + 聊天」的档案并持久化，不需要 LWB。以下摘录由聊天历史即时扫描，用于预览。</p>
      ${lengthPicker("budget", "上下文召回", mode, budget, !item.localMode)}
      <p class="ny-note">请求时按最近用户消息关键词从本地档案召回（最多 3 条，预算截断），作为独立消息插入；关闭召回则不注入。当前预设与聊天的摘要预览：</p><pre id="ny-preview"></pre>
      <div class="ny-row ny-wrap"><input id="ny-search" class="text_pole" type="search" placeholder="查找楼层、字段或关键词" aria-label="搜索本地档案"><button type="button" class="ny-btn ny-btn-danger" id="ny-archive-clear" data-archive-clear ${stored.length ? "" : "disabled"}>清空本地档案</button></div>
      <p class="ny-note">「清空」仅移除本预设在当前聊天下已归档的本地条目，不改聊天记录与任务变量。世界书写回需宿主提供世界书 API，本面板未直接写入宿主世界书。</p>
      <div id="ny-results" class="ny-archive-results" role="list" aria-label="本地档案检索结果"></div></details>`;
    root.dataset.chat = String(context?.chatId ?? context?.getCurrentChatId?.() ?? "");
    const search = $("#ny-search", target);
    const fillResults = () => {
      const q = String(search?.value || "").trim().toLowerCase();
      const hits = allRows.filter(r => (String(r.floor ?? "") + " " + String(r.field || "") + " " + String(r.text).toLowerCase()).includes(q));
      const box = $("#ny-results", target); if (!box) return;
      box.innerHTML = hits.length ? hits.map(r => `<div class="ny-archive-row" role="listitem" data-archive-row="${r.storedIndex}"><div class="ny-archive-meta"><b>${r.floor > 0 ? "#" + esc(String(r.floor)) : esc(String(r.field || "档案"))}</b>${r.floor > 0 && r.field ? `<span>${esc(String(r.field))}</span>` : ""}<span class="ny-archive-tag">${r.storedIndex >= 0 ? "已归档" : "聊天摘录"}</span></div><div class="ny-archive-text">${esc(String(r.text))}</div>${r.storedIndex >= 0 ? `<button type="button" class="ny-btn ny-btn-danger ny-archive-del" data-archive-delete="${r.storedIndex}" aria-label="删除这条本地档案">删除条目</button>` : ""}</div>`).join("") : `<p class="ny-note ny-archive-empty">暂无${q ? "匹配的" : "可检索的"}档案摘录。${stored.length || scanned.length ? "" : "先运行原生档案馆任务，或在聊天中产生档案标签。"}</p>`;
    };
    if (search) search.oninput = fillResults; fillResults();
    const preview = item.localMode ? weave(context?.chat, budget, mode) : "";
    $("#ny-preview", target).textContent = !item.localMode ? "请开启独立上下文" : mode === "none" ? "上下文召回不设置，不附加摘要" : (preview || "暂无摘要：最近对话中还没有可摘录的档案标签");
  }

  /** 本地档案删除 / 清空：仅操作 library.archive[预设::聊天]，不触碰聊天记录、任务变量或宿主世界书。 */
  async function handleArchiveControl(btn) {
    const item = selectedItem(); if (!item) return; ensureLibrary();
    const context = st(); const key = archiveKey(presetName(item), chatKeyOf(context));
    const list = state.library.archive?.[key]; if (!Array.isArray(list)) { renderMemory(); return; }
    if (btn.dataset.archiveDelete != null) {
      const idx = Number(btn.dataset.archiveDelete); if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) throw Error("该档案条目已不存在");
      const [removed] = list.splice(idx, 1); if (!list.length) delete state.library.archive[key]; persistNow(); diag.event("档案删除", presetName(item) + " · " + String(removed?.field || "")); render(); renderStatus("已删除该条本地档案"); return;
    }
    if (btn.dataset.archiveClear != null) { const n = list.length; delete state.library.archive[key]; persistNow(); diag.event("档案清空", presetName(item) + " · " + n + " 条"); render(); renderStatus("已清空 " + n + " 条本地档案（聊天记录保留）"); return; }
  }

  // ── 任务 tab ──────────────────────────────────────────────────────────
  function renderTasks() {
    const target = $("#ny-tasks-pane", root); if (!target) return;
    const item = selectedItem(); if (!item) { target.innerHTML = `<div id="ny-task-console"></div><p class="ny-note">先到「预设」导入或选择一份 Ny 预设。</p>`; return; }
    if (originalRoute()) {
      const es = getOriginalEngineState();
      const facts = inspectOriginalEngine(typeof window !== "undefined" ? window : globalThis);
      const list = tasks(item.preset) || [];
      const modeText = es.mode === "external" ? "外部原版引擎（已启用 LittleWhiteBox）" : es.mode === "bundled" ? "Ny 内嵌原版 LittleWhiteBox " + es.version : "尚未装载";
      target.innerHTML = `<section class="ny-card" id="ny-original-tasks"><h3>任务 · 原版界面</h3><dl class="ny-kv"><div class="ny-kv-row"><dt>引擎</dt><dd>${esc(modeText)} · ${esc(es.status || "idle")}</dd></div><div class="ny-kv-row"><dt>自检</dt><dd>XBTasks ${facts.tasks ? "✓" : "—"} · streaming ${facts.streaming ? "✓" : "—"} · initialized ${facts.initialized ? "✓" : "—"}</dd></div><div class="ny-kv-row"><dt>当前预设</dt><dd>${list.length ? list.map(t => esc(t.name)).join("、") : "未发现声明式任务"}</dd></div></dl><p class="ny-note"><b>打开方式：</b>先在「预设」页点击「应用到酒馆」。酒馆底部会出现原版胶囊按钮 <b>NY-Sigon / NY-Sogon / NY-档案馆</b>；点击按钮打开对应原版面板（分析结果 / 参数设置 / 立即分析等），由它负责手动运行、取消与结果。Ny 不再自绘三角色任务控制台，也不并行调度。</p><p class="ny-note">本页只展示引擎状态，不启动生成。完整的原版界面由随包固定上游 3.4.2 提供；其命令体按原设计执行，Ny 的自写旧运行时仅在显式 legacy 库中启用。</p></section>`; return;
    }
    const list = tasks(item.preset);
    if (!list.length) { target.innerHTML = `<div id="ny-task-console"></div><section class="ny-card"><h3>Ny 任务</h3><p class="ny-note">当前预设没有可执行的任务。</p></section>`; renderTaskConsole(); return; }
    const wasOpen = $("#ny-tasks", target)?.open === true;
    const timingLabel = (t) => ({ any_message: "任意消息", after_ai: "回复后", chat_changed: "切换聊天" })[t.triggerTiming] ?? t.triggerTiming;
    const rowsHtml = taskRows(item).map((r) => {
      if (!r.managed) return `<label class="ny-field ny-task-off" title="未匹配到本插件运行时的角色"><input type="checkbox" disabled ${r.checked ? "checked" : ""}><span>${esc(r.name)} · 未接入本插件运行时</span></label>`;
      const tag = r.kind === "main" ? `主程序 · 每 ${r.interval} 条` : "按钮";
      return `<label class="ny-field"><input type="checkbox" data-task="${r.index}" data-role="${r.role}" data-kind="${r.kind}" ${r.checked ? "checked" : ""}><span>${esc(r.name)} · ${esc(tag)} · ${esc(timingLabel(r))}</span></label>`;
    }).join("");
    target.innerHTML = `<div id="ny-task-console"></div><details class="ny-card" id="ny-tasks"${wasOpen ? " open" : ""}><summary>Ny 任务 · ${list.length} 项｜由本插件运行时执行</summary><p class="ny-note">勾选写入当前预设的草稿覆盖，应用后由本插件运行时执行，不改动预设原件。</p><div class="ny-task-list">${rowsHtml}</div></details>`;
    const box = $("#ny-tasks", target); if (box) box.open = wasOpen;
    renderTaskConsole();
  }

  // ── 原生任务控制台（0.7.0 P0）：手动运行 / 取消 / 最近输出 / 历史 / 清空 ─────────────
  const TASK_LABEL = { sigon: "Ny-Sigon", sogon: "Ny-Sogon", archive: "Ny-档案馆" };
  const TASK_STATUS = { idle: "待命", running: "运行中", ok: "完成", error: "失败", cancelled: "已取消" };
  const clockText = (ms) => { if (!Number.isFinite(Number(ms))) return ""; try { return new Date(Number(ms)).toLocaleTimeString("zh-CN", { hour12: false }); } catch (e) { return ""; } };

  function renderTaskConsole() {
    if (!root) return;
    const host = $("#ny-task-console", root); if (!host) return;
    const cards = TASK_ROLES.map((role) => {
      let rec;
      try { rec = controller && typeof controller.status === "function" ? controller.status(role) : null; } catch (e) { rec = null; }
      rec = rec || { role, status: "idle", history: [] };
      const status = rec.status || "idle";
      const running = status === "running";
      const history = Array.isArray(rec.history) ? rec.history : [];
      const output = rec.output && typeof rec.output === "object" ? rec.output.text : rec.output;
      const rows = history.slice(-6).reverse().map((h) => `<div class="ny-task-hist" data-status="${esc(h.status || "")}"><span>${esc(TASK_STATUS[h.status] || h.status || "")}</span><span>${h.endedAt ? esc(clockText(h.endedAt)) : ""}</span><span>${h.rounds ? esc(h.rounds + " 轮") : ""}</span>${h.error ? `<span class="ny-task-hist-err">${esc(h.error)}</span>` : ""}</div>`).join("");
      return `<div class="ny-task-card" data-task-role="${role}" data-status="${esc(status)}">
        <div class="ny-task-card-head"><b>${esc(TASK_LABEL[role])}</b><span class="ny-task-badge" data-task-status="${role}">${esc(TASK_STATUS[status] || status)}</span>
          <button type="button" class="ny-btn ny-task-run" id="ny-task-run-${role}" data-task-run="${role}" ${running || !controller ? "disabled" : ""}>运行</button>
          <button type="button" class="ny-btn ny-task-cancel" id="ny-task-cancel-${role}" data-task-cancel="${role}" ${running ? "" : "disabled"}>取消</button>
        </div>
        ${rec.error ? `<p class="ny-task-error" data-task-error="${role}" role="alert">${esc(rec.error)}</p>` : ""}
        <pre class="ny-task-output" data-task-output="${role}">${esc(running ? "生成中…" : (output || "暂无输出"))}</pre>
        <div class="ny-task-card-foot"><span>历史 ${history.length} 条${rec.endedAt ? ` · 最近 ${esc(clockText(rec.endedAt))}` : ""}</span><button type="button" class="ny-btn ny-task-clear" data-task-clear="${role}" ${history.length && controller ? "" : "disabled"}>清空历史</button></div>
        <div class="ny-task-history" data-task-history="${role}">${rows || `<p class="ny-note">暂无历史</p>`}</div>
      </div>`;
    }).join("");
    host.innerHTML = `<section class="ny-card ny-task-console" data-task-console><h3>原生任务控制台</h3><p class="ny-note">${controller ? "不依赖 LittleWhiteBox：由本插件直接运行当前已应用的 Ny 预设的原生主程序。运行中可取消，取消后的迟到结果会被丢弃。" : "运行时尚未连接；应用 Ny 预设并完成初始化后可手动运行任务。"}</p><div class="ny-task-cards">${cards}</div></section>`;
  }

  function handleTaskControl(btn) {
    const role = btn.dataset.taskRun || btn.dataset.taskCancel || btn.dataset.taskClear;
    if (!controller || !role) { renderStatus("运行时尚未连接"); return; }
    try {
      if (btn.dataset.taskRun) {
        const pending = controller.run(role);
        if (pending && typeof pending.then === "function") pending.then((result) => {
          if (root) {
            if (result && result.skipped) {
              const why = { "no-profile": "请先应用一份 Ny 预设", guard: "酒馆当前没有选中 Ny 预设", "no-task": "当前预设没有该任务", disposed: "运行时已释放", running: "任务正在运行" }[result.skipped] || result.skipped;
              renderStatus("未运行：" + why);
            } else if (result && result.status === "error") renderStatus("任务失败：" + (result.error || "未知错误"));
            else if (result && result.status === "cancelled") renderStatus("已取消任务");
            else if (result) renderStatus("任务完成：" + (TASK_LABEL[role] || role));
            renderTaskConsole();
          }
        }).catch((error) => { if (root) renderStatus("运行失败：" + String((error && error.message) || error)); });
      } else if (btn.dataset.taskCancel) {
        controller.cancel(role); renderTaskConsole(); renderStatus("已请求取消：" + (TASK_LABEL[role] || role));
      } else if (btn.dataset.taskClear) {
        controller.clearHistory(role); renderTaskConsole(); renderStatus("已清空历史：" + (TASK_LABEL[role] || role));
      }
    } catch (error) { renderStatus(String((error && error.message) || error)); }
  }

  // ── 去八股 tab ────────────────────────────────────────────────────────
  function renderRules() {
    const target = $("#ny-rules-pane", root); if (!target) return;
    const item = selectedItem();
    if (!item) { target.innerHTML = `<p class="ny-note">先到「预设」导入或选择一份 Ny 预设。</p>`; return; }
    if (originalRoute()) { target.innerHTML = `<section class="ny-card" id="ny-rules-original"><h3>去八股与显示规则 · 原版路线</h3><p class="ny-note">原版路线按原件交付提示词、任务 commands 与 regex_scripts，不再叠加 Ny 的显示替换规则（那是旧路线的兼容功能）。如需显示改写，请使用酒馆正则或原脚本自带的设置。</p></section>`; return; }
    const wasOpen = $("#ny-rules-tools", target)?.open === true;
    target.innerHTML = `<section class="ny-card"><h3>去八股 · 显示精简</h3>
      <label class="ny-field"><input type="checkbox" id="ny-clean" ${item.clean ? "checked" : ""}><span>仅处理 AI 回复显示（需开启预设正则）</span></label>
      <label class="ny-memory-slot"><span>替换规则</span><textarea class="text_pole" rows="6" id="ny-rules" aria-label="替换规则">${esc(item.rules ?? defaults)}</textarea></label>
      <p class="ny-note">每行 原词=&gt;替换词，右侧留空表示删除；以 # 开头的行是注释。修改后保存为当前预设草稿，点击「应用」后生效；非法规则会在保存时提示并保留上次有效内容。</p>
      <details class="ny-rule-tools" id="ny-rules-tools"${wasOpen ? " open" : ""}><summary>内置模板 · 导入 / 导出</summary>
        <label class="ny-memory-slot"><span>常用去八股模板</span><select id="ny-rule-template" aria-label="选择内置规则模板">${RULE_TEMPLATES.map((t, i) => `<option value="${i}">${esc(t.label)}（${t.text.split("\n").length} 条）</option>`).join("")}</select></label>
        <div class="ny-toolbar"><button type="button" class="ny-btn ny-btn-primary" id="ny-rule-append" data-rule-action="append">追加所选模板</button><button type="button" class="ny-btn" id="ny-rule-reset" data-rule-action="reset">恢复默认规则</button><button type="button" class="ny-btn" id="ny-rule-export" data-rule-action="export">导出规则</button><label class="ny-btn ny-file-btn" tabindex="0">导入规则<input id="ny-rule-file" type="file" accept=".txt,.json,text/plain,application/json" aria-label="导入规则文件"></label></div>
        <p class="ny-note">追加会把模板接在当前规则之后，不删除自定义规则；导出为纯文本；导入支持纯文本或 <code>{"rules":"..."}</code> JSON，先校验再写入草稿。</p>
      </details></section>`;
  }

  /** 规则导入导出与模板操作：全部先经 compileRules 校验，再写入 item.rules 草稿。 */
  async function handleRuleAction(btn) {
    const item = selectedItem(); if (!item) { renderStatus("请先选择预设"); return; }
    const action = btn.dataset.ruleAction;
    if (action === "append") {
      const tpl = RULE_TEMPLATES[Number($("#ny-rule-template", root)?.value)]; if (!tpl) throw Error("请选择规则模板");
      const cur = String(item.rules ?? defaults); const next = cur.trim() ? cur.replace(/\s+$/, "") + "\n" + tpl.text : tpl.text;
      compileRules(next); item.rules = next; persistNow(); diag.event("规则模板", tpl.label); renderRules(); const box = $("#ny-rules-tools", root); if (box) box.open = true; renderStatus("已追加模板「" + tpl.label + "」到草稿，点击应用后生效"); return;
    }
    if (action === "reset") { compileRules(defaults); item.rules = defaults; persistNow(); diag.event("规则模板", "恢复默认"); renderRules(); const box = $("#ny-rules-tools", root); if (box) box.open = true; renderStatus("已恢复默认去八股规则并保存草稿"); return; }
    if (action === "export") {
      const text = String(item.rules ?? defaults); const filename = safeFileName("Ny-rules-" + plainName(item.name)) + ".txt";
      if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") throw Error("当前环境不支持文件下载");
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      try { const a = document.createElement("a"); a.href = url; a.download = filename; a.style.display = "none"; document.body.append(a); a.click(); a.remove(); } finally { setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1000); }
      diag.event("规则导出", filename); renderStatus("已导出规则：" + filename + "（" + text.length + " 字符）"); return;
    }
  }

  /** 导入规则文件（.txt 或 .json）：格式错误或规则非法时不改动现有草稿。 */
  async function importRulesFile(file) {
    const item = selectedItem(); if (!item) throw Error("请先选择预设");
    const raw = String(await file.text()).replace(/^\uFEFF/, ""); let value = raw;
    if (/\.json$/i.test(file.name || "") || /^\s*[{[]/.test(raw)) { let parsed; try { parsed = JSON.parse(raw); } catch (e) { throw Error("规则 JSON 解析失败：" + e.message); } value = typeof parsed === "string" ? parsed : parsed && typeof parsed.rules === "string" ? parsed.rules : null; if (value == null) throw Error("JSON 需要是字符串或包含 rules 字符串字段"); }
    if (value.length > 500000) throw Error("规则文件过大（超过 500000 字符）");
    compileRules(value); item.rules = value; persistNow(); diag.event("规则导入", String(file.name || "") + " · " + value.length + " 字符"); render(); renderStatus("已导入规则并保存草稿，点击应用后生效");
  }

  // ── 原生织机（0.7.0）：配置落 item，生成与缓存由 src/loom.js 负责 ──────────
  const LOOM_FIELDS = [["levels","摘要层级",1,3,1,"整数 1–3"],["mergeEvery","一级合并步长",1,64,1,"整数 ≥1"],["l2Every","二级合并步长",1,64,1,"整数 ≥1"],["keepLastAi","保留最近 AI 楼层",0,200,1,"整数 ≥0"],["coverageMin","最低覆盖率",0,1,0.05,"0–1 之间的小数"],["budget","注入预算（字符）",2,50000,50,"不小于 2 的整数"]];
  function loomConfig(item) {
    const raw = { ...(loomNs.DEFAULTS || {}), levels:3, keepLastAi:4, mergeEvery:4, l2Every:2, coverageMin:0.6, budget:800, injectAt:"system-end", auto:true };
    for (const [k] of LOOM_FIELDS) if (item?.[k] !== null && item?.[k] !== "" && Number.isFinite(Number(item?.[k]))) raw[k] = Number(item[k]);
    raw.levels = Math.min(3, Math.max(1, Math.trunc(raw.levels)));
    raw.mergeEvery = Math.max(1, Math.trunc(raw.mergeEvery)); raw.l2Every = Math.max(1, Math.trunc(raw.l2Every));
    raw.keepLastAi = Math.max(0, Math.trunc(raw.keepLastAi)); raw.coverageMin = Math.min(1, Math.max(0, raw.coverageMin)); raw.budget = Math.max(2, Math.trunc(raw.budget));
    raw.injectAt = item?.injectAt === "system-start" ? "system-start" : "system-end"; raw.auto = item?.auto !== false;
    return raw;
  }
  function loomContext(item) {
    const ctx = st(); const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const chatId = ctx?.chatId ?? ctx?.getCurrentChatId?.() ?? ctx?.chatMetadata?.chat_id ?? "default";
    return { ctx, chat, chatId, key: String(chatId) + "::" + presetName(item) };
  }
  function loomPreview(item) {
    const { chat, key } = loomContext(item); loomNs.configure(loomConfig(item));
    const r = loomNs.previewInjection(chat, String(key));
    return { ...r, rawText: typeof r.body === "string" ? r.body : "" };
  }
  function fmtTime(v) { if (!v) return "尚无记录"; const d = new Date(Number(v)); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString("zh-CN", { hour12:false }); }
  /** 只读检测原件语境织机是否已在酒馆助手中运行；Ny 不执行、不重放也不重绘它的界面。 */
  function originalLoomProbe() {
    const w = typeof window !== "undefined" ? window : {};
    const api = w.SaussureLoom || w.__SAUSSURE_LOOM_INSTANCE__ || null;
    const hostItem = typeof document !== "undefined" ? document.getElementById("scl-wand-item-open-editor") : null;
    const editor = typeof document !== "undefined" ? document.getElementById("scl-rule-editor-overlay") : null;
    const opened = !!(editor && (editor.style.display !== "none"));
    return { api, hostItem, present: !!(api || hostItem), opened };
  }
  function renderLoom() {
    const target = $("#ny-loom-pane", root); if (!target) return;
    const item = selectedItem(); const legacyFallback = $("#ny-loom-fallback-card", root); if (legacyFallback) legacyFallback.hidden = originalRoute();
    if (!item) { target.innerHTML = '<p class="ny-empty">先到「预设」导入或选择一份 Ny 预设。</p>'; return; }
    if (originalRoute()) {
      const probe = originalLoomProbe();
      target.innerHTML = `<section class="ny-card ny-loom-original" id="ny-loom-original"><div class="ny-loom-title"><h3>语境织机 · 原版</h3><span class="ny-badge${probe.present ? " ny-badge-on" : ""}">${probe.present ? "已检测到原版" : "未检测到原版"}</span></div>`
        + `<dl class="ny-kv"><div class="ny-kv-row"><dt>原脚本实例</dt><dd>${probe.api ? "✓ 已挂载" : "— 未检测到（SaussureLoom）"}</dd></div><div class="ny-kv-row"><dt>原版菜单项</dt><dd>${probe.hostItem ? "✓ 酒馆助手菜单中已有原版入口" : "— 未检测到"}</dd></div><div class="ny-kv-row"><dt>原版编辑器</dt><dd>${probe.opened ? "已打开" : "未打开"}</dd></div><div class="ny-kv-row"><dt>Ny 自研织机</dt><dd>本路线不使用 · 不注入摘要 · 不裁剪</dd></div></dl>`
        + `<div class="ny-toolbar"><button type="button" class="ny-btn ny-btn-primary" id="ny-loom-open-original" data-loom-action="open-original"${probe.present ? "" : " disabled"}>打开原版语境织机</button></div>`
        + `<p class="ny-note" id="ny-loom-original-status">语境织机的原版界面与请求注入由酒馆助手运行原件脚本产生。Ny 只检测实例并代为点击原版入口，不重绘、不另存一份规则，也不加载/执行随包附件，因此不会与旧路线那样出现双层织机。</p>`
        + `<p class="ny-note">${probe.present ? "当前原脚本已在酒馆助手中运行；点击上方按钮打开原件编辑器。" : "当前没有检测到运行中的原件脚本。请在酒馆助手中启用原件（本插件 scripts/ 保留原件数据，下方附件勾选只随预设导出，不会自动执行）。接入后此页会自动显示真实状态。"}</p></section>`;
      return;
    }
    const cfg = loomConfig(item); const enabled = state.library.loomEnabled === true;
    let result = null, error = state.loomError || "";
    try { result = loomPreview(item); } catch (e) { error = e?.message || String(e); diag.error("织机预览", e); }
    let snap = { snapshots: [], index: -1, canUndo: false, canRedo: false }, stats = { keys: 0, pending: 0, snapshots: 0, calls: 0 };
    try { const api = nativeLoom ? nativeLoom() : loomNs.getLoom(); const k = loomContext(item).key; snap = loomNs.snapshotState ? loomNs.snapshotState(k) : api.snapshotState(k); stats = api.stats(); } catch (e) { if (!error) error = "读取织机缓存失败：" + (e?.message || String(e)); }
    const reason = { ok: "可注入", keep_raw: "覆盖不足，保留原文", off: "织机已关闭", "no-profile": "没有当前织机配置", "no-cache": "尚无有效缓存", "no-chat": "当前聊天未就绪", stale: "缓存已过期", "below-coverage": "覆盖率不足", "no-budget": "预算不足" };
    const ly = result?.layers;
    const layerLine = ly ? "L1 " + (ly.l1?.fresh ?? 0) + "/" + (ly.l1?.total ?? 0) + " · L2 " + (ly.l2?.fresh ?? 0) + "/" + (ly.l2?.total ?? 0) + " · L3 " + (ly.l3?.fresh ?? 0) + "/" + (ly.l3?.total ?? 0) : "—";
    const lastWarm = fmtTime(result?.warmAt || stats.warmAt);
    const shown = state.loomView || null;
    const input = ([k,label,min,max,step,hint]) => '<label class="ny-loom-field"><span>' + label + '<small>' + hint + '</small></span><input id="ny-loom-' + k + '" data-loom-field="' + k + '" type="number" class="ny-num text_pole" min="' + min + '" max="' + max + '" step="' + step + '" value="' + cfg[k] + '" inputmode="decimal"></label>';
    const snaps = Array.isArray(snap?.snapshots) ? snap.snapshots : [];
    const snapRows = snaps.map((s, i) => {
      const seq = s.seq ?? s.index ?? i + 1; const active = s.active === true || (s.index != null && s.index === snap.index) || seq === snap.seq;
      return '<div class="ny-snap-row' + (active ? ' is-active' : '') + '" role="listitem"><span><b>#' + esc(String(seq)) + '</b>' + (active ? '<em>当前指针</em>' : '') + '<small>' + esc(fmtTime(s.at)) + ' · 楼层 ' + esc(String(s.floor ?? '—')) + ' · ' + (Array.isArray(s.entries) ? s.entries.length : 0) + ' 段摘要</small></span><button type="button" class="ny-btn" data-loom-action="restore" data-loom-seq="' + esc(String(seq)) + '"' + (active ? ' disabled' : '') + '>回滚到此快照</button></div>';
    }).join('');
    const predict = result ? (result.inject ? '预测注入：' + result.level + ' 级摘要，' + result.tokens + ' token；位于第 ' + (result.floor ?? 0) + ' 楼前。' : '当前保留原文：' + (reason[result.reason] || result.reason || '暂无摘要') + '。') : '暂无预览。';
    target.innerHTML = '<section class="ny-card ny-loom-section" id="ny-loom-config">'
      + '<div class="ny-loom-title"><h3>原生织机</h3><span class="ny-badge' + (enabled ? ' ny-badge-on' : '') + '">' + (enabled ? '已启用' : '未启用') + '</span></div>'
      + '<label class="ny-switch-row ny-loom-master"><span>启用原生三级织机<small>独立运行；不依赖酒馆助手或外部脚本</small></span><input type="checkbox" id="ny-loom-local"' + (enabled ? ' checked' : '') + '></label>'
      + '<label class="ny-switch-row"><span>自动整理<small>请求注入后及生成结束时，后台补齐失效摘要</small></span><input type="checkbox" id="ny-loom-auto"' + (cfg.auto ? ' checked' : '') + '></label>'
      + '<details id="ny-loom-settings" open><summary>整理参数</summary><div class="ny-loom-grid">' + LOOM_FIELDS.map(input).join('') + '<label class="ny-loom-field ny-loom-wide"><span>注入位置<small>system-start 位于消息列首；system-end 位于最后一条用户消息前</small></span><select id="ny-loom-injectAt" data-loom-field="injectAt"><option value="system-start"' + (cfg.injectAt === 'system-start' ? ' selected' : '') + '>system-start · 消息列首</option><option value="system-end"' + (cfg.injectAt !== 'system-start' ? ' selected' : '') + '>system-end · 用户消息前</option></select></label></div></details></section>'
      + '<section class="ny-card ny-loom-section" id="ny-loom-status" aria-live="polite"><h3>当前状态</h3><dl class="ny-kv">'
      + '<div class="ny-kv-row"><dt>摘要树</dt><dd>' + layerLine + '</dd></div>'
      + '<div class="ny-kv-row"><dt>覆盖楼层</dt><dd>' + (result?.covered ?? 0) + ' / ' + (result?.total ?? 0) + '（' + Math.round(Number(result?.ratio || 0) * 100) + '%，最低 ' + Math.round(cfg.coverageMin * 100) + '%）</dd></div>'
      + '<div class="ny-kv-row"><dt>Token 估计</dt><dd>' + (result?.tokens ?? 0) + ' token · ' + (result?.chars ?? 0) + ' 字符（预算 ' + (result?.budget ?? cfg.budget) + '）</dd></div>'
      + '<div class="ny-kv-row"><dt>缓存新鲜度</dt><dd>' + (result?.cacheFresh ? '有效且新鲜' : '无有效注入缓存') + ' · ' + (result?.trimmed?.length ? '可裁剪 ' + result.trimmed.length + ' 条旧楼层' : '不裁剪原文') + '</dd></div>'
      + '<div class="ny-kv-row"><dt>最近整理</dt><dd>' + esc(lastWarm) + '</dd></div>'
      + '<div class="ny-kv-row"><dt>缓存统计</dt><dd>' + Number(stats.keys || 0) + ' 个会话桶 · ' + Number(stats.snapshots || 0) + ' 份快照 · ' + Number(stats.pending || 0) + ' 个进行中 · ' + Number(stats.calls || 0) + ' 次生成</dd></div></dl>'
      + (error ? '<p class="ny-note ny-error" role="alert">' + esc(error) + '</p>' : '') + '</section>'
      + '<section class="ny-card ny-loom-section" id="ny-loom-actions"><h3>操作</h3>'
      + '<div class="ny-toolbar ny-loom-buttons"><button type="button" class="ny-btn ny-btn-primary" data-loom-action="organize"' + (enabled ? '' : ' disabled') + '>立即整理</button><button type="button" class="ny-btn" data-loom-action="preview">只读预览</button><button type="button" class="ny-btn" data-loom-action="revert">还原原文</button></div>'
      + '<div class="ny-toolbar ny-loom-buttons"><button type="button" class="ny-btn" data-loom-action="undo"' + (snap?.canUndo ? '' : ' disabled') + '>撤销快照</button><button type="button" class="ny-btn" data-loom-action="redo"' + (snap?.canRedo ? '' : ' disabled') + '>重做快照</button></div>'
      + '<p class="ny-note" id="ny-loom-result" role="status">' + esc(shown || predict) + '</p>'
      + '<details id="ny-loom-preview-box"' + (result?.inject ? ' open' : '') + '><summary>将注入的内容（只读）</summary><pre id="ny-loom-preview-text" class="ny-loom-pre">' + esc(result?.inject && typeof result.text === 'string' ? result.text : '尚未达到注入门槛，没有将注入的内容。') + '</pre></details>'
      + '<h4>快照与回滚</h4>' + (snaps.length ? '<div class="ny-snap-list" id="ny-loom-snapshots" role="list">' + snapRows + '</div>' : '<p class="ny-empty" id="ny-loom-snapshots">尚无快照。启用织机并应用一次，或点「立即整理」，即可生成可回滚的摘要快照。</p>') + '</section>'
      + '<details class="ny-card ny-loom-section" id="ny-loom-attachments"' + (state.loomAttachOpen ? ' open' : '') + '><summary>附件脚本 · 与原生二选一</summary><p class="ny-note">下方附件属于酒馆助手 / Tavern Helper 生态：依赖其提供的脚本环境，本插件不注入、不加载它们。原生织机由本插件运行时在上下文钩子中直接完成摘要、预算与回滚，<b>不需要也不依赖酒馆助手</b>。两套织机二选一，避免重复摘要或重复裁剪。这里只保存可选的脚本数据与勾选状态。</p></details>';
  }

  async function saveLoomField(t) {
    const item = selectedItem(); if (!item) return;
    if (t.id === "ny-loom-local") {
      ensureLibrary(); state.library.loomEnabled = !!t.checked; persistNow(); diag.event("织机开关", t.checked ? "启用" : "停用");
      renderLoom(); renderDebug(); renderStatus(t.checked ? "已启用原生织机（应用后可用；自动整理按配置执行）" : "已停用原生织机；已有缓存保留，可随时重新启用");
      try { onRuntimeChange?.(); } catch {}
      return;
    }
    if (t.id === "ny-loom-auto") { item.auto = !!t.checked; persistNow(); diag.event("织机自动整理", t.checked ? "开启" : "关闭"); renderLoom(); renderDebug(); renderStatus(t.checked ? "已开启自动整理（下一轮生效）" : "已关闭自动整理；仍可手动整理与预览"); return; }
    const field = t.dataset?.loomField; if (!field) return;
    state.loomError = ""; state.loomView = null;
    try {
      if (field === "injectAt") { if (t.value !== "system-start" && t.value !== "system-end") throw Error("注入位置仅支持 system-start / system-end"); item.injectAt = t.value; }
      else {
        const def = LOOM_FIELDS.find(x => x[0] === field); if (!def) return;
        const [, label, min, max, step] = def; const raw = String(t.value ?? "").trim(); const n = Number(raw);
        if (!raw) throw Error(label + "不能为空");
        if (!Number.isFinite(n)) throw Error(label + "必须是数字");
        if (n < min || n > max) throw Error(label + "必须在 " + min + "–" + max + " 之间");
        if (step === 1 && !Number.isInteger(n)) throw Error(label + "必须是整数");
        item[field] = n;
      }
      persistNow(); diag.event("织机配置", field + " = " + String(item[field])); renderLoom(); renderScripts(); renderDebug(); renderStatus("织机配置草稿已保存；下一轮请求生效");
    } catch (e) { state.loomError = e?.message || String(e); diag.error("织机配置", e); renderLoom(); renderStatus(state.loomError); }
  }

  function loomErrorText(r, action) {
    const m = { "no-chat": "当前聊天未就绪", "no-original": "尚未捕获原文（需先由织机执行一次注入）", "no-snapshots": "没有可用的快照", "no-snapshot": "该快照已不存在", "snapshot-gap": "目标快照缺少可回放的摘要", "no-bucket": "当前聊天尚无织机缓存", "empty-key": "缺少会话键" };
    return (r?.reason ? (m[r.reason] || ("操作未完成（" + r.reason + "）")) : action + "未成功");
  }

  async function handleLoomAction(btn) {
    const item = selectedItem(); if (!item) return announce("error", "请先选择预设");
    const action = btn.dataset.loomAction; if (!action) return;
    if (action === "open-original") {
      const probe = originalLoomProbe();
      try {
        if (typeof probe.api?.openRuleEditor === "function") probe.api.openRuleEditor({ document });
        else if (probe.hostItem) probe.hostItem.click();
        else throw Error("未检测到原版语境织机，请先在酒馆助手中启用原件脚本");
        diag.event("原版织机入口", "打开原版编辑器");
        setTimeout(() => { try { renderLoom(); } catch {} }, 300);
        renderStatus("已调用原版语境织机入口（界面由原件绘制）");
      } catch (e) { const msg = e?.message || String(e); diag.error("原版织机入口", e); renderStatus(msg); const s = $("#ny-loom-original-status", root); if (s) s.textContent = msg; const b = $("#ny-loom-open-original", root); if (b && probe.present) b.disabled = false; }
      return;
    }
    const ctx = loomContext(item), { chat, key } = ctx;
    let api = null;
    try {
      if (nativeLoom) api = nativeLoom();
      if (!api) api = loomNs.getLoom ? loomNs.getLoom() : null;
      if (!api) throw Error("织机模块尚未加载");
      loomNs.configure(loomConfig(item));
      const save = () => { try { if (api._store && loomNs.dumpStore) { state.library.loomStore = loomNs.dumpStore(api._store); persistNow(); } } catch (e) { diag.error("织机缓存持久化", e); } };
      if (action === "organize") {
        if (state.library.loomEnabled !== true) throw Error("请先启用原生织机");
        if (state.library.enabled === false) throw Error("插件运行时已停用，请先打开面板顶部总开关");
        if (!chat.length) throw Error("当前聊天未就绪，无法整理");
        state.loomError = ""; state.loomView = "正在整理摘要树，请稍候…"; renderLoom();
        const r = await api.analyze(chat.slice(), key); save();
        const p = loomPreview(item);
        state.loomView = p.inject ? "整理完成：预测注入 " + p.level + " 级摘要，" + p.tokens + " token，覆盖 " + p.covered + "/" + p.total + " 楼。" : "整理完成，但当前保留原文：" + ({ keep_raw: "覆盖不足或预算不足", off: "织机已关闭", "no-profile": "没有织机配置" }[r?.fallback || r?.reason] || r?.fallback || r?.reason || "尚无摘要");
        diag.event("织机立即整理", presetName(item) + " · " + key); render(); renderStatus(state.loomView); return;
      }
      if (action === "preview") {
        const p = loomPreview(item); state.loomError = ""; state.loomView = p.inject ? "只读预览：将注入 " + p.level + " 级摘要，" + p.tokens + " token（" + p.entries.length + " 段，预算 " + p.budget + "）；不改聊天、不写缓存。" : "只读预览：当前保留原文（" + (p.reason || "暂无摘要") + "），未修改聊天与缓存。";
        diag.event("织机只读预览", presetName(item)); renderLoom(); renderStatus(state.loomView); return;
      }
      if (action === "restore") {
        const seq = Number(btn.dataset.loomSeq); if (!Number.isFinite(seq)) throw Error("快照编号无效");
        const r = api.restore(key, seq); if (!r?.ok) throw Error(loomErrorText(r, "回滚"));
        save(); state.loomView = ""; diag.event("织机回滚快照", presetName(item) + " · #" + seq); render(); renderStatus("已回滚到快照 #" + seq + "；可在「只读预览」查看，下次注入采用该快照"); return;
      }
      if (action === "undo" || action === "redo") {
        const r = api[action](key); if (!r?.ok) throw Error(loomErrorText(r, action === "undo" ? "撤销" : "重做"));
        save(); state.loomView = ""; diag.event(action === "undo" ? "织机撤销快照" : "织机重做快照", presetName(item) + " · 指针 " + String(r.index)); render(); renderStatus((action === "undo" ? "已撤销到快照 #" : "已重做到快照 #") + String(r.snapshot?.seq ?? r.seq ?? "") + "；可在预览中核对注入内容"); return;
      }
      if (action === "revert") {
        if (!chat.length) throw Error("当前聊天未就绪");
        const r = api.revertRaw(key, chat); if (!r?.ok) throw Error(loomErrorText(r, "还原原文"));
        save(); state.loomView = ""; diag.event("织机还原原文", presetName(item) + " · " + (r.changed ? "已恢复" : "原文一致"));
        try { controller?.render?.(); } catch (e) {}
        render(); renderStatus(r.restored ? (r.changed ? "已把当前聊天恢复为首次注入前捕获的原文" : "当前聊天已是原文，无需改动") : "快照层已还原；实时聊天由下次注入恢复"); return;
      }
    } catch (e) { state.loomError = e?.message || String(e); diag.error("织机" + action, e); renderLoom(); renderStatus(state.loomError); }
  }

  // ── 织机 / 附件 tab（静态骨架 + 脚本勾选） ─────────────────────────────
  function renderScripts() {
    const target = $("#ny-scripts", root); if (!target) return;
    const item = selectedItem();
    ensureLibrary();
    const loomToggle = $("#ny-loom-local", root); if (loomToggle) loomToggle.checked = state.library.loomEnabled === true;
    if (!state.library.scripts.length) { target.innerHTML = originalRoute() ? `<p class="ny-note">尚未导入附件脚本。原版路线默认不自动执行附件；使用原件附带的酒馆助手脚本时，请在酒馆助手中启用对应原件。</p>` : `<p class="ny-note">尚未导入附件脚本。内置双预设无需附件即可独立运行。</p>`; return; }
    target.innerHTML = state.library.scripts.map((s, i) => `<label class="ny-field"><input type="checkbox" data-script="${i}" ${item?.attachments?.includes(s.id) ? "checked" : ""} ${item ? "" : "disabled"}><span>${esc(s.name)}</span></label>`).join("");
  }

  // ── 调试 tab ──────────────────────────────────────────────────────────
  function renderDebug() {
    const target = $("#ny-debug-pane", root); if (!target) return;
    ensureLibrary();
    const item = selectedItem();
    const live = resolveManager()?.getSelectedPresetName?.() ?? "";
    const applied = item ? state.library.applied?.[presetName(item)] : null;
    const row = (k, v) => '<div class="ny-kv-row"><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>';
    if (originalRoute()) {
      const es = getOriginalEngineState();
      const facts = inspectOriginalEngine(typeof window !== "undefined" ? window : globalThis);
      const errors = diag.errors.slice(-30).reverse();
      const erHtml = errors.length ? errors.map(e => '<li class="ny-event ny-event-error"><time>' + esc(fmtTime(e.at)) + '</time><b>' + esc(e.scope) + '</b><pre>' + esc(e.text) + '</pre></li>').join('') : '<li class="ny-empty">暂无错误记录。</li>';
      target.innerHTML = '<section class="ny-card" id="ny-debug-original"><h3>原版引擎状态</h3><dl class="ny-kv">' + [
        row("插件版本", "v" + version + " · " + (es.mode === "external" ? "复用外部原版" : "内嵌原版引擎")),
        row("原版引擎", es.mode + " · " + (es.status || "idle") + " · LittleWhiteBox " + (es.version || "—")),
        row("装载时间", es.at ? fmtTime(es.at) : (es.imported ? "导入中/未记录" : "尚未以内嵌路线导入")),
        row("运行自检", "XBTasks " + (facts.tasks ? "✓" : "—") + " · streaming " + (facts.streaming ? "✓" : "—") + " · initialized " + (facts.initialized ? "✓" : "—")),
        row("库路线", "engine=" + String(state.library.engine || "original") + " · schema " + String(state.library.version ?? "?")),
        row("当前草稿", item ? item.name + " · " + modelLabel(item.model) : "未选择"), row("酒馆当前预设", live || "未知"),
        row("最近应用", applied ? presetName(item) + " · " + String(applied.at || "已记录") : "暂无记录"),
        row("预设 / 附件库", state.library.presets.length + " 份预设 · " + state.library.scripts.length + " 个附件（仅随预设导出）"),
        row("旧路线", "旧自写任务运行时、仿制织机与摘要注入未在本路线启用"),
      ].join('') + '</dl></section><section class="ny-card" id="ny-debug-original-errors"><div class="ny-debug-head"><h3>Ny 捕获的错误 <small>' + errors.length + ' 条</small></h3></div><ol class="ny-event-list">' + erHtml + '</ol></section>';
      return;
    }
    let ls = null, lsErr = ""; try { ls = loomNs.getLoom ? loomNs.getLoom().stats() : null; } catch (e) { lsErr = e?.message || String(e); }
    const req = diag.lastRequest;
    const reqHtml = req ? '<details id="ny-debug-last-request" open><summary>最近一次请求 · ' + esc(fmtTime(req.at)) + ' · ' + esc(req.preset || "未知预设") + ' · ' + req.messages.length + ' 段 · ' + req.totalChars + ' 字</summary><div class="ny-debug-request">' + (req.messages.length ? req.messages.map(m => '<div class="ny-req-msg" data-req-index="' + m.index + '"><b>' + m.index + ' · ' + esc(m.role) + (m.name ? ' / ' + esc(m.name) : '') + '</b><span>' + m.length + ' 字</span><p>' + esc(m.preview) + (m.length > 80 ? '…' : '') + '</p></div>').join('') : '<p class="ny-empty">该请求没有可展示的消息段（例如纯 prompt 请求以外形态）。</p>') + '</div>' + (Object.keys(req.params || {}).length ? '<p class="ny-note">采样参数：' + esc(Object.entries(req.params).map(([k,v]) => k + '=' + v).join(' · ')) + '</p>' : '') + '</details>' : '<p class="ny-empty" id="ny-debug-last-request">尚未捕获请求。发送一轮生成（或手动运行任务 / 整理织机）后回到此页查看组装结果。仅记录最近一次，不保存完整正文。</p>';
    const events = diag.events.slice(-100).reverse();
    const errors = diag.errors.slice(-100).reverse();
    const evHtml = events.length ? events.map(e => '<li class="ny-event ny-event-' + esc(e.level || 'info') + '"><time>' + esc(fmtTime(e.at)) + '</time><b>' + esc(e.type) + '</b><span>' + esc(e.detail) + '</span></li>').join('') : '<li class="ny-empty">暂无事件。预设操作、规则导入、织机整理与请求记录会出现在这里。</li>';
    const erHtml = errors.length ? errors.map(e => '<li class="ny-event ny-event-error"><time>' + esc(fmtTime(e.at)) + '</time><b>' + esc(e.scope) + '</b><pre>' + esc(e.text) + '</pre></li>').join('') : '<li class="ny-empty">暂无错误记录。</li>';
    target.innerHTML = '<section class="ny-card"><h3>调试信息</h3><dl class="ny-kv" id="ny-debug">' + [
      row("插件版本", "v" + version), row("库结构", "schema " + String(state.library.version ?? "?")),
      row("运行时开关", state.library.enabled !== false ? "已启用（任务 / 摘要 / 卡片）" : "已停用"),
      row("当前草稿", item ? item.name + " · " + modelLabel(item.model) : "未选择"), row("酒馆当前预设", live || "未知"),
      row("独立运行", item ? (item.localMode === false ? "兼容宿主任务（保留宏与任务段）" : "已开启（本地占位符）") : "—"),
      row("最近应用", applied ? presetName(item) + " · " + String(applied.at || "已记录") + " · 预算 " + String(applied.budget ?? "—") : "暂无记录"),
      row("预设 / 附件库", state.library.presets.length + " 份预设 · " + state.library.scripts.length + " 个附件脚本"),
      row("本地三级摘要", state.library.loomEnabled ? "已启用 · 自动整理" + (loomConfig(item || {}).auto ? "开" : "关") : "未启用"),
    ].join('') + '</dl></section>'
      + '<section class="ny-card" id="ny-debug-request"><h3>最近一次请求组装</h3>' + reqHtml + '</section>'
      + '<section class="ny-card" id="ny-debug-loom"><h3>织机缓存统计</h3>' + (lsErr ? '<p class="ny-error">读取失败：' + esc(lsErr) + '</p>' : ls ? '<dl class="ny-kv">' + row("会话桶 / 快照", String(ls.keys || 0) + " 个 / " + String(ls.snapshots || 0) + " 份") + row("进行中 / 累计生成", String(ls.pending || 0) + " 个 / " + String(ls.calls || 0) + " 次") + row("最近 warm", fmtTime(ls.warmAt)) + row("最后活跃键", String(ls.lastKey || "—")) + row("当前参数", Object.entries(ls.opts || {}).filter(([k]) => ["levels","mergeEvery","l2Every","keepLastAi","coverageMin","budget","injectAt","auto"].includes(k)).map(([k,v]) => k + "=" + v).join(" · ")) + '</dl>' : '<p class="ny-empty">织机模块尚未加载。</p>') + '</section>'
      + '<section class="ny-card" id="ny-debug-log"><div class="ny-debug-head"><h3>事件日志 <small>最近 ' + events.length + ' / 100 条</small></h3><button type="button" class="ny-btn" data-debug-clear="events"' + (events.length ? '' : ' disabled') + '>清空日志</button></div><ol class="ny-event-list" id="ny-debug-events">' + evHtml + '</ol></section>'
      + '<section class="ny-card" id="ny-debug-errors"><div class="ny-debug-head"><h3>错误列表 <small>' + errors.length + ' 条</small></h3><button type="button" class="ny-btn" data-debug-clear="errors"' + (errors.length ? '' : ' disabled') + '>清空错误</button></div><ol class="ny-event-list" id="ny-debug-error-list">' + erHtml + '</ol></section>';
  }


  // ── 配置 tab 下半：高级调参（AP 面板可独立能力：采样 / 自定义参数 / 元指令 / 历史裁剪 / 缓存标记） ──
  function renderTuning() {
    const target = $("#ny-tuning", root); if (!target) return;
    const item = selectedItem();
    if (!item) { target.innerHTML = ""; return; }
    if (originalRoute()) { target.innerHTML = `<section class="ny-card" id="ny-tuning-original"><h3>高级调参 · 旧路线兼容</h3><p class="ny-note">原版路线直接沿用原件与 LittleWhiteBox 的采样/请求设置，保证原界面行为一致。采样覆盖、元指令、历史裁剪、缓存标记与双马尾四项抽取只作用于显式 legacy 库，这里不写入也不伪装生效。</p></section>`; return; }
    item.tuning = mergeTuning(item.tuning);
    const t = item.tuning;
    const wasOpen = $("#ny-tuning-box", target)?.open === true;
    const num = (key) => `<label class="ny-field ny-tune-num"><span>${esc(SAMPLING_LABELS[key])}</span><input class="ny-num" type="number" step="any" id="ny-tune-sampling-${key}" value="${t.sampling[key] ?? ""}" placeholder="默认"></label>`;
    target.innerHTML = `<details class="ny-card" id="ny-tuning-box"${wasOpen ? " open" : ""}><summary>高级调参 · ${Object.keys(t.sampling).length ? Object.keys(t.sampling).length + " 项采样" : "未覆盖采样"}${t.meta.enabled ? " · 元指令" : ""}${t.history.enabled ? " · 裁剪历史" : ""}${t.cache.enabled ? " · 缓存标记" : ""}</summary>
      <p class="ny-note">只作用于本插件自己发出的请求（任务 / 织机 / 摘要），留空即沿用宿主设置。改动先写入当前预设草稿，点击应用后生效。</p>${state.tuningError ? `<p class="ny-note ny-error" id="ny-tuning-error" role="alert">上次修改未保存：${esc(state.tuningError)}</p>` : ""}
      <div class="ny-grid ny-tune-sampling">${SAMPLING_KEYS.map(num).join("")}</div><p class="ny-note">采样覆盖在请求副本上生效；数字必须有限，留空表示交给宿主。自定义参数与采样冲突时，以采样覆盖为准。</p>
      <label class="ny-memory-slot"><span>自定义参数（每行 key=value，# 注释；覆盖/补充请求顶层参数）</span><textarea class="text_pole" rows="4" id="ny-tune-custom-params" aria-label="自定义参数">${esc(stringifyCustomParams(t.customParams))}</textarea></label><p class="ny-note">true / false / null、数字、JSON 对象或数组自动转类型，其余按字符串写入。messages、prompts、prompt、extensions 等结构键不会被覆盖；非法行会报错并保留上次有效草稿。</p>
      <label class="ny-field"><input type="checkbox" id="ny-tune-meta" ${t.meta.enabled ? "checked" : ""}><span>注入元指令</span></label><p class="ny-note">开启且正文非空时，把元指令作为 system 消息插入到所选位置（仅处理 messages 或 prompts 请求）。</p>
      <div class="ny-row ny-wrap"><label>位置 <select id="ny-tune-meta-pos">${META_POSITIONS.map((p) => `<option value="${p}" ${t.meta.position === p ? "selected" : ""}>${p === "system-start" ? "system 开头" : "system 末尾"}</option>`).join("")}</select></label></div>
      <label class="ny-memory-slot"><span>元指令正文</span><textarea class="text_pole" rows="4" id="ny-tune-meta-text" aria-label="元指令正文">${esc(t.meta.text)}</textarea></label>
      <label class="ny-field"><input type="checkbox" id="ny-tune-history" ${t.history.enabled ? "checked" : ""}><span>裁剪转发历史（保留 system）</span></label>
      <div class="ny-row ny-wrap"><label>保留最近 <input class="ny-num" type="number" min="1" step="1" id="ny-tune-keep-last" value="${t.history.keepLast}"> 条</label><label>最多 <input class="ny-num" type="number" min="1" step="1" id="ny-tune-history-max" value="${t.history.maxChars ?? ""}" placeholder="不限"> 字符</label></div><p class="ny-note">裁剪只移除较早的对话消息，system 保留；保留最近条数必须是正整数。「最多字符」留空不限，填写后丢弃较早消息直至不超过上限。</p>
      <label class="ny-field"><input type="checkbox" id="ny-tune-cache" ${t.cache.enabled ? "checked" : ""}><span>写入缓存标记（extensions.nyCache）</span></label><p class="ny-note">仅在本插件请求上写入 extensions.nyCache.enabled = true 供宿主/上游识别；是否真正复用缓存由宿主与模型服务决定，本插件不改写宿主缓存策略。</p>
      <hr class="ny-sep"><div class="ny-row ny-wrap ny-tune-quick"><b>双马尾能力（默认全关，仅处理本插件请求）</b><button type="button" class="ny-btn" id="ny-tune-tw-enable" data-tuning-action="tw-on">一键开启四项</button><button type="button" class="ny-btn" id="ny-tune-tw-disable" data-tuning-action="tw-off">全部关闭</button></div><p class="ny-note">四项互相独立，可单独勾选。均为请求副本上的文本处理，不改聊天原文。</p>
      <label class="ny-field"><input type="checkbox" id="ny-tune-tw-padding" ${t.twinTail?.padding ? "checked" : ""}><span>垫片注入 · 在 system 末尾追加垫片文本（垫片为空时不写入）</span></label>
      <label class="ny-memory-slot"><span>垫片文本（可空）</span><textarea class="text_pole" rows="2" id="ny-tune-tw-padding-text" aria-label="垫片文本">${esc(t.twinTail?.paddingText ?? "")}</textarea></label>
      <label class="ny-field"><input type="checkbox" id="ny-tune-tw-cleaning" ${t.twinTail?.cleaning ? "checked" : ""}><span>输出清洗 · 从 assistant 历史内容去除零宽字符、成对垫片与 postscript 段（仅当轮请求）</span></label>
      <label class="ny-field"><input type="checkbox" id="ny-tune-tw-recovery" ${t.twinTail?.recovery ? "checked" : ""}><span>文本工具调用恢复 · 归一 assistant 历史中文本形式的工具调用片段（仅当轮请求）</span></label>
      <label class="ny-field"><input type="checkbox" id="ny-tune-tw-dedupe" ${t.twinTail?.dedupe ? "checked" : ""}><span>SESSION-ID 去重 · 合并 messages 中内容完全相同的消息</span></label><p class="ny-note">双马尾说明：垫片注入还要求 messages 请求且垫片文本非空；清洗与恢复只处理后发的 assistant 历史，不动 system 与 user；去重按全文精确匹配。修改后可在「调试」查看最近一次请求确认效果。</p></details>`;
  }

  /** 双马尾快捷开关：真实写入 item.tuning.twinTail 草稿。 */
  function handleTuningAction(btn) {
    const item = selectedItem(); if (!item) return;
    const tuning = (item.tuning = mergeTuning(item.tuning));
    const on = btn.dataset.tuningAction === "tw-on";
    Object.assign(tuning.twinTail, { padding: on, cleaning: on, recovery: on, dedupe: on });
    if (on && !String(tuning.twinTail.paddingText ?? "").trim()) tuning.twinTail.paddingText = "。";
    state.tuningError = null; persistNow(); diag.event("高级调参", on ? "开启双马尾四项" : "关闭双马尾四项"); renderTuning(); const box = $("#ny-tuning-box", root); if (box) box.open = true; renderStatus(on ? "已开启双马尾四项并保存草稿（垫片为空时已填默认句号），点击应用后生效" : "已关闭双马尾四项并保存草稿，点击应用后生效");
  }

  /** 高级调参的字段落盘：只写 item.tuning，非法数字直接抛出可读错误。 */
  function editTuning(t, item) {
    const tuning = (item.tuning = mergeTuning(item.tuning));
    const key = t.id.slice("ny-tune-".length);
    if (key.startsWith("sampling-")) {
      const name = key.slice("sampling-".length);
      if (!SAMPLING_KEYS.includes(name)) throw Error("未知采样参数");
      const raw = String(t.value ?? "").trim();
      if (!raw) { delete tuning.sampling[name]; return; }
      const n = t.valueAsNumber;
      if (!Number.isFinite(n)) throw Error(SAMPLING_LABELS[name] + " 需要数字");
      tuning.sampling[name] = n;
      return;
    }
    if (key === "custom-params") { tuning.customParams = parseCustomParams(t.value); return; }
    if (key === "meta") { tuning.meta.enabled = t.checked; return; }
    if (key === "meta-pos") { tuning.meta.position = META_POSITIONS.includes(t.value) ? t.value : tuning.meta.position; return; }
    if (key === "meta-text") { tuning.meta.text = t.value; return; }
    if (key === "history") { tuning.history.enabled = t.checked; return; }
    if (key === "keep-last") {
      const n = t.valueAsNumber;
      if (!Number.isSafeInteger(n) || n < 1) throw Error("保留条数必须是正整数");
      tuning.history.keepLast = n; return;
    }
    if (key === "history-max") { const raw = String(t.value ?? "").trim(); if (!raw) { delete tuning.history.maxChars; return; } const n = t.valueAsNumber; if (!Number.isSafeInteger(n) || n < 1) throw Error("历史字符上限必须是正整数，留空表示不限"); tuning.history.maxChars = n; return; }
    if (key === "cache") { tuning.cache.enabled = t.checked; return; }
    if (key === "tw-padding") { tuning.twinTail.padding = t.checked; return; }
    if (key === "tw-padding-text") { tuning.twinTail.paddingText = t.value; return; }
    if (key === "tw-cleaning") { tuning.twinTail.cleaning = t.checked; return; }
    if (key === "tw-recovery") { tuning.twinTail.recovery = t.checked; return; }
    if (key === "tw-dedupe") { tuning.twinTail.dedupe = t.checked; return; }
    throw Error("未知调参项");
  }

  function renderStatus(text = "") { const node = $("#ny-status", root); if (node) node.textContent = text; }

  // ── 草稿编辑（根节点事件委托：单选组渲染在 #ny-options，其余控件在各自 tab） ──
  async function editDraft({ target: t }) {
    if (!t) return;
    if (t.id === "ny-enabled") {
      ensureLibrary(); state.library.enabled = t.checked; persistNow(); renderDebug();
      try { onRuntimeChange?.(); } catch {}
      renderStatus(t.checked ? "已启用本插件运行时（任务 / 摘要 / 卡片）" : "已停用本插件运行时（任务 / 摘要 / 卡片暂停）");
      return;
    }
    if (t.type === "file" || t.id === "ny-search") return;
    const item = selectedItem(); if (!item) return;
    try {
      state.tuningError = null;
      if (t.dataset.memory != null) {
        const c = st(), id = c?.chatId ?? c?.getCurrentChatId?.();
        if (!id || String(id) !== root.dataset.chat || !c.chatMetadata || !c.saveMetadata) throw Error("请打开聊天并重新选择预设");
        const memory = c.chatMetadata.nyLocalV3 ??= {};
        (memory[presetName(item)] ??= [])[Number(t.dataset.memory)] = t.value;
        await c.saveMetadata(); renderStatus("已保存至当前聊天"); return;
      }
      const field = /^ny-(budget|reply)-(mode|value)$/.exec(t.id);
      if (field) {
        const [, key, kind] = field;
        const n = $("#ny-" + key + "-value", root).valueAsNumber;
        if (!Number.isSafeInteger(n) || n < 1) throw Error("字数必须是正整数");
        item[key + "Mode"] = $("#ny-" + key + "-mode", root).value;
        item[key === "budget" ? key : "replyValue"] = n;
        if (key === "budget") { renderMemory(); const box = $("#ny-archive", root); if (box) box.open = true; }
        else renderGroups();
      }
      else if (t.id === "ny-local") { item.localMode = t.checked; renderMemory(); const box = $("#ny-context", root); if (box) box.open = true; }
      else if (t.dataset.task != null) {
        // 只写草稿覆盖 item.tasks，预设原件（含 scheduledTasks.disabled）保持不动。
        setTaskOverride(item, t.dataset.role, t.dataset.kind, t.checked);
        renderTasks();
        const box = $("#ny-tasks", root); if (box) box.open = true;
      }
      else if (t.id?.startsWith?.("ny-tune-")) { editTuning(t, item); renderTuning(); }
      else if (t.id === "ny-clean") item.clean = t.checked;
      else if (t.id === "ny-rules") { compileRules(t.value); item.rules = t.value; }
      else if (t.dataset.script != null) {
        const ids = new Set(item.attachments); const id = state.library.scripts[t.dataset.script].id;
        if (t.checked) ids.add(id); else ids.delete(id); item.attachments = [...ids];
      } else if (t.type === "number") {
        changeRange(item.preset, $("#ny-min", root).valueAsNumber, $("#ny-max", root).valueAsNumber);
      } else if (t.name?.startsWith("ny-")) {
        const key = t.name.slice(3);
        const ids = [...$("#ny-options", root).querySelectorAll(`[name="ny-${key}"]:checked`)].map(n => n.value).filter(Boolean);
        item.preset = applyChoicePreset(item.preset, { [key]: ids });
        if (key === "length") renderGroups();
      } else return;
      persistNow(); renderStatus("草稿已保存 · 点击应用后生效");
      renderHead(); renderDebug();
    } catch (e) { state.tuningError = e?.message || String(e); diag.error("保存草稿", e); render(); renderStatus(state.tuningError); }
  }

  async function applyCurrent() {
    const item = selectedItem(); if (!item) return announce("error", "请先选择预设");
    const scripts = state.library.scripts.filter(s => item.attachments?.includes(s.id));
    const name = presetName(item);
    // 合成只有一条路径：优先用入口注入的 composePreset，保证面板与 applyToHost 完全一致。
    const body = compose ? compose(item, scripts) : (() => {
      const copy = scripts.length ? attachHelperScripts(item.preset, scripts) : structuredClone(item.preset);
      const built0 = compilePreset(copy, item);
      const built = item.tasks && typeof item.tasks === "object" && Object.keys(item.tasks).length ? applyTasks(built0, item.tasks) : built0;
      if (item.localMode) convert(built);
      return built;
    })();
    const profile = { budget: item.localMode ? (item.budget ?? 800) : 0, mode: item.budgetMode ?? "atMost" };
    await onApply(name, body, profile);
    // commit 已把带 at 的记录写进库；这里重读并合并，保留 at，不用局部 profile 覆盖整条。
    state.library = getLibrary();
    // commit 会重读宿主库；草稿指针必须重新绑定到新库中的同一预设，避免后续编辑落在旧的孤立副本。
    if (state.current) state.current = state.library.presets.find(p => p.id === item.id) || null;
    mergeApplied(state.library, name, profile);
    persistNow();
    try { onRuntimeChange?.(); } catch {}
    render(); renderStatus(`已应用：${name}（酒馆当前：${resolveManager()?.getSelectedPresetName?.() ?? "未知"}）`);
  }

  // ── tabs ──────────────────────────────────────────────────────────────
  function setTab(id, { focus = false } = {}) {
    if (!PANEL_TABS.includes(id)) id = PANEL_TABS[0];
    const body = root ? $("#ny-body", root) : null;
    if (body && state.tab && state.tab !== id) { state.scroll ??= {}; state.scroll[state.tab] = body.scrollTop; }
    state.tab = id;
    if (!root) return;
    root.querySelectorAll("[data-tab]").forEach(btn => {
      const on = btn.dataset.tab === id;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-selected", String(on));
      btn.tabIndex = on ? 0 : -1;
      if (on && focus) { try { btn.focus({ preventScroll: true }); } catch { btn.focus?.(); } }
    });
    root.querySelectorAll("[data-tab-panel]").forEach(panel => { panel.hidden = panel.dataset.tabPanel !== id; });
    if (id === "memory") { try { renderMemory(); } catch (e) { diag.error("记忆面板刷新", e); } }
    // 原版织机可能晚于 Ny 面板加载：每次切到织机页重新检活，避免保留禁用的旧入口。
    if (id === "loom" && originalRoute()) { try { renderLoom(); } catch (e) { diag.error("原版织机检活", e); } }
    if (body) body.scrollTop = state.scroll?.[id] ?? 0;
  }

  // ── DOM 骨架 ──────────────────────────────────────────────────────────
  function template() {
    const nav = tabsDef.map((t, i) => `<button type="button" role="tab" class="ny-tab${i === 0 ? " on" : ""}" id="ny-tab-${t.id}" data-tab="${t.id}" aria-selected="${i === 0}" aria-controls="ny-tabpanel-${t.id}" tabindex="${i === 0 ? 0 : -1}" title="${esc(t.label)}">${t.icon}<span>${esc(t.label)}</span></button>`).join("");
    const panels = tabsDef.map((t, i) => `<section role="tabpanel" class="ny-tab-panel" id="ny-tabpanel-${t.id}" data-tab-panel="${t.id}" aria-labelledby="ny-tab-${t.id}"${i === 0 ? "" : " hidden"}>${panes[t.id]}</section>`).join("");
    return [
      `<header class="ny-panel-head">`,
      `<div class="ny-panel-logo" aria-hidden="true">${icons.layers}</div>`,
      `<div class="ny-grow"><div class="ny-panel-title ny-ellipsis" id="ny-panel-title">Ny Preset</div><div class="ny-panel-sub ny-ellipsis" id="ny-panel-sub"></div></div>`,
      `<label class="ny-switch" title="启用本插件运行时（任务 / 摘要 / 卡片）"><input type="checkbox" id="ny-enabled" role="switch" aria-label="启用 Ny 运行时"><span class="ny-switch-track" aria-hidden="true"></span></label>`,
      `<button type="button" class="ny-icon-btn" data-close aria-label="关闭" title="关闭">${icons.close}</button>`,
      `</header>`,
      `<nav class="ny-tabs${tabsDef.length > 6 ? " many" : ""}" role="tablist" aria-label="Ny Preset 分区">${nav}</nav>`,
      `<main class="ny-panel-body scroll" id="ny-body" tabindex="-1">${panels}</main>`,
      `<datalist id="ny-sizes">${[400, 800, 1200, 1800, 2400, 3200, 5000].map(n => `<option value="${n}"></option>`).join("")}</datalist>`,
      `<footer class="ny-footer"><span id="ny-status" class="ny-status" role="status" aria-live="polite"></span><button type="button" id="ny-undo" class="ny-btn">撤销应用</button><button type="button" id="ny-apply" class="ny-btn ny-btn-primary">应用到酒馆</button></footer>`,
    ].join("");
  }

  function bind(selector, action) {
    $(selector, root).onclick = async e => { const btn = e.currentTarget; btn.disabled = true; try { await action(e); } catch (err) { renderStatus(err.message); } finally { btn.disabled = false; } };
  }

  function onKeydown(e) {
    if (!root) return;
    if (e.key === "Escape") { if (e.isComposing) return; e.preventDefault(); close(); return; }
    const tabBtn = e.target?.closest?.("[data-tab]");
    if (tabBtn && root.contains(tabBtn) && ["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      const idx = PANEL_TABS.indexOf(tabBtn.dataset.tab);
      const next = e.key === "Home" ? 0 : e.key === "End" ? PANEL_TABS.length - 1 : (idx + (e.key === "ArrowRight" ? 1 : -1) + PANEL_TABS.length) % PANEL_TABS.length;
      setTab(PANEL_TABS[next], { focus: true });
    }
  }

  function onDrawerClass() {
    const drawer = document.getElementById(DRAWER_ID);
    if (!root || !drawer) return;
    if (!drawer.classList.contains("openDrawer")) close({ restoreFocus: false });
  }

  function close({ restoreFocus = true } = {}) {
    const el = root; if (!el) return;
    try { taskUnsub?.(); } catch {}
    try { diagUnsub?.(); } catch {}
    taskUnsub = null; taskUnsubController = null;
    try { drawerObserver?.disconnect(); } catch {}
    drawerObserver = null;
    document.removeEventListener("keydown", onKeydown, true);
    root = null;
    const parent = el.parentElement;
    if (parent && parent.id === DRAWER_ID) {
      parent.classList.remove("ny-panel-covering");
      el.remove();
    } else { el.remove(); layer?.remove(); }
    layer = null;
    const back = lastFocus; lastFocus = null;
    if (restoreFocus && back && back.isConnected !== false) { try { back.focus?.({ preventScroll: true }); } catch {} }
  }

  /** 与当前有效的任务控制器保持订阅；运行时重接线后自动退订旧 channel 并重订。 */
  function ensureTaskSubscription() {
    if (!root || !controller || typeof controller.subscribe !== "function") return;
    if (taskUnsub && taskUnsubController === controller) return;
    try { taskUnsub?.(); } catch (e) {}
    taskUnsub = null; taskUnsubController = null;
    let active = true;
    const unsub = controller.subscribe(() => {
      if (!active || !root) return;
      if (taskRenderQueued) return; taskRenderQueued = true;
      const flush = () => { taskRenderQueued = false; if (root && active) { renderTaskConsole(); if (state.tab === "memory") { try { renderMemory(); } catch (e) { diag.error("记忆面板刷新", e); } } try { onRuntimeChange?.(); } catch (e) {} } };
      if (typeof queueMicrotask === "function") queueMicrotask(flush); else Promise.resolve().then(flush);
    });
    taskUnsub = () => { active = false; try { unsub?.(); } catch (e) {} };
    taskUnsubController = controller;
  }

  function open() {
    if (root && root.isConnected !== false) {
      if (root.parentElement?.id === DRAWER_ID) openDrawer(root.parentElement);
      return;
    }
    root = null; layer = null;
    state.library = getLibrary(); state.current = null; ensureLibrary();
    state.tab = PANEL_TABS.includes(state.tab) ? state.tab : PANEL_TABS[0];
    lastFocus = typeof document !== "undefined" ? document.activeElement : null;
    const drawer = document.getElementById(DRAWER_ID);
    root = document.createElement("main");
    root.id = "ny-preset";
    root.className = "ny-panel";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "Ny Preset");
    root.tabIndex = -1;
    root.innerHTML = template();
    if (drawer) {
      // 清掉可能残留的旧覆盖层，再把面板挂成抽屉的直接子节点并覆盖它。
      drawer.querySelectorAll(":scope > #ny-preset").forEach(n => n.remove());
      root.dataset.mount = "drawer";
      drawer.append(root);
      drawer.classList.add("ny-panel-covering");
      openDrawer(drawer);
      drawerObserver = new MutationObserver(() => { if (root && !document.getElementById(DRAWER_ID)?.classList.contains("openDrawer")) close({ restoreFocus: false }); });
      drawerObserver.observe(drawer, { attributes: true, attributeFilter: ["class"] });
    } else {
      layer = document.createElement("div");
      layer.className = "ny-preset-layer";
      layer.id = "ny-preset-layer";
      root.dataset.mount = "standalone";
      root.classList.add("ny-standalone");
      layer.append(root);
      document.body.append(layer);
      layer.addEventListener("click", e => { if (e.target === layer) close(); });
    }
    document.addEventListener("keydown", onKeydown, true);
    root.addEventListener("change", (e) => {
      const t = e.target; if (!t) return;
      if (t.id === "ny-loom-local" || t.id === "ny-loom-auto" || t.dataset?.loomField) { void saveLoomField(t); return; }
      if (t.id === "ny-rule-file") { const f = t.files?.[0]; if (f) void importRulesFile(f).catch(err => { renderStatus(err?.message || String(err)); }); return; }
      void editDraft(e);
    });
    root.addEventListener("click", (e) => {
      const taskBtn = e.target?.closest?.("[data-task-run], [data-task-cancel], [data-task-clear]");
      if (taskBtn && root?.contains(taskBtn)) { e.preventDefault(); handleTaskControl(taskBtn); return; }
      const presetBtn = e.target?.closest?.("[data-preset-action]");
      if (presetBtn && root?.contains(presetBtn)) { e.preventDefault(); void handlePresetAction(presetBtn).catch(err => { diag.error("预设管理", err); renderStatus(err?.message || String(err)); }); return; }
      const archiveBtn = e.target?.closest?.("[data-archive-delete], [data-archive-clear]");
      if (archiveBtn && root?.contains(archiveBtn)) { e.preventDefault(); void handleArchiveControl(archiveBtn).catch(err => { diag.error("档案管理", err); renderStatus(err?.message || String(err)); }); return; }
      const tuneBtn = e.target?.closest?.("[data-tuning-action]");
      if (tuneBtn && root?.contains(tuneBtn)) { e.preventDefault(); void handleTuningAction(tuneBtn).catch(err => { diag.error("双马尾", err); renderStatus(err?.message || String(err)); }); return; }
      const ruleBtn = e.target?.closest?.("[data-rule-action]");
      if (ruleBtn && root?.contains(ruleBtn)) { e.preventDefault(); void handleRuleAction(ruleBtn).catch(err => { diag.error("规则工具", err); renderStatus(err?.message || String(err)); }); return; }
      const loomBtn = e.target?.closest?.("[data-loom-action]");
      if (loomBtn && root?.contains(loomBtn)) { e.preventDefault(); if (!loomBtn.disabled) { loomBtn.disabled = true; void handleLoomAction(loomBtn); } return; }
      const clearDiag = e.target?.closest?.("[data-debug-clear]");
      if (clearDiag && root?.contains(clearDiag)) { e.preventDefault(); if (clearDiag.dataset.debugClear === "events") diag.events.length = 0; else diag.errors.length = 0; diag.emit(); renderDebug(); renderStatus(clearDiag.dataset.debugClear === "events" ? "已清空事件日志" : "已清空错误列表"); return; }
      const closer = e.target?.closest?.("[data-close]"); if (closer && root?.contains(closer)) close();
      const tab = e.target?.closest?.("[data-tab]"); if (tab && root?.contains(tab)) setTab(tab.dataset.tab);
    });
    $("#ny-preset-file", root).addEventListener("change", e => { const f = e.target.files[0]; if (f) onImportPreset(f).catch(err => renderStatus(err.message)); });
    $("#ny-script-file", root).addEventListener("change", e => { const f = e.target.files[0]; if (f) onImportScript(f).catch(err => renderStatus(err.message)); });
    bind("#ny-built", async () => {
      for (const name of bundled) {
        if (!state.library.presets.some(p => p.filename === name)) {
          const res = await fetch(asset("presets/" + name));
          if (!res.ok) throw Error(`资源读取失败 ${res.status}`);
          const preset = parsePreset(await res.text());
          const id = detectModel(preset, name) + ":" + name;
          // 内置预设入库时就把任务周期编译好，面板与运行时都能直接读 tasks。
          state.library.presets.push({ id, name: name.replace(/.json$/i, ""), model: detectModel(preset, name), preset, filename: name, tasks: tasksOf ? tasksOf(preset) : {}, localMode: true });
        }
      }
      state.library.selectedId = state.library.presets[0]?.id || null;
      persistNow(); render();
    });
    bind("#ny-loom", async () => {
      const res = await fetch(asset("scripts/saussure-context-loom-v1.3.0.json"));
      if (!res.ok) throw Error(`资源读取失败 ${res.status}`);
      const payload = JSON.parse(await res.text());
      const { script, gzipShell } = makeHelperScript("saussure-context-loom-v1.3.0.json", payload);
      state.library.scripts = [...(state.library.scripts || []).filter(s => s.id !== script.id && s.content !== script.content), { ...script, gzipShell }];
      persistNow(); renderScripts(); renderStatus(gzipShell ? "已导入 Gzip 自解压语境织机（请勾选附件，默认禁用）" : "已导入助手脚本（默认禁用）");
    });
    bind("#ny-undo", async () => {
      const ok = await undoActivate();
      state.library = getLibrary();
      render();
      renderStatus(ok ? "已撤销，回选到上一个预设" : "没有可撤销的应用记录");
    });
    bind("#ny-apply", applyCurrent);
    // 运行时可能在面板首次打开后才 wire 完成；订阅必须跟随当前 controller，而不是在 open 时一次性绑定空壳。
    ensureTaskSubscription();
    diagUnsub = diag.subscribe(() => { if (root && state.tab === "debug") renderDebug(); });
    render();
    setTab(state.tab);
  }

  function render() {
    if (!root) return;
    ensureLibrary();
    renderHead(); renderPresets(); renderGroups(); renderTuning(); renderMemory(); renderTasks(); renderRules(); renderLoom(); renderScripts(); renderDebug();
    const live = resolveManager()?.getSelectedPresetName?.();
    renderStatus(`草稿：${selectedItem()?.model ?? "未选择"} · 酒馆：${live || "未知"}`);
  }

  return { open, close, render, applyCurrent, setTab, isOpen: () => !!(root && root.isConnected !== false), get state() { return state; }, set state(v) { state = v; } };
}
