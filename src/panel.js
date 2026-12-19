// Ny Preset · AP 式面板（挂载于 ST 的 #left-nav-panel 抽屉，覆盖其内容；抽屉缺失时退化为 body 居中安全层）
// 由 index.js 调用 createPanel().open()；除 DOM 外不直接依赖 SillyTavern。
import { optionGroups, applyChoicePreset, bounds, changeRange, parsePreset, detectModel, makeHelperScript, attachHelperScripts, applyLength, samplingOf } from "./model.js";
import { tasks, compilePreset, compileRules, defaults } from "./options.js";
import { slots, convert, extract } from "./context.js";
import { archive, weave } from "./memory.js";
import { activate, announce, loadLibrary, resolveManager, saveLibrary, st, undoActivate } from "./host.js";
import { compileTasks, applyTasks } from "./runtime.js";
import { META_POSITIONS, SAMPLING_KEYS, SAMPLING_LABELS, mergeTuning, parseCustomParams, stringifyCustomParams } from "./tuning.js";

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
  loom: `<section class="ny-card"><h3>附件 · 按预设勾选</h3><div class="ny-toolbar"><button type="button" id="ny-loom" class="ny-btn">添加语境织机 1.3</button><label class="ny-btn ny-action">导入语境织机 / 助手脚本<input id="ny-script-file" type="file" accept="application/json,.json" hidden></label></div><div id="ny-scripts"></div><p class="ny-note">附件只作为可选数据写入所选预设的 <code>extensions.tavern_helper.scripts</code>（默认禁用），运行时不依赖酒馆助手。</p></section><section class="ny-card"><h3>语境织机 · 本地回退</h3><label class="ny-field"><input type="checkbox" id="ny-loom-local">启用本插件自带的本地三级摘要（不依赖酒馆助手）</label><p class="ny-note">勾选后按段落生成一级摘要、按块生成二 / 三级摘要，覆盖不足时保留原文。摘要由本插件运行时维护，应用后下一轮生成生效。</p></section>`,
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

/** 打开 ST 的 AI Response Configuration 抽屉：优先点 ST 自己的 .drawer-toggle（保持图标 / 固定状态一致），无 toggle 时直接加 openDrawer。 */
export function openDrawer(drawer = document.getElementById(DRAWER_ID)) {
  if (!drawer) return false;
  if (drawer.classList.contains("openDrawer")) return true;
  const toggle = drawer.parentElement?.querySelector(":scope > .drawer-toggle") ?? document.querySelector(".drawer-toggle");
  try { toggle?.click?.(); } catch (e) { console.error("[Ny Preset] drawer toggle", e); }
  // 宿主 toggle 同步加类时这里已是 no-op；异步或无 toggle 时兜底加类，保证覆盖层可见。
  if (!drawer.classList.contains("openDrawer")) drawer.classList.add("openDrawer");
  return true;
}

export function createPanel({ onApply, onImportPreset, onImportScript, getLibrary, persist, announce, compose = null, tasksOf = null, baseUrl = null, version = "0.6.0" }) {
  const asset = (path) => baseUrl ? new URL(path, baseUrl) : new URL(path, import.meta.url);
  let state = { library: getLibrary(), current: null, selections: {}, tab: "presets" };
  let root = null, layer = null, drawerObserver = null, lastFocus = null;

  function ensureLibrary() {
    if (!state.library || typeof state.library !== "object") state.library = { presets: [], selectedId: null, scripts: [], appliedPresetName: null };
    if (!Array.isArray(state.library.presets)) state.library.presets = [];
    if (!Array.isArray(state.library.scripts)) state.library.scripts = [];
    return state.library;
  }
  function persistNow() { persist(state.library); }
  function selectedItem() { ensureLibrary(); return state.current || state.library.presets.find(e => e.id === state.library.selectedId) || state.library.presets[0] || null; }
  const presetName = item => "Ny · " + item.name.replace(/.json$/i, "");

  function lengthPicker(id, title, mode, n, disabled = false) {
    const lock = disabled ? "disabled" : "";
    return `<div class="ny-row ny-wrap"><label>${title} <select id="ny-${id}-mode" ${lock}>${Object.entries(labels).map(([v, s]) => `<option value="${v}" ${v === mode ? "selected" : ""}>${s}</option>`).join("")}</select></label><label><input id="ny-${id}-value" type="number" min="1" step="1" list="ny-sizes" class="ny-num" aria-label="${title}字数" value="${Number(n)}" ${lock} ${mode === "none" ? "disabled" : ""}> 字</label></div>`;
  }

  // ── 头部 ──────────────────────────────────────────────────────────────
  function renderHead() {
    if (!root) return;
    const item = selectedItem();
    const title = $("#ny-panel-title", root); if (title) title.textContent = item ? presetName(item) : "Ny Preset";
    const sub = $("#ny-panel-sub", root); if (sub) sub.textContent = `v${version} · ${item ? `${modelLabel(item.model)} · ${item.localMode === false ? "兼容宿主任务" : "独立运行"}` : "选择或导入一份预设"}`;
    const sw = $("#ny-enabled", root); if (sw) sw.checked = state.library.enabled !== false;
  }

  // ── 预设 tab ──────────────────────────────────────────────────────────
  function renderPresets() {
    const target = $("#ny-presets", root); if (!target) return;
    ensureLibrary();
    target.innerHTML = state.library.presets.length
      ? state.library.presets.map(item => `<button type="button" class="ny-preset-choice ${selectedItem()?.id === item.id ? "is-selected" : ""}" data-id="${esc(item.id)}"><b>${esc(item.name)}</b><small>${esc(item.model)}</small></button>`).join("")
      : `<p class="ny-note">尚未导入预设。点击「添加内置双预设」或导入自己的 Ny JSON。</p>`;
    target.querySelectorAll("[data-id]").forEach(btn => btn.addEventListener("click", () => {
      state.current = state.library.presets.find(i => i.id === btn.dataset.id) || null;
      state.library.selectedId = state.current?.id || null;
      state.selections = {};
      persistNow(); render();
    }));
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
    item.localMode ??= true;
    const was = { context: $("#ny-context", target)?.open === true, archive: $("#ny-archive", target)?.open === true };
    const context = st();
    const values = extract(context?.chat);
    const overrides = context?.chatMetadata?.nyLocalV3?.[presetName(item)] ?? [];
    const rows = archive(context?.chat);
    const budget = item.budget || 800, mode = item.budgetMode ?? (item.budget === 0 ? "none" : "atMost");
    target.innerHTML = `<details class="ny-card" id="ny-context"${was.context ? " open" : ""}><summary>独立上下文 · ${item.localMode ? "开启" : "关闭"}</summary>
      <label class="ny-field"><input type="checkbox" id="ny-local" ${item.localMode ? "checked" : ""}>应用时替换小白盒变量，移除副本中的脚本任务</label>
      <p class="ny-note">以下覆盖值仅保存到当前聊天，留空自动读取最近 40 条消息内的 AI 标签。只在相应提示词启用时生效。</p>
      ${slots.map((key, i) => `<label class="ny-memory-slot"><span>${esc(key)}</span><textarea class="text_pole" maxlength="1800" data-memory="${i}" placeholder="${esc(values[i] || "暂无标签")}">${esc(overrides[i] ?? "")}</textarea></label>`).join("")}</details>
      <details class="ny-card" id="ny-archive"${was.archive ? " open" : ""}><summary>档案馆 · ${rows.length} 条摘录 · ${item.localMode ? (mode === "none" ? "不设置" : labels[mode] + budget + " 字") : "兼容模式"}</summary>
      ${lengthPicker("budget", "上下文召回", mode, budget, !item.localMode)}
      <p class="ny-note">应用后，按最近用户消息召回旧线索并附带近期摘录。预览：</p><pre id="ny-preview"></pre>
      <input id="ny-search" class="text_pole" type="search" placeholder="查找楼层或关键词"><div id="ny-results"></div></details>`;
    root.dataset.chat = String(context?.chatId ?? context?.getCurrentChatId?.() ?? "");
    const search = $("#ny-search", target);
    search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      $("#ny-results", target).textContent = rows.filter(r => (r.floor + " " + r.text.toLowerCase()).includes(q)).map(r => `#${r.floor} ${r.text}`).join(String.fromCharCode(10)) || "暂无匹配";
    };
    search.oninput();
    $("#ny-preview", target).textContent = item.localMode ? weave(context?.chat, budget, mode) || "暂无摘录" : "请开启独立上下文";
  }

  // ── 任务 tab ──────────────────────────────────────────────────────────
  function renderTasks() {
    const target = $("#ny-tasks-pane", root); if (!target) return;
    const item = selectedItem(); if (!item) { target.innerHTML = `<p class="ny-note">先到「预设」导入或选择一份 Ny 预设。</p>`; return; }
    const list = tasks(item.preset);
    if (!list.length) { target.innerHTML = `<section class="ny-card"><h3>Ny 任务</h3><p class="ny-note">当前预设没有可执行的任务。</p></section>`; return; }
    const wasOpen = $("#ny-tasks", target)?.open === true;
    const timingLabel = (t) => ({ any_message: "任意消息", after_ai: "回复后", chat_changed: "切换聊天" })[t.triggerTiming] ?? t.triggerTiming;
    const rowsHtml = taskRows(item).map((r) => {
      if (!r.managed) return `<label class="ny-field ny-task-off" title="未匹配到本插件运行时的角色"><input type="checkbox" disabled ${r.checked ? "checked" : ""}><span>${esc(r.name)} · 未接入本插件运行时</span></label>`;
      const tag = r.kind === "main" ? `主程序 · 每 ${r.interval} 条` : "按钮";
      return `<label class="ny-field"><input type="checkbox" data-task="${r.index}" data-role="${r.role}" data-kind="${r.kind}" ${r.checked ? "checked" : ""}><span>${esc(r.name)} · ${esc(tag)} · ${esc(timingLabel(r))}</span></label>`;
    }).join("");
    target.innerHTML = `<details class="ny-card" id="ny-tasks"${wasOpen ? " open" : ""}><summary>Ny 任务 · ${list.length} 项｜由本插件运行时执行</summary><p class="ny-note">勾选写入当前预设的草稿覆盖，应用后由本插件运行时执行，不改动预设原件。</p><div class="ny-task-list">${rowsHtml}</div></details>`;
    const box = $("#ny-tasks", target); if (box) box.open = wasOpen;
  }

  // ── 去八股 tab ────────────────────────────────────────────────────────
  function renderRules() {
    const target = $("#ny-rules-pane", root); if (!target) return;
    const item = selectedItem();
    if (!item) { target.innerHTML = `<p class="ny-note">先到「预设」导入或选择一份 Ny 预设。</p>`; return; }
    target.innerHTML = `<section class="ny-card"><h3>去八股 · 显示精简</h3>
      <label class="ny-field"><input type="checkbox" id="ny-clean" ${item.clean ? "checked" : ""}><span>仅处理 AI 回复显示（需开启预设正则）</span></label>
      <label class="ny-memory-slot"><span>替换规则</span><textarea class="text_pole" rows="6" id="ny-rules" aria-label="替换规则">${esc(item.rules ?? defaults)}</textarea></label>
      <p class="ny-note">每行 原词=>替换词，右侧留空表示删除。失焦或修改后保存草稿，应用后生效。</p></section>`;
  }

  // ── 织机 / 附件 tab（静态骨架 + 脚本勾选） ─────────────────────────────
  function renderScripts() {
    const target = $("#ny-scripts", root); if (!target) return;
    const item = selectedItem();
    ensureLibrary();
    const loomToggle = $("#ny-loom-local", root); if (loomToggle) loomToggle.checked = state.library.loomEnabled === true;
    if (!state.library.scripts.length) { target.innerHTML = `<p class="ny-note">尚未导入附件脚本。内置双预设无需附件即可独立运行。</p>`; return; }
    target.innerHTML = state.library.scripts.map((s, i) => `<label class="ny-field"><input type="checkbox" data-script="${i}" ${item?.attachments?.includes(s.id) ? "checked" : ""} ${item ? "" : "disabled"}><span>${esc(s.name)}</span></label>`).join("");
  }

  // ── 调试 tab ──────────────────────────────────────────────────────────
  function renderDebug() {
    const target = $("#ny-debug-pane", root); if (!target) return;
    ensureLibrary();
    const item = selectedItem();
    const live = resolveManager()?.getSelectedPresetName?.() ?? "";
    const applied = item ? state.library.applied?.[presetName(item)] : null;
    const row = (k, v) => `<div class="ny-kv-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`;
    target.innerHTML = `<section class="ny-card"><h3>调试信息</h3><dl class="ny-kv" id="ny-debug">${[
      row("插件版本", `v${version}`),
      row("库结构", `schema ${state.library.version ?? "?"}`),
      row("运行时开关", state.library.enabled !== false ? "已启用（任务 / 摘要 / 卡片）" : "已停用"),
      row("当前草稿", item ? `${item.name} · ${modelLabel(item.model)}` : "未选择"),
      row("酒馆当前预设", live || "未知"),
      row("独立运行", item ? (item.localMode === false ? "兼容宿主任务（保留宏与任务段）" : "已开启（本地占位符）") : "—"),
      row("最近应用", applied ? `${presetName(item)} · ${applied.at || "已记录"} · 预算 ${applied.budget ?? "—"}` : "暂无记录"),
      row("预设 / 附件库", `${state.library.presets.length} 份预设 · ${state.library.scripts.length} 个附件脚本`),
      row("本地三级摘要", state.library.loomEnabled ? "已启用" : "未启用"),
    ].join("")}</dl></section>`;
  }


  // ── 配置 tab 下半：高级调参（AP 面板可独立能力：采样 / 自定义参数 / 元指令 / 历史裁剪 / 缓存标记） ──
  function renderTuning() {
    const target = $("#ny-tuning", root); if (!target) return;
    const item = selectedItem();
    if (!item) { target.innerHTML = ""; return; }
    item.tuning = mergeTuning(item.tuning);
    const t = item.tuning;
    const wasOpen = $("#ny-tuning-box", target)?.open === true;
    const num = (key) => `<label class="ny-field ny-tune-num"><span>${esc(SAMPLING_LABELS[key])}</span><input class="ny-num" type="number" step="any" id="ny-tune-sampling-${key}" value="${t.sampling[key] ?? ""}" placeholder="默认"></label>`;
    target.innerHTML = `<details class="ny-card" id="ny-tuning-box"${wasOpen ? " open" : ""}><summary>高级调参 · ${Object.keys(t.sampling).length ? Object.keys(t.sampling).length + " 项采样" : "未覆盖采样"}${t.meta.enabled ? " · 元指令" : ""}${t.history.enabled ? " · 裁剪历史" : ""}${t.cache.enabled ? " · 缓存标记" : ""}</summary>
      <p class="ny-note">只作用于本插件自己发出的请求（任务 / 织机 / 摘要），留空即沿用宿主设置。</p>
      <div class="ny-grid ny-tune-sampling">${SAMPLING_KEYS.map(num).join("")}</div>
      <label class="ny-memory-slot"><span>自定义参数（每行 key=value，# 注释）</span><textarea class="text_pole" rows="4" id="ny-tune-custom-params" aria-label="自定义参数">${esc(stringifyCustomParams(t.customParams))}</textarea></label>
      <label class="ny-field"><input type="checkbox" id="ny-tune-meta" ${t.meta.enabled ? "checked" : ""}><span>注入元指令</span></label>
      <div class="ny-row ny-wrap"><label>位置 <select id="ny-tune-meta-pos">${META_POSITIONS.map((p) => `<option value="${p}" ${t.meta.position === p ? "selected" : ""}>${p === "system-start" ? "system 开头" : "system 末尾"}</option>`).join("")}</select></label></div>
      <label class="ny-memory-slot"><span>元指令正文</span><textarea class="text_pole" rows="4" id="ny-tune-meta-text" aria-label="元指令正文">${esc(t.meta.text)}</textarea></label>
      <label class="ny-field"><input type="checkbox" id="ny-tune-history" ${t.history.enabled ? "checked" : ""}><span>裁剪转发历史（保留 system）</span></label>
      <div class="ny-row ny-wrap"><label>保留最近 <input class="ny-num" type="number" min="1" step="1" id="ny-tune-keep-last" value="${t.history.keepLast}"> 条</label></div>
      <label class="ny-field"><input type="checkbox" id="ny-tune-cache" ${t.cache.enabled ? "checked" : ""}><span>写入缓存标记（extensions.nyCache）</span></label>
      <hr class="ny-sep"><p class="ny-note">双马尾能力抽取（默认全关，只作用于本插件发出的请求）</p>
      <label class="ny-field"><input type="checkbox" id="ny-tune-tw-padding" ${t.twinTail?.padding ? "checked" : ""}><span>垫片注入</span></label>
      <label class="ny-memory-slot"><span>垫片文本（可空）</span><textarea class="text_pole" rows="2" id="ny-tune-tw-padding-text" aria-label="垫片文本">${esc(t.twinTail?.paddingText ?? "")}</textarea></label>
      <label class="ny-field"><input type="checkbox" id="ny-tune-tw-cleaning" ${t.twinTail?.cleaning ? "checked" : ""}><span>输出清洗（零宽 / 成对垫片 / postscript）</span></label>
      <label class="ny-field"><input type="checkbox" id="ny-tune-tw-recovery" ${t.twinTail?.recovery ? "checked" : ""}><span>文本工具调用恢复</span></label>
      <label class="ny-field"><input type="checkbox" id="ny-tune-tw-dedupe" ${t.twinTail?.dedupe ? "checked" : ""}><span>SESSION-ID 去重</span></label></details>`;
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
      renderStatus(t.checked ? "已启用本插件运行时（任务 / 摘要 / 卡片）" : "已停用本插件运行时（任务 / 摘要 / 卡片暂停）");
      return;
    }
    if (t.type === "file" || t.id === "ny-search") return;
    const item = selectedItem(); if (!item) return;
    try {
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
    } catch (e) { render(); renderStatus(e.message); }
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
    mergeApplied(state.library, name, profile);
    persistNow();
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
      `<nav class="ny-tabs" role="tablist" aria-label="Ny Preset 分区">${nav}</nav>`,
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
    root.addEventListener("change", (e) => { void editDraft(e); });
    root.addEventListener("click", (e) => {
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
    $("#ny-loom-local", root).addEventListener("change", e => {
      state.library.loomEnabled = e.target.checked;
      persistNow(); renderDebug();
      renderStatus(e.target.checked ? "已启用本地三级摘要（下一轮生成后生效）" : "已停用本地三级摘要");
    });
    render();
    setTab(state.tab);
  }

  function render() {
    if (!root) return;
    ensureLibrary();
    renderHead(); renderPresets(); renderGroups(); renderTuning(); renderMemory(); renderTasks(); renderRules(); renderScripts(); renderDebug();
    const live = resolveManager()?.getSelectedPresetName?.();
    renderStatus(`草稿：${selectedItem()?.model ?? "未选择"} · 酒馆：${live || "未知"}`);
  }

  return { open, close, render, applyCurrent, setTab, isOpen: () => !!(root && root.isConnected !== false), get state() { return state; }, set state(v) { state = v; } };
}
