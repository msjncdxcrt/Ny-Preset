// Ny Preset · 单插件统一入口（0.8.0 原界面优先候选）
// 独立运行：不依赖 Tavern Helper / LittleWhiteBox / Ny-bagu-remover；
// 附件只作为"可选数据"写入预设的 extensions.tavern_helper.scripts，运行时由本插件自带。
import { createPanel, diag, applyCustomParams, archiveEntries, archiveRecallText } from "./src/panel.js";
import { activate, announce, loadLibrary, resolveManager, saveLibrary, st } from "./src/host.js";
import { boot } from "./src/bootstrap.js";
import { convert, register as registerContext, renderCards, setHooks } from "./src/context.js";
import { parsePreset, detectModel, makeHelperScript, attachHelperScripts } from "./src/model.js";
import { compilePreset, compileOriginalPreset, defaults } from "./src/options.js";
import { compileTasks, applyTasks, resetTaskBoard, resetAllTaskBoards } from "./src/runtime.js";
import { mountTaskBar } from "./src/task-ui.js";
import { mountNativePanel, closeAllNativePanels, NATIVE_PANEL_ROLES } from "./src/native-console.js";
import { toHostRequest, toQuietConfig } from "./src/lwb.js";
import { applyTuning, applyRequestOverrides, mergeTuning, trimHistory } from "./src/tuning.js";
import { injectHeadPadding, stripLeakedInjected, recoverTextToolCall, dedupeSessionId } from "./src/twin-tail.js";
import { activateOriginalEngine, getOriginalEngineState, resetOriginalEngineForTests, UPSTREAM as ORIGINAL_UPSTREAM } from "./src/legacy-engine.js";

export const VERSION = "0.8.0";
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
  // 0.8.0 默认走原版界面/原引擎；仅测试或显式回退才用 0.7 的自写运行时。
  engine: "original",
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
  keepFirst: item?.keepFirst != null && Number.isFinite(Number(item.keepFirst)) ? Math.max(0, Math.trunc(Number(item.keepFirst))) : 1,
  injectAt: item?.injectAt === "system-start" ? "system-start" : "system-end",
  auto: item?.auto !== false,
  origin: item?.origin === "custom" ? "custom" : (item?.origin ?? undefined),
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
  out.engine = out.engine === "legacy" ? "legacy" : "original";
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
  // 0.8.0 原界面优先：应用副本保留原任务的 scheduledTasks / commands / 脚本扩展字段与原有正则，
  // 只让 Ny 外壳的选择组与字数作用于提示词；不转成独立上下文、不改写任务开关。
  const legacy = options.engine === "legacy" || (options.engine == null && getLibrary().engine === "legacy");
  if (!legacy) return compileOriginalPreset(base, item);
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

/** 是否走 0.8.0 原界面/原引擎路线（默认）；库内 engine === "legacy" 仅供回退与旧回归。 */
export function isOriginalRoute() { return getLibrary().engine !== "legacy"; }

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
const nativePanels = new Map();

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

/** 打开 Ny-Sigon / Ny-Sogon / NY-档案馆 各自的原生式任务控制台。仅打开界面，不触发生成。 */
export function openNativeTaskPanel(role) {
  if (!NATIVE_PANEL_ROLES.includes(role) || typeof document === "undefined") return null;
  try { panel?.close?.({ restoreFocus: false }); } catch (e) {}
  const key = document;
  let bag = nativePanels.get(key);
  if (!bag) { bag = new Map(); nativePanels.set(key, bag); }
  let inst = bag.get(role);
  if (!inst) {
    inst = mountNativePanel({ document, role, controller: taskController(), getTask: (r) => taskController().getTask(r), updateConfig: (r, patch) => taskController().updateConfig(r, patch), onChanged: () => { try { taskBar?.update?.(); } catch (e) {} } });
    bag.set(role, inst);
  }
  try { inst.open(); taskBar?.update?.(); } catch (e) { console.error("[Ny Preset] native task panel", e); }
  return inst;
}
export function closeNativeTaskPanels() {
  if (typeof document === "undefined") return 0;
  try { return closeAllNativePanels(document); } catch { return 0; }
}

export function openPanel() {
  closeNativeTaskPanels();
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
      controller: taskController(),
      onRuntimeChange: () => { try { taskBar?.update?.(); } catch (e) {} },
      nativeLoom: () => loomController(),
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
let taskBar = null;
let loomApi = null;
let runtimeModule = null;
let generateChain = Promise.resolve();
let quietSeq = 0;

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
    mergeEvery: Number.isFinite(item.mergeEvery) ? item.mergeEvery : 4,
    l2Every: Number.isFinite(item.l2Every) ? item.l2Every : 2,
    keepLastAi: Number.isFinite(item.keepLastAi) ? item.keepLastAi : 4,
    coverageMin: Number.isFinite(item.coverageMin) ? item.coverageMin : 0.6,
    budget: Number.isFinite(item.budget) ? item.budget : 800,
    keepFirst: Number.isFinite(item.keepFirst) ? Math.max(0, Math.trunc(item.keepFirst)) : 1,
    trim: item.trim !== false,
    injectAt: item.injectAt === "system-start" ? "system-start" : "system-end",
    auto: item.auto !== false,
    enabled: getLibrary().loomEnabled !== false,
  });
  return mod.getLoom(mod.loadStore(getLibrary().loomStore, new Map()));
}

/** 解析静默生成传输。绝不调用原生 ctx.generate：该入口会驱动普通聊天生成并把结果写入当前聊天。
 *  只用 TavernHelper.generateRaw(ordered_prompts, should_silence) 或明确的 ctx.generateRaw。 */
function quietTransport(ctx) {
  const th = globalThis.TavernHelper;
  if (th && typeof th.generateRaw === "function") return { raw: th.generateRaw.bind(th), stop: typeof th.stopGenerationById === "function" ? th.stopGenerationById.bind(th) : null };
  if (ctx && typeof ctx.generateRaw === "function") return { raw: ctx.generateRaw.bind(ctx), stop: typeof ctx.stopGenerationById === "function" ? ctx.stopGenerationById.bind(ctx) : null };
  return null;
}

/** 包装静默生成并串行排队：任务/织机内部生成期间不触发自身自动任务、不写聊天楼层。
 *  织机走两参 (promptString, options)；LWB 任务走单参对象 { messages, ...gen, ...api }，转换为 generateRaw 的 ordered_prompts。 */
function guardedGenerate(ctx) {
  // 串行队列，不丢帧：织机 warm 并发分段必须全部分析，否则覆盖率不达标。
  return (prompt, options) => {
    const transport = quietTransport(ctx);
    if (!transport) return Promise.reject(new Error("当前宿主未提供静默生成接口 TavernHelper.generateRaw，已拒绝发起会写入聊天的普通生成"));
    const signal = (prompt && typeof prompt === "object" && prompt.signal) || (options && typeof options === "object" && options.signal) || null;
    let request;
    if (typeof prompt === "string") request = { prompt, ...(options ?? {}) };
    else if (prompt == null) request = options;
    else if (Array.isArray(prompt.messages)) request = toHostRequest(prompt);
    else request = prompt;
    // AP 调参收口：所有生成（任务 / 织机 / 卡片摘要）都从这里出去。
    request = tuneRequest(request, activeItem());
    try { diag.request(request, { preset: activeName() || activeItem()?.name || "", tuning: activeItem()?.tuning || null, quiet: true }); } catch (e) { diag.error("请求记录", e); }
    const generationId = "ny-" + Date.now().toString(36) + "-" + (++quietSeq).toString(36);
    const config = toQuietConfig(request, { generation_id: generationId });
    config.generation_id = generationId;
    const run = generateChain.then(async () => {
      if (signal?.aborted) throw Object.assign(new Error("生成已取消"), { name: "AbortError" });
      const onAbort = () => { try { transport.stop?.(generationId); } catch (e) { try { diag.error("停止生成", e); } catch {} } };
      signal?.addEventListener?.("abort", onAbort, { once: true });
      try {
        const out = await transport.raw(config);
        if (signal?.aborted) throw Object.assign(new Error("生成已取消"), { name: "AbortError" });
        if (typeof out === "string") return out;
        if (out && typeof out.content === "string") return out.content;
        return out == null ? "" : String(out);
      } finally { signal?.removeEventListener?.("abort", onAbort); }
    });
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
  applyCustomParams(out, tuning.customParams);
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
/** 原生织机控制面：配置当前生效预设、装载持久缓存后返回核心实例。 */
export function loomController() {
  if (!loomModule?.getLoom) return null;
  try { return ensureLoom(loomModule, st()); } catch (e) { diag.error("织机控制面", e); return null; }
}

/** 本地档案召回：只在当前 Ny 预设独立运行、召回不为 none 时，把匹配档案作为独立 system 消息插入最后一条用户消息之前。 */
export function injectArchiveRecall(payload, ctx = st()) {
  const lib = getLibrary(); const item = activeItem();
  if (!item || lib.enabled === false || item.localMode === false || !Array.isArray(payload?.chat)) return 0;
  const mode = item.budgetMode ?? "atMost"; const budget = Number(item.budget) || 0;
  if (mode === "none" || budget <= 0) return 0;
  const name = presetNameOf(item); const id = ctx?.chatId ?? ctx?.getCurrentChatId?.();
  const entries = archiveEntries(lib, name, id == null || id === "" ? "local" : String(id));
  if (!entries.length) return 0;
  if (payload.chat.some((m) => typeof m?.content === "string" && m.content.includes("【Ny 档案馆 · 本地档案摘录】"))) return 0;
  const history = Array.isArray(ctx?.chat) ? ctx.chat : [];
  const lastUser = history.findLast?.((m) => m?.is_user) ?? history.findLast?.((m) => m?.role === "user");
  const payloadUser = payload.chat.findLast?.((m) => m?.role === "user");
  const query = String(lastUser?.mes ?? lastUser?.content ?? payloadUser?.content ?? "");
  const text = archiveRecallText(entries, query, budget, mode); if (!text) return 0;
  let idx = payload.chat.findLastIndex((m) => m?.role === "user"); if (idx < 0) idx = payload.chat.length;
  payload.chat.splice(idx, 0, { role: "system", content: text });
  diag.event("档案召回", name + " · " + Array.from(text).length + " 字");
  return Array.from(text).length;
}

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

/** 原版路线的全新安装：自动把两份原预设装入本地库，用户只需选一份并应用，避免重装后任务按钮空白。 */
async function seedOriginalBuiltins() {
  const lib = getLibrary();
  const missing = BUILTIN_PRESETS.filter((name) => !lib.presets.some((p) => p.filename === name));
  if (!missing.length) return 0;
  let added = 0;
  for (const name of missing) {
    try {
      const res = await fetch(new URL("presets/" + name, import.meta.url));
      if (!res.ok) continue;
      const preset = parsePreset(await res.text());
      const model = detectModel(preset, name);
      lib.presets.push(itemDefaults({ id: model + ":" + name, name: name.replace(/\.json$/i, ""), model, preset, filename: name, tasks: tasksOf(preset), localMode: true, origin: "builtin" }));
      added++;
    } catch (e) { console.error("[Ny Preset] seed builtin", name, e); }
  }
  if (added) { lib.selectedId = lib.selectedId || lib.presets[0]?.id || null; persist(lib); }
  return added;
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

/** 面板与按钮条共用的任务控制面：始终代理到当前 runtimeHandle（重载后仍有效）。
 *  subscribe 在运行时尚未建立时也先登记，待 wire() 建好 runtimeHandle 后自动补订阅，
 *  避免面板/任务条先于 wire 挂载时永久收不到状态更新。 */
const controllerListeners = new Set();
const liveControllerOffs = new Map();
let controllerFacade = null;
function bindControllerListeners() {
  for (const off of liveControllerOffs.values()) { try { off?.(); } catch (e) {} }
  liveControllerOffs.clear();
  if (!runtimeHandle || typeof runtimeHandle.subscribe !== "function") return;
  for (const fn of controllerListeners) {
    try { const off = runtimeHandle.subscribe(fn); if (typeof off === "function") liveControllerOffs.set(fn, off); } catch (e) {}
  }
}
function notifyControllerListeners() { for (const fn of [...controllerListeners]) { try { fn(); } catch (e) {} } }
export function taskController() {
  if (controllerFacade) return controllerFacade;
  const roles = new Set(["sigon", "sogon", "archive"]);
  const plain = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const textList = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 80) : null;
  /** 持久化用户对某个角色任务的覆盖；原件与发布文件不修改，只写 Ny 自己的 library。 */
  const updateConfig = (role, patch = {}) => {
    if (!roles.has(role)) return { ok: false, error: "未知角色：" + role };
    if (!plain(patch)) return { ok: false, error: "配置必须是对象" };
    const item = activeItem();
    if (!item) return { ok: false, error: "请先选中并应用一份 Ny 预设" };
    const next = {};
    if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
    if (typeof patch.buttonEnabled === "boolean") next.buttonEnabled = patch.buttonEnabled;
    if (patch.interval !== undefined) {
      const n = Number(patch.interval);
      if (!Number.isFinite(n) || n < 0 || n > 100000) return { ok: false, error: "周期应为 0–100000 的整数" };
      next.interval = Math.trunc(n);
    }
    if (patch.timing !== undefined) {
      if (!["any_message", "after_ai", "chat_changed"].includes(patch.timing)) return { ok: false, error: "未知触发时机" };
      next.timing = patch.timing;
    }
    if (patch.scaffold !== undefined) {
      if (!Array.isArray(patch.scaffold) || patch.scaffold.length > 80) return { ok: false, error: "脚手架必须是不超过 80 段的数组" };
      const segs = [];
      for (const seg of patch.scaffold) {
        if (!plain(seg) || typeof seg.text !== "string" || !["system", "user", "assistant"].includes(seg.role || "user")) return { ok: false, error: "脚手架段包含无效角色或文本" };
        segs.push({ role: seg.role || "user", text: seg.text });
      }
      next.scaffold = segs;
    }
    if (patch.userPref !== undefined) {
      if (!plain(patch.userPref)) return { ok: false, error: "用户偏好格式无效" };
      next.userPref = { enabled: patch.userPref.enabled === true, text: String(patch.userPref.text ?? ""), before: String(patch.userPref.before ?? ""), after: String(patch.userPref.after ?? ""), insertAt: Math.max(0, Math.min(100, Math.trunc(Number(patch.userPref.insertAt) || 0))) };
    }
    if (patch.gen !== undefined) {
      if (!plain(patch.gen)) return { ok: false, error: "采样参数格式无效" };
      const gen = {};
      for (const [k, v] of Object.entries(patch.gen)) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k)) continue;
        if (typeof v === "number" && Number.isFinite(v)) gen[k] = v;
        else if (typeof v === "boolean" || typeof v === "string") gen[k] = v;
      }
      next.gen = gen;
    }
    if (patch.extractRegex !== undefined) {
      if (typeof patch.extractRegex !== "string" || patch.extractRegex.length > 2000) return { ok: false, error: "抽取正则格式无效" };
      next.extractRegex = patch.extractRegex;
    }
    if (patch.clean !== undefined) {
      if (!plain(patch.clean)) return { ok: false, error: "清理配置格式无效" };
      next.clean = { anchors: textList(patch.clean.anchors) || [], blockTags: textList(patch.clean.blockTags) || [], stripComments: patch.clean.stripComments === true };
    }
    if (!Object.keys(next).length) return { ok: false, error: "没有可保存的配置字段" };
    const lib = getLibrary();
    const old = plain(item.tasks?.[role]) ? item.tasks[role] : {};
    item.tasks = { ...(plain(item.tasks) ? item.tasks : {}), [role]: { ...old, ...next } };
    lib.updatedAt = new Date().toISOString();
    persist(lib);
    notifyControllerListeners();
    return { ok: true, role, patch: next, entry: profileTasks()?.[role] ?? null };
  };
  controllerFacade = {
    run: (role) => (runtimeHandle?.runManual ? runtimeHandle.runManual(role) : { role, skipped: "no-runtime" }),
    cancel: (role) => (runtimeHandle?.cancel ? runtimeHandle.cancel(role) : false),
    status: (role) => (runtimeHandle?.status ? runtimeHandle.status(role) : { role, status: "idle", history: [], output: null, error: null }),
    statuses: () => (runtimeHandle?.statuses ? runtimeHandle.statuses() : []),
    available: () => (runtimeHandle?.available ? runtimeHandle.available() : []),
    clearHistory: (role) => (runtimeHandle?.clearHistory ? runtimeHandle.clearHistory(role) : false),
    getTask: (role) => (roles.has(role) ? profileTasks()?.[role] ?? null : null),
    updateConfig,
    saveOutput: (role, text) => (runtimeHandle?.saveOutput ? runtimeHandle.saveOutput(role, text) : { ok: false, error: "任务运行时尚未就绪，无法保存输出" }),
    subscribe: (fn) => {
      if (typeof fn !== "function") return () => {};
      controllerListeners.add(fn);
      if (runtimeHandle?.subscribe) { try { const off = runtimeHandle.subscribe(fn); if (typeof off === "function") liveControllerOffs.set(fn, off); } catch (e) {} }
      return () => { controllerListeners.delete(fn); const off = liveControllerOffs.get(fn); liveControllerOffs.delete(fn); try { off?.(); } catch (e) {} };
    },
    render: notifyControllerListeners,
  };
  return controllerFacade;
}

/** 在酒馆发送区上方挂原生任务按钮条（不依赖 LittleWhiteBox）。重复调用复用同一个实例。 */
export function mountTaskBarForHost() {
  if (typeof document === "undefined") return null;
  if (taskBar && taskBar.root && taskBar.root.isConnected !== false) { taskBar.update(); return taskBar; }
  // 旧的 root 已被宿主重绘移除：先销毁旧实例的订阅与 MutationObserver，再挂新条。
  try { taskBar?.destroy?.(); } catch (e) {}
  taskBar = null;
  taskBar = mountTaskBar({ document, controller: taskController(), onOpen: () => { try { openPanel(); } catch (e) { console.error("[Ny Preset] open", e); } }, onOpenRole: (role) => { openNativeTaskPanel(role); } });
  return taskBar;
}

/** 释放 0.7 自写运行时/按钮条，确保原界面模式下没有第二套调度或第二套按钮。 */
function releaseLegacyRuntime() {
  try { runtimeHandle?.dispose?.(); } catch (e) {}
  runtimeHandle = null;
  for (const off of liveControllerOffs.values()) { try { off?.(); } catch (e) {} }
  liveControllerOffs.clear();
  try { taskBar?.destroy?.(); } catch (e) {}
  taskBar = null;
}

/** 0.8.0 原界面路线：不注册自写运行时/卡片/织机/槽位注入，只保证原版引擎有且只有一个权威。 */
async function wireOriginal(ctx) {
  releaseLegacyRuntime();
  setConvert(convert);
  setPlanRules(null);
  setHooks({ loom: null, cards: null, runtime: null, tasks: null });
  let seeded = 0;
  try { seeded = await seedOriginalBuiltins(); } catch (e) { console.error("[Ny Preset] seed builtins", e); }
  try { await syncBuiltins(); } catch (e) { console.error("[Ny Preset] builtins", e); }
  let engine = null;
  try {
    engine = await activateOriginalEngine({
      onError: (state) => console.error("[Ny Preset] original engine:", state?.error || "unknown"),
    });
  } catch (e) { console.error("[Ny Preset] original engine", e); }
  const lib = getLibrary();
  lib.originalEngine = { mode: engine?.mode ?? null, status: engine?.status ?? "error", version: ORIGINAL_UPSTREAM.version, at: new Date().toISOString() };
  try { persist(lib); } catch (e) { console.error("[Ny Preset] persist engine state", e); }
  return { version: VERSION, schema: SCHEMA, presets: lib.presets.length, seeded, engine: lib.engine, original: engine, runtime: false, loom: false, cards: false };
}

export async function wire() {
  const ctx = st();
  if (isOriginalRoute()) return wireOriginal(ctx);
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
  bindControllerListeners();
  mountTaskBarForHost();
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
    on(types.APP_READY, () => { if (!isOriginalRoute()) registerContext(st); addMenuButton(); taskBar?.update?.(); if (panelMounted()) panel?.render(); });
    on(types.CHAT_CHANGED, () => { taskBar?.update?.(); if (panelMounted()) panel?.render(); });
    on(types.OAI_PRESET_CHANGED_AFTER, () => { taskBar?.update?.(); if (panelMounted()) panel?.render(); });
    // 以下三组钩子只服务 0.7 自写运行时；原界面路线交给原版引擎/原脚本，避免双注入、双渲染。
    if (!isOriginalRoute()) {
      on(types.GENERATION_ENDED ?? types.MESSAGE_RECEIVED, () => { void refreshLoom(st()); });
      on(types.CHAT_COMPLETION_PROMPT_READY, (payload) => { try { injectArchiveRecall(payload, st()); } catch (e) { diag.error("档案召回", e); } });
      on(types.MESSAGE_RENDERED ?? types.CHARACTER_MESSAGE_RENDERED, (id) => {
        try { renderMessageCards(id); } catch (e) { console.error("[Ny Preset] cards", e); }
      });
    }
  }
  const ready = wire().catch((e) => { console.error("[Ny Preset] wiring", e); return null; });
  return { version: VERSION, schema: SCHEMA, presets: getLibrary().presets.length, ready };
}

/** 测试/重载用：清空模块内缓存与运行时绑定。 */
export function resetForTests() {
  try { runtimeHandle?.dispose?.(); } catch {}
  runtimeHandle = null;
  for (const off of liveControllerOffs.values()) { try { off?.(); } catch (e) {} }
  liveControllerOffs.clear();
  try { taskBar?.destroy?.(); } catch {}
  taskBar = null;
  try { resetAllTaskBoards(); } catch {}
  try { panel?.close?.({ restoreFocus: false }); } catch {}
  panel = null;
  library = null;
  try { for (const bag of nativePanels.values()) { for (const inst of bag.values()) inst.destroy?.(); } } catch {}
  try { closeNativeTaskPanels(); } catch {}
  try { loomModule?.resetLoom?.(); } catch {}
  loomModule = null;
  generateChain = Promise.resolve();
  try { resetOriginalEngineForTests(); } catch {}
  setConvert(convert);
}

export function dispose() {
  try { runtimeHandle?.dispose?.(); } catch {}
  runtimeHandle = null;
  for (const off of liveControllerOffs.values()) { try { off?.(); } catch (e) {} }
  liveControllerOffs.clear();
  try { taskBar?.destroy?.(); } catch {}
  taskBar = null;
  try { panel?.close?.({ restoreFocus: false }); } catch {}
  panel = null;
  try { for (const bag of nativePanels.values()) { for (const inst of bag.values()) inst.destroy?.(); } } catch {}
  try { closeNativeTaskPanels(); } catch {}
  nativePanels.clear();
}

const api = { init, wire, openPanel, openNativeTaskPanel, closeNativeTaskPanels, loomController, injectArchiveRecall, getLibrary, applyToHost, commit, composePreset, migrateLibrary, syncBuiltins, refreshLoom, applyLoom, renderMessageCards, addMenuButton, tasksOf, setPlanRules, setConvert, activeItem, tuneRequest, taskController, mountTaskBarForHost, isOriginalRoute, getOriginalEngineState, VERSION, SCHEMA, PANEL_BUTTON_ID };
export default api;

if (typeof document !== "undefined" && !globalThis.__NY_PRESET_NO_AUTO_INIT__) {
  // 宿主迟加载时 bootstrap 会等 APP_READY 或轮询后再挂菜单，避免错过事件源。
  boot(() => init());
}
