// Ny Preset · 单插件统一入口（0.6.1）
// 独立运行：不依赖 Tavern Helper / LittleWhiteBox / Ny-bagu-remover；
// 附件只作为"可选数据"写入预设的 extensions.tavern_helper.scripts，运行时由本插件自带。
import { createPanel } from "./src/panel.js";
import { activate, announce, loadLibrary, resolveManager, saveLibrary, st } from "./src/host.js";
import { boot } from "./src/bootstrap.js";
import { convert, register as registerContext, renderCards, setHooks } from "./src/context.js";
import { parsePreset, detectModel, makeHelperScript, attachHelperScripts } from "./src/model.js";
import { compilePreset, defaults } from "./src/options.js";
import { compileTasks, applyTasks } from "./src/runtime.js";
import { toHostRequest } from "./src/lwb.js";
import { applyTuning, applyRequestOverrides, mergeTuning, trimHistory } from "./src/tuning.js";
import { injectHeadPadding, stripLeakedInjected, recoverTextToolCall, dedupeSessionId } from "./src/twin-tail.js";

export const VERSION = "0.6.1";
export const SCHEMA = 3;
export const PANEL_BUTTON_ID = "ny-preset-open";
export const BUILTIN_PRESETS = ["Ny-Gemini-1.4.5_SogonSigon_1.json", "Ny-Claude-1.6.8_SogonSigon.json"];

export const presetNameOf = (item) => `Ny · ${String(item?.name ?? "").replace(/\.json$/i, "")}`;

/** 从预设原件编译出面板用的任务开关（角色 → {enabled, interval}）。 */
export function tasksOf(preset) {
  try {
    const compiled = compileTasks(preset);
    const out = {};
    for (const role of ["sigon", "sogon", "archive"]) {
      const entry = compiled?.[role];
      // 预设里没有该角色的主程序（interval 0 / 无主程序）时不落库，避免面板出现空任务。
      if (!entry || entry.hasMain === false || !(Number(entry.interval) > 0)) continue;
      out[role] = { enabled: entry.enabled !== false, interval: Number(entry.interval) };
    }
    return out;
  } catch { return {}; }
}

const libraryDefaults = () => ({
  version: SCHEMA, enabled: true, presets: [], selectedId: null, scripts: [],
  appliedPresetName: null, applied: {}, loomEnabled: false, loom: {}, builtins: null, updatedAt: null,
});

const itemDefaults = (item) => ({
  id: String(item?.id ?? ""),
  name: String(item?.name ?? "Ny 预设"),
  model: item?.model ?? "custom",
  filename: String(item?.filename ?? ""),
  preset: item?.preset ?? null,
  localMode: item?.localMode !== false,
  replyMode: item?.replyMode ?? "none",
  // 注意 Number(null) === 0：必须显式排除 null/undefined，否则二次迁移会把 null 变成 0（破坏幂等）。
  replyValue: item?.replyValue != null && Number.isFinite(Number(item.replyValue)) ? Number(item.replyValue) : null,
  budget: item?.budget != null && Number.isFinite(Number(item.budget)) ? Number(item.budget) : 800,
  budgetMode: item?.budgetMode ?? "atMost",
  clean: item?.clean === true,
  rules: typeof item?.rules === "string" ? item.rules : defaults,
  attachments: Array.isArray(item?.attachments) ? [...new Set(item.attachments.filter((id) => typeof id === "string" && id))] : [],
  tasks: item?.tasks && typeof item.tasks === "object" ? { ...item.tasks } : {},
  // 织机配置：此前白名单漏了这六个字段，ensureLoom 只能读到恒默认值。
  levels: item?.levels != null && Number.isFinite(Number(item.levels)) ? Number(item.levels) : 3,
  keepLastAi: item?.keepLastAi != null && Number.isFinite(Number(item.keepLastAi)) ? Number(item.keepLastAi) : 4,
  coverageMin: item?.coverageMin != null && Number.isFinite(Number(item.coverageMin)) ? Number(item.coverageMin) : 0.6,
  trim: typeof item?.trim === "boolean" ? item.trim : true,
  mergeEvery: item?.mergeEvery != null && Number.isFinite(Number(item.mergeEvery)) ? Number(item.mergeEvery) : 4,
  l2Every: item?.l2Every != null && Number.isFinite(Number(item.l2Every)) ? Number(item.l2Every) : 2,
  // 高级调参（AP 面板能力）：白名单漏了它就会被迁移吞掉，面板改完一刷新就丢。
  tuning: mergeTuning(item?.tuning),
});

/** 把任意历史版本库升级到当前 schema。幂等，纯函数。 */
export function migrateLibrary(raw) {
  const from = Number(raw?.version ?? (raw?.presets ? 2 : 1));
  const out = { ...libraryDefaults(), ...(raw && typeof raw === "object" ? raw : {}) };
  out.version = SCHEMA;
  if (!Array.isArray(out.presets)) out.presets = [];
  if (!Array.isArray(out.scripts)) out.scripts = [];
  if (!out.applied || typeof out.applied !== "object") out.applied = {};
  if (!out.loom || typeof out.loom !== "object") out.loom = {};
  out.loomEnabled = out.loomEnabled === true;
  // 运行时总开关（面板头部 switch）：旧库缺省为启用；任务 / 摘要 / 卡片都受它控制，应用预设不受影响。
  out.enabled = out.enabled !== false;
  const seen = new Set();
  out.presets = out.presets
    .filter((item) => item && typeof item === "object" && item.preset && Array.isArray(item.preset.prompts))
    .map(itemDefaults)
    .map((item) => (Object.keys(item.tasks).length ? item : { ...item, tasks: tasksOf(item.preset) }))
    .filter((item) => {
      if (!item.id || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  out.scripts = out.scripts.filter((s) => s && typeof s === "object" && typeof s.content === "string" && s.id);
  if (out.selectedId && !out.presets.some((p) => p.id === out.selectedId)) out.selectedId = out.presets[0]?.id ?? null;
  if (!out.selectedId && out.presets.length) out.selectedId = out.presets[0].id;
  const migrated = from !== SCHEMA;
  return { library: out, migrated, from, to: SCHEMA };
}

/** 组合最终要写入酒馆的预设对象。纯函数，面板与测试共用。 */
export function composePreset(item, scripts = [], options = {}) {
  if (!item?.preset) throw Error("预设为空");
  const base = scripts.length ? attachHelperScripts(item.preset, scripts) : structuredClone(item.preset);
  // 编译层统一负责：手选 → 字数 → 双容器同序（100000/100001）→ 去八股正则。
  // 任务开关按 item.tasks 覆盖写回编译副本的 prompt_order（原件不动；未匹配的角色保持原样）。
  const compiled = compilePreset(base, item);
  const overrides = item.tasks && typeof item.tasks === "object" && Object.keys(item.tasks).length ? item.tasks : null;
  const body = overrides ? applyTasks(compiled, overrides) : compiled;
  // 卡片能力接管 4 条原生渲染正则，避免两只手同时改 disabled（未接 cards 时跳过）。
  if (planRules) { try { planRules(body); } catch (e) { console.error("[Ny Preset] host rules", e); } }
  if (item.localMode !== false && options.convert !== false) convertForLocal(body);
  return body;
}

let convertForLocal = convert;
export function setConvert(fn) { convertForLocal = typeof fn === "function" ? fn : convert; }

let planRules = null;
export function setPlanRules(fn) { planRules = typeof fn === "function" ? fn : null; }

/** 保存 + 选中；一次调用完成首次应用，失败抛出可读错误。 */
export async function applyToHost(item, scripts, deps = {}) {
  const body = composePreset(item, scripts, deps);
  const profile = { budget: item.localMode === false ? 0 : (item.budget ?? 800), mode: item.budgetMode ?? "atMost" };
  const name = await commit(presetNameOf(item), body, profile, deps);
  return { name, body, profile };
}

/** 只负责"落盘 + 选中 + 校验"，供面板直接提交已合成的预设体。 */
export async function commit(name, body, profile = {}, deps = {}) {
  const get = deps.st ?? st;
  const save = deps.activate ?? activate;
  const pick = deps.resolveManager ?? resolveManager;
  const manager = pick();
  if (!manager) throw Error("请先切换到聊天补全（Chat Completion）接口");
  await save(manager, name, body);
  const selected = await Promise.resolve(manager.getSelectedPresetName?.());
  if (selected !== name) throw Error(`应用后未选中目标预设（当前：${selected || "未知"}）`);
  // host.activate 已写入 appliedPresetName，模块内库对象可能过期，重新读取再合并。
  library = null;
  const lib = getLibrary();
  (lib.applied ??= {})[name] = { ...profile, at: new Date().toISOString() };
  lib.appliedPresetName = name;
  persist(lib);
  return name;
}

let panel = null;
let library = null;

function persist(lib) {
  library = lib;
  saveLibrary(lib);
}

export function getLibrary() {
  if (!library) library = migrateLibrary(loadLibrary()).library;
  return library;
}

const activeName = () => resolveManager()?.getSelectedPresetName?.() ?? "";
export function activeItem() {
  const name = activeName();
  if (!name.startsWith("Ny · ")) return null;
  return getLibrary().presets.find((p) => presetNameOf(p) === name) ?? null;
}

export function openPanel() {
  if (!panel) {
    panel = createPanel({
      getLibrary,
      persist,
      announce,
      baseUrl: import.meta.url,
      version: VERSION,
      compose: (item, scripts) => composePreset(item, scripts),
      tasksOf,
      onImportPreset: importPresetFile,
      onImportScript: importScriptFile,
      onApply: (name, body, profile) => commit(name, body, profile),
    });
  }
  panel.open();
  return panel;
}

export async function importPresetFile(file) {
  const text = typeof file === "string" ? file : await file.text();
  const name = typeof file === "string" ? "imported.json" : file.name;
  const preset = parsePreset(text);
  const lib = getLibrary();
  const model = detectModel(preset, name);
  const id = `${model}:${name}`;
  const item = itemDefaults({ id, name: name.replace(/\.json$/i, ""), model, preset, filename: name });
  const idx = lib.presets.findIndex((p) => p.id === id);
  if (idx >= 0) lib.presets[idx] = item; else lib.presets.push(item);
  lib.selectedId = id;
  persist(lib);
  announce("success", `已导入 ${name}`);
  return item;
}

export async function importScriptFile(file) {
  const text = typeof file === "string" ? file : await file.text();
  const name = typeof file === "string" ? "script.json" : file.name;
  const payload = JSON.parse(text.replace(/^\uFEFF/, ""));
  const { script, gzipShell } = makeHelperScript(name, payload);
  const lib = getLibrary();
  lib.scripts = [...lib.scripts.filter((s) => s.id !== script.id && s.content !== script.content), { ...script, gzipShell }];
  persist(lib);
  announce("info", gzipShell ? "已导入 Gzip 自解压语境织机（默认禁用）" : "已导入助手脚本（默认禁用）");
  return script;
}

export function addMenuButton() {
  if (typeof document === "undefined") return false;
  if (document.getElementById(PANEL_BUTTON_ID)) return true;
  const host = document.querySelector("#extensions_settings, #extensionsMenu");
  if (!host) return false;
  const button = document.createElement("button");
  button.id = PANEL_BUTTON_ID;
  button.className = "menu_button";
  button.type = "button";
  button.textContent = "Ny Preset 面板";
  button.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); openPanel(); });
  host.append(button);
  return true;
}

// ── 运行时接线（可选模块，缺失时降级为纯预设模式） ─────────────────────
let runtimeHandle = null;
let loomApi = null;
let runtimeModule = null;
let generateChain = Promise.resolve();

const loomKey = (chatId, name) => `${chatId ?? "default"}::${name}`;
let loomModule = null;

/** 懒加载织机模块（缺失时返回 null，插件继续以纯预设模式运行）。 */
async function loadLoom() {
  if (loomModule) return loomModule;
  loomModule = await import("./src/loom.js").catch(() => null);
  return loomModule;
}

/** 用当前条目配置织机单例，并把上次会话的摘要缓存灌回实例。 */
function ensureLoom(mod, ctx) {
  const item = activeItem() ?? {};
  mod.setGenerator(guardedGenerate(ctx ?? st()));
  mod.configure({
    levels: Number.isFinite(item.levels) ? item.levels : 3,
    keepLastAi: Number.isFinite(item.keepLastAi) ? item.keepLastAi : 4,
    coverageMin: Number.isFinite(item.coverageMin) ? item.coverageMin : 0.6,
    budget: Number.isFinite(item.budget) ? item.budget : 800,
  });
  return mod.getLoom(mod.loadStore(getLibrary().loomStore, new Map()));
}

/** 包装 ctx.generate，禁止重入：任务/织机内部生成期间不再触发新任务。
 *  织机走两参 (promptString, options)；LWB 任务走单参对象 { messages, ...gen, ...api }，此处展开为宿主 ctx.generate 的顶层参数。 */
function guardedGenerate(ctx) {
  // 串行队列，不丢帧：旧实现 busyGenerate 直接返回 null，织机 warm 的并发分段生成被丢弃
  // （13 段只剩 1 段摘要）→ 覆盖率永远不达标 → apply 永远 keep_raw。排队后每段都会生成。
  return (prompt, options) => {
    if (typeof ctx?.generate !== "function") return Promise.resolve(null);
    let request;
    if (typeof prompt === "string") request = { prompt, ...(options ?? {}) };
    else if (prompt == null) request = options;
    else if (Array.isArray(prompt.messages)) request = toHostRequest(prompt);
    else request = prompt;
    // AP 调参收口：所有生成（任务 / 织机 / 卡片摘要）都从这里出去。
    request = tuneRequest(request, activeItem());
    const run = generateChain.then(() => ctx.generate(request));
    generateChain = run.then(() => null, () => null);
    return run;
  };
}

/** AP 调参的请求落地：采样覆盖 / 元指令 / 缓存标记 / 历史裁剪。
 *  只在草稿带 tuning 时生效；默认全关 → 请求与 0.6.0 逐字节一致。 */
export function tuneRequest(request, item) {
  if (!request || typeof request !== "object" || Array.isArray(request)) return request;
  const tuning = item?.tuning;
  if (!tuning || typeof tuning !== "object" || Array.isArray(tuning)) return request;
  const out = applyTuning(request, tuning);
  if (Array.isArray(out.messages)) out.messages = trimHistory(out.messages, tuning.history);
  applyTwinTail(out, tuning.twinTail);
  return applyRequestOverrides(out, { sampling: tuning.sampling });
}

/** 双马尾能力抽取（默认全关）：垫片注入 → SESSION-ID 去重 → 输出清洗（对历史 assistant 文本）。
 *  只在 tuning.twinTail 对应开关为 true 时改请求；关闭时对 out 零改动。 */
export function applyTwinTail(out, twinTail) {
  if (!out || typeof out !== "object" || !twinTail || typeof twinTail !== "object") return out;
  const pad = typeof twinTail.paddingText === "string" ? twinTail.paddingText.trim() : "";
  if (twinTail.padding === true && pad && Array.isArray(out.messages)) injectHeadPadding(out.messages, { systemText: pad, userText: pad });
  if (Array.isArray(out.messages)) {
    for (const m of out.messages) {
      if (typeof m?.content !== "string") continue;
      if (twinTail.dedupe === true) m.content = dedupeSessionId(m.content);
      if (twinTail.cleaning === true && m.role === "assistant") m.content = stripLeakedInjected(m.content);
      if (twinTail.recovery === true && m.role === "assistant") {
        const hit = recoverTextToolCall(m.content);
        if (hit && hit.content) m.content = hit.content;
      }
    }
  }
  return out;
}

/** 当前选中 Ny 预设的完整任务编译结果（含 LittleWhiteBox 声明式配置）；非 Ny 或无任何任务时返回 null。 */
function profileTasks() {
  if (getLibrary().enabled === false) return null;
  const item = activeItem();
  if (!item || !item.preset) return null;
  try {
    const compiled = compileTasks(item.preset, item.tasks && typeof item.tasks === "object" ? item.tasks : {});
    const roles = [compiled.sigon, compiled.sogon, compiled.archive].filter((e) => e && (e.hasMain || e.hasButton));
    return roles.length ? compiled : null;
  } catch { return null; }
}

/** 同步注入已缓存的语境摘要；无缓存或未启用时原样返回（失败保留原文）。 */
export function applyLoom(chat, ctx = st()) {
  const item = activeItem();
  if (!item || !getLibrary().loomEnabled || getLibrary().enabled === false) return false;
  if (!loomModule?.getLoom) { void refreshLoom(ctx); return false; }
  try {
    const api = ensureLoom(loomModule, ctx);
    const result = api.apply(chat, ctx || {}, []);
    if (result?.injected) {
      const lib = getLibrary();
      lib.loomStore = loomModule.dumpStore(api._store);
      persist(lib);
    }
    return result?.injected === true;
  } catch (e) { console.error("[Ny Preset] loom", e); return false; }
}

/** 异步刷新三级摘要（GENERATION_ENDED / MESSAGE_RECEIVED 后调用，失败静默保留原文）。 */
export async function refreshLoom(ctx = st()) {
  const item = activeItem();
  if (!item || !getLibrary().loomEnabled || getLibrary().enabled === false) return null;
  try {
    const mod = await loadLoom();
    if (!mod?.getLoom) return null;
    const api = ensureLoom(mod, ctx);
    const chat = Array.isArray(ctx?.chat) ? ctx.chat.slice() : [];
    const meta = { chatId: ctx?.chatId ?? ctx?.getCurrentChatId?.(), presetName: presetNameOf(item) };
    // warm 只补生成缺失的摘要层级，不做整轮 run；摘要留给下一轮同步注入。
    await api.warm(chat, meta);
    const lib = getLibrary();
    lib.loomStore = mod.dumpStore(api._store);
    persist(lib);
    return true;
  } catch { return null; }
}

/** 首次运行/版本变化时刷新内置双预设数据（离线时保留旧数据）。 */
export async function syncBuiltins() {
  const lib = getLibrary();
  const targets = lib.presets.filter((p) => BUILTIN_PRESETS.includes(p.filename));
  if (!targets.length || lib.builtins === VERSION) return 0;
  let updated = 0;
  for (const item of targets) {
    try {
      const res = await fetch(new URL("presets/" + item.filename, import.meta.url));
      if (!res.ok) continue;
      item.preset = parsePreset(await res.text());
      item.tasks = tasksOf(item.preset);
      updated++;
    } catch { /* 保留旧数据 */ }
  }
  lib.builtins = VERSION;
  persist(lib);
  return updated;
}

/** 把某条消息正文里的 Ny 卡片渲染成可点击交互；无 cards 模块或元素缺失时返回 0。 */
export function renderMessageCards(messageId) {
  if (typeof document === "undefined" || getLibrary().enabled === false) return 0;
  const id = Number(messageId);
  // cards.render 接收整层 .mes 元素，内部自己定位 .mes_text。
  const el = document.querySelector(`#chat .mes[mesid="${id}"]`);
  if (!el) return 0;
  return renderCards(el, { messageId: id, presetName: activeItem()?.name ?? "" }) ? 1 : 0;
}

/** 测试辅助：取得接线后的任务编译器与宿主生成适配（只读）。 */
export function debugAdapters() {
  return { profileTasks, guarded: (ctx) => guardedGenerate(ctx) };
}

export async function wire() {
  const ctx = st();
  setConvert(convert);
  registerContext(st);
  const [runtime, loom] = await Promise.all([
    import("./src/runtime.js").catch(() => null),
    loadLoom(),
  ]);
  const hooks = { loom: loom?.getLoom ? { apply: (chat, c, o) => applyLoom(chat, c ?? st()) } : null, cards: null };
  const cards = await import("./src/cards.js").catch(() => null);
  // cards 模块对外只导出 renderCards/cleanup（hooks 是它的聚合对象），按真实导出接线。
  if (cards) hooks.cards = cards.hooks ?? { render: cards.renderCards, cleanup: cards.cleanup };
  setPlanRules(cards?.planHostRules ? (body) => cards.planHostRules(body, { enabled: true }) : null);
  // context 槽位补全需要 { sigon, sogon, archive } 形状；只取有主程序的角色。
  hooks.tasks = () => {
    const compiled = profileTasks();
    if (!compiled) return null;
    const shaped = { sigon: compiled.sigon?.hasMain ? compiled.sigon : null, sogon: compiled.sogon?.hasMain ? compiled.sogon : null, archive: compiled.archive?.hasMain ? compiled.archive : null };
    return shaped.sigon || shaped.sogon || shaped.archive ? shaped : null;
  };
  setHooks(hooks);
  if (runtime?.registerRuntime && !runtimeHandle) runtimeHandle = runtime.registerRuntime(st, { profile: profileTasks, generate: guardedGenerate(ctx) });
  await syncBuiltins().catch(() => 0);
  return { version: VERSION, schema: SCHEMA, presets: getLibrary().presets.length, runtime: !!runtimeHandle, loom: !!hooks.loom, cards: !!hooks.cards };
}

export function init() {
  const ctx = st();
  const migrated = migrateLibrary(loadLibrary());
  if (migrated.migrated) persist({ ...migrated.library, updatedAt: new Date().toISOString() });
  else library = migrated.library;
  addMenuButton();
  const bus = ctx?.eventSource, types = ctx?.eventTypes ?? {};
  const panelMounted = () => !!panel?.isOpen?.();
  if (bus?.on) {
    const on = (type, fn) => { if (type) bus.on(type, fn); };
    on(types.APP_READY, () => { registerContext(st); addMenuButton(); if (panelMounted()) panel?.render(); });
    on(types.CHAT_CHANGED, () => { if (panelMounted()) panel?.render(); });
    on(types.OAI_PRESET_CHANGED_AFTER, () => { if (panelMounted()) panel?.render(); });
    on(types.GENERATION_ENDED ?? types.MESSAGE_RECEIVED, () => { void refreshLoom(st()); });
    on(types.MESSAGE_RENDERED ?? types.CHARACTER_MESSAGE_RENDERED, (id) => {
      try { renderMessageCards(id); } catch (e) { console.error("[Ny Preset] cards", e); }
    });
  }
  const ready = wire().catch((e) => { console.error("[Ny Preset] wiring", e); return null; });
  return { version: VERSION, schema: SCHEMA, presets: getLibrary().presets.length, ready };
}

/** 测试/重载用：清空模块内缓存与运行时绑定。 */
export function resetForTests() {
  try { runtimeHandle?.dispose?.(); } catch {}
  runtimeHandle = null;
  try { panel?.close?.({ restoreFocus: false }); } catch {}
  panel = null;
  library = null;
  try { loomModule?.resetLoom?.(); } catch {}
  loomModule = null;
  generateChain = Promise.resolve();
  setConvert(convert);
}

export function dispose() {
  try { runtimeHandle?.dispose?.(); } catch {}
  runtimeHandle = null;
  try { panel?.close?.({ restoreFocus: false }); } catch {}
  panel = null;
}

const api = { init, wire, openPanel, getLibrary, applyToHost, commit, composePreset, migrateLibrary, syncBuiltins, refreshLoom, applyLoom, renderMessageCards, addMenuButton, tasksOf, setPlanRules, setConvert, activeItem, tuneRequest, VERSION, SCHEMA, PANEL_BUTTON_ID };
export default api;

if (typeof document !== "undefined" && !globalThis.__NY_PRESET_NO_AUTO_INIT__) {
  // 宿主迟加载时 bootstrap 会等 APP_READY 或轮询后再挂菜单，避免错过事件源。
  boot(() => init());
}
